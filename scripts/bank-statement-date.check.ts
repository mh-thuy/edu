import assert from "node:assert/strict";
import { assertNotFutureTransactionDate } from "../src/modules/finance/bank/services/bank-statement-date";

const now = new Date("2026-11-12T05:00:00Z"); // 12/11/2026 12:00 giờ VN

// Cùng ngày và ngày đã qua: hợp lệ
assertNotFutureTransactionDate(new Date("2026-11-12T01:58:06Z"), now);
assertNotFutureTransactionDate(new Date("2026-11-11T17:00:00Z"), now);
assertNotFutureTransactionDate(new Date("2026-10-01T00:00:00Z"), now);
// Trong ngày hôm nay theo giờ VN nhưng muộn hơn "bây giờ" vài giờ vẫn chấp nhận (lệch đồng hồ)
assertNotFutureTransactionDate(new Date("2026-11-12T10:00:00Z"), now);

// Ngày bị đảo 12/11 -> 11/12 nằm ở tương lai: phải bị từ chối kèm gợi ý
assert.throws(
  () => assertNotFutureTransactionDate(new Date("2026-12-10T18:58:06Z"), now),
  /tương lai.*đảo ngày\/tháng/,
);
console.log("bank-statement-date: OK");
