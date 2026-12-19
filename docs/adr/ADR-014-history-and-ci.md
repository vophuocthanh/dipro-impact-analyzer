# ADR-014: Lịch sử phân tích và tích hợp CI

**Status:** Accepted · 2026-12-19 · Phase 7 (đợt 1)

## Context

Phase 7 (V3) rất rộng: GitHub App, GitLab, CI, lịch sử, team và phân quyền, Postgres dùng chung, worker. Plan ghi "lên kế hoạch chi tiết sau Gate V2", mà Gate V2 còn chờ eval AI thật (P6.7). Đợt này chỉ làm hai phần không phụ thuộc AI và không đòi hạ tầng mới: lịch sử phân tích có so sánh (M06.8, M11.9) và chạy trong CI (CI/CD Integration).

## Decision

- **So sánh tính từ kết quả đã lưu, không thêm bảng.** Mỗi run đã có `result` (jsonb) đầy đủ. So sánh hai run và xu hướng nhiều run đều tính trong `application/history.ts`, khi được gọi. Không cần migration.
  - Định danh: symbol bị ảnh hưởng theo `symbolId`, route theo `path + filePath`, risk theo `symbolId`. Thứ tự "trước/sau" theo `createdAt`, bất kể gọi `:id` nào.
  - Hai run phải thuộc cùng một dự án; khác dự án thì trả 400.
- **Xu hướng (M06.8): đếm mỗi symbol một lần cho mỗi run**, trên tối đa 20 run hoàn tất gần nhất (đổi bằng `?runs=`, tối đa 100), chỉ giữ symbol xuất hiện ở ≥ 2 run. Ba danh sách:
  - hay bị ảnh hưởng: `affectedSymbolId` của findings;
  - hay bị sửa: `changedSymbols`;
  - phụ thuộc chung: symbol nằm **giữa** một `dependencyPath` (không tính điểm đầu và điểm cuối).
- **CI là một lệnh CLI, không phải GitHub App.** `dipro-impact ci` chạy cùng engine, tự lấy base/head từ biến môi trường của GitHub Actions (`GITHUB_BASE_REF`, event PR) hoặc GitLab CI (`CI_MERGE_REQUEST_DIFF_BASE_SHA`). Không cần server công khai, không cần đăng ký App, không cần DB.
  - Luôn ghi báo cáo Markdown đầy đủ ra file; tóm tắt ngắn in ra stdout và ghi vào `GITHUB_STEP_SUMMARY`.
  - **Comment lên PR/MR chỉ khi bật `--comment`** (đúng nguyên tắc "comment khi được bật" của plan). Dùng `GITHUB_TOKEN` (quyền `pull-requests: write`) hoặc `GITLAB_TOKEN` (scope `api`). Comment mang một marker ẩn nên lần push sau sửa lại comment cũ thay vì đăng thêm.
  - `--fail-on high|medium|low`: job thất bại khi có risk từ mức đó trở lên. Mặc định không chặn: risk là ưu tiên review, không phải bằng chứng có bug.
  - Không gửi gì cho AI, kể cả khi `DIPRO_AI` được bật.

## Consequences

- So sánh và xu hướng đọc lại toàn bộ `result` của các run. Với 20 run cỡ repo english (~300 KB JSON mỗi run) là chấp nhận được; nếu chậm thì mới thêm bảng `run_symbols` đã đánh index.
- Run phân tích thay đổi chưa commit cũng được so sánh như run thường.
- CLI chưa được đóng gói thành npm package hay Docker image: pipeline phải checkout repo này và cài pnpm (xem `docs/ci.md`). Đóng gói thuộc đợt sau, cùng GitHub App.
- Lệnh `ci` cần đủ lịch sử git để tìm merge-base: GitHub Actions phải `fetch-depth: 0`, GitLab đặt `GIT_DEPTH: 0`.
- Chưa làm trong đợt này: GitHub App và webhook, team và phân quyền, Postgres dùng chung + worker, BullMQ, Team Report.
