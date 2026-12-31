export function mergeableGroups<
  G extends { items: { bankAccountId: string | null }[] },
>(groups: G[]): G[] {
  return groups.filter(
    (group) =>
      group.items.length >= 2 &&
      group.items.every(
        (item) => item.bankAccountId === group.items[0]!.bankAccountId,
      ),
  );
}

export function splittableBatches<B extends { allocations: unknown[] }>(
  batches: B[],
): B[] {
  return batches.filter((batch) => batch.allocations.length >= 2);
}

/** Xem trước hai đợt sau khi tách: các khoản đã chọn và các khoản còn lại. */
export function splitPreview<
  A extends { amount: number; tuitionFee: { id: string } },
>(allocations: A[], selectedFeeIds: string[]) {
  const isSelected = (item: A) => selectedFeeIds.includes(item.tuitionFee.id);
  // API trả Decimal dạng chuỗi nên phải ép kiểu trước khi cộng.
  const total = (items: A[]) =>
    items.reduce((sum, item) => sum + Number(item.amount), 0);
  const selected = allocations.filter(isSelected);
  const rest = allocations.filter((item) => !isSelected(item));
  return {
    selected,
    rest,
    selectedTotal: total(selected),
    restTotal: total(rest),
    valid: selected.length > 0 && rest.length > 0,
  };
}

export function sortByPeriod<
  A extends { tuitionFee: { billingYear: number; billingMonth: number } },
>(allocations: A[]): A[] {
  return [...allocations].sort(
    (left, right) =>
      left.tuitionFee.billingYear - right.tuitionFee.billingYear ||
      left.tuitionFee.billingMonth - right.tuitionFee.billingMonth,
  );
}
