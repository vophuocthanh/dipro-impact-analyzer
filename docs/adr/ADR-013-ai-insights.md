# ADR-013: Lớp AI: một lần gọi có cấu trúc, mọi nhận định gắn bằng chứng

**Status:** Accepted · 2026-12-19 · Phase 6 · Triển khai ADR-005

## Context

Phase 6 thêm phần diễn giải bằng AI: tóm tắt, thay đổi hành vi, kịch bản test, checklist review, bản nháp comment. Có ba rủi ro chính: AI bịa bằng chứng, lộ source hoặc secret của khách hàng, và tốn token khi người dùng mở lại cùng một kết quả.

## Decision

- **Package riêng `packages/ai-engine`.** Package này chỉ nhận kết quả phân tích dưới dạng dữ liệu, cộng một hàm đọc file do application cung cấp. ESLint cấm nó import `analysis-engine`, `application`, `db` hay HTTP/UI.
- **`AIProvider.generateStructured`** (đúng như ADR-005), triển khai `ClaudeProvider` bằng SDK chính thức:
  - gọi `beta.messages.parse` kèm `betaZodOutputFormat`, nên output được validate bằng Zod ngay khi nhận;
  - model mặc định `claude-opus-5-5`, effort `medium`; chỉnh được bằng `DIPRO_AI_MODEL` và `DIPRO_AI_EFFORT`;
  - bật `fallbacks: "default"`: nếu bộ phân loại an toàn từ chối, API tự chạy lại trên model dự phòng trong cùng một lần gọi;
  - system prompt cố định và có `cache_control`, nên phần này được cache phía API.
- **Giới hạn khi gọi provider:**
  - Timeout 180 giây mỗi lần thử.
  - SDK tự retry tối đa 2 lần khi gặp 429/5xx.
  - Mỗi process chỉ chạy tối đa 2 lần gọi cùng lúc.
  - Ngân sách đầu vào khoảng 120k ký tự. Mục nào vượt ngân sách thì bị bỏ nguyên mục, không cắt giữa chừng, và được đếm vào `omitted.budget`.
- **Một lần gọi tạo đủ cả 5 loại output (P6.4)** thay vì 5 pipeline riêng. Cách này rẻ hơn, và các phần dùng chung một bộ bằng chứng nên không mâu thuẫn nhau.
- **Bằng chứng (P6.3):**
  - Mỗi mục gửi đi có một id: `E` là symbol thay đổi, `A` là symbol bị ảnh hưởng, `R` là route, `T` là test.
  - Một nhận định chỉ được giữ khi mọi id nó trích dẫn đều có trong input.
  - `behaviorChanges` phải nói về một symbol thực sự thay đổi.
  - Comment draft phải nằm trên một dòng thuộc vùng code của bằng chứng được trích dẫn.
  - Mọi nhận định bị loại đều được đếm vào `claims.rejected`.
- **Gửi gì cho AI (P6.2):**
  - Mặc định chỉ gửi tên file, tên symbol, loại thay đổi, phân loại và risk.
  - Code chỉ được gửi khi dự án đặt `redactSource: false` (ADR-004).
  - File secret (`isSecretPath`, ví dụ `.env`, `*.pem`) bị bỏ hoàn toàn: không gửi cả đường dẫn lẫn nội dung.
  - Dòng code trông giống secret bị thay bằng `[REDACTED]`. Dấu hiệu nhận biết là các mẫu key/token quen thuộc, mật khẩu trong URL, `password = "..."`, hoặc chuỗi có entropy cao.
- **Cache (P6.5):** khóa là sha256 của `(provider, model, PROMPT_VERSION, input)`, lưu ở `~/.dipro/ai-cache`. Kết quả cũng được lưu vào `result.ai` của lần phân tích.
- **AI tắt theo mặc định.** Muốn bật thì đặt `DIPRO_AI=claude`. Khi AI tắt, mọi chức năng khác vẫn chạy như cũ, còn `POST /insights` trả 503.
- **Comment draft chỉ để hiển thị.** Công cụ không post lên đâu cả.

## Consequences

- Thêm provider khác chỉ cần viết một adapter.
- Khi đổi prompt hoặc schema thì phải tăng `PROMPT_VERSION`; cache cũ tự không được dùng lại.
- Khi dự án để source redacted, chất lượng nhận định phụ thuộc vào tên symbol và phân loại. Màn hình ghi rõ "Không gửi code".
- Eval (`pnpm --filter @dipro/benchmarks ai-eval`) gọi API thật nên tốn token; phải có credential mới chạy được.
