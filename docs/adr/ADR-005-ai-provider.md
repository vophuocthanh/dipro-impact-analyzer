# ADR-005: AI provider — một hàm structured chung, Claude trước

**Status:** Accepted · 2026-12-19 (quyết định D4) · Triển khai ở Phase 6

## Context

Plan gốc đề xuất `AIProvider { generateChangeSummary; assessRisks; generateTestCases }`: mỗi provider phải viết lại mọi tính năng, và `assessRisks` trái nguyên tắc "AI không chấm risk score".

## Decision

```ts
interface AIProvider {
  generateStructured<T>(req: { system: string; input: unknown; schema: ZodType<T>; maxTokens: number }): Promise<T>;
}
```

- Tính năng (change summary, test scenarios, review checklist) là **pipeline** trong `ai-engine`, dùng chung mọi provider.
- Risk score do rule engine tính; AI chỉ giải thích.
- Output validate bằng Zod **và** mọi evidence ID / file / line phải có trong input, nếu không thì loại.
- Provider đầu tiên: Claude, model cấu hình được. OpenAI thêm sau qua cùng interface khi có nhu cầu.
- Không gửi `.env`/secret; tôn trọng `redactSource` (không gửi source nếu project chưa cho phép AI).
- Hệ thống phải chạy đủ khi tắt AI.

## Consequences

Thêm provider = một adapter nhỏ. Prompt và schema version hóa trong `ai-engine`, cache theo `(model, promptVersion, inputHash)`.
