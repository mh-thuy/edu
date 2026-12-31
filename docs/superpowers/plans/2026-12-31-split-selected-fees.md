# Tách khoản đã chọn khỏi đợt thu gộp - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Từ một đợt chuyển khoản đang chờ gồm nhiều học phí, nhân viên chọn các khoản phụ huynh sẽ trả và hệ thống tạo đúng hai đợt: khoản đã chọn và khoản còn lại.

**Architecture:** Mở rộng thao tác `SPLIT` của `restructurePendingBatches` bằng trường tùy chọn `selectedFeeIds`; không gửi trường này thì giữ hành vi cũ (mỗi khoản một đợt). Hộp thoại "Tách đợt thanh toán" hiện có thêm lựa chọn kiểu tách và ô chọn khoản. Thu tiền, QR, đối soát và biên lai dùng lại luồng hiện có.

**Tech Stack:** Next.js 15, React 19, MUI 7, Prisma 5 (PostgreSQL), Zod 3, script kiểm tra chạy bằng `tsx`.

**Spec:** Chưa có file spec riêng; phần Yêu cầu dưới đây là spec, lấy từ đề xuất đã trao đổi với người dùng.

## Yêu cầu

1. Ví dụ chuẩn: đợt 4 × 390.000 = 1.560.000, chọn 2 khoản → đợt A 780.000 (đã chọn) và đợt B 780.000 (còn lại). Đợt cũ chuyển `CANCELLED`.
2. Cả hai đợt mới là `BANK_TRANSFER` `PENDING`, cùng tài khoản nhận tiền với đợt cũ, có mã đợt và QR riêng.
3. Thu tiền mặt đợt A ra một biên lai tổng cho các khoản đã chọn; đợt B vẫn chờ thu.
4. Vẫn giữ kiểu tách từng khoản. Nút `Tách tất cả` hàng loạt không đổi.
5. Khi phải chọn đợt bằng tay, màn hình đối soát hiện kỳ học phí của từng đợt để phân biệt hai đợt cùng học viên, cùng lớp, cùng số tiền.
6. Màn hình nhắc nhân viên: QR cũ không còn đúng, phải gửi lại thông báo; nếu phụ huynh đã chuyển tiền thì import (lại) sao kê sau khi tách.

Ngoài phạm vi: trả một phần của một khoản (vẫn hủy đợt rồi nhập số tiền ở `Thu học phí`); tự nhận diện mã đợt cũ khi đối soát.

## Global Constraints

- Không đổi database, không migration, không thêm thư viện.
- Tách chạy trong một transaction; lỗi ở bất kỳ bước nào thì đợt cũ còn nguyên `PENDING`.
- Thứ tự khóa khi tách/gộp: tài khoản ngân hàng → học viên → đợt thu → khoản, giống `createClassNoticeBatches` và `adjustTuitionFee`; ngược lại sẽ deadlock (40P01).
- Giữ các chặn hiện có: chỉ `PENDING`, chỉ `BANK_TRANSFER`, không ghép sao kê, lý do bắt buộc.
- Không dùng `any`, không `eslint-disable`. Chữ trên giao diện bằng tiếng Việt.
- Test service chỉ chạy trên DB localhost, tự xóa dữ liệu tạm.
- Trước khi báo xong: `npm run lint`, `npm run typecheck`, `npm run build` đều PASS. Nếu `next start` đang chạy ở cổng 3000 thì không build đè `.next` khi chưa dừng server.

## Review Focus

Test cho từng dòng nằm ở Task 1.

- Khoản trong đợt chỉ thu một phần (200.000/390.000): đợt mới giữ 200.000, không nhảy lên 390.000.
- Tài khoản nhận tiền đã ngừng hoạt động: báo lỗi, đợt cũ vẫn `PENDING`, không mất đợt.
- Hai nhân viên cùng bấm tách một đợt: chỉ một người thành công, không có khoản nằm ở hai đợt chờ.
- Chọn hết các khoản hoặc gửi khoản không thuộc đợt: bị từ chối, không đổi dữ liệu.
- Đợt đã ghép với dòng sao kê: bị từ chối, không đổi dữ liệu.
- Tách cùng lúc với phát hành theo lớp trên cùng tài khoản và học viên: không deadlock.

---

### Task 1: API tách theo khoản đã chọn

**Files:**
- Modify: `src/modules/finance/payments/schemas/payment-batch.schema.ts` (`pendingBatchRestructureSchema`, nhánh `SPLIT`)
- Modify: `src/modules/finance/payments/services/payment-batch.service.ts` (`restructurePendingBatches`)
- Modify: `docs/02-business-rules.md` (thêm mục `10.4` sau `10.3`), `docs/03-api-contract.md` (thêm `19.1.7.1` sau `19.1.7`)
- Modify: `package.json` (`"test:payment-batch-split": "tsx scripts/payment-batch-split.check.ts"`)
- Test: `scripts/payment-batch-split.check.ts`

