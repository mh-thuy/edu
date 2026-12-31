import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { toPaymentBatchMatch } from "../src/modules/finance/bank/services/bank-csv.service";
import { batchPeriods } from "../src/modules/finance/bank/utils/batch-periods";

const f = (billingYear: number, billingMonth: number) => ({
  tuitionFee: { billingYear, billingMonth },
});
assert.equal(
  batchPeriods([f(2027, 1), f(2026, 9), f(2026, 9), f(2026, 12)]),
  "2026-09, 2026-12, 2027-01",
);
assert.equal(batchPeriods([]), "");

// Kỳ học phí phải đi qua API, nếu không màn hình đối soát không phân biệt được hai đợt vừa tách.
const match = toPaymentBatchMatch({
  id: "b",
  batchNo: "PB-1",
  totalAmount: new Prisma.Decimal(390000),
  student: { id: "s", code: "HS1", fullName: "A" },
  allocations: [
    {
      tuitionFeeId: "f",
      amount: new Prisma.Decimal(390000),
      tuitionFee: { feeNo: "TF1", billingYear: 2026, billingMonth: 9, class: { name: "TOÁN 9A7" } },
    },
  ],
});
assert.equal(batchPeriods(match.allocations), "2026-09");

console.log("bank-batch-periods: OK");
