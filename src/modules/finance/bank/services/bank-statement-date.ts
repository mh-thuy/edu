/**
 * Sao kê ngân hàng không thể có giao dịch ở tương lai. Ngày nằm ở tương lai thường do
 * file Excel bị đảo ngày/tháng (vd. 12/11 thành 11/12), nên từ chối thay vì lưu sai.
 * Cho phép đến hết ngày hôm nay (giờ VN) để tránh lệch đồng hồ.
 */
export function assertNotFutureTransactionDate(transactionDate: Date, now = new Date()) {
  const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const vietnamNow = now.getTime() + VIETNAM_OFFSET_MS;
  const endOfTodayUtc = Math.floor(vietnamNow / DAY_MS) * DAY_MS + DAY_MS - VIETNAM_OFFSET_MS;
  if (transactionDate.getTime() >= endOfTodayUtc) {
    throw new Error(
      "Ngày giao dịch nằm ở tương lai, có thể file Excel bị đảo ngày/tháng. Hãy kiểm tra định dạng ngày trong file",
    );
  }
}