**Interfaces:**
- Produces: body `POST /api/payment-batches/restructure` với `operation: "SPLIT"` nhận thêm `selectedFeeIds?: string[]` (UUID, 1–100 phần tử). Response giữ nguyên `{ batches: [{ id, batchNo, totalAmount }] }`; khi có `selectedFeeIds`, `batches[0]` là đợt đã chọn, `batches[1]` là đợt còn lại.

- [ ] **Step 1: Viết test**

Lấy khung từ `scripts/tuition-adjustment-service.check.ts`: chặn DB khác localhost, tạo user/bank/học viên/lớp tạm năm 2099, `cleanup()` trong `finally`. `scenario()` tạo 4 khoản 390.000 (tháng 6–9/2099) trong một đợt `PENDING`. `cleanup()` phải xóa thêm `paymentBatchReceipt` và `tuitionReceipt` trước payment/batch vì test có thu tiền, và xóa audit log theo mã đợt, học phí, payment và hai loại biên lai.

Các trường hợp, `split(selectedFeeIds?)` gọi `restructurePendingBatches({ operation: "SPLIT", sourceBatchId, selectedFeeIds, reason: "test", idempotencyKey }, actorId)`:

```ts
// 1. Chọn 2/4 khoản, có ID trùng lặp trong đầu vào
const { batches } = await split([f1.id, f3.id, f1.id]);
assert.deepEqual(batches.map((b) => Number(b.totalAmount)), [780000, 780000]);
assert.deepEqual(await feeIdsOf(batches[0].id), [f1.id, f3.id].sort());
assert.deepEqual(await feeIdsOf(batches[1].id), [f2.id, f4.id].sort());
assert.equal(await statusOf(source.id), "CANCELLED");
// cả hai đợt mới: PENDING, BANK_TRANSFER, cùng bankAccountId với đợt cũ

// 2. Thu tiền mặt đợt A
await convertPaymentBatchToCash(batches[0].id, actorId, "2099-06-15", undefined);
assert.equal(await prisma.paymentBatchReceipt.count({ where: { paymentBatchId: batches[0].id } }), 1);
assert.deepEqual(await feeStatuses([f1, f3]), ["PAID", "PAID"]);
assert.deepEqual(await feeStatuses([f2, f4]), ["UNPAID", "UNPAID"]);
assert.equal(await statusOf(batches[1].id), "PENDING");

// 3. Không gửi selectedFeeIds: giữ hành vi cũ
assert.equal((await split()).batches.length, 4);

// 4. Khoản f1 chỉ phân bổ 200.000 trong đợt gốc
assert.deepEqual((await split([f1.id])).batches.map((b) => Number(b.totalAmount)), [200000, 1170000]);

// 5–8. Mỗi trường hợp: assert.rejects(..., ConflictError), đợt gốc vẫn PENDING và là đợt PENDING duy nhất
//   5. chọn cả 4 khoản        -> /ít nhất một khoản/
//   6. khoản của học viên khác -> /không thuộc đợt/
//   7. bankAccount.isActive = false -> /không hoạt động/ (bật lại sau test)
//   8. đợt có statementRowLinks -> /đang được ghép với sao kê/

// 9. Hai lần tách đồng thời
const settled = await Promise.allSettled([split([f1.id]), split([f2.id])]);
assert.equal(settled.filter((r) => r.status === "fulfilled").length, 1);
assert.equal((await pendingBatches(student.id)).flatMap((b) => b.allocations).length, 4);

// 10. Deadlock: chép trường hợp 13 của tuition-adjustment-service.check.ts, thay adjustTuitionFee bằng split([f1.id]);
//     cả hai promise phải "fulfilled"
```

- [ ] **Step 2: Chạy test, phải FAIL**

Run: `npm run test:payment-batch-split`
Expected: FAIL ở trường hợp 1 (nhận 4 đợt 390.000 thay vì 2 đợt 780.000).

- [ ] **Step 3: Thêm trường vào schema**

Nhánh `SPLIT`: `selectedFeeIds: z.array(z.string().uuid()).min(1).max(100).optional()`. Không dùng `.refine` trong nhánh vì `discriminatedUnion` không nhận `ZodEffects`.

- [ ] **Step 4: Sửa cách chia nhóm trong `restructurePendingBatches`**

