# QUY TẮC PHÁT TRIỂN & BẢO VỆ DỮ LIỆU DỰ ÁN (PROJECT RULES & DATA PROTECTION)

> **DÀNH CHO TẤT CẢ CÁC AI AGENT & DEVELOPER TIẾP NHẬN DỰ ÁN NÀY**  
> Dự án: **Watermark In Đơn Hàng (Chrome Extension Manifest V3)**  
> Mục tiêu tối thượng: **Bảo vệ toàn vẹn dữ liệu người dùng (lịch sử đơn hàng, cấu hình watermark, token) trong mọi tình huống phát triển, thêm tính năng hoặc sửa lỗi (fix bug).**

---

## 🛑 1. NGUYÊN TẮC BẤT DI BẤT DỊCH: BẢO VỆ DỮ LIỆU HIỆN TẠI (DATA PRESERVATION)

Người dùng thực tế đang sử dụng extension này để vận hành đóng hàng hàng ngày trên các sàn TMĐT (TikTok Shop, Shopee, Lazada...). Trên máy người dùng có thể đang lưu **hàng trăm/hàng nghìn đơn hàng PDF** trong IndexedDB dùng để đối soát khiếu nại.

### ❌ TUYỆT ĐỐI CẤM:
1. **CẤM xoá hoặc làm hỏng dữ liệu trong IndexedDB (`pw_archive`):**
   - Không được xoá database hoặc object store (`meta`, `data`).
   - Không được tự ý nâng version DB (`indexedDB.open(DB, version)`) mà không có migration tương thích ngược hoàn hảo. Không bao giờ được dùng logic `deleteObjectStore` khi nâng cấp version.
   - Không được thay đổi định dạng key (`id`) hay cấu trúc lưu trữ của `meta` và `data` store làm các phiên bản trước không đọc được.
2. **CẤM xoá hoặc ghi đè cấu hình đã lưu của người dùng trong Chrome Storage:**
   - `chrome.storage.local`: Lưu cấu hình watermark (`wmConfig`), thông tin cấu hình Telegram (`tg`), thời điểm quét dọn dẹp (`pwLastSweep`).
   - `chrome.storage.sync`: Lưu trạng thái bật/tắt tự động chặn (`interceptEnabled`), trạng thái bật/tắt lưu lịch sử (`archiveEnabled`), số ngày lưu trữ (`archiveDays`).
   - Khi cập nhật schema cấu hình: Luôn dùng `Object.assign()` hoặc toán tử fallback/default để giữ lại toàn bộ giá trị cũ của người dùng.
3. **CẤM xoá hoặc ghi đè bừa bãi các thư viện lõi:**
   - Thư mục `pdfjs/` (`pdf.min.js`, `pdf.worker.min.js`, `pdf-lib.min.js`) là các thư viện offline độc lập đã được bundle sẵn. Không tự ý xoá, thay thế bằng phiên bản không tương thích hoặc chuyển sang CDN online.
4. **CẤM các lệnh huỷ hoại mã nguồn hoặc môi trường:**
   - Không chạy các lệnh terminal mang tính huỷ hoại: `git reset --hard`, `git clean -fd`, `rmdir /s /q`, `Remove-Item -Recurse -Force` lên các thư mục dự án mà không có sự xác nhận của người dùng.

---

## 🏗️ 2. QUY TẮC KIẾN TRÚC & MÃ NGUỒN (ARCHITECTURE GUIDELINES)

Mọi thay đổi code tiếp theo phải tuân thủ nghiêm ngặt mô hình kiến trúc của dự án:

1. **Vị trí thực thi IndexedDB:**
   - Toàn bộ tương tác IndexedDB **bắt buộc phải chạy trong trang extension (`viewer/`, `history/`)**, tuyệt đối **KHÔNG chuyển vào Service Worker (`background.js`)**.
   - *Lý do:* Service Worker trên Manifest V3 tự động ngắt kết nối (idle/sleep) sau 30 giây, chuyển tác vụ DB vào đây sẽ gây lỗi treo giao dịch, khoá database hoặc mất dữ liệu khi đang ghi PDF dung lượng lớn.
2. **Nguyên tắc Offline-First:**
   - Extension này là công cụ cục bộ, tôn trọng quyền riêng tư của khách hàng. Không được chèn các script bên ngoài (remote scripts) vi phạm chính sách của Chrome Web Store (Manifest V3 cấm hoàn toàn remote hosted code).
   - Ngoại trừ tính năng đẩy bản sao lưu lên Telegram (người dùng tự cấu hình bot token của họ), không được gửi dữ liệu đơn hàng hay thông tin cá nhân lên bất kỳ máy chủ bên thứ ba nào.
3. **Giữ vững cơ chế Deduplication (Chống trùng đơn):**
   - Khi sửa logic lưu trữ trong `archive.js`, phải duy trì đầy đủ 4 tầng kiểm tra trùng lặp:
     1. Khớp SHA-256 Hash.
     2. Khớp URL in gần nhất trong 2 phút.
     3. Khớp bộ ba: `Cùng sàn + Cùng size bytes + Cùng mã đơn chính trong cùng một ngày`.
     4. Nhận diện file in gộp (subset đơn lẻ).

---

## 🧪 3. QUY TRÌNH KIỂM THỬ KHI PHÁT TRIỂN / FIX BUG (VERIFICATION CHECKLIST)

Trước khi bàn giao bất kỳ thay đổi nào cho người dùng, Agent phải tự kiểm tra:

- [ ] **Kiểm tra tính tương thích dữ liệu:** Dữ liệu lịch sử cũ trong trang `history.html` vẫn hiển thị đầy đủ, không bị trắng trang hay lỗi IndexedDB.
- [ ] **Kiểm tra cấu hình Watermark:** Mở `viewer/viewer.html`, các layer watermark cũ (chữ, logo, góc xoay, độ mờ) vẫn hiển thị chính xác như trước khi sửa code.
- [ ] **Kiểm tra luồng in ấn:** Chức năng in (`btnPrint`) và tạo file PDF (`btnDownload`) vẫn xuất đúng trang và khổ giấy, watermark rõ nét.
- [ ] **Kiểm tra chế độ máy in nhiệt:** Khi bật `thermalMode`, watermark chuyển màu đen đậm `#000000` đúng chuẩn.
- [ ] **Kiểm tra Console Logs:** Không có lỗi chưa bắt (unhandled exceptions) trong Console của Background Service Worker, Content Script hay Viewer.

---

## 📝 4. NGUYÊN TẮC THAY ĐỔI CODE (CODE MODIFICATION RULES)

1. **Giữ nguyên định dạng & Chú thích:** Giữ nguyên các chú thích tiếng Việt hiện có trong code, không xoá các đoạn ghi chú giải thích lý do xử lý edge cases của Shopee/TikTok/Lazada.
2. **Sửa đổi tối thiểu (Minimal Impact):** Chỉ thay đổi đúng vùng code cần sửa hoặc thêm tính năng, không tái cấu trúc (refactor) lan man làm thay đổi hành vi đã ổn định.
3. **Tương thích ngược (Backward Compatibility):** Mọi hàm mới phải chấp nhận tham số cũ và có fallback an toàn.
