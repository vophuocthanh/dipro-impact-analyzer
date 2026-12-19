# ADR-009: Nhiều người phân tích cùng lúc

- Trạng thái: Accepted
- Ngày: 2026-12-19
- Bổ sung cho: ADR-008

## Context

Đo trên 3 repo thật: 6 yêu cầu gửi cùng lúc, trong đó có 2 cặp trùng nhau. Hàng đợi cũ chạy từng job một (concurrency 1) và không có giới hạn:

| Cấu hình                  | Tổng thời gian | Người chờ lâu nhất | RAM đỉnh   |
| ------------------------- | -------------- | ------------------ | ---------- |
| concurrency 1             | 40,8 s         | 28,1 s mới bắt đầu | 1,6 GB     |
| concurrency 2             | 27,0 s         | 19,7 s             | 2,8 GB     |
| concurrency 3             | 27,4 s         | 10,9 s             | 2,9 GB     |
| **2 + gộp yêu cầu trùng** | **22,7 s**     | **10,4 s**         | **2,3 GB** |

Ở mức 3, cùng một phân tích bị index song song 2 lần, mỗi lần 15 s và 1,2 GB. Concurrency 3 không nhanh hơn 2, vì job dài nhất mới là nút thắt.

Khi đo còn lộ ra 3 lỗi:

- Các worker thread dùng chung `process.pid`, nên hai job cùng ghi một file tạm của cache.
- Giới hạn hàng đợi bị vượt khi nhiều request đến cùng lúc, vì có `await` giữa bước kiểm tra và bước enqueue.
- `index.ts` và `openapi.ts` import vòng lẫn nhau: Node thật crash lúc khởi động, Vitest không phát hiện.

## Decision

- **Concurrency mặc định 2** (`DIPRO_CONCURRENCY`). Mỗi job cần khoảng 1–1,5 GB với repo cỡ vừa.
- **Gộp yêu cầu trùng:** cùng project, base, head và maxDepth khi run trước chưa xong → trả về run đó với `reused: true`. Phân tích working tree không được gộp, vì file có thể đã thay đổi giữa hai lần bấm. Hủy một run đã gộp là hủy cho tất cả người đang dùng nó.
- **Hàng đợi có giới hạn** (`DIPRO_MAX_QUEUE`, mặc định 20): vượt thì trả 503 kèm `Retry-After: 10`. Gộp vào run có sẵn vẫn được phép, vì không tạo thêm việc.
- **Kiểm tra và enqueue chạy liền một mạch, không có `await` ở giữa:** id của run được sinh trước (UUID), job vào hàng đợi rồi mới ghi DB.
- **`queuePosition`** có trong `GET /analyses/:id/status` khi run đang chờ.
- File tạm của cache dùng tên ngẫu nhiên. CI chạy `pnpm --filter @dipro/api smoke` để nạp bản build bằng Node thật.

## Consequences

- Việc gộp và vị trí hàng đợi chỉ nằm trong bộ nhớ của một process. Sau khi API khởi động lại thì `queuePosition` là `null` và run cũ thành `interrupted`. Nếu sau này chạy nhiều process API thì cần chuyển hàng đợi vào DB.
- Hai run trùng nhau nhưng được gửi lúc run trước đã xong thì vẫn chạy lại; cache index theo commit làm lần sau nhanh hơn (khoảng 5 s thay vì 15 s).
