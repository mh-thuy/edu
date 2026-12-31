# Phát hành lại thông báo khi hủy biên lai - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Khi hủy biên lai do ghi nhận nhầm, nhân viên phát hành lại được thông báo học phí (mã đợt và QR mới) ngay trong cùng thao tác.

**Architecture:** `cancelTuitionReceipt` nhận thêm `reissueBankAccountId`; có giá trị thì sau khi hoàn tác, gọi `createPaymentBatch` có sẵn trong cùng transaction để tạo đợt `BANK_TRANSFER` `PENDING` mới. Hai hộp thoại hủy (chi tiết biên lai, chi tiết đợt thu) dùng chung một component gồm ô tick và ô chọn tài khoản.

**Tech Stack:** Next.js 15, React 19, MUI 7, Prisma 5 (PostgreSQL), Zod 3, script kiểm tra chạy bằng `tsx`.

**Spec:** Chưa có file spec riêng; phần Yêu cầu dưới đây là spec, lấy từ đề xuất đã trao đổi với người dùng.

## Yêu cầu

1. Hộp thoại hủy có ô `Phát hành lại thông báo học phí`. Tick: hủy biên lai và tạo đợt chờ thu mới. Bỏ tick: chạy đúng như hiện tại.
2. Tick sẵn khi đợt cũ từng có thông báo (`noticeSnapshot` khác null). Đợt thu tiền mặt trực tiếp, chưa từng có thông báo, thì để trống; nhân viên vẫn tick được.
3. Đợt mới gồm mọi khoản của đợt cũ, số tiền là **số còn nợ sau khi hủy**. Ví dụ: khoản 390.000, hủy lần thu 140.000 và không còn lần thu nào khác → đợt mới 390.000.
4. Tài khoản nhận tiền chọn sẵn theo thứ tự: tài khoản của đợt cũ; tài khoản trong `noticeSnapshot` khớp `bankCode` + `accountNo` (đợt tiền mặt luôn mất `bankAccountId`); nếu không có thì bắt nhân viên chọn.
5. Hủy và phát hành lại cùng thành công hoặc cùng không ghi gì.
6. Đợt cũ, payment và biên lai vẫn `CANCELLED` để tra cứu; không mở lại đợt cũ.
7. Phát hành lại xong thì mở chi tiết đợt mới để in hoặc gửi QR.

Ngoài phạm vi: luồng hoàn tiền; tự phát hành lại các đợt đã hủy trước đây; giao dịch sao kê đã dùng cho đợt cũ (import lại vẫn bị coi là trùng, như hiện tại).

## Global Constraints

- Không đổi database, không migration, không thêm thư viện.
- Thứ tự khóa khi có phát hành lại: tài khoản ngân hàng → học viên → payment → đợt thu → khoản. Khóa ngược sẽ deadlock (40P01) với phát hành theo lớp.
- Không gửi `reissueBankAccountId` thì hành vi và thứ tự khóa giữ nguyên.
- Lý do hủy vẫn bắt buộc, tối đa 500 ký tự.
- Không dùng `any`, không `eslint-disable`. Chữ trên giao diện bằng tiếng Việt.
- Script kiểm tra ghi dữ liệu chỉ chạy trên DB localhost và tự xóa dữ liệu tạm.

## Review Focus

Mỗi dòng đã có test ở task ghi trong ngoặc.

- Khoản đang nằm trong đợt chờ khác (thu một phần rồi phát hành phần còn lại): báo rõ mã đợt đó, không hủy gì (Task 1).
- Tài khoản nhận tiền đã ngừng hoạt động: báo lỗi, biên lai còn nguyên hiệu lực (Task 1).
- Bấm xác nhận hai lần: chỉ một đợt mới (Task 1).
- Phát hành theo lớp chạy cùng lúc: không deadlock (Task 1).
- Đợt tiền mặt đã mất `bankAccountId`: vẫn chọn sẵn đúng tài khoản cũ từ snapshot (Task 2).

---

### Task 1: Dịch vụ và API hủy kèm phát hành lại