Kiểm tra trước khi hủy đợt cũ, dùng `Set` để bỏ ID trùng. Khi có `selectedFeeIds`, `groups` là `[khoản đã chọn, khoản còn lại]`; không có thì như cũ. Thông báo `ConflictError`:
- ID không nằm trong allocations: `Khoản học phí được chọn không thuộc đợt thanh toán này`
- Nhóm còn lại rỗng: `Phải để lại ít nhất một khoản ở đợt còn lại`

Khóa tài khoản: đọc thêm `bankAccountId` ở `batchRefs`, rồi `SELECT ... FOR UPDATE` các tài khoản theo thứ tự `id` trước `lockStudentRows`. Áp dụng cho cả tách và gộp.

- [ ] **Step 5: Chạy test, phải PASS**

Run: `npm run test:payment-batch-split && npm run test:tuition-adjustment-service && npm run typecheck`
Expected: `OK: payment-batch-split`, `OK: tuition-adjustment-service`, typecheck không lỗi.

- [ ] **Step 6: Cập nhật tài liệu**

`02-business-rules.md` mục `10.4 Tách và gộp đợt đang chờ`: hai kiểu tách, các điều kiện chặn, đợt cũ bị hủy và QR cũ không còn đúng, thứ tự "tách trước, import sao kê sau", và trả một phần của một khoản không dùng thao tác này. `03-api-contract.md` mục `19.1.7.1`: body, thứ tự `batches`, lỗi `409`.

- [ ] **Step 7: Commit**

```bash
git add scripts/payment-batch-split.check.ts package.json docs/02-business-rules.md docs/03-api-contract.md src/modules/finance/payments/schemas/payment-batch.schema.ts src/modules/finance/payments/services/payment-batch.service.ts
git commit -m "feat(payment): split selected fees out of a pending batch"
```

---

### Task 2: Hộp thoại chọn khoản cần tách

**Files:**
- Modify: `src/modules/finance/payments/components/payment-batch-bulk.ts`
- Modify: `src/modules/finance/payments/services/payment-batch-management.client.ts` (kiểu đầu vào `SPLIT` của `restructurePendingBatches`)
- Modify: `src/modules/finance/payments/components/PaymentBatchManagement.tsx` (`openBatchSplitDialog`, `openRestructureDialog`, `submitRestructure`, `ConfirmDialog` tách/gộp)
- Modify: `docs/11-current-system.md` (một gạch đầu dòng ở phần `Thông báo & đợt thu`)
- Test: `scripts/payment-batch-bulk.check.ts`

**Interfaces:**
- Consumes: `selectedFeeIds?: string[]` và thứ tự `batches` từ Task 1.
- Produces: `splitPreview<A extends { amount: number; tuitionFee: { id: string } }>(allocations: A[], selectedFeeIds: string[]): { selected: A[]; rest: A[]; selectedTotal: number; restTotal: number; valid: boolean }`; `valid` là true khi cả hai nhóm đều có ít nhất một khoản.

- [ ] **Step 1: Viết test cho `splitPreview`**

```ts
const a = (id: string, amount: number) => ({ amount, tuitionFee: { id } });
const four = [a("1", 390000), a("2", 390000), a("3", 390000), a("4", 200000)];
const p = splitPreview(four, ["1", "4"]);
assert.deepEqual([p.selectedTotal, p.restTotal, p.valid], [590000, 780000, true]);
assert.equal(splitPreview(four, []).valid, false);
assert.equal(splitPreview(four, ["1", "2", "3", "4"]).valid, false);
```

- [ ] **Step 2: Chạy test, phải FAIL**

Run: `npm run test:payment-batch-bulk`
Expected: FAIL, `splitPreview` chưa tồn tại.

- [ ] **Step 3: Viết `splitPreview`, chạy lại test**

Expected: `payment-batch-bulk: OK`. API JSON có thể trả số tiền dạng chuỗi Decimal, nên cộng bằng `Number(amount)`.

- [ ] **Step 4: Sửa hộp thoại**

State mới: `splitMode: "SELECTED" | "EACH"` và `splitFeeIds: string[]`. Cả hai hàm mở hộp thoại đặt lại thành `"SELECTED"` và `[]`.

- Nhóm radio: `Tách khoản sẽ thanh toán` (mặc định) và `Tách từng khoản riêng`.
- `SELECTED`: mỗi khoản một checkbox ghi kỳ · lớp: số tiền; bên dưới `Đợt sẽ thanh toán: {n} khoản · {tiền}` và `Đợt còn lại: {n} khoản · {tiền}`.
- `EACH`: giữ danh sách xem trước hiện có.
- Cảnh báo ở cả hai kiểu: `QR và thông báo cũ sẽ không còn đúng, cần gửi lại thông báo mới. Nếu phụ huynh đã chuyển khoản, hãy import lại sao kê sau khi tách rồi chọn đúng đợt.`
- `message` của hộp thoại theo kiểu: `SELECTED` ghi `Batch hiện tại sẽ được hủy và tạo lại thành hai batch: khoản sẽ thanh toán và khoản còn lại.`; `EACH` giữ câu cũ.
- Nút Xác nhận tắt khi thiếu lý do, hoặc khi `SELECTED` mà `valid` là false.

