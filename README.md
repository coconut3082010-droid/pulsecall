# PulseCall — Ứng dụng Nhắn tin & Gọi điện Serverless (100% P2P WebRTC)

**PulseCall** là ứng dụng web nhắn tin, gửi tệp/ảnh, gọi thoại, gọi video và chia sẻ màn hình hoạt động hoàn toàn **serverless** (không cần tự dựng backend hay cơ sở dữ liệu). Mọi dữ liệu được truyền trực tiếp giữa các trình duyệt thông qua **WebRTC** (sử dụng PeerJS cloud signaling và STUN công cộng).

## Tính năng chính
- **Nhắn tin P2P tức thì**: Gửi tin nhắn văn bản, biểu tượng cảm xúc, hiển thị trạng thái trực tuyến và đang nhập (`đang nhập...`).
- **Gửi ảnh & tệp tin**: Hỗ trợ gửi ảnh (có xem phóng to) và các loại tệp (tối đa 10MB) trực tiếp qua WebRTC DataChannel.
- **Gọi thoại & Gọi Video HD**: Đổ chuông bằng Web Audio API, hỗ trợ chấp nhận / từ chối, nhận chỉ bằng âm thanh, tắt/bật mic, tắt/bật camera, bộ đếm thời gian, chế độ toàn màn hình.
- **Chia sẻ màn hình**: Chuyển đổi mượt mà giữa camera và màn hình trong lúc đang gọi.
- **Kết nối 1 chạm**: Chia sẻ **ID** hoặc **Link mời** (`?peer=ID`) để kết nối ngay, kèm nút mở nhanh tab thứ 2 để thử nghiệm trên cùng một máy.
- **Lưu trữ cục bộ**: Hồ sơ cá nhân, giao diện sáng/tối, danh bạ và lịch sử trò chuyện lưu trực tiếp trên trình duyệt (`localStorage`).

## Cách chạy trên máy cục bộ

Vì trình duyệt yêu cầu ngữ cảnh bảo mật (`localhost` hoặc `HTTPS`) để cấp quyền micro/camera, hãy chạy bằng bất kỳ static server nào:

### Cách 1: Dùng Python (có sẵn trên hầu hết máy)
```bash
python -m http.server 8080
```
Sau đó mở trình duyệt tại: `http://localhost:8080`

### Cách 2: Dùng Node.js
```bash
npx serve -l 8080
```

## Deploy miễn phí (100% Serverless Static Hosting)
Chỉ cần tải toàn bộ thư mục này lên **GitHub Pages**, **Netlify Drop**, **Vercel** hoặc **Cloudflare Pages** — không cần cấu hình backend hay biến môi trường.
