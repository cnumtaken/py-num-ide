# Py-num IDE

Trình code Python gọn nhẹ cho Windows, làm riêng cho việc học và luyện thi Tin học.

- **Chạy code** (F5) với terminal có ô nhập `input()`, lỗi có gợi ý tiếng Việt, bấm vào số dòng để nhảy tới chỗ lỗi.
- **Chạy từng dòng** (F10): xem dòng nào sắp chạy, biến đổi giá trị ra sao, từng lớp đệ quy.
- **Đoán kết quả**: tự đoán output rồi so sánh với kết quả thật; có sẵn câu đố kiểu đề thi THPT.
- **Đăng nhập GitHub** và đồng bộ code qua một Gist bí mật.
- **Tự kiểm tra cập nhật** từ GitHub Releases.
- Kèm sẵn Python 3.12, không cần cài thêm.

## Tải về

Vào [Releases](https://github.com/cnumtaken/py-num-ide/releases/latest) và tải `Py-num-IDE-Setup-x.y.z.exe`.

Windows có thể hiện cảnh báo SmartScreen vì app chưa có chữ ký số: bấm **More info → Run anyway**.

## Phát hành bản mới

1. Sửa `version` trong `package.json` (ví dụ `1.0.1`).
2. Commit, rồi tạo tag cùng số: `git tag v1.0.1 && git push --tags`.
3. GitHub Actions sẽ tự build `.exe` và đăng lên Releases. App đã cài sẽ tự thấy bản mới.

## Chạy khi phát triển

```bash
npm install
npm start
```

Khi chạy bằng `npm start`, app dùng Python của máy (`py -3` trên Windows).