- [ ] **Step 5: Gửi và hiện kết quả**

`submitRestructure` gửi `selectedFeeIds: splitFeeIds` chỉ khi `SELECTED`. Với `SELECTED`: báo `Đã tách đợt {batchNo} · {tiền} để thu` rồi mở thẳng `/admin/tuition-fees/payment-history/{result.batches[0].id}` bằng `router.push(withReturnTo(..., noticeReturnPath))`, không tải lại danh sách (đợt mới có thể nằm ngoài bộ lọc kỳ). `EACH` và gộp giữ thông báo cũ.

- [ ] **Step 6: Kiểm tra**

Run: `npm run test:payment-batch-bulk && npm run lint && npm run typecheck && npm run build`
Expected: tất cả PASS.

Trên trình duyệt (DB local, cần tài khoản đăng nhập):
1. Tách 2/4 khoản, màn hình mở chi tiết đợt 780.000 vừa tách; làm lại khi đang lọc một kỳ khác với khoản đã chọn.
2. Tại đó chuyển sang tiền mặt, tải biên lai: đúng 2 dòng, tổng 780.000.
3. Đợt còn lại vẫn ở tab Đang chờ và QR ra 780.000.
4. Kiểu từng khoản, gộp và `Tách tất cả` vẫn chạy như cũ.
5. Hộp thoại không vỡ ở màn hình rộng 375px.

- [ ] **Step 7: Cập nhật `11-current-system.md` và commit**

```bash
git add docs/11-current-system.md scripts/payment-batch-bulk.check.ts src/modules/finance/payments
git commit -m "feat(payment): choose fees to split in the pending batch dialog"
```

---

### Task 3: Hiện kỳ học phí khi chọn đợt đối soát

**Files:**
- Create: `src/modules/finance/bank/utils/batch-periods.ts`
- Modify: `src/modules/finance/bank/services/bank-csv.service.ts` (`PaymentBatchMatch`, `toPaymentBatchMatch`)
- Modify: `src/modules/finance/bank/components/BankReconciliationPanel.tsx` (kiểu `Batch`, thẻ đợt đã khớp, thẻ một đợt, thẻ gộp đợt, câu xác nhận)
- Modify: `package.json` (`"test:bank-batch-periods": "tsx scripts/bank-batch-periods.check.ts"`), `docs/03-api-contract.md` (hai trường mới trong đợt gợi ý)
- Test: `scripts/bank-batch-periods.check.ts`

**Interfaces:**
- Produces: `batchPeriods(allocations: Array<{ tuitionFee: { billingYear: number; billingMonth: number } }>): string`; `tuitionFee` trong `PaymentBatchMatch.allocations` có thêm `billingYear: number; billingMonth: number`; export `toPaymentBatchMatch`.

- [ ] **Step 1: Viết test**

```ts
const f = (billingYear: number, billingMonth: number) => ({ tuitionFee: { billingYear, billingMonth } });
assert.equal(batchPeriods([f(2027, 1), f(2026, 9), f(2026, 9), f(2026, 12)]), "2026-09, 2026-12, 2027-01");
// toPaymentBatchMatch giữ nguyên billingYear/billingMonth của từng khoản
```

- [ ] **Step 2: Chạy `npm run test:bank-batch-periods`, phải FAIL** (chưa có `batchPeriods`).

- [ ] **Step 3: Viết `batchPeriods`, thêm hai trường, hiện trên giao diện**

Mỗi thẻ thêm dòng `Kỳ: {batchPeriods(...)}`; thẻ gộp ghi kỳ của tất cả các đợt trong nhóm. Câu xác nhận của lựa chọn thủ công một đợt thêm `, kỳ {batchPeriods(...)}` sau tên học viên.

- [ ] **Step 4: Kiểm tra**

Run: `npm run test:bank-batch-periods && npm run test:bank-reconciliation-row-action && npm run lint && npm run typecheck && npm run build`
Expected: tất cả PASS.

- [ ] **Step 5: Commit**

```bash
git add package.json docs/03-api-contract.md scripts/bank-batch-periods.check.ts src/modules/finance/bank
git commit -m "feat(bank): show billing periods on reconciliation candidates"
```
