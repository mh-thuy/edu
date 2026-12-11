import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { ConflictError } from "../src/lib/errors";
import { createPaymentBatch } from "../src/modules/finance/payments/services/payment-batch.service";
import {
  adjustClassTuitionFees,
  adjustTuitionFee,
} from "../src/modules/finance/tuition/services/tuition-adjustment.service";

// Kiểm tra: điều chỉnh khoản học phí nằm trong đợt thu PENDING (hủy đợt, sửa/miễn, phát hành lại).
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

  const bank = await prisma.bankAccount.create({
    data: {
      bankCode: "TST",
      bankName: "Test bank",
      accountNo: `TST${suffix}`,
      accountName: "TEST",
      createdBy: actorId,
      updatedBy: actorId,
    },
  });
  created.banks.push(bank.id);

  // Một học viên, hai khoản 400.000 (tháng 6, 7/2099) cùng nằm trong một đợt PENDING.
  async function scenario(partialA?: number) {
    const n = ++seq;
    const student = await prisma.student.create({
      data: { code: `TST-${suffix}-${n}`, fullName: `Test adjust ${n}` },
    });
    const cls = await prisma.class.create({
      data: { code: `TSTC-${suffix}-${n}`, name: `Test adjust ${n}`, status: "ACTIVE" },
    });
    created.students.push(student.id);
    created.classes.push(cls.id);
    const enrollment = await prisma.classStudent.create({
      data: { classId: cls.id, studentId: student.id, status: "ACTIVE" },
    });
    const makeFee = (month: number) =>
      prisma.tuitionFee.create({
        data: {
          feeNo: `TSTF-${suffix}-${n}-${month}`,
          studentId: student.id,
          enrollmentId: enrollment.id,
          classId: cls.id,
          billingYear: 2099,
          billingMonth: month,
          billingType: "MONTHLY",
          originalAmount: 400000,
          finalAmount: 400000,
          status: "UNPAID",
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
    const feeA = await makeFee(6);
    const feeB = await makeFee(7);
    const batch = await createPaymentBatch(
      {
        tuitionFeeIds: [feeA.id, feeB.id],
        ...(partialA ? { amounts: { [feeA.id]: String(partialA) } } : {}),
        paymentMethod: "BANK_TRANSFER",
        bankAccountId: bank.id,
        idempotencyKey: `tst-${suffix}-${n}`,
      },
      actorId,
    );
    return { student, cls, feeA, feeB, batch };
  }

  const pendingBatches = (studentId: string) =>
    prisma.paymentBatch.findMany({
      where: { studentId, status: "PENDING" },
      include: { allocations: true },
    });
  const statusOf = async (batchId: string) =>
    (await prisma.paymentBatch.findUniqueOrThrow({ where: { id: batchId } })).status;

  try {
    // 1. Giảm khoản A 100.000 + phát hành lại: đợt cũ CANCELLED, đợt mới có A (300.000) và B (400.000)
    {
      const s = await scenario();
      const result = await adjustTuitionFee(
        s.feeA.id,
        {
          change: { action: "UPDATE_AMOUNT", discountAmount: 100000 },
          reason: "test",
          reissueBatch: true,
          version: s.feeA.version,
        },
        actorId,
      );
      assert.equal(result.cancelledBatchNo, s.batch.batchNo);
      assert.ok(result.newBatch);
      assert.equal(await statusOf(s.batch.id), "CANCELLED");
      const pending = await pendingBatches(s.student.id);
      assert.equal(pending.length, 1);
      assert.equal(pending[0].id, result.newBatch.id);
      assert.equal(Number(pending[0].totalAmount), 700000);
      assert.deepEqual(
        pending[0].allocations.map((a) => a.tuitionFeeId).sort(),
        [s.feeA.id, s.feeB.id].sort(),
      );
      assert.equal(result.fee.finalAmount, "300000");
      assert.equal(result.fee.version, s.feeA.version + 1);
    }

    // 2. Miễn khoản A: đợt mới chỉ còn B; rồi miễn nốt B (khoản duy nhất) thì không có đợt mới
    {
      const s = await scenario();
      const first = await adjustTuitionFee(
        s.feeA.id,
        { change: { action: "EXEMPT" }, reason: "test", reissueBatch: true, version: s.feeA.version },
        actorId,
      );
      assert.ok(first.newBatch);
      assert.equal(Number(first.newBatch.totalAmount), 400000);
      const pending = await pendingBatches(s.student.id);
      assert.deepEqual(pending[0].allocations.map((a) => a.tuitionFeeId), [s.feeB.id]);
      const exemptedA = await prisma.tuitionFee.findUniqueOrThrow({ where: { id: s.feeA.id } });
      assert.equal(exemptedA.status, "EXEMPTED");
      const second = await adjustTuitionFee(
        s.feeB.id,
        { change: { action: "EXEMPT" }, reason: "test", reissueBatch: true },
        actorId,
      );
      assert.equal(second.newBatch, null);
      assert.equal((await pendingBatches(s.student.id)).length, 0);
    }

    // 3. Không phát hành lại: đợt cũ CANCELLED, không có đợt PENDING mới
    {
      const s = await scenario();
      const result = await adjustTuitionFee(
        s.feeA.id,
        {
          change: { action: "UPDATE_AMOUNT", additionalAmount: 50000 },
          reason: "test",
          reissueBatch: false,
          version: s.feeA.version,
        },
        actorId,
      );
      assert.equal(result.newBatch, null);
      assert.equal(await statusOf(s.batch.id), "CANCELLED");
      assert.equal((await pendingBatches(s.student.id)).length, 0);
    }

    // 4. Đợt đã ghép sao kê: bị chặn, mọi thứ giữ nguyên
    {
      const s = await scenario();
      const session = await prisma.bankStatementImportSession.create({
        data: {
          bankAccountId: bank.id,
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
          transactionHash: `tst-${suffix}`,
          transactionDate: new Date("2099-06-01T00:00:00Z"),
          description: "t",
        },
      });
      await prisma.bankStatementImportRowPaymentBatch.create({
        data: { rowId: row.id, paymentBatchId: s.batch.id },
      });
      await assert.rejects(
        adjustTuitionFee(
          s.feeA.id,
          { change: { action: "EXEMPT" }, reason: "test", reissueBatch: true, version: s.feeA.version },
          actorId,
        ),
        (error: unknown) =>
          error instanceof ConflictError && /đang được ghép với sao kê/.test(error.message),
      );
      assert.equal(await statusOf(s.batch.id), "PENDING");
      const unchanged = await prisma.tuitionFee.findUniqueOrThrow({ where: { id: s.feeA.id } });
      assert.equal(unchanged.status, "UNPAID");
      assert.equal(unchanged.version, s.feeA.version);
    }

    // 5. Khoản đã có payment SUCCESS: bị chặn, đợt vẫn PENDING
    {
      const s = await scenario();
      await prisma.tuitionPayment.create({
        data: {
          paymentNo: `TSTP-${suffix}`,
          tuitionFeeId: s.feeA.id,
          studentId: s.student.id,
          amount: 100000,
          paymentMethod: "CASH",
          paymentStatus: "SUCCESS",
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
      await assert.rejects(
        adjustTuitionFee(
          s.feeA.id,
          { change: { action: "EXEMPT" }, reason: "test", reissueBatch: true, version: s.feeA.version },
          actorId,
        ),
        (error: unknown) => error instanceof ConflictError,
      );
      assert.equal(await statusOf(s.batch.id), "PENDING");
    }

    // 6. Tài khoản nhận tiền đã tắt: phát hành lại lỗi → rollback, đợt cũ vẫn PENDING, khoản chưa đổi
    {
      const s = await scenario();
      await prisma.bankAccount.update({ where: { id: bank.id }, data: { isActive: false } });
      try {
        await assert.rejects(
          adjustTuitionFee(
            s.feeA.id,
            {
              change: { action: "UPDATE_AMOUNT", discountAmount: 1000 },
              reason: "test",
              reissueBatch: true,
              version: s.feeA.version,
            },
            actorId,
          ),
        );
      } finally {
        await prisma.bankAccount.update({ where: { id: bank.id }, data: { isActive: true } });
      }
      assert.equal(await statusOf(s.batch.id), "PENDING");
      const unchanged = await prisma.tuitionFee.findUniqueOrThrow({ where: { id: s.feeA.id } });
      assert.equal(Number(unchanged.finalAmount), 400000);
    }

    // 7. Khoản không nằm trong đợt PENDING: chạy như sửa thường, không tạo đợt
    {
      const s = await scenario();
      await adjustTuitionFee(
        s.feeA.id,
        { change: { action: "EXEMPT" }, reason: "test", reissueBatch: true, version: s.feeA.version },
        actorId,
      ); // A ra khỏi đợt; đợt mới chỉ còn B
      const plain = await adjustTuitionFee(
        s.feeA.id,
        { change: { action: "UPDATE_AMOUNT", note: "x" }, reason: "test", reissueBatch: true },
        actorId,
      ).catch((error: unknown) => error);
      // A đã EXEMPTED nên không sửa được; kiểm tra bằng khoản chưa vào đợt nào
      assert.ok(plain instanceof ConflictError);
      const loose = await prisma.tuitionFee.create({
        data: {
          feeNo: `TSTF-${suffix}-loose`,
          studentId: s.student.id,
          enrollmentId: s.feeA.enrollmentId,
          classId: s.cls.id,
          billingYear: 2099,
          billingMonth: 8,
          billingType: "MONTHLY",
          originalAmount: 400000,
          finalAmount: 400000,
          status: "UNPAID",
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
      const result = await adjustTuitionFee(
        loose.id,
        { change: { action: "UPDATE_AMOUNT", discountAmount: 1000 }, reason: "test", reissueBatch: true, version: loose.version },
        actorId,
      );
      assert.equal(result.cancelledBatchNo, null);
      assert.equal(result.newBatch, null);
      assert.equal(result.fee.finalAmount, "399000");
    }

    // 8. Sai version: VERSION_CONFLICT, đợt vẫn PENDING
    {
      const s = await scenario();
      await assert.rejects(
        adjustTuitionFee(
          s.feeA.id,
          { change: { action: "EXEMPT" }, reason: "test", reissueBatch: true, version: s.feeA.version + 5 },
          actorId,
        ),
        (error: unknown) =>
          error instanceof ConflictError && error.code === "VERSION_CONFLICT",
      );
      assert.equal(await statusOf(s.batch.id), "PENDING");
    }

    // 9. Hàng loạt: học viên 1 (A, B cùng đợt) thành công; học viên 2 bị chặn vì đợt đã ghép sao kê;
    //    khoản của lớp khác bị từ chối; lỗi một khoản không rollback các khoản khác
    {
      const s = await scenario();
      const other = await scenario();
      const student2 = await prisma.student.create({
        data: { code: `TST-${suffix}-s2`, fullName: "Test adjust s2" },
      });
      created.students.push(student2.id);
      const enrollment2 = await prisma.classStudent.create({
        data: { classId: s.cls.id, studentId: student2.id, status: "ACTIVE" },
      });
      const feeC = await prisma.tuitionFee.create({
        data: {
          feeNo: `TSTF-${suffix}-c`,
          studentId: student2.id,
          enrollmentId: enrollment2.id,
          classId: s.cls.id,
          billingYear: 2099,
          billingMonth: 6,
          billingType: "MONTHLY",
          originalAmount: 400000,
          finalAmount: 400000,
          status: "UNPAID",
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
      const batchC = await createPaymentBatch(
        {
          tuitionFeeIds: [feeC.id],
          paymentMethod: "BANK_TRANSFER",
          bankAccountId: bank.id,
          idempotencyKey: `tst-${suffix}-c`,
        },
        actorId,
      );
      const session = await prisma.bankStatementImportSession.create({
        data: {
          bankAccountId: bank.id,
          fileName: "t2.xlsx",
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
          transactionHash: `tst-${suffix}-c`,
          transactionDate: new Date("2099-06-01T00:00:00Z"),
          description: "t",
        },
      });
      await prisma.bankStatementImportRowPaymentBatch.create({
        data: { rowId: row.id, paymentBatchId: batchC.id },
      });

      const result = await adjustClassTuitionFees(
        s.cls.id,
        {
          feeIds: [s.feeA.id, s.feeB.id, feeC.id, other.feeA.id],
          change: { action: "UPDATE_AMOUNT", discountAmount: 100000 },
          reason: "test",
          reissueBatch: true,
        },
        actorId,
      );
      assert.deepEqual(
        result.succeeded.map((r) => r.fee.id).sort(),
        [s.feeA.id, s.feeB.id].sort(),
      );
      assert.deepEqual(
        result.failed.map((f) => f.feeId).sort(),
        [feeC.id, other.feeA.id].sort(),
      );
      assert.match(
        result.failed.find((f) => f.feeId === feeC.id)?.reason ?? "",
        /đang được ghép với sao kê/,
      );
      assert.match(
        result.failed.find((f) => f.feeId === other.feeA.id)?.reason ?? "",
        /không thuộc lớp này/,
      );
      // Học viên 1: đợt PENDING cuối cùng chứa A và B, tổng (400k-100k) x 2
      const pending = await pendingBatches(s.student.id);
      assert.equal(pending.length, 1);
      assert.equal(Number(pending[0].totalAmount), 600000);
      assert.deepEqual(
        pending[0].allocations.map((a) => a.tuitionFeeId).sort(),
        [s.feeA.id, s.feeB.id].sort(),
      );
      // Học viên 2 và lớp khác không đổi
      assert.equal(await statusOf(batchC.id), "PENDING");
      assert.equal(await statusOf(other.batch.id), "PENDING");
    }

    // 10. Hàng loạt EXEMPT cả A và B của cùng học viên: không còn đợt PENDING nào
    {
      const s = await scenario();
      const result = await adjustClassTuitionFees(
        s.cls.id,
        { feeIds: [s.feeA.id, s.feeB.id], change: { action: "EXEMPT" }, reason: "test", reissueBatch: true },
        actorId,
      );
      assert.equal(result.succeeded.length, 2);
      assert.equal(result.failed.length, 0);
      assert.equal((await pendingBatches(s.student.id)).length, 0);
    }

    // 11. Review I2: khoản thu một phần (200k/400k) giữ 200k khi thêm phụ phí, không bị đẩy lên toàn bộ
    {
      const s = await scenario(200000);
      const result = await adjustTuitionFee(
        s.feeA.id,
        {
          change: { action: "UPDATE_AMOUNT", additionalAmount: 50000 },
          reason: "test",
          reissueBatch: true,
          version: s.feeA.version,
        },
        actorId,
      );
      assert.equal(Number(result.newBatch?.totalAmount), 600000);
    }

    // 12. Review I3: gửi đúng giá trị hiện tại thì bị từ chối, đợt cũ vẫn PENDING
    {
      const s = await scenario();
      await assert.rejects(
        adjustTuitionFee(
          s.feeA.id,
          {
            change: { action: "UPDATE_AMOUNT", discountAmount: 0, additionalAmount: 0 },
            reason: "test",
            reissueBatch: true,
            version: s.feeA.version,
          },
          actorId,
        ),
        (error: unknown) =>
          error instanceof ConflictError && /Không có thay đổi/.test(error.message),
      );
      assert.equal(await statusOf(s.batch.id), "PENDING");
      const unchanged = await prisma.tuitionFee.findUniqueOrThrow({ where: { id: s.feeA.id } });
      assert.equal(unchanged.version, s.feeA.version);
    }

    // 13. Review I1: luồng tạo thông báo theo lớp khóa tài khoản ngân hàng rồi mới khóa học viên;
    //     điều chỉnh phải khóa cùng thứ tự, nếu không sẽ deadlock (40P01)
    {
      const s = await scenario();
      const holder = prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT id FROM bank_accounts WHERE id = ${bank.id}::uuid FOR UPDATE`;
          await new Promise((resolve) => setTimeout(resolve, 600));
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${s.student.id}))`;
        },
        { timeout: 20000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 150));
      const adjust = adjustTuitionFee(
        s.feeA.id,
        {
          change: { action: "UPDATE_AMOUNT", discountAmount: 5000 },
          reason: "test",
          reissueBatch: true,
          version: s.feeA.version,
        },
        actorId,
      );
      const settled = await Promise.allSettled([holder, adjust]);
      assert.deepEqual(
        settled.map((r) => r.status),
        ["fulfilled", "fulfilled"],
        `deadlock: ${JSON.stringify(settled.map((r) => r.status === "rejected" ? String(r.reason).slice(0, 120) : "ok"))}`,
      );
    }

    console.log("OK: tuition-adjustment-service");
  } finally {
    await cleanup();
  }
}

async function cleanup() {
  const batches = await prisma.paymentBatch.findMany({
    where: { studentId: { in: created.students } },
    select: { id: true },
  });
  const fees = await prisma.tuitionFee.findMany({
    where: { studentId: { in: created.students } },
    select: { id: true },
  });
  const ids = [...batches.map((b) => b.id), ...fees.map((f) => f.id)];
  await prisma.bankStatementImportSession.deleteMany({ where: { bankAccountId: { in: created.banks } } });
  await prisma.tuitionAuditLog.deleteMany({ where: { entityId: { in: ids } } });
  await prisma.tuitionPayment.deleteMany({ where: { studentId: { in: created.students } } });
  await prisma.paymentAllocation.deleteMany({ where: { paymentBatchId: { in: batches.map((b) => b.id) } } });
  await prisma.paymentBatch.deleteMany({ where: { studentId: { in: created.students } } });
  await prisma.tuitionFeeItem.deleteMany({ where: { tuitionFeeId: { in: fees.map((f) => f.id) } } });
  await prisma.tuitionFee.deleteMany({ where: { studentId: { in: created.students } } });
  await prisma.classStudent.deleteMany({ where: { studentId: { in: created.students } } });
  await prisma.class.deleteMany({ where: { id: { in: created.classes } } });
  await prisma.student.deleteMany({ where: { id: { in: created.students } } });
  await prisma.bankAccount.deleteMany({ where: { id: { in: created.banks } } });
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
