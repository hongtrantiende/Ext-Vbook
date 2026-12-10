# Kết nối tới app vBook trên điện thoại (từ sandbox / máy khác)

Ghi lại cách agent thật đã cài và cập nhật nguồn cho app vBook trên điện thoại từ cloud
sandbox, kèm những điểm dễ hiểu sai. Không chứa credential — URL và mật khẩu do người dùng
cấp từng phiên.

## 1. Hai giao thức khác nhau, cùng một cổng

App vBook có dịch vụ web (mặc định cổng `1122`). Nó nói **hai** họ đường dẫn:

| Họ đường dẫn | Ai dùng | Tình trạng trên app điện thoại |
|---|---|---|
| `/extension/connect`, `/extension/install`, `/extension/build`, `/extension/test` | `.agents/skills/vbook-extensions/scripts/vbook.js` (giao thức dev-server) | `/extension/connect` → **404**; `POST /extension/*` → `{"code":404}` (GET trả 405 nên tưởng là có route). Vì vậy `npm run vbook:connect|test|build|install` **không dùng được** với app điện thoại. |
| `/api/...` | REST của chính app | Dùng được, đây là đường thật để làm việc |

Đừng mất thời gian sửa `vbook.js` hay `servers.json` để ép giao thức dev-server chạy — nó
không tồn tại trong app. Gọi thẳng `/api/...`.

## 2. Cho sandbox với tới điện thoại

Điện thoại đứng sau CGNAT nên sandbox không gọi trực tiếp được. Cách đã dùng: người dùng bật
dịch vụ web trong app rồi chạy một **quick tunnel** (`cloudflared tunnel --url http://127.0.0.1:1122`),
tunnel thêm Basic auth, và gửi đúng 3 dòng:

```
url  = https://<ten-ngau-nhan>.trycloudflare.com
user = ...
pass = ...
```

Hai điều cần nhớ:

- **URL chỉ sống tạm.** Quick tunnel đổi tên host mỗi lần chạy lại; host cũ trả `NXDOMAIN`.
  Khi mọi request hỏng với lỗi resolve/timeout, hãy xin URL mới thay vì đoán.
- **Thiết bị trả lời rất chậm khi app bị đưa xuống nền** (đã đo ~55 s cho một `GET`).
  Đặt `--max-time` cao (60–240 s). Nếu một `POST` bị timeout, **đừng gửi lại ngay** — hãy `GET`
  để xem app đã nhận lệnh chưa.

## 3. Đường dẫn `/api` đã kiểm chứng

| Lệnh | Ý nghĩa |
|---|---|
| `GET /api/settings/sources` | `{code, data:{installed[], repos[]}}` — trạng thái nguồn đã cài và repo đang có |
| `GET /api/settings/sources/store` | Kho nguồn công khai (lớn, vài trăm KB) |
| `GET /api/sources` | Nguồn đang dùng cho màn đọc |
| `POST /api/settings/sources/install` `{"path": "<url zip>"}` | **Cài/cập nhật một nguồn, không phá gì.** `path` là URL thẳng tới `plugin.zip` hoặc đường dẫn tệp trên máy. App nối lại theo **`path`**: cùng `path` thì thay bản cũ tại chỗ, nhưng cùng tên mà `path` khác (ví dụ URL nhánh rồi URL commit-SHA) sẽ tạo **một mục mới song song** — id khác, version khác nhau. |
| `POST /api/settings/sources/preview` `{"path": "<url zip>"}` | Xem trước một nguồn |
| `POST /api/settings/repos/add` `{"path": "<url plugin.json>"}` | Thêm repo/catalog |
| `POST /api/settings/sources/import` (multipart `file=@x.zip`) | **Đã hai lần làm app đặt lại danh mục**: repos 3 → 1, nguồn đã cài 25 → 2. Chỉ dùng khi thật sự cần. |

Hai lưu ý an toàn:

- **Chụp `GET /api/settings/sources` trước mọi `POST`** và giữ lại JSON — nó là bản duy nhất
  cho phép khôi phục (`path` của từng nguồn).
- **Một `POST /api/settings/sources/install` bị Cloudflare 524 (origin timeout) cũng có thể để
  lại trạng thái đặt lại một phần**: có lần sau đó repos còn 1 và chính nguồn vừa cài biến mất.
  Vì vậy sau mỗi lệnh ghi, luôn đọc lại `GET /api/settings/sources` và so với ảnh chụp trước khi
  báo thành công. Khôi phục rất nhanh: `repos/add` cho từng repo thiếu rồi `install` lại theo
  `path` đã lưu.

Không có route xóa/gỡ/toggle: `remove|delete|uninstall|disable|enable|toggle|update|edit` đều
404, `DELETE`/`PUT` cũng vậy. Muốn bỏ một nguồn phải làm tay trong app.

