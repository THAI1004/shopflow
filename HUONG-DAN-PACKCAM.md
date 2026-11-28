# PackCam — Quay video đóng hàng

Bản này mở trực tiếp bàn quay sau khi đăng nhập. Không cần extension, nhập đơn hoặc đồng bộ Shopee.

## Sử dụng

1. Bấm Tiếp tục bằng Google. Không dùng mật khẩu riêng.
2. Vào Tài khoản, kết nối Google Drive của chính tài khoản đó. Ứng dụng tạo thư mục gốc riêng.
3. Chọn 480p hoặc 720p, bật micro nếu cần. Bấm Bắt đầu phiên quay một lần.
4. Đưa mã vận đơn (mã vạch hoặc QR chứa mã vận đơn) vào camera. Mã đọc ổn định sẽ bắt đầu video và phát thông báo.
5. Đưa mã mới: hoàn tất video trước rồi bắt đầu video của mã mới. Quét lại mã đang quay không tách video.
6. Kiện cuối cùng: bấm Kết thúc phiên & lưu.
7. Kho video lọc theo ngày, tìm mã, xem lại và tải bản dự phòng.

Cấu trúc Drive: thư mục tài khoản / YYYY-MM-DD / MA_VAN_DON.mp4 (hoặc .webm tùy trình duyệt). Quay lại cùng mã tạo tệp mới có cùng tên; không ghi đè bản trước.

## Triển khai

Giữ Node + MySQL và các biến môi trường của ShopFlow hiện có. Build: npm ci && npm run build. Start: node server/migrate.mjs && node app.js. Không xóa database cũ.

Google OAuth: bật Google Drive API, loại Web Application, redirect URI chính xác: https://TEN-MIEN-CUA-BAN/api/drive/callback. Đặt GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET và APP_ORIGIN ở máy chủ. APP_SECRET phải ổn định để giải mã kết nối đã lưu. Nếu ứng dụng Google ở chế độ Testing, thêm email cần dùng vào Test users.

Mỗi tài khoản có vùng video riêng theo user ID, độc lập các shop cũ. Kết nối Google được lưu mã hóa phía máy chủ. Chỉ dán link thư mục Drive chưa đủ để cấp quyền: thư mục phải truy cập được bằng quyền drive.file của ứng dụng. Thư mục tự tạo khi kết nối luôn là lựa chọn mặc định; các link ngoài phạm vi cấp quyền sẽ báo lỗi, không đổi thư mục.

## Lưu tạm và giới hạn

Video nén trực tiếp khi quay. 480p mục tiêu 0.6 Mbps (~5 MB/phút), 720p 1 Mbps (~8 MB/phút); chất lượng thực tế tùy camera và trình duyệt. Tệp tối đa 128 MB mỗi video; khi quá giới hạn, giữ bản thiết bị để tải dự phòng. Máy chủ nhận tối đa hai upload đồng thời.

Đoạn ghi được lưu IndexedDB từng giây. Chỉ xóa bản chờ sau khi Drive xác nhận nhận đủ byte. Mất mạng: giữ trang và thử đồng bộ lại. Nếu trang bị đóng/khóa màn hình, lần mở lại có thể khôi phục các đoạn đã ghi; cần xem lại video gián đoạn trước khi tải lên. Không bảo đảm khôi phục phần chưa kịp ghi xuống thiết bị.

Giữ trang ở phía trước khi quay, tránh khóa màn hình. Wake Lock được yêu cầu khi trình duyệt hỗ trợ. iPhone có thể không hỗ trợ rung; thông báo dùng âm thanh và lời đọc, phụ thuộc âm lượng và chính sách trình duyệt. Nên thử một kiện trước khi dùng cả ca.

Google Drive phải còn đủ dung lượng. Render miễn phí không có ổ đĩa bền vững: bản chờ trên thiết bị phải được giữ tới khi Drive xác nhận. Chính sách dọn video 30 ngày hiện có tiếp tục áp dụng nếu tác vụ maintenance được bật.

## Kiểm thử

Build TypeScript + Vite. Kiểm thử mã vạch/QR, ngày tại mốc qua nửa đêm, quyền truy cập tài khoản, ghi mã không nhập đơn, hàng đợi theo tài khoản, khôi phục đoạn gián đoạn, upload Drive thiếu byte/lỗi, kiểm tra thư mục có quyền ghi.

Chưa chứng nhận phiên quay liên tiếp trên iPhone thật và tài khoản Drive sản xuất trong môi trường này. Cần kiểm tra camera và OAuth thực tế sau triển khai.

## Google login mới

Khai báo cả hai Authorized redirect URIs cho môi trường local:
- http://127.0.0.1:5174/api/auth/google/callback
- http://127.0.0.1:5174/api/drive/callback

Khi triển khai, thêm hai URI tương tự với tên miền HTTPS của ứng dụng. Đăng nhập chỉ xin openid/email/profile; Drive xin riêng sau đăng nhập. Dùng thư viện google-auth-library xác minh token, PKCE và state một lần gắn với cookie trình duyệt. Email Gmail đã được Google xác minh liên kết lại tài khoản cũ để giữ video. Email bên thứ ba đã tồn tại cần xác minh riêng, không tự ghép.

Nếu không còn secret cũ: tạo Web client mới và lưu Client ID/Secret khi hộp thoại tạo hiện ra. Không xóa client cũ đang dùng cho Render. Không commit secret vào Git. Điền GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET trong .env local hoặc Environment của Render, rồi khởi động lại. Nút đăng nhập sẽ bị khóa khi chưa cấu hình.
