import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { ConflictError } from "../src/lib/errors";
import {
  convertPaymentBatchToCash,
  createPaymentBatch,
  restructurePendingBatches,
} from "../src/modules/finance/payments/services/payment-batch.service";

// Kiểm tra: tách các khoản đã chọn khỏi đợt thu PENDING.
// Tạo dữ liệu tạm năm 2099 và xóa khi xong. Chỉ chạy trên DB localhost, không bao giờ trên DB thật.
const suffix = Date.now().toString(36).toUpperCase();
const created = { students: [] as string[], classes: [] as string[], banks: [] as string[] };
let seq = 0;
let splitSeq = 0;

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

  // Một học viên, bốn khoản 390.000 (tháng 6–9/2099) trong một đợt PENDING.
  async function scenario(firstAmount?: number) {
    const n = ++seq;
    const bank = await prisma.bankAccount.create({
      data: {
        bankCode: "TST",
        bankName: "Test bank",
        accountNo: `TSTS${suffix}${n}`,
        accountName: "TEST",
        createdBy: actorId,
        updatedBy: actorId,
      },
    });
    created.banks.push(bank.id);
    const student = await prisma.student.create({
      data: { code: `TSTS-${suffix}-${n}`, fullName: `Test split ${n}` },
    });
    created.students.push(student.id);
    const cls = await prisma.class.create({
      data: { code: `TSTSC-${suffix}-${n}`, name: `Test split ${n}`, status: "ACTIVE" },
    });
    created.classes.push(cls.id);
    const enrollment = await prisma.classStudent.create({
      data: { classId: cls.id, studentId: student.id, status: "ACTIVE" },
    });
    const makeFee = (month: number) =>
      prisma.tuitionFee.create({
        data: {
          feeNo: `TSTS-${suffix}-${n}-${month}`,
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
    const f1 = await makeFee(6);
    const f2 = await makeFee(7);
    const f3 = await makeFee(8);
    const f4 = await makeFee(9);
    const source = await createPaymentBatch(
      {
        tuitionFeeIds: [f1.id, f2.id, f3.id, f4.id],
        ...(firstAmount ? { amounts: { [f1.id]: String(firstAmount) } } : {}),
        paymentMethod: "BANK_TRANSFER",
        bankAccountId: bank.id,
        idempotencyKey: `tsts-${suffix}-${n}`,
      },
      actorId,
    );
    const split = (selectedFeeIds?: string[]) =>
      restructurePendingBatches(
        {
          operation: "SPLIT",
          sourceBatchId: source.id,
          selectedFeeIds,
          reason: "test",
          idempotencyKey: `tsts-split-${suffix}-${++splitSeq}`,
        },
        actorId,
      );
    const pending = () =>
      prisma.paymentBatch.findMany({
        where: { studentId: student.id, status: "PENDING" },
        include: { allocations: true },
      });
    const assertRejectedUnchanged = async (selected: string[], message: RegExp) => {
      await assert.rejects(
        split(selected),
        (error: unknown) => error instanceof ConflictError && message.test(error.message),
      );
      const batches = await pending();
      assert.deepEqual(batches.map((batch) => batch.id), [source.id]);
      assert.equal(batches[0]?.allocations.length, 4);
    };
    return { bank, student, f1, f2, f3, f4, source, split, pending, assertRejectedUnchanged };
  }

  const amounts = (batches: Array<{ totalAmount: unknown }>) =>
    batches.map((batch) => Number(batch.totalAmount));
  const batchOf = (id: string | undefined) =>
    prisma.paymentBatch.findUniqueOrThrow({ where: { id }, include: { allocations: true } });
  const feeIdsOf = async (id: string | undefined) =>
    (await batchOf(id)).allocations.map((allocation) => allocation.tuitionFeeId).sort();
  const feeStatuses = (fees: Array<{ id: string }>) =>
    Promise.all(
      fees.map(async ({ id }) => (await prisma.tuitionFee.findUniqueOrThrow({ where: { id } })).status),
    );

  const cases: Array<[name: string, run: () => Promise<void>]> = [
    ["chọn 2/4 khoản rồi thu tiền mặt đợt đã chọn", async () => {
      const s = await scenario();
      const { batches } = await s.split([s.f1.id, s.f3.id, s.f1.id]);
      assert.deepEqual(amounts(batches), [780000, 780000]);
      const [selected, rest] = batches;
      assert.deepEqual(await feeIdsOf(selected?.id), [s.f1.id, s.f3.id].sort());
      assert.deepEqual(await feeIdsOf(rest?.id), [s.f2.id, s.f4.id].sort());
      assert.equal((await batchOf(s.source.id)).status, "CANCELLED");
      for (const { id } of batches) {
        const batch = await batchOf(id);
        assert.deepEqual(
          [batch.status, batch.paymentMethod, batch.bankAccountId],
          ["PENDING", "BANK_TRANSFER", s.bank.id],
        );
      }

      assert.ok(selected && rest);
      await convertPaymentBatchToCash(selected.id, actorId, "2099-06-15", undefined);
      assert.equal(
        await prisma.paymentBatchReceipt.count({ where: { paymentBatchId: selected.id } }),
        1,
      );
      assert.deepEqual(await feeStatuses([s.f1, s.f3]), ["PAID", "PAID"]);
      assert.deepEqual(await feeStatuses([s.f2, s.f4]), ["UNPAID", "UNPAID"]);
      assert.equal((await batchOf(rest.id)).status, "PENDING");
    }],
    ["không chọn khoản: mỗi khoản một đợt như cũ", async () => {
      const s = await scenario();
      assert.deepEqual(amounts((await s.split()).batches), [390000, 390000, 390000, 390000]);
    }],
    ["khoản thu một phần giữ nguyên số tiền", async () => {
      const s = await scenario(200000);
      assert.deepEqual(amounts((await s.split([s.f1.id])).batches), [200000, 1170000]);
    }],
    ["từ chối khi chọn hết các khoản", async () => {
      const s = await scenario();
      await s.assertRejectedUnchanged([s.f1.id, s.f2.id, s.f3.id, s.f4.id], /ít nhất một khoản/);
    }],
    ["từ chối khoản không thuộc đợt", async () => {
      const s = await scenario();
      const other = await scenario();
      await s.assertRejectedUnchanged([s.f1.id, other.f1.id], /không thuộc đợt/);
    }],
    ["tài khoản ngừng hoạt động: hoàn lại toàn bộ", async () => {
      const s = await scenario();
      await prisma.bankAccount.update({ where: { id: s.bank.id }, data: { isActive: false } });
      await s.assertRejectedUnchanged([s.f1.id], /không hoạt động/);
    }],
    ["từ chối đợt đã ghép sao kê", async () => {
      const s = await scenario();
      const session = await prisma.bankStatementImportSession.create({
        data: {
          bankAccountId: s.bank.id,
          fileName: "t.xlsx",
          bankFormat: "TEST",
          totalRows: 1,
          validRows: 1,
          invalidRows: 0,
          duplicatedRows: 0,
          matchedRows: 0,
          unmatchedRows: 1,
          ignoredRows: 0,
          performedBy: actorId,
        },
      });
      const row = await prisma.bankStatementImportRow.create({
        data: {
          sessionId: session.id,
          rowNo: 1,
          transactionHash: `tsts-${suffix}`,
          transactionDate: new Date("2099-06-01T00:00:00Z"),
          description: "t",
        },
      });
      await prisma.bankStatementImportRowPaymentBatch.create({
        data: { rowId: row.id, paymentBatchId: s.source.id },
      });
      await s.assertRejectedUnchanged([s.f1.id], /đang được ghép với sao kê/);
    }],
    ["hai lần tách đồng thời: chỉ một lần thành công", async () => {
      const s = await scenario();
      const settled = await Promise.allSettled([s.split([s.f1.id]), s.split([s.f2.id])]);
      assert.equal(settled.filter((result) => result.status === "fulfilled").length, 1);
      const batches = await s.pending();
      assert.equal(batches.length, 2);
      assert.equal(batches.flatMap((batch) => batch.allocations).length, 4);
    }],
    // Phát hành theo lớp khóa tài khoản ngân hàng rồi mới khóa học viên; tách phải cùng thứ tự.
    ["không deadlock với luồng khóa tài khoản trước học viên", async () => {
      const s = await scenario();
      const holder = prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT id FROM bank_accounts WHERE id = ${s.bank.id}::uuid FOR UPDATE`;
          await new Promise((resolve) => setTimeout(resolve, 600));
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${s.student.id}))`;
        },
        { timeout: 20000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 150));
      const settled = await Promise.allSettled([holder, s.split([s.f1.id])]);
      assert.deepEqual(
        settled.map((result) =>
          result.status === "rejected" ? String(result.reason).slice(0, 200) : "ok",
        ),
        ["ok", "ok"],
      );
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
  console.log(`OK: payment-batch-split (${cases.length} trường hợp)`);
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
