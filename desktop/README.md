# SignBridge AI — Desktop (Electron)

Vỏ ứng dụng Desktop nhẹ điều phối 2 màn hình:
- **Cửa sổ 1 (Màn hình chính):** Bàn Tiếp Nhận (`/reception`)
- **Cửa sổ 2 (Màn hình phụ nếu có, hoặc chia đôi màn hình):** Kiosk Bệnh Nhân (`/kiosk?kiosk=MAY-1`)
- Tự khởi chạy FastAPI backend (`.venv/bin/python -m uvicorn main:app`), cấp quyền Camera/MediaPipe tự động và tắt sạch backend khi đóng ứng dụng.

## Chạy ứng dụng Desktop

```bash
# 1. Đảm bảo frontend đã build
cd ../frontend && npm run build

# 2. Khởi động Electron Desktop
cd ../desktop && npm start
```

### Tùy chọn biến môi trường
- `SIGNBRIDGE_KIOSK_ID=MAY-2`: đặt mã màn hình bệnh nhân mặc định khi mở app (mặc định `MAY-1`).
- `SIGNBRIDGE_NO_FULLSCREEN=1`: không tự bật fullscreen trên màn hình phụ (tiện khi test).
- `SIGNBRIDGE_PORT=8000`: cổng backend (mặc định `8000`, tự dùng lại server nếu đã chạy sẵn).

