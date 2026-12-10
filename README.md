# ext-vbook — Bộ công cụ tạo nguồn (extension) cho vBook

Repo này chứa **skill + CLI toolchain** dùng để viết nguồn mở rộng cho app [vBook](https://vbookapp.com/): template theo từng type, tài liệu API/runtime, REST CLI để test – build – cài vào app, và bộ hướng dẫn cho AI agent.

## 1. Link nguồn

```
https://raw.githubusercontent.com/hongtrantiende/ext-vbook/main/plugin.json
```

Dán vào app vBook: **Cài đặt → Nguồn mở rộng → Thêm nguồn từ link**.

## 2. Yêu cầu

- Node.js 18 trở lên (Node chỉ chạy CLI; script nguồn chạy trong Rhino engine của app vBook).
- App vBook trên điện thoại/máy tính có bật **REST API server**, cùng mạng LAN với máy dev.
- `npm install` (dependency chỉ dùng cho tooling local, không đưa vào `src/*.js`).

## 3. Cài đặt

```bash
npm install

# Khai báo địa chỉ server của app vBook (file này đã gitignore)
cp .agents/skills/vbook-extensions/scripts/servers.example.json \
   .agents/skills/vbook-extensions/scripts/servers.json
# sửa "servers" thành http://<ip-thực-tế>:8080

# Chỉ cần khi mã hoá / phát hành nguồn
cp .env.example .env
```

Kiểm tra kết nối:

```bash
npm run vbook:connect
```

Nếu app nằm ở mạng khác (agent trên cloud, điện thoại 4G…), trỏ cầu nối vào dev server qua proxy có Basic auth và ghi cả credential vào `servers.json`:

```
https://user:pass@<ten>.trycloudflare.com
```

Hoặc dùng `--server https://<host>` kèm `VBOOK_AUTH_USER` / `VBOOK_AUTH_PASS` trong `.env`. Credential **chỉ** nằm trong `servers.json` / `.env` (cả hai đã gitignore) — không đưa vào file nào bị commit.

## 4. Cấu trúc repo

```
.agents/skills/vbook-extensions/   Skill chuẩn (SKILL.md, modes/, reference/, scripts/vbook.js, templates/)
.qoder/skills/vbook-extensions/    SKILL.md trỏ đường dò cho Qoder
docs/                              API contract, Rhino guide, CLI workflow, verify checklist...
tools/                             CLI repo: scaffold, validate, build, catalog, encrypt
templates/                         Scaffold từng type mà `ext:create` copy vào nguồn mới
plugin.json                        CATALOG công khai (link nguồn ở mục 1)
extensions-src/<type>/<slug>/      NGUỒN ĐANG LÀM (plugin.json + src/ + icon.png) — gitignore
extensions/<type>/<slug>/          BẢN PHÁT HÀNH — chỉ plugin.zip + icon.png
AGENTS.md                          Instructions cho AI agent
```

Quy tắc quan trọng: code nguồn phát triển trong `extensions-src/` (private), thư mục `extensions/` chỉ chứa package đã build để phân phối.

## 5. Tạo một nguồn mới

```bash
npm run ext:create -- --name "Tên Nguồn" --source "https://domain.com" --type novel
```

Kết quả: `extensions-src/<type>/<slug>/` gồm `plugin.json` ở gốc và `src/*.js` (mỗi script đúng một hàm `execute`).

Type hợp lệ và script bắt buộc:

| type | script bắt buộc |
|---|---|
| `novel`, `comic`, `chinese_novel` | `detail`, `toc`, `chap` |
| `video`, `audio` | `detail`, `toc`, `chap`, `track` |
| `news` | `article` |
| `forum` | `posts` |
| `tts` | `voice`, `tts` |
| `translate` | `language`, `translate` |
| `ai` | `chatStream` |

`chinese_novel` không có template riêng — `ext:create --type chinese_novel` dùng template của `novel`.

Các script tuỳ chọn (`home`, `explore`, `genre`, `search`, `similar`, `comments`, `page`, `cover`) giữ lại chỉ khi website thực sự hỗ trợ — xoá khỏi cả `src/` lẫn `plugin.json.script` nếu không dùng.

Quy trình đầy đủ từng bước: [.agents/skills/vbook-extensions/modes/create.md](.agents/skills/vbook-extensions/modes/create.md).

## 6. Test, build, cài vào app

```bash
npm run vbook:test    -- extensions-src/novel/<slug> detail.js "https://domain.com/truyen/..."
npm run vbook:build   -- extensions-src/novel/<slug> [out.zip]
npm run vbook:install -- extensions-src/novel/<slug>
npm run vbook:testall -- --query "keyword" --json report.json   # audit hàng loạt
```

Mọi thao tác test/build/install đi qua `.agents/skills/vbook-extensions/scripts/vbook.js` — không tự dựng payload REST thủ công.

## 7. Validate và bảo trì repo

```bash
npm run ext:validate -- --plugin extensions-src/<type>/<slug>   # manifest + AST Rhino ES6
npm run build:catalog                                            # dựng lại plugin.json gốc
npm run ext:verify                                               # catalog + integrity plugin.zip
npm run skill:sync                                               # kéo skill/docs chuẩn từ upstream
npm run encrypt:pipeline -- extensions-src/<type>/<slug> --v1    # đóng gói có mã hoá
node tools/cli/index.js analyze "https://domain.com/truyen/..."  # gợi ý selector cho detail.js
node tools/cli/index.js check-env                                # kiểm tra .env thiếu key nào
```

Trước khi phát hành: bump version bằng `npm run ext:edit -- --plugin extensions-src/<type>/<slug> --bump-version`, chạy `ext:validate` + `build:catalog`, rồi `ext:verify`.

Hai thứ cần bên ngoài repo:
- **Test/build/install qua REST** cần app vBook bật dev server cùng mạng (khai IP:port vào `servers.json`).
- **Mã hoá nguồn** cần `VBOOK_V1_SALT` / `VBOOK_TOKEN_*` / `VBOOK_V2_*` trong `.env` — cấp bởi admin vBook. Không có thì vẫn đóng gói thường được (`build:ext`), app sẽ tự fallback sang script chưa mã hoá, chỉ mất phần bảo vệ nguồn.

## 8. Làm việc với AI agent

Repo được thiết kế để agent tự điều hướng:

1. Qoder nạp skill project-level từ [`.qoder/skills/vbook-extensions/SKILL.md`](.qoder/skills/vbook-extensions/SKILL.md) (tự kích hoạt theo mô tả, hoặc gọi tay `/vbook-extensions`).
2. File đó chỉ trỏ về skill chuẩn [`.agents/skills/vbook-extensions/SKILL.md`](.agents/skills/vbook-extensions/SKILL.md); quy chuẩn repo nằm ở [AGENTS.md](AGENTS.md).
3. `SKILL.md` chọn đúng **một** mode: `create` / `fix` / `test` / `audit` / `refactor`, rồi chỉ nạp phần tài liệu cần thiết.

Vì vậy khi yêu cầu "viết nguồn cho trang X", chỉ cần đưa URL thật — agent sẽ scaffold, implement từng script và test live theo skill.

## 9. Ràng buộc Rhino (bắt buộc với `src/*.js`)

- Chỉ dùng `let` / `var`, **không dùng `const`** (Rhino hay lỗi).
- Không `require()` / `import` / package Node — thuần JavaScript.
- Không `async`/`await`, `Promise`, `?.`, `??`, spread, `flatMap`, `matchAll`, tham số mặc định.
- Khoá trong `plugin.json.config` (vd `DOMAIN`) do app tiêm vào: dùng `load('config.js')` và `BASE_URL`, không khai báo lại.
- Luôn kiểm tra `response.ok` trước `.html()` / `.json()` / `.text()`; đóng `Engine.newBrowser()` trong `finally`; ép kiểu chuỗi Java bằng `+ ""`.
- Giới hạn: script ≤ 10 MB, `plugin.json` ≤ 2 MB, icon ≤ 5 MB.

Chi tiết: [docs/EXTENSION_DEVELOPMENT_GUIDE.md](docs/EXTENSION_DEVELOPMENT_GUIDE.md) · hợp đồng API: [docs/extension-api.md](docs/extension-api.md) · bộ kiểm tra đầu ra: [docs/verify-checklist.md](docs/verify-checklist.md).

## 10. Tài liệu

- [AGENTS.md](AGENTS.md) — quy chuẩn repo cho AI agent
- [.agents/skills/vbook-extensions/SKILL.md](.agents/skills/vbook-extensions/SKILL.md) — skill chính
- [docs/CLI_WORKFLOW.md](docs/CLI_WORKFLOW.md) — tham chiếu lệnh & phân vùng thư mục
- [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) — quy tắc đóng góp / pre-commit
- [docs/DECRYPTION_PATTERNS.md](docs/DECRYPTION_PATTERNS.md) — xử lý trang web obfuscate
- [docs/PROMPT_TEMPLATE.md](docs/PROMPT_TEMPLATE.md) — mẫu prompt cho agent
- [docs/VBOOK_DEVICE_CONNECTION.md](docs/VBOOK_DEVICE_CONNECTION.md) — kết nối & cài nguồn vào app vBook trên điện thoại (API `/api/...`, tunnel, các bẫy khi publish)
