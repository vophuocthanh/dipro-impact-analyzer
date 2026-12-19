# DIPRO Impact Analyzer

Evidence-based change impact analysis for TypeScript/JavaScript (React / Next.js) projects.
Git diff → symbol-level changes → dependency graph (TypeChecker) → reverse traversal → affected components, hooks, routes, with a dependency path and source line for every finding.

## Quick start

```bash
nvm use                       # Node 26 (.nvmrc); >= 22.18 works
pnpm install
cp .env.example .env          # DATABASE_URL, only needed for --save
pnpm db:local                 # local Postgres in Docker (required for client projects, ADR-004)
pnpm db:push                  # create tables

# Branch comparison (merge-base of develop..feature)
pnpm cli analyze -p /path/to/project -b develop -H feature/update-auth

# Local uncommitted changes (staged + unstaged + untracked) vs HEAD
pnpm cli analyze -p /path/to/project -b HEAD

# Options: -f json | -o reports/impact.md | -d <maxDepth> | --no-cache | --save [--keep-source]
# --save stores the run with source fragments redacted unless --keep-source is given.
pnpm cli diff develop feature/update-auth -p /path/to/project
```

## Layout

| Package                    | Role                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| `packages/domain`          | Framework-free types (CodeSymbol, DependencyEdge, ImpactFinding, AnalysisResult)           |
| `packages/analysis-engine` | Git adapter, ts-morph indexer, symbol diff, route detection, impact BFS, Markdown report   |
| `packages/db`              | Drizzle + Postgres: `projects`, `analysis_runs`                                            |
| `apps/cli`                 | `dipro-impact analyze / diff`                                                              |
| `benchmarks`               | Hand-labelled fixture cases (`pnpm bench`, fails below plan §5.3) and the real-repo oracle |

## Development

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm bench   # same as CI (Node 22 + 26)
pnpm format
pnpm oracle /path/to/real/project 150   # edge P/R vs TypeScript findReferences (read-only)
```

Layer boundaries are enforced by ESLint (see [ADR-002](docs/adr/ADR-002-modular-monolith.md)). Decisions: [docs/adr](docs/adr/README.md). Plan: [docs/plan](docs/plan/implementation-plan.md).
Commits follow Conventional Commits (`feat(engine): …`, `fix(cli): …`); work on `feature/*` branches off `develop`.

## How it works

1. `git merge-base` + `git diff --name-status -M` (read-only; head revision is extracted with `git archive` into a temp dir, never checked out).
2. Head tree is loaded with its `tsconfig.json` / `jsconfig.json` (path aliases work). Every identifier is resolved by the TypeChecker through imports, `export *` barrels and aliases to the symbol that declares it, down to class methods and members of exported object literals (`file#authService.login`) → edge `consumer → dependency` with kind (`imports/calls/renders/uses_hook/type_ref/implements/references`) and file:line evidence. The index is cached per commit in `~/.dipro/cache`.
3. Changed files' base versions are parsed and compared per symbol: added / removed / signature_changed / members_added / body_changed / export_changed.
4. Multi-source BFS on reverse edges from changed symbols, depth-limited. A body-only change does not travel through type-only edges; a pure shape extension (`members_added`) reaches only code that must conform to the shape (`implements`). A reached Next.js `layout`/`template` or `middleware` pulls in the routes it covers. Import cycles are reported.

Confidence: `1.0` = TypeChecker-resolved; `0.8` = literal dynamic `import()`/`require()` (module known, used exports not); `0.7` = import of a name that no longer resolves (removed export). Non-literal dynamic imports, unresolved imports, files > 1 MB and generated files are listed under _Analysis limits_, never guessed.

## Not yet built (per roadmap)

Web dashboard, NestJS API, API/state mapping (M04.5–6), test mapping, risk engine, AI layer, workspace-package resolution in monorepos.
