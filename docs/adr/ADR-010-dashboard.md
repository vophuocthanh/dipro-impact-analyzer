# ADR-010: Dashboard V1

- Trạng thái: Accepted
- Ngày: 2026-12-19
- Bổ sung cho: ADR-004, ADR-006, ADR-007

## Context

Phase 4 đưa kết quả phân tích lên trình duyệt. Có bốn câu hỏi cần trả lời:

- Trình duyệt lấy token API ở đâu?
- Snippet và diff đọc code nguồn: làm sao không biến API thành công cụ đọc file tùy ý?
- Làm sao để feedback không bị mất sau mỗi lần refactor?
- Có cần đúng bộ shadcn/ui như plan ghi không?

## Decision

- **Token chỉ nằm phía server.** Next.js có route proxy `/api/v1/*` đọc `DIPRO_TOKEN` hoặc `~/.dipro/api-token` rồi tự gắn token vào request. Trình duyệt không bao giờ thấy token. Trình duyệt gọi cùng origin nên API không cần mở CORS cho dashboard. Web bind `127.0.0.1`.
- **Web chỉ import type** từ `contracts` và `domain`. ESLint chặn `analysis-engine`, `application`, `db` và `node:*` trong `apps/web/src`; route proxy là ngoại lệ duy nhất.
- **Endpoint `/analyses/:id/source` và `/diff` chỉ phục vụ file mà kết quả phân tích nhắc tới** (file thay đổi, file bị ảnh hưởng, file chứa bằng chứng, route, test). File bí mật (`.env*`, `*.pem`, `id_rsa`…) bị từ chối với mã 403. Mỗi lần đọc tối đa 400 dòng. Code được đọc trực tiếp từ git khi có người xem và **không lưu vào DB**, đúng tinh thần ADR-004.
- **Fingerprint của finding = (symbol thay đổi, symbol bị ảnh hưởng)**, không gồm đường đi ở giữa. Plan ghi là có gồm path, nhưng như vậy một lần refactor ở giữa sẽ làm mất feedback. Hàm fingerprint là FNV-1a 64 bit nằm trong `domain`, không phụ thuộc `node:crypto`.
- **Không dùng bộ shadcn/ui.** Giao diện dùng Tailwind cùng một ít class dùng chung (`btn`, `field`) và phần tử HTML gốc: radio, select, `aria-pressed`. Tab là route (URL), nên chia sẻ link được. Không cần thêm Radix cho một công cụ nội bộ cỡ này.
- **Bố cục đồ thị tự viết** (`features/graph/layout.ts`, có test): xếp cột theo khoảng cách tới symbol ở giữa, phụ thuộc bên trái, nơi dùng bên phải, cột đông được chia thành cột con 12 node. Không thêm thư viện dagre/elk.
- **Thiết kế:** bảng màu lấy cảm hứng từ việc "chấm bài": bút dạ quang `#F2CF3E` đánh dấu chỗ thay đổi, bút đỏ `#C2412D` gạch chỗ bị ảnh hưởng. Độ tin cậy chỉ thể hiện bằng nét liền hoặc nét đứt, không dùng màu, để không bị đọc thành mức độ nghiêm trọng. Font: Be Vietnam Pro và JetBrains Mono (chỉ dùng cho code).

## Consequences

- Chạy dashboard cần cả API (`pnpm --filter @dipro/api dev`) lẫn web (`pnpm --filter @dipro/web dev`).
- Đồ thị của thay đổi chưa commit lấy từ HEAD, vì working tree không được lập chỉ mục như một commit.
- Bố cục đồ thị chưa giảm số cạnh cắt nhau. Nếu đồ thị dày quá thì chuyển sang elk.
- Diff một file đã đổi tên chỉ hiện phía mới, vì pathspec chỉ có một đường dẫn.
