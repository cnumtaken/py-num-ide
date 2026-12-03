# Py-num IDE

Trình code Python gọn nhẹ cho Windows, làm riêng cho việc học và luyện thi Tin học.

- **Chạy code** (F5) với terminal có ô nhập `input()`, lỗi có gợi ý tiếng Việt, bấm vào số dòng để nhảy tới chỗ lỗi.
- **Chạy từng dòng** (F10): xem dòng nào sắp chạy, biến đổi giá trị ra sao, từng lớp đệ quy.
- **Đoán kết quả**: tự đoán output rồi so sánh từng dòng với kết quả thật.
- **Kéo thả**: kéo tab để sắp xếp, kéo tệp giữa các thư mục, thả tệp từ Explorer vào cây thư mục (chép vào) hoặc vào khung code (mở ra).
- **Ctrl+P** mở nhanh tệp theo tên; F2/Delete/mũi tên trong cây thư mục.
- **Cài đặt** theo nhóm: chủ đề, cỡ giao diện, font, khoảng cách dòng, giảm chuyển động, cách gợi ý code, terminal.
- **Đăng nhập GitHub** và đồng bộ code qua một Gist bí mật.
- **Tự cập nhật**: tải bản mới ở chế độ nền, cài khi đóng app.
- Giao diện tiếng Anh (mặc định) hoặc tiếng Việt: Cài đặt → Giao diện → Ngôn ngữ.
- Kèm sẵn Python 3.12. Cài thêm thư viện ở trang **Packages** (Ctrl+Shift+X): có danh sách gợi ý kèm biểu tượng, hoặc gõ tên bất kỳ gói nào trên PyPI, hoặc bấm nút cài ngay khi chạy báo thiếu thư viện.

## Tải về

Vào [Releases](https://github.com/cnumtaken/py-num-ide/releases/latest) và tải `Py-num-IDE-Setup-x.y.z.exe`.

Windows có thể hiện cảnh báo SmartScreen vì app chưa có chữ ký số: bấm **More info → Run anyway**.

## Phát hành bản mới

1. Sửa `version` trong `package.json` (ví dụ `1.0.1`).
2. Commit và push lên nhánh `main`.
3. GitHub Actions sẽ tự build `.exe`, tạo release `v1.0.1` và đăng file cài lên đó. App đã cài sẽ tự thấy bản mới.

Cũng có thể chạy tay: tab **Actions → Build & Release (Windows) → Run workflow**.

## Chạy khi phát triển

```bash
npm install
npm start
```

Khi chạy bằng `npm start`, app dùng Python của máy (`py -3` trên Windows).
