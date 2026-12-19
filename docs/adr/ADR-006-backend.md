# ADR-006: Backend NestJS + Fastify adapter + SWC

**Status:** Accepted · 2026-12-19 (quyết định D2) · Triển khai ở Phase 3

## Context

Cần REST API + SSE cho dashboard, job chạy nền, DI rõ ràng.

## Options

1. NestJS (Express) — phổ biến, chậm hơn Fastify.
2. NestJS + Fastify adapter — module/DI của Nest, hiệu năng Fastify.
3. Fastify thuần — ít boilerplate, nhưng tự tổ chức module/DI.

## Decision

Phương án 2, build/dev bằng **SWC** (`nest start -b swc --type-check`).

Lý do bắt buộc SWC: `tsx`/esbuild **không emit `emitDecoratorMetadata`** → constructor injection của Nest nhận `undefined`. SWC hỗ trợ decorator metadata và transpile được package nội bộ dạng `.ts` (ADR-001).

Quy tắc:

- Controller mỏng: validate (Zod từ `packages/contracts`) → gọi use case → trả response.
- Bind `127.0.0.1`, CORS strict, local auth token.
- Phân tích dài chạy qua job runner in-process, trả `202 + analysisId`, tiến độ qua SSE.
- `apps/api` là **app duy nhất** được bật `experimentalDecorators`/`emitDecoratorMetadata`; package dùng chung không dùng decorator (giữ `erasableSyntaxOnly`).

## Consequences

Thêm toolchain SWC cho riêng `apps/api`. Nest không được lọt vào `domain`/`application`/`analysis-engine` (ESLint chặn).
