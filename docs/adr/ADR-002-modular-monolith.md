# ADR-002: Modular monolith + hexagonal architecture

**Status:** Accepted · 2026-12-19

## Context

Cần tách logic phân tích khỏi framework để chạy được từ CLI, API và CI, nhưng chưa có lý do vận hành để tách service.

## Options

1. Microservices — thêm network, auth nội bộ, tracing, deploy trước khi có người dùng.
2. Monolith một khối `src/` — nhanh lúc đầu, biên trách nhiệm mờ dần.
3. Modular monolith + ports/adapters.

## Decision

Phương án 3. Hướng phụ thuộc:

```
apps/* (cli, api, web)  →  application (use cases + ports)  →  domain
infrastructure (analysis-engine adapters, db)  implements ports  →  domain
```

| Package           | Được import                  | Cấm import                                                 |
| ----------------- | ---------------------------- | ---------------------------------------------------------- |
| `domain`          | (không gì)                   | mọi `@dipro/*`, `node:*`, ts-morph, drizzle, NestJS, React |
| `application`     | `domain`                     | engine, db, apps, `node:*`, infra libs                     |
| `analysis-engine` | `domain`, ts-morph, `node:*` | db, application, apps, NestJS, Next/React                  |
| `db`              | `domain`, `application`      | engine, apps, ts-morph                                     |

Luật được **ép bằng ESLint `no-restricted-imports`** (`eslint.config.mjs`), CI fail khi vi phạm.

## Consequences

- Đổi Postgres/AI provider/parser không chạm use case.
- Thêm một ít interface (port). Chỉ tạo port khi có ít nhất một chỗ dùng thật — không tạo port "để sau".
