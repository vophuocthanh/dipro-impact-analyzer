# ADR-001: Monorepo pnpm workspace + Turborepo

**Status:** Accepted · 2026-12-19

## Context

Sản phẩm có CLI, API, Web và nhiều package phân tích dùng chung domain model. Một dev chính, cần đổi contract xuyên package trong một commit.

## Options

1. Multi-repo — versioning/publish nội bộ tốn công, contract dễ lệch.
2. Monorepo pnpm workspace + Turborepo — một lockfile, task chạy theo đồ thị phụ thuộc, cache.
3. Nx — mạnh nhưng nặng cấu hình hơn mức cần.

## Decision

Phương án 2. Package nội bộ **export thẳng TypeScript source** (`"exports": "./src/index.ts"`), không có bước build:

- `erasableSyntaxOnly: true` → Node ≥ 22.18 (type stripping) và `tsx` chạy trực tiếp; cấm `enum`, `namespace`, parameter properties.
- Import tương đối dùng đuôi `.ts`.
- `.nvmrc` = 26, `engines` ≥ 22.18; CI chạy Node 22 và 26.

## Consequences

- Không có `dist/` cho package nội bộ → dev nhanh, không lệch source/build.
- App cần build (NestJS, Next.js) phải tự transpile package nội bộ: NestJS qua SWC (ADR-006), Next.js qua `transpilePackages`.
- Khi cần publish CLI ra ngoài: thêm bước bundle riêng cho `apps/cli`.
