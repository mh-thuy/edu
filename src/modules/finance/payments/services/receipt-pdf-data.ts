import type { Prisma } from "@prisma/client";
import type { toFeeSnapshot } from "./payment-document-snapshot";
import type { ReceiptPdfFee } from "./receipt-pdf-layout";

type FeeSnapshot = ReturnType<typeof toFeeSnapshot>;

const periodKey = (fee: { billingYear: number; billingMonth: number }) =>
  fee.billingYear * 100 + fee.billingMonth;

const unique = (values: string[]) => [...new Set(values)];

/** Tên lớp có dạng "ANH VĂN 7A5": phần từ chữ số đầu tiên là lớp, không có thì dùng cả tên. */
export const shortClassName = (className: string) =>
  className.match(/\d.*$/)?.[0].trim() || className;

/** Số thứ tự của kỳ trong các kỳ đã phát sinh học phí; null nếu kỳ không còn trong danh sách. */
export function periodOrdinal(
  periods: Array<{ billingYear: number; billingMonth: number }>,
  target: { billingYear: number; billingMonth: number },
) {
  const keys = [...new Set(periods.map(periodKey))].sort((left, right) => left - right);
  const index = keys.indexOf(periodKey(target));
  return index < 0 ? null : index + 1;
}

const subjectNames = (fee: FeeSnapshot) => {
  const names = unique(
    fee.items.map((item) => item.subjectName?.trim()).filter((name): name is string => Boolean(name)),
  );
  return names.length ? names : [fee.className || "Chưa có lớp"];
};

/** Chuyển snapshot các khoản phí thành dữ liệu hiển thị trên biên lai. */
export async function buildReceiptFeeContent(
  client: Prisma.TransactionClient,
  snapshots: FeeSnapshot[],
  receiptAmount?: number,
) {
  const feeIds = snapshots.map((fee) => fee.tuitionFeeId);
  const owners = await client.tuitionFee.findMany({
    where: { id: { in: feeIds } },
    select: { id: true, studentId: true, classId: true },
  });
  const ownerById = new Map(owners.map((owner) => [owner.id, owner]));
  const siblings = owners.length
    ? await client.tuitionFee.findMany({
        where: {
          studentId: { in: unique(owners.map((owner) => owner.studentId)) },
          classId: { in: unique(owners.map((owner) => owner.classId)) },
          status: { notIn: ["CANCELLED", "EXEMPTED"] },
        },
        select: { studentId: true, classId: true, billingYear: true, billingMonth: true },
      })
    : [];

  const sorted = [...snapshots].sort(
    (left, right) =>
      periodKey(left) - periodKey(right) ||
      (left.className ?? "").localeCompare(right.className ?? "", "vi"),
  );
  let isPartial = false;
  const fees = sorted.map((fee): ReceiptPdfFee => {
    const owner = ownerById.get(fee.tuitionFeeId);
    const finalAmount = Number(fee.finalAmount);
    const amount = receiptAmount ?? Number(fee.payableAmount ?? fee.finalAmount);
    const partial = amount < finalAmount;
    isPartial ||= partial;
    return {
      period: `${fee.billingYear}-${String(fee.billingMonth).padStart(2, "0")}`,
      ordinal: owner
        ? periodOrdinal(
            siblings.filter(
              (item) => item.studentId === owner.studentId && item.classId === owner.classId,
            ),
            fee,
          )
        : null,
      content: `Học phí ${subjectNames(fee).join(", ")}`,
      amount,
      adjustments: partial
        ? []
        : [
            ...(Number(fee.discountAmount) > 0
              ? [{ label: "Giảm giá", amount: -Number(fee.discountAmount) }]
              : []),
            ...(Number(fee.additionalAmount) > 0
              ? [{ label: "Phụ thu", amount: Number(fee.additionalAmount) }]
              : []),
          ],
    };
  });

  return {
    classNames: unique(sorted.map((fee) => shortClassName(fee.className || "Chưa có lớp"))),
    subjects: unique(sorted.flatMap(subjectNames)),
    fees,
    isPartial,
  };
}
