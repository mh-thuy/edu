-- Sửa ngày bị đảo ngày/tháng (12/11 -> 11/12) do file sao kê 12112026.xlsx và 13112026.xlsx.
-- Chạy trên local:
--   docker compose exec -T postgres psql -U $POSTGRES_USER -d $DB_NAME -v ON_ERROR_STOP=1 < scripts/sql/fix-swapped-bank-payment-dates.sql
-- Script chạy trong một transaction và tự ROLLBACK nếu số dòng không khớp kỳ vọng.
-- Muốn xem thử mà không ghi: đổi COMMIT ở cuối thành ROLLBACK.

BEGIN;

-- Đảo lại ngày/tháng theo giờ Việt Nam, giữ nguyên giờ phút giây.
CREATE FUNCTION pg_temp.unswap(ts timestamptz) RETURNS timestamptz AS $$
  SELECT make_timestamptz(
    extract(year  FROM ts AT TIME ZONE 'Asia/Ho_Chi_Minh')::int,
    extract(day   FROM ts AT TIME ZONE 'Asia/Ho_Chi_Minh')::int,   -- ngày thành tháng
    extract(month FROM ts AT TIME ZONE 'Asia/Ho_Chi_Minh')::int,   -- tháng thành ngày
    extract(hour  FROM ts AT TIME ZONE 'Asia/Ho_Chi_Minh')::int,
    extract(minute FROM ts AT TIME ZONE 'Asia/Ho_Chi_Minh')::int,
    extract(second FROM ts AT TIME ZONE 'Asia/Ho_Chi_Minh'),
    'Asia/Ho_Chi_Minh')
$$ LANGUAGE sql IMMUTABLE;

-- 1) Payment chuyển khoản có ngày thu muộn hơn ngày tạo hơn 1 ngày, và ngày sau khi đảo
--    hợp lý (không muộn hơn lúc xác nhận, không sớm hơn lúc tạo quá 3 ngày).
CREATE TEMP TABLE fix_payments ON COMMIT DROP AS
SELECT p.id, p.payment_batch_id, p.payment_date AS old_date, pg_temp.unswap(p.payment_date) AS new_date
FROM tuition_payments p
WHERE p.payment_status = 'SUCCESS'
  AND p.payment_method = 'BANK_TRANSFER'
  AND p.payment_date > p.created_at + interval '1 day'
  AND extract(day FROM p.payment_date AT TIME ZONE 'Asia/Ho_Chi_Minh') <= 12
  AND pg_temp.unswap(p.payment_date) <= COALESCE(p.confirmed_at, p.created_at)
  AND pg_temp.unswap(p.payment_date) >= p.created_at - interval '3 days';

DO $$ BEGIN
  IF (SELECT count(*) FROM fix_payments) <> 69 THEN
    RAISE EXCEPTION 'Kỳ vọng 69 payment, tìm thấy %', (SELECT count(*) FROM fix_payments);
  END IF;
END $$;

UPDATE tuition_payments p SET payment_date = f.new_date
FROM fix_payments f WHERE p.id = f.id;

-- 2) Lô thanh toán: chỉ sửa lô có ngày trùng đúng ngày sai của payment.
UPDATE payment_batches b SET payment_date = pg_temp.unswap(b.payment_date)
WHERE b.id IN (SELECT payment_batch_id FROM fix_payments)
  AND b.payment_date IN (SELECT old_date FROM fix_payments);

-- 3) Dòng sao kê import từ hai file bị đảo (ngày giao dịch muộn hơn ngày import hơn 1 ngày).
--    transaction_hash không đổi vì các dòng này đều có bank_transaction_no.
CREATE TEMP TABLE fix_rows ON COMMIT DROP AS
SELECT r.id FROM bank_statement_import_rows r
JOIN bank_statement_import_sessions s ON s.id = r.session_id
WHERE r.transaction_date > s.created_at + interval '1 day'
  AND r.bank_transaction_no IS NOT NULL
  AND extract(day FROM r.transaction_date AT TIME ZONE 'Asia/Ho_Chi_Minh') <= 12
  AND pg_temp.unswap(r.transaction_date) <= s.created_at;

DO $$ BEGIN
  IF (SELECT count(*) FROM fix_rows) <> 48 THEN
    RAISE EXCEPTION 'Kỳ vọng 48 dòng sao kê, tìm thấy %', (SELECT count(*) FROM fix_rows);
  END IF;
END $$;

UPDATE bank_statement_import_rows r SET transaction_date = pg_temp.unswap(r.transaction_date)
WHERE r.id IN (SELECT id FROM fix_rows);

-- Kiểm tra sau khi sửa: không còn payment nào có ngày thu ở tương lai so với lúc tạo.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM tuition_payments
             WHERE payment_status = 'SUCCESS' AND payment_method = 'BANK_TRANSFER'
               AND payment_date > created_at + interval '1 day') THEN
    RAISE EXCEPTION 'Vẫn còn payment chuyển khoản có ngày thu ở tương lai';
  END IF;
END $$;

COMMIT;
