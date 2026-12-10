# Hướng dẫn bảo vệ mã nguồn và giải mã gói extension

Tài liệu này hướng dẫn cách sử dụng bộ công cụ trong `tools/encrypt/` để làm rối (obfuscate), mã hóa AES-256-CBC cho mã nguồn JavaScript của extension trước khi phát hành, cũng như cách giải mã kiểm tra gói `plugin.zip`.

> [!NOTE]
> Tài liệu này áp dụng cho việc **bảo vệ và kiểm tra gói mã nguồn của chính bạn**. Nếu bạn cần giải mã dữ liệu bài viết/chương truyện từ trang web đích, xem [Các mô hình giải mã nội dung trang nguồn](./DECRYPTION_PATTERNS.md).

---

## Chính sách xuất bản bắt buộc

- **Tách biệt nguồn và bản phát hành**: Toàn bộ mã nguồn (`src/`, `plugin.json`) phát triển tại `extensions-src/<type>/<slug>/` (`gitignored`). Thư mục công khai `extensions/<type>/<slug>/` chỉ được phép chứa **`plugin.zip`** và **`icon.png`** — tuyệt đối không đưa `src/` hay `plugin.json` lên kho công khai.
- **Bắt buộc mã hóa qua pipeline khi xuất bản**: Mọi gói `plugin.zip` đưa vào `extensions/` phải được đóng gói bằng `npm run encrypt:pipeline`:
  - **`--v1` (Mặc định)**: Áp dụng cho toàn bộ extension thông thường khi không chỉ định cờ phiên bản.
  - **`--v2` (Cá biệt)**: Chỉ định tường minh `--v2` đối với các extension cần cơ chế mã hóa v2 nâng cao.
- **Thực thi thủ công khi phát hành**: Việc chạy `encrypt:pipeline` để xuất bản do người duy trì thực hiện chủ động; AI Agent không tự ý chạy bước mã hóa/xuất bản nếu chưa được yêu cầu rõ.

---

## Tổng quan bộ công cụ `tools/encrypt/`

Thư mục `tools/encrypt/` gồm 5 công cụ đơn nhiệm, tương ứng với các script trong `package.json`:

| Công cụ | Lệnh `npm run` | Cú pháp trực tiếp | Chức năng duy nhất |
| :--- | :--- | :--- | :--- |
| `pipeline.js` | `npm run encrypt:pipeline -- <ext-src-dir> [--v1\|--v2] [--publish]` | `node tools/encrypt/pipeline.js <ext-src-dir> [--v1\|--v2] [--no-obfuscate] [--publish]` | Chạy trọn gói 3 bước trên thư mục tạm: Làm rối → Mã hóa (`v1` mặc định, `v2` cá biệt) → Đóng gói `plugin.zip` (thêm `--publish` để chép `plugin.zip` + `icon.png` sang `extensions/<type>/<slug>/`) |
| `check-published.js` | `npm run encrypt:check` | `node tools/encrypt/check-published.js [--json] [--strict]` | Kiểm tra chỉ đọc toàn bộ `plugin.zip` theo `plugin.json` gốc (nhóm theo `type`), báo gói nào chưa mã hóa mà không sửa tệp |
| `obfuscate.js` | `npm run encrypt:obfuscate -- <ext-dir>` | `node tools/encrypt/obfuscate.js <ext-dir>` | Biến đổi `src/*.js` thành `src/*.bundle.js` đã làm rối bằng `javascript-obfuscator` |
| `encrypt.js` | `npm run encrypt:aes -- <ext-dir>` | `node tools/encrypt/encrypt.js <ext-dir>` | Mã hóa `src/*.bundle.js` thành `src/*.encrypted.js` và cập nhật `plugin.json` (`metadata.encrypt = true`) |
| `remote-encrypt.js` | `npm run encrypt:remote -- <ext-dir\|zip>` | `node tools/encrypt/remote-encrypt.js <ext-dir\|zip> [--replace] [--rebuild] [--output <file>]` | Đóng gói và gửi lên dịch vụ mã hóa trực tuyến để nhận về gói ZIP đã mã hóa |
| `decoder.js` | `npm run encrypt:decode -- <input.zip>` | `node tools/encrypt/decoder.js <input.zip> [-o <output.zip>] [-v]` | Giải mã và kiểm tra gói `.zip` extension đã mã hóa |

---

## Quy trình mã hóa cục bộ tiêu chuẩn

### Chạy tự động bằng một lệnh (Khuyến nghị)

```bash
# Đóng gói mã hóa v1 (mặc định) và xuất plugin.zip + icon.png sang thư mục public extensions/
npm run encrypt:pipeline -- extensions-src/novel/kychi_truyencv --publish

# Đóng gói mã hóa v2 (cá biệt) và xuất sang extensions/
npm run encrypt:pipeline -- extensions-src/novel/kychi_truyencv --v2 --publish
```

