# ADR-003: Analysis engine độc lập, dựa trên TypeScript TypeChecker

**Status:** Accepted · 2026-12-19

## Context

Giá trị cốt lõi là quan hệ phụ thuộc đúng. Sai ở đây thì mọi kết luận phía sau (risk, AI) sai theo.

## Options

1. Regex / heuristic theo tên file — nhanh, sai với alias, barrel, re-export.
2. Parser cú pháp thuần (Babel/SWC AST) — không resolve symbol xuyên file.
3. TypeScript Compiler API qua ts-morph — resolve alias, `export *`, path alias như chính compiler.

## Decision

Phương án 3.

- Node của graph là **symbol top-level** (`file#name`), cộng node `file#*` cho code cấp module. (Member-level: Phase 1, P1.3.)
- Edge `from → to` = from phụ thuộc to; mỗi edge có evidence `file:line`, `extractionMethod`, `confidence`.
- Impact = BFS trên reverse adjacency, giới hạn depth, O(V+E).
- Thứ gì compiler không chứng minh được (dynamic import, string API, DI) → ghi vào "Analysis limits" / finding `unknown`, **không đoán**.
- Bản head lấy bằng `git archive` ra thư mục tạm; engine không bao giờ ghi vào repo đích.
- Một `Program` cho mỗi snapshot; không chia semantic analysis cho nhiều worker (Program không chia sẻ được). Tăng tốc bằng cache snapshot theo commit (P1.11).

## Consequences

- Chính xác cao trong phạm vi TS/JS; chi phí RAM/CPU của TypeChecker phải đo từ Phase 1.
- Ngôn ngữ khác sau này: adapter mới cùng xuất ra `CodeSymbol` + `DependencyEdge`.
