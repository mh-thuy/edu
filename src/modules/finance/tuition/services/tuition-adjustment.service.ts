import {
  PaymentBatchStatus,
  Prisma,
  TuitionPaymentStatus,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ConflictError, NotFoundError } from "@/lib/errors";
import type { AuditContext } from "@/lib/audit";
import {
  cancelPendingBatchInTransaction,
  createPaymentBatch,
  lockPaymentBatchRows,
  lockStudentRows,
} from "@/modules/finance/payments/services/payment-batch.service";
import type { TuitionAdjustChange } from "@/modules/finance/tuition/schemas/tuition.schema";
import { TuitionService } from "@/modules/finance/tuition/services/tuition.service";
import {
  getTuitionFeeAdjustBlock,
  isNoopAdjustment,
  planReissuedBatch,
} from "@/modules/finance/tuition/utils/tuition-adjustment";

export type AdjustTuitionFeeResult = {
  fee: {
    id: string;
    feeNo: string;
    status: string;
    finalAmount: string;
    version: number;
  };
  cancelledBatchNo: string | null;
  newBatch: { id: string; batchNo: string; totalAmount: string } | null;
};

export type AdjustTuitionFeeInput = {
  change: TuitionAdjustChange;
  reason: string;
  reissueBatch: boolean;
  /** Bỏ trống thì dùng version hiện tại (dùng cho điều chỉnh hàng loạt). */
  version?: number;
};

function applyChange(
  feeId: string,
  input: AdjustTuitionFeeInput,
  version: number,
  actorId: string,
  auditContext: AuditContext | undefined,
  tx: Prisma.TransactionClient,
) {
  const { change, reason } = input;
  return change.action === "EXEMPT"
    ? TuitionService.updateStatus(
        feeId,
        { status: "EXEMPTED", reason, version },
        actorId,
        auditContext,
        tx,
      )
    : TuitionService.updateFee(
        feeId,
        {
          discountAmount: change.discountAmount,
          additionalAmount: change.additionalAmount,
          dueDate: change.dueDate,
          note: change.note,
          version,
          reason,
        },
        actorId,
        auditContext,
        tx,
      );
}

function toFeeResult(fee: {
  id: string;
  feeNo: string;
  status: string;
  finalAmount: Prisma.Decimal;
  version: number;
}) {
  return {
    id: fee.id,
    feeNo: fee.feeNo,
    status: fee.status,
    finalAmount: fee.finalAmount.toString(),
    version: fee.version,
  };
}

