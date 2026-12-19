# ADR-015: Đóng gói CLI thành package npm phát hành qua GitHub Releases

**Status:** Accepted · 2026-12-19 · Phase 7 (P7.7) · Bổ sung ADR-014 (bỏ yêu cầu checkout repo này trong CI)

## Context

Theo ADR-014, pipeline CI phải checkout repo DIPRO Impact Analyzer và cài pnpm mới chạy được `dipro-impact ci`. Các package `@dipro/*` là source TypeScript, mà Node không strip type cho file nằm trong `node_modules`, nên không thể cài thẳng các package workspace.

## Options

1. **Package npm, bundle `@dipro/*`** bằng esbuild thành một file JS; thư viện npm (`ts-morph`, `zod`, `commander`, `drizzle-orm`, `postgres`) giữ là dependency thật.
2. **Docker image.** Kéo theo việc chọn registry, xử lý quyền git trên thư mục mount (`safe.directory`), và không dùng được với runner không có Docker.
3. **Publish lên npm registry.** Cần sở hữu scope `@dipro` trên npmjs hoặc một registry riêng: chưa có.

## Decision

- Phương án 1. Script `apps/cli/scripts/package.mjs` build `dist/package/` (index.js + package.json sinh tự động + `ci.md`) rồi `npm pack` ra `apps/cli/dist/dipro-impact-cli-<version>.tgz`. Tên package `@dipro/impact-cli`, lệnh `dipro-impact`.
- Dependency của package được gom từ `package.json` của CLI và của mọi package `@dipro/*` nó dùng, giữ nguyên range đã khai báo.
- Phát hành: push tag `cli-v<version>` → workflow `release-cli.yml` kiểm tra tag khớp `version`, build và đính file `.tgz` vào GitHub Release. Cài bằng `npm install -g <url hoặc file .tgz>`.
- CI chính cài file `.tgz` vào một thư mục trống ngoài monorepo và chạy `dipro-impact --help`, để bắt lỗi thiếu dependency hay import hỏng.

## Consequences

- Pipeline của dự án chỉ cần Node ≥ 22.18; không cần pnpm hay checkout repo này.
- Repo private thì việc tải release cần token đọc repo (`gh release download`). GitLab tải từ URL public hoặc bản sao trong Generic Package Registry.
- Khi có registry cho scope `@dipro`, chỉ cần `npm publish` thư mục `dist/package/`; nội dung package không đổi.
- Chưa có Docker image.
