# Gate V1: phương pháp pilot

Mục tiêu (plan §5.3): đo trên PR thật trước khi làm V2. Kết quả nằm ở `benchmarks/reports/gate-v1.md`.

## Corpus

Repo của dự án không có merge commit (squash), nên mỗi commit được coi như một PR: base = commit cha, head = commit đó.

- Lấy mọi commit đổi từ 1 đến 60 file TS/TSX ở 3 repo: english (`apps/web` trong monorepo), portfolio và countdown. Tổng cộng 36 commit.
- Bỏ 3 commit lớn (170–279 file, gồm refactor icon và khởi tạo dữ liệu), vì không có PR nào tương ứng để review được. Crash và hiệu năng của chúng đã được đo ở Phase 1.
- Danh sách commit và đường dẫn repo nằm ở `benchmarks/pilot/corpus.local.json`, file này không commit vì chứa đường dẫn trên máy.

## Đo gì

| Chỉ số             | Cách đo                                                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Changed file       | So danh sách file của tool với `git diff --name-only -M` trong phạm vi project (app và các workspace package nó dùng)       |
| Evidence           | Mỗi finding phải có đúng `dependencyPath.length - 1` evidence, mỗi evidence có file và line ≥ 1                             |
| Limits             | File trong vùng ảnh hưởng có `import(x)` / `require(x)` với tham số không phải chuỗi literal thì phải có mặt trong `limits` |
| Hiệu năng          | Lần đầu (cache trống) và lần hai (cache có sẵn), cùng commit                                                                |
| Recall / precision | Component và route bị ảnh hưởng, so với ground truth bên dưới                                                               |

## Ground truth

Hai nguồn độc lập cùng chạy, rồi người review quyết định những chỗ chúng khác nhau:

1. **Tool**: `analyze()`.
2. **Oracle** (`benchmarks/src/pilot.ts`): dùng `findReferences` của TypeScript LanguageService, lần ngược từ các khai báo top-level mà hunk diff chạm tới. Oracle không dùng chung code tìm quan hệ hay duyệt đồ thị với engine.

Mỗi mục có `tool`, `oracle` và `truth`:

- Hai bên cùng báo thì `truth = true`, rồi review mẫu.
- Hai bên báo khác nhau thì người review đọc code và ghi `truth` kèm `note`.

### Quy tắc "thực sự bị ảnh hưởng"

Một component hay route bị ảnh hưởng khi có một chuỗi sử dụng thật nối nó tới **phần đã thay đổi** của một khai báo:

1. Định dạng lại code hoặc sửa comment không phải là thay đổi (so sánh AST đã in lại, bỏ comment, `;` và dấu phẩy cuối).
2. Thêm vào một kiểu dữ liệu (object literal, interface, type) không ảnh hưởng nơi dùng cũ. Code dùng phần mới thì chính nó đã được sửa trong PR.
3. Với object literal, chỉ member thay đổi mới tính. Nơi dùng `queryKeys.a.x` không bị ảnh hưởng khi `queryKeys.b` đổi. Dùng nguyên object (spread, truyền đi) thì tính.
4. Text i18n được đọc theo khóa chuỗi lúc chạy. Sửa hoặc xóa khóa `ns.key` thì ảnh hưởng tới code gọi `t("key")` trong file có `useTranslations("ns")`. Nó không ảnh hưởng mọi nơi nhắc tới kiểu `Messages`.
5. `layout` / `template` thay đổi thì mọi route con bị ảnh hưởng.
6. Component được nạp bằng `import("...")` literal (`next/dynamic`, `React.lazy`) là phụ thuộc thật.

### Giới hạn của ground truth

- Nhãn hiện do **Claude** gán (`labeler: "claude"`), chưa phải người viết PR như plan yêu cầu. Gate chỉ chính thức sau khi dev xác nhận. Cách làm: mở `benchmarks/pilot/sheets/*.json`, sửa `truth` nếu không đồng ý, rồi chạy `pnpm --filter @dipro/benchmarks pilot:score`.
- Chỗ mà cả tool lẫn oracle đều không thấy sẽ không xuất hiện trong bảng, ví dụ khóa i18n ghép động hoặc `t` truyền qua props. Nếu có thì recall thật sẽ thấp hơn số đo.
- Mỗi PR được tính là một commit. Một PR nhiều commit cho ra số liệu tổng hợp khác.

## Chạy lại

```bash
pnpm --filter @dipro/benchmarks pilot pilot/corpus.local.json   # chỉ tạo bảng cho commit chưa có; PILOT_RERUN=1 để chạy lại, nhãn cũ được giữ
pnpm --filter @dipro/benchmarks pilot:score                     # tính §5.3, ghi benchmarks/reports/gate-v1.md
```

## Chạy lại sau Phase 5 (2026-12-19)

Oracle và tool cùng mắc một lỗi: layout của route group bao cả các route nằm ngoài thư mục của nó. Đây đúng là loại "điểm mù chung" đã nêu ở trên. Sau khi sửa (cả hai bên xét theo thư mục), 78 mục cả hai từng đồng ý đã biến mất. Số liệu mới ở `benchmarks/reports/gate-v1.md`.
