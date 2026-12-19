# ADR-004: Lưu trữ — Postgres qua StoragePort, local cho dự án khách hàng, redact source mặc định

**Status:** Accepted · 2026-12-19 (quyết định D1)

## Context

Plan gốc chọn SQLite local-first để bảo vệ source khách hàng (Nhật). Dự án đang dùng Neon Postgres (cloud, Singapore). Kết quả phân tích chứa đường dẫn, tên symbol và **signature** (một phần source code).

## Options

1. Neon cho mọi dự án — rò metadata source khách ra cloud.
2. SQLite local — an toàn, nhưng phải đổi engine khi lên V3 dùng chung.
3. Postgres sau `StoragePort`; nơi chạy do `DATABASE_URL` quyết định; lọc source trước khi lưu.

## Decision

Phương án 3.

- **Dự án khách hàng:** Postgres local (`docker compose up -d postgres`, bind `127.0.0.1`). Dữ liệu không rời máy.
- **Repo nội bộ / dev:** được dùng Neon.
- **Mặc định redact:** use case `saveAnalysis` bỏ signature/snippet trước khi gọi `StoragePort`. Chỉ lưu khi chủ động `--keep-source`. Snippet khi hiển thị đọc lại từ Git.
- Graph snapshot sẽ lưu dạng blob nén theo snapshot, không phải mỗi node/edge một row (Phase 3).
- Từ khi có dữ liệu thật: migration bằng `drizzle-kit generate` + `migrate`, không dùng `push`.

## Consequences

- Một engine DB cho cả local và team (V3).
- Dev phải chạy Docker cho dự án khách. Kiểm tra định kỳ: test `save-analysis.test.ts` bảo đảm source không bị lưu khi redact.
- Trước khi pilot trên dự án khách: xác nhận data residency với PM/khách hàng.
