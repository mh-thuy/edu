export function getPreviousBillingPeriod(billingYear: number, billingMonth: number) {
  const previousMonth = new Date(Date.UTC(billingYear, billingMonth - 2, 1));
  return {
    billingYear: previousMonth.getUTCFullYear(),
    billingMonth: previousMonth.getUTCMonth() + 1,
  };
}

export function getInheritedExemptionReason(
  previousStatus: string | null,
  previousReason: string | null,
) {
  return previousStatus === "EXEMPTED"
    ? previousReason ?? "Kế thừa miễn học phí từ tháng trước"
    : null;
}
