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
  adjusted: { feeId: string; exempted: boolean; newAmount?: string },
): { tuitionFeeIds: string[]; amounts: Record<string, string> } | null {
  const kept = allocations
    .filter((a) => !(adjusted.exempted && a.tuitionFeeId === adjusted.feeId))
    .map((a) => ({
      tuitionFeeId: a.tuitionFeeId,
      amount:
        a.tuitionFeeId === adjusted.feeId && adjusted.newAmount !== undefined
          ? adjusted.newAmount
          : a.amount,
    }));
  if (!kept.length) return null;
  return {
    tuitionFeeIds: kept.map((a) => a.tuitionFeeId),
    amounts: Object.fromEntries(kept.map((a) => [a.tuitionFeeId, a.amount])),
  };
}