**Files:**
- Modify: `src/modules/finance/receipts/services/receipt-cancellation.service.ts`
- Modify: `src/app/api/receipts/[id]/cancel/route.ts`
- Modify: `src/modules/finance/payments/services/payment-batch.service.ts` (câu lỗi đợt chờ khác)
- Test: `scripts/receipt-cancel-reissue.check.ts` (mới), `package.json` (`"test:receipt-cancel-reissue": "tsx scripts/receipt-cancel-reissue.check.ts"`)
- Docs: `docs/01-business-requirements.md` §11, `docs/02-business-rules.md` §12.4, `docs/03-api-contract.md` (mục mới 19.1.9, sau 19.1.8), `docs/11-current-system.md` (Thanh toán và đối soát)

**Interfaces:**
- Consumes: `createPaymentBatch(data, actorId, tx, auditContext)` và `lockStudentRows(tx, studentIds)` từ `payment-batch.service.ts`.
- Produces: `cancelTuitionReceipt(receiptId: string, actorId: string, reason: string, auditContext?: AuditContext, reissueBankAccountId?: string)` trả về biên lai như cũ, thêm `reissuedBatch: { id: string; batchNo: string; totalAmount: Prisma.Decimal } | null`.
- Produces: `POST /api/receipts/{id}/cancel` body `{ reason: string; reissueBankAccountId?: uuid }`, `data.reissuedBatch` như trên.

- [ ] **Step 1: Viết test**

Theo khung của `scripts/payment-batch-split.check.ts` (chặn DB khác localhost, `scenario()`, danh sách `cases`, `cleanup()` trong `finally`). `scenario()` tạo một tài khoản, một học viên, hai khoản 390.000 (tháng 6, 7/2099), một đợt chuyển khoản 780.000 rồi `convertPaymentBatchToCash(..., "2099-06-15", ...)`; trả về `bank`, `fees`, `source`, `receiptIds`, `cancel(bankId?)`, `pending()`.

```ts
["không gửi tài khoản: giữ hành vi cũ", async () => {
  const s = await scenario();
  assert.equal((await s.cancel()).reissuedBatch, null);
  assert.equal((await s.pending()).length, 0);
  assert.deepEqual(await feeStatuses(s.fees), ["UNPAID", "UNPAID"]);
}],
["phát hành lại đủ hai khoản, đợt cũ vẫn CANCELLED", async () => {
  const s = await scenario();
  const { reissuedBatch } = await s.cancel(s.bank.id);
  const [batch, ...others] = await s.pending();
  assert.equal(others.length, 0);
  assert.equal(batch?.id, reissuedBatch?.id);
  assert.notEqual(batch?.batchNo, s.source.batchNo);
  assert.equal(Number(batch?.totalAmount), 780000);
  assert.equal(batch?.paymentMethod, "BANK_TRANSFER");
  assert.equal(batch?.bankAccountId, s.bank.id);
  assert.ok(batch?.noticeSnapshot);
  assert.deepEqual(batch?.allocations.map((a) => a.tuitionFeeId).sort(), s.fees.map((f) => f.id).sort());
  assert.equal((await batchOf(s.source.id)).status, "CANCELLED");
}],
```

Các trường hợp còn lại, mỗi trường hợp một mục trong `cases`:

| Tên | Dựng | Khẳng định |
|---|---|---|
| thu một phần rồi hủy | đợt `CASH` một khoản, `amounts` 140000 | đợt mới 390000, khoản `UNPAID` |
| còn lần thu khác | thu 140000, thu tiếp 250000, hủy lần sau | đợt mới 250000, khoản `PARTIAL` |
| khoản đang ở đợt chờ khác | thu 140000, phát hành đợt chờ 250000, hủy lần thu kèm phát hành lại | `ConflictError` chứa mã đợt chờ; biên lai `ACTIVE`, đợt thu `SUCCESS`, khoản `PARTIAL` |
| đợt chờ đúng khoản đó | như trên nhưng đợt chờ chỉ gồm khoản đã thu một phần | `ConflictError` chứa mã đợt chờ; biên lai `ACTIVE` |
| tài khoản ngừng hoạt động | `isActive: false` trước khi hủy | `ConflictError` khớp `/không hoạt động/`; biên lai `ACTIVE`, đợt `SUCCESS` |
| bấm hai lần | `Promise.allSettled` hai lần `cancel(bank.id)` | đúng một `fulfilled`, lỗi còn lại khớp `/đã được hủy/`; `pending()` có 1 đợt |
| không deadlock | giao dịch A khóa `bank_accounts` của `bank`, chờ 300 ms, rồi `lockStudentRows` của học viên, rồi khóa các dòng `tuition_fees` của học viên (giống phát hành theo lớp); chạy song song `cancel(bank.id)` | cả hai `fulfilled` |

