# ADR-012: State dùng chung và Risk Engine theo luật (Phase 5)

- Trạng thái: Accepted
- Ngày: 2026-12-19
- Bổ sung cho: ADR-002 (TypeChecker là nguồn sự thật), ADR-005 (AI không chấm điểm risk), plan P5.1–P5.6

## Context

TypeChecker đã nối được phần lớn quan hệ với state: component gọi `useStore` hay `useAuth` đều có cạnh tới chúng. Nhưng có ba loại phụ thuộc đi qua **khóa lúc chạy** mà không có identifier nào nối:

1. `useSelector((s: RootState) => s.user.name)` đọc slice được gắn ở khóa `user` của store.
2. `useContext(AuthContext)` đọc giá trị mà `<AuthContext.Provider value>` gần nhất đưa vào.
3. `useQuery({ queryKey: ["todos", …] })` đọc mục cache mà `invalidateQueries({ queryKey: ["todos"] })` hay `setQueryData` ghi lại.

Plan còn yêu cầu Risk Engine theo luật: có ID, trọng số cấu hình được, bằng chứng bắt buộc, và ghi rõ điểm không phải xác suất.

## Decision

**State (M04.6, M06.5):** thêm cạnh `state` (người đọc → người ghi), `extractionMethod: "state-key"`, độ tin cậy < 1 vì đây là quy ước, không phải TypeChecker chứng minh.

- **Redux:** khóa gắn slice đọc từ `configureStore({ reducer: { user: … } })` hoặc `combineReducers`, độ tin cậy 0.9. Không tìm thấy thì dùng `name` của slice, độ tin cậy 0.8. Người đọc là hàm truyền vào `use*Selector`, hoặc hàm có tham số đầu kiểu `RootState`/`AppState`.
- **Context:** cạnh context → provider (0.8). Thay đổi ở provider vì thế tới được mọi `useContext(Ctx)` hay `use(Ctx)`.
- **TanStack Query:** khóa được tính thành các phần literal đứng đầu, có lần theo factory (`queryKeys.vocabulary.list(f)` → `vocabulary/list/…`). Ghép theo tiền tố giống TanStack: 0.9 khi phần literal chứng minh được, 0.7 khi một phần không literal vẫn có thể khớp, không nối khi chắc chắn không khớp (`detail` và `list`).
- **Zustand:** đã có cạnh hook sẵn. Chỉ liệt kê store và các field được đọc.
- Cạnh `state` không tính vào phát hiện vòng import.
- **Chỉ lan từ người ghi đã thay đổi:** traversal chỉ đi qua cạnh `state` khi người ghi chính là symbol đã thay đổi (độ sâu 0). Component chỉ _bị ảnh hưởng_, ví dụ vì render code đã sửa, vẫn ghi cache y như cũ. Pilot cho thấy nếu không có quy tắc này, một commit sẽ kéo theo gần như mọi route (case 37).
- **Query key ở mức dòng:** cạnh query chỉ được lan khi một dòng thay đổi nằm trong chính lời gọi `invalidateQueries`/`setQueryData`, và lời gọi đó được phân loại `state:cache-write`. Đổi payload của `mutationFn` thì không làm đổi việc entry nào bị invalidate. Trên pilot, một thay đổi như vậy từng kéo theo mọi route `(app)` (case 39).
- **Sửa kèm (lộ ra nhờ pilot):** layout chỉ bao các route nằm trong thư mục của nó, không xét theo URL. Các route group `(app)`, `(auth)` có chung URL `/`, nhưng `(app)/layout.tsx` không bao `(auth)/login` (case 38). Oracle của pilot cũng mắc cùng lỗi này và đã được sửa giống vậy.

**Risk (M07, M10.2):** `risk/risk.ts`, 13 luật có ID. Điểm = Σ trọng số × giá trị (0..1), tối đa 100. Mức: ≥ 60 cao, ≥ 35 trung bình, ≥ 15 thấp, còn lại tham khảo. Factor nào không có bằng chứng `file:line` thì không được tính. Trọng số đặt trong `.dipro/config.json` `risk.weights` (0 = tắt luật, ID sai bị báo lỗi). Trọng số không nằm trong khóa cache của index.

- Ngoài các nhóm của spec, thêm hai nhóm: `shared_code` (thay đổi lan rộng) và `configuration` (dependency, build, env).
- `no-related-test` chỉ áp cho code chạy được (function, hook, component, method, class), và luôn nói "không tìm thấy", không bao giờ nói "chưa có test".

**Kết quả** nằm trong JSONB của run (`affectedState`, `risks`, `hotspots`, `testInventory`), không tạo bảng riêng; cùng lý do với ADR-008. Run lưu trước V2 trả về danh sách rỗng.

## Consequences

- Benchmark: case 33–36 (slice, provider, query invalidate chính xác theo khóa, Zustand). Tắt cạnh `state` thì case 33–35 fail.
- Còn hạn chế:
  - Mới ở cấp slice/khóa. Field chỉ được liệt kê, chưa dùng để lọc ảnh hưởng.
  - Khóa query không có phần đầu literal (ví dụ `learnerKeys[resource]`) thì bị bỏ qua.
  - Context với nhiều provider: mọi provider đều được coi là người ghi.
  - Phạm vi ảnh hưởng của mỗi thay đổi chỉ được tính một lần: nơi nào hai thay đổi cùng chạm tới thì chỉ tính cho thay đổi được BFS gặp trước (đã ghi `shortcut:` trong code).
  - Các nhóm Concurrency, Performance, Error handling chưa có luật tất định nào.
