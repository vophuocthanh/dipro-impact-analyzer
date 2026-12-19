# Architecture Decision Records

| ADR                                           | Quyết định                                                                                    | Trạng thái |
| --------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------- |
| [001](ADR-001-monorepo.md)                    | pnpm workspace + Turborepo, package nội bộ dạng TS source                                     | Accepted   |
| [002](ADR-002-modular-monolith.md)            | Modular monolith + hexagonal, biên layer kiểm tra bằng ESLint                                 | Accepted   |
| [003](ADR-003-analysis-engine.md)             | Analysis engine độc lập, quan hệ code lấy từ TypeChecker                                      | Accepted   |
| [004](ADR-004-storage.md)                     | Postgres qua StoragePort, local cho dự án khách, redact source mặc định (D1)                  | Accepted   |
| [005](ADR-005-ai-provider.md)                 | AI: một hàm `generateStructured`, Claude trước (D4)                                           | Accepted   |
| [006](ADR-006-backend.md)                     | NestJS + Fastify adapter + SWC (D2)                                                           | Accepted   |
| [007](ADR-007-delivery-gates.md)              | Gate V1 pilot trước AI; diff viewer react-diff-view (D3, D6)                                  | Accepted   |
| [008](ADR-008-api-runtime-and-persistence.md) | Engine trong worker thread, hủy hợp tác, snapshot ở cache đĩa, migration                      | Accepted   |
| [009](ADR-009-concurrent-analyses.md)         | Nhiều người cùng lúc: concurrency 2, gộp yêu cầu trùng, hàng đợi có giới hạn                  | Accepted   |
| [010](ADR-010-dashboard.md)                   | Dashboard: token chỉ ở server, snippet/diff giới hạn theo kết quả, fingerprint không gồm path | Accepted   |
| [011](ADR-011-member-precision.md)            | Cấp member: text chuẩn hóa, shape chỉ gồm tên member, cạnh tới member, gọi qua interface      | Accepted   |
| [012](ADR-012-state-and-risk.md)              | State dùng chung qua khóa (Redux, Context, TanStack Query), Risk Engine theo luật             | Accepted   |
| [013](ADR-013-ai-insights.md)                 | Lớp AI: một lần gọi có cấu trúc, mọi nhận định gắn bằng chứng, không gửi source mặc định      | Accepted   |
| [014](ADR-014-history-and-ci.md)              | Lịch sử: so sánh run và xu hướng tính từ kết quả đã lưu; CI là lệnh CLI, comment khi bật      | Accepted   |
| [015](ADR-015-cli-package.md)                 | CLI đóng gói thành package npm (bundle `@dipro/*`), phát hành `.tgz` qua GitHub Releases      | Accepted   |

Mẫu: Context → Options → Decision → Consequences. Đổi quyết định = ADR mới "Supersedes ADR-xxx", không sửa ADR cũ.
