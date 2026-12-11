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
      select: { id: true, studentId: true, classId: true, version: true, status: true },
    });
    if (!fee) throw new NotFoundError("Không tìm thấy khoản học phí");
    // Thứ tự khóa: lớp → học viên → đợt thu → khoản (khớp createClassTuitionFees và restructurePendingBatches).
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`class:${fee.classId}`}))`,
    );
    await lockStudentRows(tx, [fee.studentId]);

    const pendingAllocations = await tx.paymentAllocation.findMany({
      where: {
        tuitionFeeId: feeId,
        paymentBatch: { status: PaymentBatchStatus.PENDING },
      },
      select: { paymentBatchId: true },
    });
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