- [ ] **Step 2: Chạy test, phải lỗi**

Run: `npm run test:receipt-cancel-reissue`
Expected: FAIL ở các trường hợp phát hành lại (`reissuedBatch` là `undefined`, không có đợt chờ).

- [ ] **Step 3: Sửa `cancelTuitionReceipt`**

- Khi có `reissueBankAccountId`: ngay sau lần đọc biên lai đầu tiên, khóa dòng `bank_accounts` đó bằng `FOR UPDATE`, rồi `lockStudentRows(tx, [receipt.payment.studentId])`, sau đó mới tới các khóa payment/đợt hiện có.
- Hàm nội bộ `reissueNotice(tx, tuitionFeeIds: string[], bankAccountId: string, source: { receiptId: string; batchNo: string | null }, reason: string, actorId: string, auditContext?: AuditContext)`, gọi ở cuối cả hai nhánh (có đợt và không có đợt):
  1. `createPaymentBatch({ tuitionFeeIds, paymentMethod: "BANK_TRANSFER", bankAccountId }, actorId, tx, auditContext)`; không truyền `amounts` để lấy số còn nợ.
  2. Ghi `tuitionAuditLog`: `entityType: "PAYMENT_BATCH"`, `entityId` là đợt mới, `action: "REISSUED"`, `reason`, `dataBefore: source`, `dataAfter: { batchNo }`.
- `createPaymentBatch` đã chặn khoản đang ở đợt chờ khác; chỉ thêm mã đợt vào câu lỗi có sẵn: `Một hoặc nhiều học phí đang thuộc đợt chờ thu {batchNo}`.
- Transaction dùng `{ timeout: 30_000 }` như `createNoticeBatches`.

- [ ] **Step 4: Sửa route**

`cancelSchema` thêm `reissueBankAccountId: z.string().uuid().optional()` và truyền xuống dịch vụ.

- [ ] **Step 5: Chạy test, phải đạt**

Run: `npm run test:receipt-cancel-reissue && npm run test:payment-batch-split && npm run test:tuition-adjustment-service`
Expected: `OK: receipt-cancel-reissue (9 trường hợp)`, hai lệnh sau cũng OK.

- [ ] **Step 6: Cập nhật tài liệu**

`02` §12.4 thêm: có thể phát hành lại thông báo trong cùng transaction; đợt mới có mã và QR mới, số tiền là số còn nợ; đợt cũ vẫn `CANCELLED`; bị từ chối nếu khoản đang ở đợt chờ khác. `01` §11 và `11` thêm một câu dẫn tới §12.4. `03` §19.1.9 ghi body, response và các lỗi `409`.

- [ ] **Step 7: Commit**

`feat(receipt): reissue tuition notice when cancelling a receipt`

### Task 2: Ô phát hành lại trong hai hộp thoại hủy

**Files:**
- Create: `src/modules/finance/receipts/reissue-notice.ts` (hàm thuần), `src/modules/finance/receipts/ReissueNoticeField.tsx`
- Modify: `src/modules/finance/receipts/ReceiptDetailDialog.tsx`, `src/modules/finance/payments/components/PaymentBatchDetail.tsx`
- Modify: `src/modules/finance/payments/services/payment-batch-management.client.ts` (`NoticeBankAccount` thêm `bankCode: string`)
- Modify: `src/app/api/receipts/[id]/route.ts` (`payment.paymentBatch: { bankAccountId, noticeSnapshot }`)
- Test: `scripts/reissue-notice.check.ts` (mới), `package.json` (`"test:reissue-notice": "tsx scripts/reissue-notice.check.ts"`)

**Interfaces:**
- Consumes: API ở Task 1; `fetchNoticeBankAccounts(): Promise<NoticeBankAccount[]>` từ `payment-batch-management.client.ts` (chỉ trả tài khoản đang hoạt động).
- Produces:
  - `type ReissueSource = { bankAccountId?: string | null; noticeSnapshot?: unknown } | null | undefined`
  - `hadNotice(source: ReissueSource): boolean`
  - `defaultReissueAccountId(source: ReissueSource, accounts: Array<{ id: string; bankCode: string; accountNo: string }>): string` (`""` khi phải tự chọn)
  - `ReissueNoticeField({ source, value, onChange, disabled }: { source: ReissueSource; value: ReissueValue; onChange: Dispatch<SetStateAction<ReissueValue>>; disabled: boolean })`
  - `type ReissueValue = { enabled: boolean; bankAccountId: string }`

