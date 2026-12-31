import assert from "node:assert/strict";
import { defaultReissueAccountId, hadNotice } from "../src/modules/finance/receipts/reissue-notice";

const accounts = [
  { id: "a", bankCode: "BIDV", accountNo: "111" },
  { id: "b", bankCode: "TCB", accountNo: "111" },
];
const noticeSnapshot = { bankAccount: { bankCode: "TCB", accountNo: "111" } };

assert.equal(hadNotice({ noticeSnapshot }), true);
assert.equal(hadNotice({ noticeSnapshot: null }), false);
assert.equal(hadNotice(null), false);

assert.equal(defaultReissueAccountId({ bankAccountId: "a", noticeSnapshot }, accounts), "a");
// Đợt đổi sang tiền mặt mất bankAccountId, lấy lại theo bản lưu thông báo.
assert.equal(defaultReissueAccountId({ bankAccountId: null, noticeSnapshot }, accounts), "b");
assert.equal(defaultReissueAccountId({ bankAccountId: "da-ngung" }, accounts), "");
assert.equal(defaultReissueAccountId({ noticeSnapshot: { bankAccount: "sai dạng" } }, accounts), "");
assert.equal(defaultReissueAccountId(null, accounts), "");

console.log("OK: reissue-notice");