Lệnh trên tự động thực hiện tuần tự trên một bản sao tạm (không làm bẩn `extensions-src/`):

1. **Làm rối (`obfuscate.js`)**: Đọc các tệp `src/*.js` gốc và sinh các tệp đã làm rối.
2. **Mã hóa (`encrypt.js`)**:
   - Đọc khóa và tham số mã hóa từ tệp `.env` (khởi tạo từ `.env.example`, không lưu secret trong kho mã nguồn).
   - Hỗ trợ hai phiên bản đóng gói qua cờ `--v1` (mặc định) hoặc `--v2` (cá biệt).
   - Đọc `metadata.source` và `metadata.author` từ `plugin.json`, ghi tệp `src/*.encrypted.js`, đặt `metadata.encrypt = true` và trỏ các khóa trong `plugin.json.script` sang tệp `.encrypted.js`.
3. **Đóng gói (`buildExtensionZip`)**: Xuất `plugin.zip` hoàn chỉnh vào thư mục nguồn; nếu có cờ `--publish`, tự động sao chép duy nhất `plugin.zip` và `icon.png` sang `extensions/<type>/<slug>/`.

> [!NOTE]
> Trước khi chạy `encrypt:aes`, `encrypt:pipeline` hoặc `encrypt:decode`, sao chép `.env.example` thành `.env` và điền đầy đủ các biến cấu hình cục bộ tương ứng với phiên bản cần dùng.

---

## Kiểm tra và giải mã gói `.zip` (`decoder.js`)

Công cụ `tools/encrypt/decoder.js` dùng để kiểm chứng gói `plugin.zip` sau khi mã hóa hoặc phục hồi mã nguồn từ gói `.zip` đã đóng gói (tự động nhận diện `v1`/`v2` theo cấu hình `.env`).

```bash
# Giải mã gói plugin.zip (mặc định xuất ra <name>_decoded.zip cùng thư mục)
npm run encrypt:decode -- extensions/novel/kychi_truyencv/plugin.zip

# Chỉ định đường dẫn tệp ZIP đầu ra và bật log chi tiết
node tools/encrypt/decoder.js extensions/novel/kychi_truyencv/plugin.zip -o ./decoded.zip -v
```

> [!IMPORTANT]
> **Chỉ hỗ trợ giải mã tệp `.zip`**: `decoder.js` từ chối đầu vào là tệp `.js` đơn lẻ vì cần `metadata.source` và `metadata.author` nằm trong `plugin.json` bên trong gói `.zip` cùng cấu hình `.env`.

---

## Ba lưu ý quan trọng khi phát hành extension mã hóa

### 1. Ràng buộc với tệp nạp động qua `load("config.js")`

> [!CAUTION]
> Ứng dụng vBook chỉ tự động giải mã các tệp script được khai báo trực tiếp trong đối tượng `"script"` của `plugin.json` (hoặc khi toàn bộ gói được đóng gói qua cơ chế mã hóa đồng bộ). Nếu một tệp phụ trợ đã bị mã hóa nhưng không được runtime giải mã trước khi `load()` thực thi, engine sẽ báo lỗi cú pháp ngay lập tức.

- **Cách xử lý**: Giữ `config.js` ở dạng mã JavaScript hợp lệ (chỉ làm rối bằng `obfuscate.js`, không mã hóa AES riêng lẻ nếu `config.js` không nằm trong cơ chế tự giải mã), hoặc gộp (inline) nội dung `config.js` vào từng script trước khi chạy `encrypt.js`.

### 2. Khớp tuyệt đối `metadata.source` và `metadata.author`

- Khóa AES được tính từ `metadata.source` và `metadata.author` ngay tại thời điểm chạy `encrypt.js`.
- Nếu bạn sửa `source` hoặc `author` trong `plugin.json` sau khi đã sinh `*.encrypted.js` (kể cả việc thêm hay bớt dấu `/` ở cuối URL nguồn), ứng dụng sẽ sinh ra khóa khác và giải mã thất bại. Khi đổi `source` hoặc `author`, luôn chạy lại `npm run encrypt:pipeline` từ mã nguồn `.js` gốc.

### 3. Phòng tránh giá trị chuỗi `"null"` / `"undefined"` từ Settings Bridge

- Khi người dùng để trống một ô cấu hình tùy chọn trong ứng dụng, một số phiên bản Settings Bridge có thể tiêm chuỗi `"null"` hoặc `"undefined"` thay vì chuỗi rỗng `""`.
- Luôn khai báo `"default": ""` cho các trường `input` trong `plugin.json.config` và kiểm tra giá trị cấu hình cẩn thận trong script:

```javascript
function isValidSetting(value) {
    if (!value) return false;
    let text = String(value).trim();
    return text !== "" && text.toLowerCase() !== "null" && text.toLowerCase() !== "undefined";
}
```