### Cách khôi phục sau một lần import phá danh mục

1. `GET /api/settings/sources` (trước khi import) và giữ lại JSON — nó có `path` của mọi nguồn.
2. `POST /api/settings/repos/add` cho từng repo cũ.
3. `POST /api/settings/sources/install {"path": ...}` cho từng nguồn theo `path` đã lưu.
4. Nguồn cài từ tệp trên máy (`content://...`, `/data/user/0/...`) không cài lại bằng API được:
   thay bằng đúng URL trong store của nó.
5. Kiểm tra lại: số nguồn đã cài và số repo phải khớp trước/sau, không có mục nào thiếu.

Bài học: **luôn dùng `install {"path": <url>}`**, chỉ dùng `import` khi người dùng đồng ý.

## 4. Luồng cập nhật nguồn đã làm thực tế

1. Sửa `extensions-src/<type>/<slug>/` (gitignored), test offline bằng
   `node tools/cli/local-runner.js extensions-src/<type>/<slug>` — chạy được cả chuỗi
   home/explore/search/detail/toc/chap/track với mạng thật, không cần điện thoại.
2. `npm run ext:validate -- --plugin extensions-src/<type>/<slug>`
3. Tăng `metadata.version` thêm 1 (app chỉ nhận bản mới khi version lớn hơn).
4. `npm run build:ext -- --plugin extensions-src/<type>/<slug>` rồi
   `npm run build:catalog` và `npm run ext:verify`.
5. Commit `extensions/<type>/<slug>/plugin.zip` + `icon.png` (chỉ hai tệp này) và push.
6. `POST /api/settings/sources/install {"path": "<raw url của plugin.zip>"}`.
7. `GET /api/settings/sources` xác nhận `installedVersion` đã bằng version mới và số nguồn
   không đổi.

Hai bẫy đã trả giá:

- **`build:ext` đọc `src/` nằm cạnh `plugin.json` mà nó build.** Nếu build từ
  `extensions/<type>/<slug>/` thì phải copy lại **cả `src/`** chứ không chỉ `plugin.json`,
  nếu không zip vẫn mang script cũ dù manifest đã tăng version. Xác nhận bằng cách so
  kích thước/SHA từng tệp trong zip với tệp trên đĩa:
  `python3 -c "import zipfile,hashlib;print(hashlib.sha1(zipfile.ZipFile('.../plugin.zip').read('src/explore.js')).hexdigest())"`.
- **Số nguồn tăng thêm 1 sau `install` nghĩa là URL cài khác URL đã lưu** (mục cũ vẫn còn,
  version cũ). API không có route xoá, nên hoặc cài lại bằng đúng `path` cũ, hoặc nhờ người
  dùng xoá thủ công trong app.

## 5. Bẫy khi publish qua GitHub

- **Repo đổi tên thì raw URL theo tên mới.** `raw.githubusercontent.com` không tự chuyển hướng
  cho mọi ref: `ext-vbook` chạy tốt với `main`, nhưng ref theo nhánh chỉ trả 200 khi dùng đúng
  hoa/thường của tên hiện tại (`Ext-Vbook`). Kiểm tra bằng `curl -I` trước khi đưa URL cho app.
- **Raw cache theo ref.** Sau khi push, `.../<branch>/.../plugin.zip` có thể vẫn trả bản cũ
  trong vài phút. Cách xác nhận nội dung thật: gọi URL theo **commit SHA**
  (`.../<sha>/.../plugin.zip`) hoặc so `size_download` với kích thước tệp cục bộ; chờ tới khi
  ref trả đúng kích thước rồi mới bấm `install`.
- **Mã hoá phát hành cần secret.** `npm run encrypt:pipeline -- ... --publish` đòi
  `VBOOK_TOKEN_PLUS|SLASH|EQ` (và `VBOOK_V2_*`) trong `.env`. Không có secret thì chỉ
  `build:ext` (zip mã nguồn rõ, `metadata.encrypt: true`) — app vẫn chạy bình thường, nhưng
  không đúng quy ước phát hành của repo. Agent không đọc/commit `.env`.

## 6. Kiểm chứng nhanh một nguồn đang chạy

- Danh mục: `GET /api/settings/sources` → đếm `installed`, `repos`, so với trạng thái đã lưu.
- Nội dung zip công khai: `curl -sL <raw url> -o /tmp/p.zip && unzip -p /tmp/p.zip plugin.json`
  (xem `version`) và `unzip -p /tmp/p.zip src/<file>.js`.
- Hành vi nguồn: chạy `local-runner` như mục 4, vì app không có API thực thi script từ xa.
