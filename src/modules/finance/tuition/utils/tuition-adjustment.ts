// Lý do không cho điều chỉnh khoản học phí (không tính đợt thu PENDING, vì điều chỉnh sẽ hủy đợt đó).
export function getTuitionFeeAdjustBlock(fee: {
  status: string;
  paymentCount: number;
}): string | null {
  if (fee.status !== "UNPAID" && fee.status !== "OVERDUE")
    return "Chỉ có thể sửa khoản học phí chưa thu hoặc quá hạn";
  if (fee.paymentCount > 0) return "Không thể sửa khoản học phí đã thanh toán";
  return null;
}

// Danh sách khoản + số tiền cho đợt thu mới sau khi điều chỉnh một khoản; null nếu không còn khoản nào.
export function planReissuedBatch(
  allocations: Array<{ tuitionFeeId: string; amount: string }>,
  adjusted: {
    feeId: string;
    exempted: boolean;
    newAmount?: string;
    /** Học phí trước khi sửa; allocation nhỏ hơn mức này là khoản thu một phần và được giữ (tối đa bằng học phí mới). */
    oldFinalAmount?: string;
  },
): { tuitionFeeIds: string[]; amounts: Record<string, string> } | null {
  const kept = allocations
    .filter((a) => !(adjusted.exempted && a.tuitionFeeId === adjusted.feeId))
    .map((a) => ({
      tuitionFeeId: a.tuitionFeeId,
      amount:
        a.tuitionFeeId === adjusted.feeId && adjusted.newAmount !== undefined
          ? reissuedAmount(a.amount, adjusted.newAmount, adjusted.oldFinalAmount)
          : a.amount,
    }));
  if (!kept.length) return null;
  return {
    tuitionFeeIds: kept.map((a) => a.tuitionFeeId),
    amounts: Object.fromEntries(kept.map((a) => [a.tuitionFeeId, a.amount])),
  };
}

function reissuedAmount(oldAllocation: string, newFinal: string, oldFinal?: string) {
  const isPartial = oldFinal !== undefined && Number(oldAllocation) < Number(oldFinal);
  return isPartial && Number(oldAllocation) < Number(newFinal) ? oldAllocation : newFinal;
}

// true nếu không có trường nào của yêu cầu khác với giá trị hiện tại của khoản học phí.
export function isNoopAdjustment(
  change:
    | { action: "EXEMPT" }
    | {
        action: "UPDATE_AMOUNT";
        discountAmount?: number;
        additionalAmount?: number;
        dueDate?: string | null;
        note?: string | null;
      },
  current: {
    discountAmount: string | number;
    additionalAmount: string | number;
    dueDate: string | null;
    note: string | null;
  },
): boolean {
  if (change.action === "EXEMPT") return false;
  return (
    (change.discountAmount === undefined ||
      Number(change.discountAmount) === Number(current.discountAmount)) &&
    (change.additionalAmount === undefined ||
      Number(change.additionalAmount) === Number(current.additionalAmount)) &&
    (change.dueDate === undefined || change.dueDate === current.dueDate) &&
    (change.note === undefined || (change.note ?? null) === (current.note ?? null))
  );
}
