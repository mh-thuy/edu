import assert from "node:assert/strict";
import {
  getTuitionFeeAdjustBlock,
  planReissuedBatch,
} from "../src/modules/finance/tuition/utils/tuition-adjustment";
import { getTuitionFeeAmountEditBlock } from "../src/modules/finance/tuition/utils/tuition-amount-edit";
import {
  classTuitionAdjustSchema,
  tuitionAdjustSchema,
} from "../src/modules/finance/tuition/schemas/tuition.schema";

assert.equal(getTuitionFeeAdjustBlock({ status: "UNPAID", paymentCount: 0 }), null);
assert.equal(getTuitionFeeAdjustBlock({ status: "OVERDUE", paymentCount: 0 }), null);
assert.equal(
  getTuitionFeeAdjustBlock({ status: "PAID", paymentCount: 0 }),
  "Chỉ có thể sửa khoản học phí chưa thu hoặc quá hạn",
);
assert.equal(
  getTuitionFeeAdjustBlock({ status: "UNPAID", paymentCount: 1 }),
  "Không thể sửa khoản học phí đã thanh toán",
);
assert.equal(
  getTuitionFeeAmountEditBlock({ status: "UNPAID", paymentCount: 0, pendingBatchNo: "PB-1" }),
  "Không thể sửa khoản học phí đang chờ thanh toán trong đợt PB-1",
);

const allocations = [
  { tuitionFeeId: "a", amount: "100" },
  { tuitionFeeId: "b", amount: "200" },
];
assert.deepEqual(
  planReissuedBatch(allocations, { feeId: "a", exempted: false, newAmount: "150" }),
  { tuitionFeeIds: ["a", "b"], amounts: { a: "150", b: "200" } },
);
assert.deepEqual(planReissuedBatch(allocations, { feeId: "a", exempted: true }), {
  tuitionFeeIds: ["b"],
  amounts: { b: "200" },
});
assert.equal(
  planReissuedBatch([allocations[0]], { feeId: "a", exempted: true }),
  null,
);

const parsed = tuitionAdjustSchema.parse({
  version: 1,
  reason: "x",
  change: { action: "EXEMPT" },
});
assert.equal(parsed.reissueBatch, true);
assert.throws(() =>
  tuitionAdjustSchema.parse({ version: 1, reason: "x", change: { action: "UPDATE_AMOUNT" } }),
);
assert.throws(() =>
  tuitionAdjustSchema.parse({ version: 1, reason: "", change: { action: "EXEMPT" } }),
);
assert.throws(() =>
  tuitionAdjustSchema.parse({
    version: 1,
    reason: "x",
    change: { action: "UPDATE_AMOUNT", discountAmount: -1 },
  }),
);
const id = "00000000-0000-4000-8000-000000000001";
const change = { action: "EXEMPT" as const };
assert.throws(() => classTuitionAdjustSchema.parse({ feeIds: [], reason: "x", change }));
assert.throws(() =>
  classTuitionAdjustSchema.parse({ feeIds: Array(101).fill(id), reason: "x", change }),
);
assert.ok(classTuitionAdjustSchema.parse({ feeIds: [id], reason: "x", change }));

console.log("tuition-adjustment: OK");
