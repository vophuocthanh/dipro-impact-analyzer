# DIPRO Impact Analyzer

Evidence-based change impact analysis for TypeScript/JavaScript (React / Next.js) projects.
Git diff → symbol-level changes → dependency graph (TypeChecker) → reverse traversal → affected components, hooks, routes, with a dependency path and source line for every finding.

## Quick start

```bash
nvm use                       # Node 26 (.nvmrc); >= 22.18 works
pnpm install
cp .env.example .env          # DATABASE_URL, only needed for --save
pnpm db:local                 # local Postgres in Docker on 127.0.0.1:5433 (required for client projects, ADR-004)
pnpm db:migrate               # apply migrations (the API also does this at startup)

# Branch comparison (merge-base of develop..feature)
pnpm cli analyze -p /path/to/project -b develop -H feature/update-auth

# Local uncommitted changes (staged + unstaged + untracked) vs HEAD
pnpm cli analyze -p /path/to/project -b HEAD

# Options: -f json | -o reports/impact.md | -d <maxDepth> | --no-cache | --save [--keep-source]
# --save stores the run with source fragments redacted unless --keep-source is given
# (and the project's .dipro/config.json does not force redactSource).
pnpm cli diff develop feature/update-auth -p /path/to/project

# Projects (M01)
pnpm cli project scan /path/to/project        # framework, router, package manager, libraries, modules [--json]
pnpm cli project add /path/to/project         # scan + register in DATABASE_URL
pnpm cli project reindex /path/to/project     # cache the HEAD snapshot [-r <ref>] [--full]
```

## Gate V1 pilot

`pnpm --filter @dipro/benchmarks pilot pilot/corpus.local.json` runs the analyzer on real commits next to an independent `findReferences` oracle and writes one labeling sheet per commit to `benchmarks/pilot/sheets/`. `pnpm --filter @dipro/benchmarks pilot:score` turns the labeled sheets into the §5.3 table (`benchmarks/reports/gate-v1.md`). Method and labeling rules: `docs/plan/gate-v1.md`.

## Dashboard (Phase 4)

```bash
pnpm --filter @dipro/api dev    # API on 127.0.0.1:4000 (creates ~/.dipro/api-token)
pnpm --filter @dipro/web dev    # dashboard on http://127.0.0.1:3000
```

The dashboard calls the API through its own server-side proxy, which adds the token: the browser never holds it. Pages: projects, new analysis (two branches or uncommitted changes) with live progress, and per analysis: overview, impact explorer (dependency chain with `file:line` evidence and the source lines, feedback), dependency graph, diff.
Set `DIPRO_API_URL` if the API is not on `127.0.0.1:4000`. E2E: `DIPRO_TEST_DATABASE_URL=postgres://... pnpm --filter @dipro/web e2e` (uses the installed Chrome locally).

## API (Phase 3)

```bash
pnpm --filter @dipro/api dev   # build with SWC, serve http://127.0.0.1:4000/api/v1
open http://127.0.0.1:4000/api/docs   # Swagger UI (no token needed to read; "Authorize" with the token to try calls)
```

OpenAPI 3.1 JSON: `/api/docs/json` (YAML: `/api/docs/yaml`). It is generated from the Zod schemas in `packages/contracts`, and a test checks that it lists exactly the routes the API serves.

- Every request needs `Authorization: Bearer <token>`; the token is `DIPRO_TOKEN` or the generated `~/.dipro/api-token`.
- Projects can only be registered under `DIPRO_ALLOWED_ROOTS` (comma-separated, default: home directory).
- CORS allows only `DIPRO_WEB_ORIGIN` (default `http://localhost:3000`).
- `DIPRO_CONCURRENCY` (default 2) analyses run at once, ~1–1.5 GB each. Up to `DIPRO_MAX_QUEUE` (default 20) wait; beyond that `POST .../analyses` returns 503 with `Retry-After`. An identical unfinished request is joined (`reused: true`) instead of run twice; `GET /analyses/:id/status` gives `queuePosition`.
- Main routes: `POST /projects {path}`, `POST /projects/:id/analyses {base, head?}` → 202, `GET /analyses/:id/events` (SSE, `?token=`), `/changes`, `/impacts?offset&limit`, `/tests`, `/result`, `/report` (Markdown), `GET /projects/:id/graph?center&depth&limit≤500`, `/projects/:id/nodes/:nodeId[/dependencies|/consumers|/paths?to=]`.
- Request schemas: `packages/contracts`. API e2e tests need a disposable Postgres: `DIPRO_TEST_DATABASE_URL=postgres://... pnpm test`.

Optional `.dipro/config.json` in the analyzed project (validated; an invalid file is reported field by field):

```json
{ "ignore": ["src/legacy", "**/*.stories.tsx"], "sourceDirs": ["src"], "testDirs": ["e2e"], "redactSource": true }
```

## Layout

