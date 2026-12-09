import assert from "node:assert/strict";
import {
  getInheritedExemptionReason,
  getPreviousBillingPeriod,
} from "../src/modules/finance/tuition/utils/tuition-exemption";

assert.deepEqual(getPreviousBillingPeriod(2027, 1), {
  billingYear: 2026,
  billingMonth: 12,
});
assert.deepEqual(getPreviousBillingPeriod(2026, 12), {
  billingYear: 2026,
  billingMonth: 11,
});
assert.equal(
  getInheritedExemptionReason("EXEMPTED", "Học bổng"),
  "Học bổng",
);
assert.equal(
  getInheritedExemptionReason("EXEMPTED", null),
  "Kế thừa miễn học phí từ tháng trước",
);
assert.equal(getInheritedExemptionReason("UNPAID", null), null);
assert.equal(getInheritedExemptionReason(null, null), null);

console.log("tuition exemption checks passed");
