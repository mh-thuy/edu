# PDF design

Notice và receipt là snapshot PDF. Notice chứa fee items, totals, due date, bank account, transfer content và VietQR. Receipt PDF khổ A5 dọc dùng mẫu màu của trung tâm (nền kem, xanh navy, viền vàng): tên trung tâm và khẩu hiệu, tiêu đề `BIÊN LAI THU HỌC PHÍ`, học viên, lớp, môn học, số biên lai, ngày thu, bảng `STT / Kỳ học / Nội dung thu / Số tiền`, tổng cộng, dấu `ĐÃ NHẬN THANH TOÁN` và lời cảm ơn. PDF không hiển thị mã học sinh, mã khoản thu, người nộp, phương thức, mã giao dịch và số tiền bằng chữ; snapshot vẫn giữ nguyên dữ liệu.

- `Lớp` lấy phần bắt đầu từ chữ số trong tên lớp (`ANH VĂN 7A5` → `7A5`); tên không có chữ số thì hiển thị nguyên tên.
- `Lần thứ N` là số thứ tự của kỳ trong các kỳ học phí của học viên tại lớp đó, không tính khoản `CANCELLED`/`EXEMPTED`. Giá trị được tính khi xuất PDF, không lưu trong snapshot; khoản không còn hợp lệ thì bỏ nhãn này.
- Giảm giá/phụ thu hiển thị dưới nội dung thu của từng khoản.
- Thanh toán một phần hiển thị `SỐ TIỀN THU LẦN NÀY` và lời cảm ơn không ghi "hoàn thành học phí đúng hạn".
- Nhiều khoản thu thì bảng tự sang trang; tổng cộng và dấu xác nhận nằm ở trang cuối.

Tải/in lại biên lai cũ dùng bố cục mới mà không đổi dữ liệu snapshot. Asset storage phải qua adapter, không coi `public` runtime local là storage bền vững. PDF download phải có authorization.
