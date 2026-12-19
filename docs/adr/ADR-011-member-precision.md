# ADR-011: Độ chính xác ở cấp member (sau pilot Gate V1)

- Trạng thái: Accepted
- Ngày: 2026-12-19
- Bổ sung cho: ADR-002 (TypeChecker là nguồn sự thật), plan P1.3

## Context

Pilot Gate V1 chạy trên 36 commit thật ([gate-v1.md](../plan/gate-v1.md)). Trước khi sửa, tool đạt precision 83,4% (164 mục báo thừa) và recall 99,6%. Có 6 nguyên nhân:

1. Signature của object và class gồm cả signature của member. Đổi tham số của `vocabularyApi.detail` làm cả `vocabularyApi` bị coi là đổi.
2. Engine chỉ tách member một cấp. Thêm key vào `queryKeys.vocabulary` làm cả nhóm thành `body_changed`.
3. Hash dựa trên text gốc, nên bỏ `;`, đổi `"` thành `'`, xuống dòng hay sửa comment đều bị tính là thay đổi code.
4. Field thêm vào object lồng bên trong interface (`notifications: { push }`) bị coi là `signature_changed`, chứ không phải `members_added`.
5. Mọi identifier đều tạo cạnh: `P.x` vừa nối tới `P.x` vừa nối tới `P`. Hễ `P` đổi là mọi nơi dùng member nào của nó cũng bị kéo theo.
6. Bỏ sót: `defaultMetadata: Metadata`. TypeChecker resolve `defaultMetadata.openGraph` về type của Next.js, nên không nối được tới member trong literal.

## Decision

- **Text chuẩn hóa** (`canon`): in lại AST, bỏ comment, `;`, dấu phẩy cuối, khoảng trắng, và viết lại chuỗi theo giá trị (bỏ qua kiểu dấu nháy). Áp dụng cho hash, signature của interface/type/enum, header của hàm, và code cấp module.
- **Shape của object và class chỉ gồm tên và loại member.** Signature và body của từng member nằm ở symbol riêng của member đó.
- **Object lồng nhau có member riêng** (`queryKeys.vocabulary.list`). Nhóm lồng chứa member của nó: `P.a` đổi khi `P.a.b` đổi. Quy tắc này không áp dụng cho object top-level, vì nơi dùng object top-level đã nối thẳng tới member nó đọc.
- **Cạnh tới member:**
  - `P.x` mà `x` là member của `P` thì chỉ nối tới `P.x`. Nếu `P` có khai báo kiểu, nối theo tên với độ tin cậy 0.9 (`member-name`).
  - `const { a } = P` chỉ nối tới `P.a`.
  - `{ ...P }` nối tới mọi member.
  - `new C().m()` chỉ nối tới `C.m`.
- **Gọi qua interface:** khi `C.m` đổi, những nơi giữ cả instance của `C` (ví dụ `new C()` được trả ra từ factory) bị ảnh hưởng, vì lời gọi `provider.m()` qua interface không resolve về class. Trong đường đi, class chỉ là trạm trung gian, không được báo là "bị ảnh hưởng".
- Mỗi hành vi có một case benchmark (27–32). `ANALYZER_VERSION` lên 0.4.5, nên cache index cũ tự hết hiệu lực.

## Consequences

- Precision trên pilot tăng từ 83,4% lên ~99,9% mà recall không giảm (xem `benchmarks/reports/gate-v1.md`).
- Số symbol tăng (english: 6.285 → 12.762, chủ yếu là khóa i18n lồng nhau) nhưng thời gian lập chỉ mục không đổi (~12 s).
- Còn hạn chế:
  - Object top-level truyền nguyên giá trị đi nơi khác (không qua spread) thì member thay đổi không lan theo. Ví dụ `messages` được truyền vào provider. Với i18n như vậy là đúng ý, vì text được đọc theo khóa chuỗi.
  - Khóa i18n đổi giá trị thì chưa lần tới `t("key")`. Đây là phụ thuộc theo chuỗi lúc chạy, chưa nằm trong `limits`.
  - Dấu nháy được chuẩn hóa bằng cách quét lại text đã in. Text JSX có dấu `'` được quét theo cùng một cách ở cả hai phía, nên chỉ ảnh hưởng tới việc so sánh bằng nhau, không ảnh hưởng tới kết quả.
