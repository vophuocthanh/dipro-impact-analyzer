# DIPRO Impact Analyzer — engineering rules

- Deterministic analysis first, AI second. Never report a relationship the TypeChecker/AST did not prove; mark the rest as limits/unknown.
- Every finding carries evidence (file:line), a dependency path and confidence. Confidence ≠ severity.
- Edge convention: `from` depends on `to`. Impact = BFS over reverse edges.
- `packages/domain` imports nothing framework-specific. `analysis-engine` must not import db, HTTP or UI code. Apps are thin adapters.
- Git is read-only: `execFile` with argument arrays, no shell strings, never touch worktree/index.
- Never send `.env`/secrets to any AI provider. `.env` is gitignored.
- Decisions live in `docs/adr/` (ADR-001…007); the plan in `docs/plan/implementation-plan.md`. A changed decision = a new ADR.
- Storage goes through `StoragePort`; source fragments are redacted by default (ADR-004). Client projects use local Postgres only.
- `erasableSyntaxOnly`: no enum/namespace/parameter properties in shared packages. Decorators only in `apps/api` (SWC, ADR-006).
- Conventional Commits; branch `feature/*` off `develop`.
- Verify before claiming done: `pnpm lint && pnpm typecheck && pnpm test`. New analysis behavior gets a case in `packages/analysis-engine/test`.
- Product/architecture source: `plan-feature.md` (12 modules, V1→V3).
