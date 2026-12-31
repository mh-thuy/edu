/** Các kỳ học phí (YYYY-MM) của một hoặc nhiều đợt, không trùng, theo thứ tự thời gian. */
export function batchPeriods(
  allocations: Array<{
    tuitionFee: { billingYear: number; billingMonth: number };
  }>,
) {
  const periods = allocations.map(
    ({ tuitionFee }) =>
      `${tuitionFee.billingYear}-${String(tuitionFee.billingMonth).padStart(2, "0")}`,
  );
  return [...new Set(periods)].sort().join(", ");
}
