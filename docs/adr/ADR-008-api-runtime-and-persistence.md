# ADR-008: API runtime và persistence của Phase 3

- Trạng thái: Accepted
- Ngày: 2026-12-19
- Bổ sung cho: ADR-004, ADR-006 (không thay thế)

## Context

Phase 3 đưa engine ra sau HTTP API. Khi làm, có ba điểm phải lệch so với P3.6 / P3.7 của plan, và ba ràng buộc chỉ lộ ra khi chạy thật:

1. Indexing là code đồng bộ (ts-morph). Chạy trong main thread thì API đứng hình suốt 5–15 s, kể cả `/health` và SSE.
2. `AbortSignal` không vào được một thread đang bận tính toán, nên lệnh hủy chỉ có hiệu lực ở checkpoint kế tiếp.
3. Nếu kill worker thì thư mục tạm (`git archive` của head) bị bỏ lại.

## Decision

- **Mỗi thao tác engine chạy trong một `worker_thread` riêng** (`apps/api/src/engine-adapter.ts`). Đây không phải để chạy song song (ADR-003 vẫn đúng: một project index trong một bộ nhớ), mà để main thread luôn rảnh. Đo thực tế: `/health` 1 ms trong lúc đang index.
- **Hủy theo kiểu hợp tác:** cờ `SharedArrayBuffer` được pipeline đọc ở mỗi checkpoint. Worker tự dừng và dọn thư mục tạm; chỉ `terminate()` nếu sau 30 s vẫn chưa dừng.
- **Index snapshot không lưu vào DB.** Nó vẫn nằm ở cache đĩa `~/.dipro/cache` theo commit + config. Plan có bảng `index_snapshots` (blob), nhưng blob hàng chục MB trong Postgres không mang lại gì thêm so với cache đĩa, lại làm phình DB.
- **Bảng `changed_symbols` và `finding_feedback` hoãn lại.** Changed symbols đã nằm trong document `result` (JSONB). Feedback (M07.5) sẽ khóa theo `impact_findings.fingerprint` khi làm tới.
- **Migration bằng `drizzle-kit generate` + `migrate`**; `pnpm db:push` bị bỏ. API tự migrate khi khởi động. CI kiểm tra schema và migration khớp nhau.
- **Node API nằm dưới project:** `/projects/:id/nodes/:nodeId/...` thay vì `/nodes/:nodeId`, vì node id (`file#symbol`) chỉ có nghĩa trong một project.
- **Bảo mật local:** bind `127.0.0.1`, token Bearer (env `DIPRO_TOKEN` hoặc `~/.dipro/api-token`, mode 600). `?token=` chỉ dùng cho EventSource. CORS chỉ cho đúng một origin. Path phải nằm trong `DIPRO_ALLOWED_ROOTS` sau khi `realpath`.

## Consequences

- Mỗi request phân tích hoặc graph tốn chi phí khởi động worker (~100–200 ms), không đáng kể so với thời gian index.
- `GET /projects/:id/graph` index lại nếu cache đĩa bị xóa; lần đầu chậm như một lần analyze.
- DB đã tạo bằng `push` trước đây (Neon) không chạy migration được ngay: cần xóa bảng cũ hoặc đánh dấu migration `0000` đã áp dụng.