- [ ] **Step 1: Viết test hàm thuần**

```ts
const accounts = [
  { id: "a", bankCode: "BIDV", accountNo: "111" },
  { id: "b", bankCode: "TCB", accountNo: "111" },
];
const snapshot = { bankAccount: { bankCode: "TCB", accountNo: "111" } };
assert.equal(hadNotice({ noticeSnapshot: snapshot }), true);
assert.equal(hadNotice({ noticeSnapshot: null }), false);
assert.equal(hadNotice(null), false);
assert.equal(defaultReissueAccountId({ bankAccountId: "a", noticeSnapshot: snapshot }, accounts), "a");
assert.equal(defaultReissueAccountId({ bankAccountId: null, noticeSnapshot: snapshot }, accounts), "b");
assert.equal(defaultReissueAccountId({ bankAccountId: "da-ngung" }, accounts), "");
assert.equal(defaultReissueAccountId(null, accounts), "");
```

- [ ] **Step 2: Chạy test, phải lỗi**

Run: `npm run test:reissue-notice`
Expected: FAIL, không tìm thấy module `reissue-notice`.

- [ ] **Step 3: Viết `reissue-notice.ts`, chạy lại**

`noticeSnapshot` là dữ liệu JSON: đọc bằng Zod `safeParse`, sai dạng thì coi như không có tài khoản. File không được import `payment-document-snapshot.ts` (kéo Prisma vào client).
Run: `npm run test:reissue-notice`
Expected: `OK: reissue-notice`

- [ ] **Step 4: Viết `ReissueNoticeField`**

- Hộp thoại cha đặt `enabled` theo `hadNotice` khi mở; component tải tài khoản khi mount rồi chọn sẵn theo `defaultReissueAccountId`.
- Nhãn ô tick: `Phát hành lại thông báo học phí`. Chú thích khi tick: `Tạo đợt chờ thu mới với số tiền còn nợ. Mã đợt và QR sẽ mới, cần gửi lại cho phụ huynh.` Khi bỏ tick: `Các khoản sẽ về tab Chưa phát, chưa có thông báo mới.`
- Khi tick, hiện ô chọn `Tài khoản nhận` (`{bankName} — {accountNo}`). Tải tài khoản lỗi thì hiện lỗi kèm nút `Thử lại`; vẫn bỏ tick để hủy được.

- [ ] **Step 5: Gắn vào hai hộp thoại**

- Đặt trên ô `Lý do hủy`. Nút xác nhận bị tắt khi đang tick mà chưa có tài khoản.
- Gửi `reissueBankAccountId` chỉ khi tick.
- Có `reissuedBatch`: đóng hộp thoại rồi `router.push("/admin/tuition-fees/payment-history/{id}")`; ở `PaymentBatchDetail` bọc bằng `withReturnTo(path, backHref)` để giữ bộ lọc. Không có: giữ nguyên xử lý hiện tại.
- Lỗi từ API phải hiện **trong** hộp thoại hủy và giữ lý do đã nhập (hiện nay lỗi nằm phía sau hộp thoại; ở `PaymentBatchDetail` lỗi còn thay cả trang).

- [ ] **Step 6: Kiểm tra toàn bộ**

Run song song: `npm run typecheck`, `npm run lint`, các `test:*`; sau đó `npm run build`.
Expected: tất cả đạt.

- [ ] **Step 7: Kiểm tra trên Chrome (1440px và 375px), dữ liệu tạm trên localhost**

1. Đợt từ thông báo, thu tiền mặt, hủy: ô đã tick, đúng tài khoản cũ; xác nhận → mở đợt mới có QR, đúng số tiền.
2. Thu tiền mặt trực tiếp, hủy: ô không tick; xác nhận → khoản về tab `Chưa phát`.
3. Hủy từ màn hình `Biên lai`: kết quả như mục 1.
4. Khoản đang ở đợt chờ khác: lỗi hiện trong hộp thoại, có mã đợt; bỏ tick thì hủy được.

- [ ] **Step 8: Commit**

`feat(receipt): offer notice reissue in cancel dialogs`