// Sửa/miễn một khoản học phí. Nếu khoản đang nằm trong đợt thu BANK_TRANSFER PENDING thì
// hủy đợt đó, sửa khoản rồi (tùy chọn) phát hành lại đợt mới, tất cả trong một transaction.
export async function adjustTuitionFee(
  feeId: string,
  input: AdjustTuitionFeeInput,
  actorId: string,
  auditContext?: AuditContext,
  transaction?: Prisma.TransactionClient,
): Promise<AdjustTuitionFeeResult> {
  const execute = async (
    tx: Prisma.TransactionClient,
  ): Promise<AdjustTuitionFeeResult> => {
    const fee = await tx.tuitionFee.findUnique({
      where: { id: feeId },
      select: {
        id: true,
        studentId: true,
        classId: true,
        version: true,
        status: true,
        finalAmount: true,
        discountAmount: true,
        additionalAmount: true,
        dueDate: true,
        note: true,
      },
    });
    if (!fee) throw new NotFoundError("Không tìm thấy khoản học phí");
    // Không đổi gì thì không hủy đợt/QR đã gửi phụ huynh một cách vô ích.
    if (
      isNoopAdjustment(input.change, {
        discountAmount: fee.discountAmount.toString(),
        additionalAmount: fee.additionalAmount.toString(),
        dueDate: fee.dueDate?.toISOString().slice(0, 10) ?? null,
        note: fee.note,
      })
    )
      throw new ConflictError("Không có thay đổi nào so với học phí hiện tại");
    // Thứ tự khóa: lớp → tài khoản ngân hàng → học viên → đợt thu → khoản.
    // Tài khoản ngân hàng phải trước học viên, giống createClassNoticeBatches; ngược lại sẽ deadlock (40P01).
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`class:${fee.classId}`}))`,
    );
    const pendingAllocations = await tx.paymentAllocation.findMany({
      where: {
        tuitionFeeId: feeId,
        paymentBatch: { status: PaymentBatchStatus.PENDING },
      },
      select: {
        paymentBatchId: true,
        paymentBatch: { select: { bankAccountId: true } },
      },
    });
    const bankAccountId = pendingAllocations[0]?.paymentBatch.bankAccountId;
    if (bankAccountId)
      await tx.$executeRaw(
        Prisma.sql`SELECT id FROM bank_accounts WHERE id = ${bankAccountId}::uuid FOR UPDATE`,
      );
    await lockStudentRows(tx, [fee.studentId]);
    const version = input.version ?? fee.version;

    const [pendingAllocation] = pendingAllocations;
    if (!pendingAllocation) {
      const updated = await applyChange(feeId, input, version, actorId, auditContext, tx);
      return { fee: toFeeResult(updated), cancelledBatchNo: null, newBatch: null };
    }
    if (pendingAllocations.length > 1)
      throw new ConflictError("Khoản học phí nằm trong nhiều đợt thanh toán đang chờ");

    const batchId = pendingAllocation.paymentBatchId;
    await lockPaymentBatchRows(tx, [batchId]);
    const batch = await tx.paymentBatch.findUniqueOrThrow({
      where: { id: batchId },
      include: {
        allocations: true,
        statementRowLinks: { select: { isConfirmed: true } },
      },
    });
    if (batch.status !== PaymentBatchStatus.PENDING)
      throw new ConflictError("Đợt thanh toán đã thay đổi, vui lòng tải lại");
    if (batch.paymentMethod !== "BANK_TRANSFER")
      throw new ConflictError("Chỉ điều chỉnh được khoản trong đợt chuyển khoản");
    if (batch.statementRowLinks.length)
      throw new ConflictError(
        `Đợt ${batch.batchNo} đang được ghép với sao kê; hãy hoàn tất đối soát trước khi điều chỉnh`,
      );
    const paymentCount = await tx.tuitionPayment.count({
      where: { tuitionFeeId: feeId, paymentStatus: TuitionPaymentStatus.SUCCESS },
    });
    const block = getTuitionFeeAdjustBlock({ status: fee.status, paymentCount });
    if (block) throw new ConflictError(block);

    await cancelPendingBatchInTransaction(
      tx,
      batch.id,
      actorId,
      `Điều chỉnh học phí: ${input.reason}`,
      auditContext,
    );
    const updated = await applyChange(feeId, input, version, actorId, auditContext, tx);

    const plan = input.reissueBatch
      ? planReissuedBatch(
          batch.allocations.map((a) => ({
            tuitionFeeId: a.tuitionFeeId,
            amount: a.amount.toString(),
          })),
          {
            feeId,
            exempted: input.change.action === "EXEMPT",
            newAmount: updated.finalAmount.toString(),
            oldFinalAmount: fee.finalAmount.toString(),
          },
        )
      : null;
    const newBatch = plan
      ? await createPaymentBatch(
          {
            tuitionFeeIds: plan.tuitionFeeIds,
            amounts: plan.amounts,
            paymentMethod: "BANK_TRANSFER",
            bankAccountId: batch.bankAccountId ?? undefined,
            idempotencyKey: `adjust-${batch.id}`,
          },
          actorId,
          tx,
          auditContext,
        )
      : null;
    return {
      fee: toFeeResult(updated),
      cancelledBatchNo: batch.batchNo,
      newBatch: newBatch
        ? {
            id: newBatch.id,
            batchNo: newBatch.batchNo,
            totalAmount: newBatch.totalAmount.toString(),
          }
        : null,
    };
  };
  return transaction
    ? execute(transaction)
    : prisma.$transaction(execute, { timeout: 60_000 });
}

export type AdjustClassTuitionFeesResult = {
  succeeded: Array<AdjustTuitionFeeResult & { studentName: string }>;
  failed: Array<{
    feeId: string;
    feeNo: string | null;
    studentName: string | null;
    reason: string;
  }>;
};

// Điều chỉnh nhiều khoản của một lớp. Mỗi khoản một transaction riêng: khoản lỗi được báo lại, khoản khác vẫn thành công.
// shortcut: xử lý tuần tự, hai khoản cùng một đợt sẽ hủy và phát hành lại đợt hai lần (đợt trung gian CANCELLED có audit); gom theo học viên khi cần.
export async function adjustClassTuitionFees(
  classId: string,
  input: Omit<AdjustTuitionFeeInput, "version"> & { feeIds: string[] },
  actorId: string,
  auditContext?: AuditContext,
): Promise<AdjustClassTuitionFeesResult> {
  const feeIds = [...new Set(input.feeIds)];
  const fees = await prisma.tuitionFee.findMany({
    where: { id: { in: feeIds } },
    select: {
      id: true,
      feeNo: true,
      classId: true,
      student: { select: { fullName: true } },
    },
  });
  const byId = new Map(fees.map((fee) => [fee.id, fee]));
  const result: AdjustClassTuitionFeesResult = { succeeded: [], failed: [] };
  for (const feeId of feeIds) {
    const fee = byId.get(feeId);
    const info = {
      feeId,
      feeNo: fee?.feeNo ?? null,
      studentName: fee?.student.fullName ?? null,
    };
    if (!fee) {
      result.failed.push({ ...info, reason: "Không tìm thấy khoản học phí" });
      continue;
    }
    if (fee.classId !== classId) {
      result.failed.push({ ...info, reason: "Khoản học phí không thuộc lớp này" });
      continue;
    }
    try {
      const adjusted = await adjustTuitionFee(
        feeId,
        { change: input.change, reason: input.reason, reissueBatch: input.reissueBatch },
        actorId,
        auditContext,
      );
      result.succeeded.push({ ...adjusted, studentName: fee.student.fullName });
    } catch (error) {
      if (error instanceof ConflictError || error instanceof NotFoundError) {
        result.failed.push({ ...info, reason: error.message });
      } else {
        throw error;
      }
    }
  }
  return result;
}
