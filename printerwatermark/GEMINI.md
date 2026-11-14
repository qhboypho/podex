# GEMINI & ANTIGRAVITIY PROJECT RULES

Xem chi tiết bộ quy tắc phát triển và bảo vệ dữ liệu bắt buộc tại [AGENTS.md](file:///d:/vibecode/podex/printerwatermark/AGENTS.md).

## YÊU CẦU CỐT LÕI KHI PHÁT TRIỂN / FIX BUG DỰ ÁN NÀY:
1. **TUYỆT ĐỐI KHÔNG LÀM MẤT DỮ LIỆU CŨ:**
   - Dữ liệu lịch sử đơn in trong IndexedDB (`pw_archive`: store `meta` và `data`) của người dùng phải được bảo toàn 100%.
   - Không được xoá hay ghi đè mất các key trong `chrome.storage.local` (`wmConfig`, `tg`) và `chrome.storage.sync` (`interceptEnabled`, `archiveEnabled`, `archiveDays`).
2. **KHÔNG CHUYỂN INDEXEDDB VÀO SERVICE WORKER:** Tác vụ IndexedDB bắt buộc giữ ở trang extension (`viewer`, `history`), không chuyển vào `background.js` do MV3 Service Worker hay ngủ ngắt kết nối.
3. **KHÔNG THAY THẾ HOẶC XOÁ CÁC FILE TRONG `pdfjs/`:** Duy trì tính năng hoạt động offline 100%.
4. **THỰC HIỆN BACKWARD COMPATIBILITY:** Luôn đảm bảo code mới đọc được dữ liệu cũ và có giá trị mặc định fallback an toàn.
