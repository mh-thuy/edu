import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { ConflictError } from "../src/lib/errors";
import {
  completePaymentBatch,
  convertPaymentBatchToCash,
  createPaymentBatch,
  lockStudentRows,
} from "../src/modules/finance/payments/services/payment-batch.service";
import { TuitionService } from "../src/modules/finance/tuition/services/tuition.service";
import { cancelTuitionReceipt } from "../src/modules/finance/receipts/services/receipt-cancellation.service";

// Kiểm tra: hủy biên lai kèm phát hành lại thông báo học phí.
// Tạo dữ liệu tạm năm 2099 và xóa khi xong. Chỉ chạy trên DB localhost, không bao giờ trên DB thật.
const suffix = Date.now().toString(36).toUpperCase();
const created = { students: [] as string[], classes: [] as string[], banks: [] as string[] };
let seq = 0;

async function main() {
  process.loadEnvFile(".env");
  const dbHost = new URL(
    (process.env.DATABASE_URL ?? "").replace(/^postgresql/, "http"),
  ).hostname;
  assert.ok(
    ["localhost", "127.0.0.1"].includes(dbHost),
    `Từ chối chạy: DATABASE_URL trỏ tới "${dbHost}", chỉ cho phép localhost`,
  );
  const actor = await prisma.user.findFirst({ select: { id: true } });
  assert.ok(actor, "Cần ít nhất một user trong DB");
  const actorId = actor.id;

  // Một học viên, hai khoản 390.000 (tháng 6, 7/2099), một tài khoản nhận tiền.
  async function base() {
    const n = ++seq;
    const bank = await prisma.bankAccount.create({
      data: {
        bankCode: "TST",
        bankName: "Test bank",
        accountNo: `TSTR${suffix}${n}`,
        accountName: "TEST",
        createdBy: actorId,
        updatedBy: actorId,
      },
    });
    created.banks.push(bank.id);
    const student = await prisma.student.create({
      data: { code: `TSTR-${suffix}-${n}`, fullName: `Test reissue ${n}` },
    });
    created.students.push(student.id);
    const cls = await prisma.class.create({
      data: { code: `TSTRC-${suffix}-${n}`, name: `Test reissue ${n}`, status: "ACTIVE" },
    });
    created.classes.push(cls.id);
    const enrollment = await prisma.classStudent.create({
      data: { classId: cls.id, studentId: student.id, status: "ACTIVE" },
    });
    const makeFee = (month: number) =>
      prisma.tuitionFee.create({
        data: {
          feeNo: `TSTR-${suffix}-${n}-${month}`,
          studentId: student.id,
          enrollmentId: enrollment.id,
          classId: cls.id,
          billingYear: 2099,
          billingMonth: month,
          billingType: "MONTHLY",
          originalAmount: 390000,
          finalAmount: 390000,
          status: "UNPAID",
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
    const fees = [await makeFee(6), await makeFee(7)] as const;
    const pending = () =>
      prisma.paymentBatch.findMany({
        where: { studentId: student.id, status: "PENDING" },
        include: { allocations: true },
      });
    const receiptOf = (batchId: string) =>
      prisma.tuitionReceipt.findFirstOrThrow({ where: { payment: { paymentBatchId: batchId } } });
    const payCash = async (feeId: string, amount: number) => {
      const batch = await createPaymentBatch(
        {
          tuitionFeeIds: [feeId],
          amounts: { [feeId]: String(amount) },
          paymentMethod: "CASH",
          paymentDate: "2099-06-15",
        },
        actorId,
      );
      return { batchId: batch.id, receiptId: (await receiptOf(batch.id)).id };
    };
    return { bank, student, fees, pending, receiptOf, payCash };
  }

  // Đợt thông báo 780.000 đã đổi sang tiền mặt và có biên lai.
  async function scenario() {
    const b = await base();
    const source = await createPaymentBatch(
      {
        tuitionFeeIds: b.fees.map((fee) => fee.id),
        paymentMethod: "BANK_TRANSFER",
        bankAccountId: b.bank.id,
      },
      actorId,
    );
    await convertPaymentBatchToCash(source.id, actorId, "2099-06-15", undefined);
    const receipt = await b.receiptOf(source.id);
    return { ...b, source, receipt, cancel: (bankId?: string) => cancel(receipt.id, bankId) };
  }

  const cancel = (receiptId: string, bankId?: string) =>
    cancelTuitionReceipt(receiptId, actorId, "test", undefined, bankId);
  const batchStatus = async (id: string) =>
    (await prisma.paymentBatch.findUniqueOrThrow({ where: { id } })).status;
  const receiptStatus = async (id: string) =>
    (await prisma.tuitionReceipt.findUniqueOrThrow({ where: { id } })).status;
  const feeStatuses = (fees: ReadonlyArray<{ id: string }>) =>
    Promise.all(
      fees.map(async ({ id }) => (await prisma.tuitionFee.findUniqueOrThrow({ where: { id } })).status),
    );
  const conflict = (message: RegExp) => (error: unknown) =>
    error instanceof ConflictError && message.test(error.message);

  // Đúng truy vấn của tab "Chưa phát".
  const unissued = async (studentCode: string) =>
    (
      await TuitionService.listFees({
        studentCode,
        statuses: ["UNPAID", "PARTIAL", "OVERDUE"],
        unissuedOnly: true,
        page: 1,
        pageSize: 100,
      })
    ).items
      .map((fee) => fee.id)
      .sort();

  const cases: Array<[name: string, run: () => Promise<void>]> = [
    ["không gửi tài khoản: giữ hành vi cũ", async () => {
      const s = await scenario();
      assert.equal((await s.cancel()).reissuedBatch, null);
      assert.equal((await s.pending()).length, 0);
      assert.deepEqual(await feeStatuses(s.fees), ["UNPAID", "UNPAID"]);
    }],
    ["phát hành lại đủ hai khoản, đợt cũ vẫn CANCELLED", async () => {
      const s = await scenario();
      const { reissuedBatch } = await s.cancel(s.bank.id);
      const [batch, ...others] = await s.pending();
      assert.equal(others.length, 0);
      assert.ok(batch);
      assert.equal(batch.id, reissuedBatch?.id);
      assert.notEqual(batch.batchNo, s.source.batchNo);
      assert.equal(Number(batch.totalAmount), 780000);
      assert.equal(batch.paymentMethod, "BANK_TRANSFER");
      assert.equal(batch.bankAccountId, s.bank.id);
      assert.ok(batch.noticeSnapshot);
      assert.deepEqual(
        batch.allocations.map((allocation) => allocation.tuitionFeeId).sort(),
        s.fees.map((fee) => fee.id).sort(),
      );
      assert.equal(await batchStatus(s.source.id), "CANCELLED");
      assert.equal(await receiptStatus(s.receipt.id), "CANCELLED");
      const log = await prisma.tuitionAuditLog.findFirst({
        where: { entityId: batch.id, action: "REISSUED" },
      });
      assert.equal(log?.reason, "test");
    }],
    ["tab Chưa phát: có khoản đã hủy thu, không có khoản đang chờ", async () => {
      const s = await scenario();
      assert.deepEqual(await unissued(s.student.code), []);
      await s.cancel();
      assert.deepEqual(await unissued(s.student.code), s.fees.map((fee) => fee.id).sort());
      const reissued = await scenario();
      await reissued.cancel(reissued.bank.id);
      assert.deepEqual(await unissued(reissued.student.code), []);
    }],
    ["thu một phần rồi hủy: đợt mới bằng số còn nợ", async () => {
      const b = await base();
      const paid = await b.payCash(b.fees[0].id, 140000);
      await cancel(paid.receiptId, b.bank.id);
      assert.deepEqual((await b.pending()).map((batch) => Number(batch.totalAmount)), [390000]);
      assert.deepEqual(await feeStatuses([b.fees[0]]), ["UNPAID"]);
    }],
    ["còn lần thu khác: chỉ phát hành phần còn nợ", async () => {
      const b = await base();
      await b.payCash(b.fees[0].id, 140000);
      const last = await b.payCash(b.fees[0].id, 250000);
      await cancel(last.receiptId, b.bank.id);
      assert.deepEqual((await b.pending()).map((batch) => Number(batch.totalAmount)), [250000]);
      assert.deepEqual(await feeStatuses([b.fees[0]]), ["PARTIAL"]);
    }],
    ["khoản đang ở đợt chờ khác: báo mã đợt, không hủy gì", async () => {
      const b = await base();
      const paid = await b.payCash(b.fees[0].id, 140000);
      // Đợt chờ gồm thêm khoản thứ hai để không trùng đúng tập khoản cần phát hành lại.
      const waiting = await createPaymentBatch(
        {
          tuitionFeeIds: b.fees.map((fee) => fee.id),
          paymentMethod: "BANK_TRANSFER",
          bankAccountId: b.bank.id,
        },
        actorId,
      );
      await assert.rejects(cancel(paid.receiptId, b.bank.id), conflict(new RegExp(waiting.batchNo)));
      assert.equal(await receiptStatus(paid.receiptId), "ACTIVE");
      assert.equal(await batchStatus(paid.batchId), "SUCCESS");
      assert.deepEqual(await feeStatuses([b.fees[0]]), ["PARTIAL"]);
      assert.deepEqual((await b.pending()).map((batch) => batch.id), [waiting.id]);
    }],
    ["đợt chờ đúng khoản đó: báo mã đợt, không hủy gì", async () => {
      const b = await base();
      const paid = await b.payCash(b.fees[0].id, 140000);
      const waiting = await createPaymentBatch(
        { tuitionFeeIds: [b.fees[0].id], paymentMethod: "BANK_TRANSFER", bankAccountId: b.bank.id },
        actorId,
      );
      await assert.rejects(cancel(paid.receiptId, b.bank.id), conflict(new RegExp(waiting.batchNo)));
      assert.equal(await receiptStatus(paid.receiptId), "ACTIVE");
    }],
    ["biên lai không thuộc đợt: báo lỗi, không hủy gì", async () => {
      const b = await base();
      const paid = await b.payCash(b.fees[0].id, 390000);
      const { paymentId } = await prisma.tuitionReceipt.findUniqueOrThrow({ where: { id: paid.receiptId } });
      await prisma.tuitionPayment.update({ where: { id: paymentId }, data: { paymentBatchId: null } });
      await assert.rejects(cancel(paid.receiptId), conflict(/không thuộc đợt thu/));
      assert.equal(await receiptStatus(paid.receiptId), "ACTIVE");
      assert.deepEqual(await feeStatuses([b.fees[0]]), ["PAID"]);
    }],
    ["tài khoản ngừng hoạt động: không hủy gì", async () => {
      const s = await scenario();
      await prisma.bankAccount.update({ where: { id: s.bank.id }, data: { isActive: false } });
      await assert.rejects(s.cancel(s.bank.id), conflict(/không hoạt động/));
      assert.equal(await receiptStatus(s.receipt.id), "ACTIVE");
      assert.equal(await batchStatus(s.source.id), "SUCCESS");
    }],
    ["bấm hai lần: chỉ một đợt mới", async () => {
      const s = await scenario();
      const settled = await Promise.allSettled([s.cancel(s.bank.id), s.cancel(s.bank.id)]);
      const failed = settled.filter((result) => result.status === "rejected");
      assert.equal(failed.length, 1);
      assert.match(String(failed[0]?.reason), /đã được hủy/);
      assert.equal((await s.pending()).length, 1);
    }],
    ["không deadlock với phát hành theo lớp", async () => {
      const s = await scenario();
      // Cùng thứ tự khóa với createClassNoticeBatches: tài khoản → học viên → khoản.
      const holder = prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT id FROM bank_accounts WHERE id = ${s.bank.id}::uuid FOR UPDATE`;
          await new Promise((resolve) => setTimeout(resolve, 800));
          await lockStudentRows(tx, [s.student.id]);
          await tx.$executeRaw`SELECT id FROM tuition_fees WHERE student_id = ${s.student.id}::uuid ORDER BY id FOR UPDATE`;
        },
        { timeout: 20000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 150));
      const settled = await Promise.allSettled([holder, s.cancel(s.bank.id)]);
      assert.deepEqual(
        settled.map((result) =>
          result.status === "rejected" ? String(result.reason).slice(0, 200) : "ok",
        ),
        ["ok", "ok"],
      );
    }],
    ["không deadlock khi phát hành theo lớp dùng tài khoản khác", async () => {
      const s = await scenario();
      const otherBank = (await base()).bank.id;
      // Bên kia đã giữ khóa học viên và sắp khóa khoản; hủy phải chờ học viên trước khi đụng tới khoản.
      const holder = prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT id FROM bank_accounts WHERE id = ${s.bank.id}::uuid FOR UPDATE`;
          await lockStudentRows(tx, [s.student.id]);
          await new Promise((resolve) => setTimeout(resolve, 800));
          await tx.$executeRaw`SELECT id FROM tuition_fees WHERE student_id = ${s.student.id}::uuid ORDER BY id FOR UPDATE`;
        },
        { timeout: 20000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 150));
      const settled = await Promise.allSettled([holder, s.cancel(otherBank)]);
      assert.deepEqual(
        settled.map((result) =>
          result.status === "rejected" ? String(result.reason).slice(0, 200) : "ok",
        ),
        ["ok", "ok"],
      );
    }],
    ["hủy đúng lúc khoản được thu tiếp: trạng thái khớp tiền đã thu", async () => {
      const b = await base();
      const paid = await b.payCash(b.fees[0].id, 140000);
      const waiting = await createPaymentBatch(
        { tuitionFeeIds: [b.fees[0].id], paymentMethod: "BANK_TRANSFER", bankAccountId: b.bank.id },
        actorId,
      );
      // Thu 250.000 còn lại nhưng chưa commit khi thao tác hủy bắt đầu.
      const collecting = prisma.$transaction(
        async (tx) => {
          await tx.paymentBatch.update({
            where: { id: waiting.id },
            data: { paymentMethod: "CASH", bankAccountId: null },
          });
          await completePaymentBatch(tx, waiting.id, actorId, {
            paymentDate: new Date("2099-06-15"),
          });
          await new Promise((resolve) => setTimeout(resolve, 800));
        },
        { timeout: 20000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
      await Promise.all([collecting, cancel(paid.receiptId)]);
      assert.deepEqual(await feeStatuses([b.fees[0]]), ["PARTIAL"]);
    }],
  ];

  let failed = 0;
  try {
    for (const [name, run] of cases) {
      try {
        await run();
      } catch (error) {
        failed += 1;
        console.error(`FAIL: ${name}\n  ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } finally {
    await cleanup();
  }
  assert.equal(failed, 0, `${failed}/${cases.length} trường hợp lỗi`);
  console.log(`OK: receipt-cancel-reissue (${cases.length} trường hợp)`);
}

async function cleanup() {
  const students = { in: created.students };
  const idsOf = (rows: Array<{ id: string }>) => rows.map((row) => row.id);
  const select = { id: true };
  const batches = idsOf(await prisma.paymentBatch.findMany({ where: { studentId: students }, select }));
  const fees = idsOf(await prisma.tuitionFee.findMany({ where: { studentId: students }, select }));
  const payments = idsOf(await prisma.tuitionPayment.findMany({ where: { studentId: students }, select }));
  const receipts = idsOf(await prisma.tuitionReceipt.findMany({ where: { paymentId: { in: payments } }, select }));
  const batchReceipts = idsOf(
    await prisma.paymentBatchReceipt.findMany({ where: { paymentBatchId: { in: batches } }, select }),
  );
  await prisma.bankStatementImportSession.deleteMany({ where: { bankAccountId: { in: created.banks } } });
  await prisma.tuitionAuditLog.deleteMany({
    where: { entityId: { in: [...batches, ...fees, ...payments, ...receipts, ...batchReceipts] } },
  });
  await prisma.tuitionReceipt.deleteMany({ where: { id: { in: receipts } } });
  await prisma.paymentBatchReceipt.deleteMany({ where: { id: { in: batchReceipts } } });
  await prisma.tuitionPayment.deleteMany({ where: { id: { in: payments } } });
  await prisma.paymentAllocation.deleteMany({ where: { paymentBatchId: { in: batches } } });
  await prisma.paymentBatch.deleteMany({ where: { id: { in: batches } } });
  await prisma.tuitionFee.deleteMany({ where: { id: { in: fees } } });
  await prisma.classStudent.deleteMany({ where: { studentId: students } });
  await prisma.class.deleteMany({ where: { id: { in: created.classes } } });
  await prisma.student.deleteMany({ where: { id: students } });
  await prisma.bankAccount.deleteMany({ where: { id: { in: created.banks } } });
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