| Package                    | Role                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| `packages/domain`          | Framework-free types (CodeSymbol, DependencyEdge, ImpactFinding, AnalysisResult)           |
| `packages/analysis-engine` | Git adapter, ts-morph indexer, symbol diff, route detection, impact BFS, Markdown report   |
| `packages/application`     | Use cases + ports (StoragePort, AnalyzerPort, RepositoryPort, JobRunnerPort), job runner   |
| `packages/contracts`       | Zod request schemas + response types of `/api/v1`, shared by API and dashboard             |
| `packages/db`              | Drizzle + Postgres: `projects`, `analysis_runs`, `impact_findings`; migrations             |
| `apps/web`                 | Next.js dashboard (Tailwind, TanStack Query, React Flow, react-diff-view); API via proxy   |
| `apps/api`                 | NestJS + Fastify + SWC; engine in a worker thread; SSE progress                            |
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
3. Changed files' base versions are parsed and compared per symbol: added / removed / signature_changed / members_added / body_changed / export_changed. Each change gets rule-based categories (ui, business_logic, api, state, auth, validation, database, config, dependency, test) with the rule and line that fired; rules read only the changed lines, minus strings and comments.
4. Multi-source BFS on reverse edges from changed symbols, depth-limited. A body-only change does not travel through type-only edges; a pure shape extension (`members_added`) reaches only code that must conform to the shape (`implements`). A reached Next.js `layout`/`template` or `middleware` pulls in the routes it covers. Import cycles are reported.

HTTP calls (`fetch`, axios / ky and their instances, and house wrappers such as `httpClient.get(path)` → `request(method, path)` → `fetch(...)`) are reported where the URL is written, as `METHOD /path/:param`, and linked to a Next.js `route.ts` handler of the same project (`http` edge, 0.9; 0.6 when the base URL is not literal). Related tests are those the traversal reaches, else those named after a changed file. In a monorepo, workspace packages the project depends on are analyzed from source even when their `exports` point at `dist`.

Confidence: `1.0` = TypeChecker-resolved; `0.8` = literal dynamic `import()`/`require()` (module known, used exports not); `0.7` = import of a name that no longer resolves (removed export). Non-literal dynamic imports, unresolved imports, files > 1 MB and generated files are listed under _Analysis limits_, never guessed.

## State and risk (Phase 5)

- **Shared state:** Redux Toolkit slices (read through `useSelector` / `RootState` selectors by store key), React context (provider → `useContext` readers), TanStack Query keys (`invalidateQueries` / `setQueryData` → `useQuery` readers, prefix-matched through key factories) and Zustand stores. Reported as _Affected state_; the links are `state` edges with confidence < 1 ([ADR-012](docs/adr/ADR-012-state-and-risk.md)).
- **Risk:** 13 rules with ids (`auth-change`, `contract-change`, `removed-in-use`, `state-change`, `wide-reach`, `no-related-test`, …). Score = Σ weight × value, capped at 100: an internal review priority, **not a probability of a bug**. Every factor carries file:line evidence. Levels: ≥ 60 high, ≥ 35 medium, ≥ 15 low, else info. Top risks become _review hotspots_.
- Tune weights per project (0 turns a rule off; unknown ids are rejected):

```json
{ "risk": { "weights": { "ui-change": 0, "auth-change": 40 } } }
```

- API: `GET /analyses/:id/risks`, `/state`; `/tests` now includes the project's test inventory by kind (unit, component, integration, e2e, api). Dashboard: _Rủi ro_ tab (Risk Center).

## AI insights (Phase 6)

Off by default; everything above works without it. To turn it on, sign in once (`ant auth login`, or set `ANTHROPIC_API_KEY`) and start the API with `DIPRO_AI=claude` (optional: `DIPRO_AI_MODEL`, `DIPRO_AI_EFFORT`, `DIPRO_AI_LANGUAGE`, default Vietnamese).

- One structured call per analysis: change summary, behavior changes, regression test scenarios, review checklist, review comment drafts (shown only, never posted). All labelled **AI-inferred**.
- Every claim cites evidence ids from the analysis; claims citing anything else are dropped and counted ([ADR-013](docs/adr/ADR-013-ai-insights.md)).
- Sent: file paths, symbol names, change kinds, categories, risks. Code only when the project sets `redactSource: false`; `.env`/key files and lines that look like secrets never.
- Cached by (model, prompt version, input): asking again costs nothing.
- API: `GET|POST /analyses/:id/insights`, `GET /analyses/:id/test-plan?format=md|csv`. Dashboard: _AI & kế hoạch test_ tab.
- Eval: `pnpm --filter @dipro/benchmarks ai-eval` (real calls, costs tokens; `-- --fake` checks the harness only).

## History and CI (Phase 7, first part)

- **Compare two runs** of a project: impact found newly, impact gone, risks that appeared, went away or changed level (M06.8, M11.9). Dashboard: tick two completed runs on the project page. API: `GET /analyses/:id/compare?with=<otherId>`.
- **Trends** over the latest completed runs: symbols affected again and again, changed again and again, and shared dependencies that carry changes. Project page, or `GET /projects/:id/trends?runs=20`.
- **CI**: `dipro-impact ci` (in this repo: `pnpm cli ci`) analyzes a GitHub pull request or GitLab merge request from the CI environment, writes the report and job summary, posts one comment only with `--comment`, fails only with `--fail-on`. Setup: [docs/ci.md](docs/ci.md), decision: [ADR-014](docs/adr/ADR-014-history-and-ci.md).
- **Packaged CLI**: `pnpm --filter @dipro/cli package` builds `apps/cli/dist/dipro-impact-cli-<version>.tgz` (npm package `@dipro/impact-cli`, install with `npm install -g <file or URL>`); pushing a tag `cli-v<version>` attaches it to a GitHub release ([ADR-015](docs/adr/ADR-015-cli-package.md)).

## Not yet built (per roadmap)

Risk feedback, field-level state impact, OpenAI provider. Phase 7 rest: GitHub App and webhooks, team and permissions, shared Postgres with a repo worker, team report.
