import { getTuitionFeeAdjustBlock } from "./tuition-adjustment";

// Quy tắc sửa số tiền học phí, dùng chung cho server (updateFee) và màn hình lớp.
// Trả về lý do không cho sửa, hoặc null nếu được phép sửa.
export function getTuitionFeeAmountEditBlock(fee: {
  status: string;
  paymentCount: number;
  pendingBatchNo?: string | null;
}): string | null {
  const adjustBlock = getTuitionFeeAdjustBlock(fee);
  if (adjustBlock) return adjustBlock;
  if (fee.pendingBatchNo)
    return `Không thể sửa khoản học phí đang chờ thanh toán trong đợt ${fee.pendingBatchNo}`;
  return null;
}
