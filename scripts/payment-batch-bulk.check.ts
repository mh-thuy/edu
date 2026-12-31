import assert from "node:assert/strict";
import {
  mergeableGroups,
  sortByPeriod,
  splitPreview,
  splittableBatches,
} from "../src/modules/finance/payments/components/payment-batch-bulk";

const g = (id: string, accounts: string[]) => ({
  id,
  items: accounts.map((bankAccountId) => ({ bankAccountId })),
});
assert.deepEqual(
  mergeableGroups([g("a", ["X", "X"]), g("b", ["X"]), g("c", ["X", "Y"]), g("d", [])]).map((x) => x.id),
  ["a"],
);
assert.deepEqual(mergeableGroups([]), []);

const b = (id: string, n: number) => ({ id, allocations: Array(n).fill(0) });
assert.deepEqual(
  splittableBatches([b("p", 1), b("q", 2), b("r", 3), b("s", 0)]).map((x) => x.id),
  ["q", "r"],
);
assert.deepEqual(splittableBatches([]), []);

const a = (id: string, amount: number) => ({ amount, tuitionFee: { id } });
const four = [a("1", 390000), a("2", 390000), a("3", 390000), a("4", 200000)];
const preview = splitPreview(four, ["1", "4"]);
assert.deepEqual([preview.selectedTotal, preview.restTotal, preview.valid], [590000, 780000, true]);
assert.deepEqual([preview.selected.length, preview.rest.length], [2, 2]);
assert.equal(splitPreview(four, []).valid, false);
assert.equal(splitPreview(four, ["1", "2", "3", "4"]).valid, false);

const m = (billingYear: number, billingMonth: number) => ({ tuitionFee: { billingYear, billingMonth } });
const shuffled = [m(2027, 1), m(2026, 12), m(2026, 9)];
assert.deepEqual(sortByPeriod(shuffled), [m(2026, 9), m(2026, 12), m(2027, 1)]);
assert.deepEqual(shuffled[0], m(2027, 1), "không được đổi mảng gốc");

console.log("payment-batch-bulk: OK");
