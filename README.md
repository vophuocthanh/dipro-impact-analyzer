# DIPRO Impact Analyzer

[![CI](https://github.com/vophuocthanh/dipro-impact-analyzer/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/vophuocthanh/dipro-impact-analyzer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Evidence-based change impact analysis for TypeScript/JavaScript (React / Next.js) projects.

Git diff → symbol-level changes → dependency graph (TypeChecker) → reverse traversal → affected components, hooks, routes, state and tests. Every finding carries a dependency path, the source line that proves each hop, and a confidence. What the analyzer cannot prove is listed under _Analysis limits_, never guessed.

- **CLI**: analyze two branches or uncommitted changes; Markdown or JSON report.
- **CI**: analyze every pull/merge request on GitHub Actions or GitLab CI; optional PR comment and merge gate.
- **Dashboard + API**: projects, live analysis progress, impact explorer, dependency graph, diff, risk center, run comparison and trends.
- **Risk**: rule-based review priority with evidence (not a probability of a bug).
- **AI (optional, off by default)**: change summary, regression test plan, review checklist; every claim must cite evidence from the analysis.

## Contents

- [Install the CLI](#install-the-cli)
- [Run from source](#run-from-source)
- [CI](#ci)
- [Dashboard and API](#dashboard-and-api)
- [Project configuration](#project-configuration)
- [Risk and shared state](#risk-and-shared-state)
- [AI insights](#ai-insights)
- [How it works](#how-it-works)
- [Repository layout](#repository-layout)
- [Development](#development)
- [Roadmap](#roadmap)
- [License](#license)

## Install the CLI

Needs Node ≥ 22.18 and git.

```bash
npm install -g https://github.com/vophuocthanh/dipro-impact-analyzer/releases/download/cli-v0.7.0/dipro-impact-cli-0.7.0.tgz

dipro-impact analyze -p /path/to/project -b dev -H feature/update-auth   # branch vs branch (from their merge-base)
dipro-impact analyze -p /path/to/project -b HEAD                          # uncommitted changes vs HEAD
dipro-impact analyze ... -f json -o reports/impact.json                   # also: -d <maxDepth>, --no-cache
dipro-impact project scan /path/to/project                                # framework, router, libraries, modules
dipro-impact --help
```

The analyzer only reads the repository: it never checks out, writes the worktree or touches the index. Releases: [GitHub Releases](https://github.com/vophuocthanh/dipro-impact-analyzer/releases) (tags `cli-v*`).

## Run from source

```bash
nvm use                       # Node 26 (.nvmrc); >= 22.18 works
pnpm install
cp .env.example .env          # DATABASE_URL etc.; never commit it
pnpm db:local                 # local Postgres in Docker on 127.0.0.1:5433 (required for client projects, ADR-004)
pnpm db:migrate               # apply migrations (the API also does this at startup)

pnpm cli analyze -p /path/to/project -b dev -H feature/update-auth
pnpm cli analyze -p /path/to/project -b HEAD --save           # persist the run (source fragments redacted)
pnpm cli diff dev feature/update-auth -p /path/to/project     # changed files only
pnpm cli project add /path/to/project                         # scan + register in DATABASE_URL
pnpm cli project reindex /path/to/project                     # cache the HEAD snapshot [-r <ref>] [--full]
```

`--save` stores the run with source fragments redacted unless `--keep-source` is given and the project's config allows it.

## CI

```bash
dipro-impact ci -o impact-report.md --comment --fail-on high
```

Base and head come from the CI environment (GitHub `pull_request` event, GitLab merge request pipeline). The full report goes to a file, a short summary to stdout and the GitHub job summary. A PR/MR comment is posted only with `--comment` and is updated on later pushes instead of piling up; the job fails only with `--fail-on`. Nothing is sent to an AI.

Workflow files for GitHub Actions and GitLab CI: [docs/ci.md](docs/ci.md). Decisions: [ADR-014](docs/adr/ADR-014-history-and-ci.md), [ADR-015](docs/adr/ADR-015-cli-package.md).

## Dashboard and API

```bash
pnpm --filter @dipro/api dev    # API on http://127.0.0.1:4000/api/v1 (creates ~/.dipro/api-token)
pnpm --filter @dipro/web dev    # dashboard on http://127.0.0.1:3000
open http://127.0.0.1:4000/api/docs   # Swagger UI; "Authorize" with the token to try calls
```

**Dashboard.** Projects; new analysis (two branches or uncommitted changes) with live progress; per analysis: overview with review hotspots, impact explorer (dependency chain with `file:line` evidence, source lines, feedback), risk center, dependency graph, diff, AI & test plan. On a project page: run history, comparison of two runs (impact found newly or gone, risk changes) and trends across runs (code affected or changed again and again, shared dependencies). The dashboard calls the API through its own server-side proxy, which adds the token: the browser never holds it. Set `DIPRO_API_URL` if the API is not on `127.0.0.1:4000`.

**API.** OpenAPI 3.1 at `/api/docs/json` (YAML: `/api/docs/yaml`), generated from the Zod schemas in `packages/contracts`; a test checks it lists exactly the routes the API serves.

- Every request needs `Authorization: Bearer <token>`: `DIPRO_TOKEN`, or the generated `~/.dipro/api-token`.
- Projects can only be registered under `DIPRO_ALLOWED_ROOTS` (comma-separated, default: home directory). CORS allows only `DIPRO_WEB_ORIGIN` (default `http://localhost:3000`).
- `DIPRO_CONCURRENCY` (default 2) analyses run at once, ~1–1.5 GB each; up to `DIPRO_MAX_QUEUE` (default 20) wait, beyond that `POST .../analyses` returns 503 with `Retry-After`. An identical unfinished request is joined (`reused: true`).
- Main routes: `POST /projects {path}`, `POST /projects/:id/analyses {base, head?}` → 202, `GET /analyses/:id/events` (SSE), `/status`, `/changes`, `/impacts`, `/risks`, `/state`, `/tests`, `/result`, `/report` (Markdown), `/compare?with=`, `GET /projects/:id/trends`, `/projects/:id/graph`, `/projects/:id/nodes/:nodeId[/dependencies|/consumers|/paths?to=]`.

## Project configuration

Optional `.dipro/config.json` in the analyzed project. It is validated; an invalid file is reported field by field.

```json
{
  "ignore": ["src/legacy", "**/*.stories.tsx"],
  "sourceDirs": ["src"],
  "testDirs": ["e2e"],
  "redactSource": true,
  "risk": { "weights": { "ui-change": 0, "auth-change": 40 } }
}
```

`redactSource` (default `true`) keeps source fragments out of the database and out of AI requests. A risk weight of 0 turns that rule off; unknown rule ids are rejected.

## Risk and shared state

- **Shared state:** Redux Toolkit slices (by store key), React context (provider → `useContext` readers), TanStack Query keys (`invalidateQueries` / `setQueryData` → `useQuery` readers, prefix-matched through key factories) and Zustand stores. Reported as _Affected state_ through `state` edges with confidence < 1 ([ADR-012](docs/adr/ADR-012-state-and-risk.md)).
- **Risk:** 13 rules with ids (`auth-change`, `contract-change`, `removed-in-use`, `state-change`, `wide-reach`, `no-related-test`, …). Score = Σ weight × value, capped at 100: an internal review priority, **not a probability of a bug**. Every factor carries `file:line` evidence. Levels: ≥ 60 high, ≥ 35 medium, ≥ 15 low, else info. The top risks are shown as _review hotspots_.
- **Tests:** related tests are those the traversal reaches, else those named after a changed file; the project's test inventory is grouped by kind (unit, component, integration, e2e, api). "No related test found" is not proof that none exists.

## AI insights

Off by default; everything above works without it. To turn it on, sign in once (`ant auth login`, or set `ANTHROPIC_API_KEY`) and start the API with `DIPRO_AI=claude` (optional: `DIPRO_AI_MODEL`, `DIPRO_AI_EFFORT`, `DIPRO_AI_LANGUAGE`, default Vietnamese). Calls are billed to the Claude Console account.

- One structured call per analysis: change summary, behavior changes, regression test scenarios, review checklist, review comment drafts (shown only, never posted). All labelled **AI-inferred**.
- Every claim cites evidence ids from the analysis; claims citing anything else are dropped and counted ([ADR-013](docs/adr/ADR-013-ai-insights.md)).
- Sent: file paths, symbol names, change kinds, categories, risks. Code only when the project sets `redactSource: false`; `.env`/key files and lines that look like secrets never.
- Cached by (model, prompt version, input): asking again costs nothing.
- Test plan export: `GET /analyses/:id/test-plan?format=md|csv`, or the _AI & kế hoạch test_ tab.

## How it works

1. `git merge-base` + `git diff --name-status -M`, read-only: the head revision is extracted with `git archive` into a temp dir, never checked out.
2. The head tree is loaded with its `tsconfig.json` / `jsconfig.json` (path aliases work). Every identifier is resolved by the TypeChecker through imports, `export *` barrels and aliases to the symbol that declares it, down to class methods and members of exported object literals (`file#authService.login`) → edge `consumer → dependency` with a kind (`imports/calls/renders/uses_hook/type_ref/implements/references/http/state`) and `file:line` evidence. The index is cached per commit in `~/.dipro/cache`.
3. Changed files' base versions are parsed and compared per symbol, on normalized text (formatting and comments do not count): added / removed / signature_changed / members_added / body_changed / export_changed. Each change gets rule-based categories (ui, business_logic, api, state, auth, validation, database, config, dependency, test) with the rule and line that fired.
4. Multi-source BFS on reverse edges from the changed symbols, depth-limited. A body-only change does not travel through type-only edges; a pure shape extension reaches only code that must conform to the shape. A reached Next.js `layout`/`template` or `middleware` pulls in the routes it covers. Import cycles are reported.

HTTP calls (`fetch`, axios / ky and their instances, house wrappers) are reported as `METHOD /path/:param` and linked to a Next.js `route.ts` handler of the same project. In a monorepo, workspace packages the project depends on are analyzed from source.

Confidence: `1.0` = TypeChecker-resolved; `0.8` = literal dynamic `import()`/`require()`; `0.7` = import of a name that no longer resolves (removed export); below that, `http` and `state` links. Non-literal dynamic imports, unresolved imports, files > 1 MB and generated files are listed under _Analysis limits_.

Accuracy is measured, not assumed: `pnpm bench` runs hand-labelled cases and fails below the thresholds of plan §5.3; the Gate V1 pilot on real repositories is in [docs/plan/gate-v1.md](docs/plan/gate-v1.md).

## Repository layout

| Package                    | Role                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| `packages/domain`          | Framework-free types (CodeSymbol, DependencyEdge, ImpactFinding, AnalysisResult, …)          |
| `packages/analysis-engine` | Git adapter, ts-morph indexer, symbol diff, routes, state, risk, impact BFS, Markdown report |
| `packages/application`     | Use cases and ports (storage, repository, jobs, AI), job runner, run comparison and trends   |
| `packages/ai-engine`       | Claude provider, context builder with secret scrubbing, evidence check, cache, test plan     |
| `packages/contracts`       | Zod request schemas, response types and OpenAPI document of `/api/v1`                        |
| `packages/db`              | Drizzle + Postgres: projects, analysis runs, impact findings, feedback; migrations           |
| `apps/api`                 | NestJS + Fastify + SWC; analysis in a worker thread; SSE progress; Swagger UI                |
| `apps/web`                 | Next.js dashboard (Tailwind, TanStack Query, React Flow, react-diff-view); API via proxy     |
| `apps/cli`                 | `dipro-impact analyze / ci / diff / project`; packaged as `@dipro/impact-cli`                |
| `benchmarks`               | Labelled fixture cases (`pnpm bench`), real-repo oracle, Gate V1 pilot, AI eval              |

## Development

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm bench   # same as CI (Node 22 + 26)
pnpm format
DIPRO_TEST_DATABASE_URL=postgres://... pnpm test         # API e2e tests need a disposable Postgres
DIPRO_TEST_DATABASE_URL=postgres://... pnpm --filter @dipro/web e2e   # dashboard flow in a real browser
pnpm oracle /path/to/real/project 150                    # edge precision/recall vs TypeScript findReferences
pnpm --filter @dipro/cli package                         # build the CLI tarball into apps/cli/dist/
```

- Layer boundaries are enforced by ESLint ([ADR-002](docs/adr/ADR-002-modular-monolith.md)). Decisions: [docs/adr](docs/adr/README.md). Plan and progress: [docs/plan](docs/plan/implementation-plan.md).
- Commits follow Conventional Commits (`feat(engine): …`, `fix(cli): …`); work on `feature/*` branches off `dev`.
- Release the CLI: bump `version` in `apps/cli/package.json`, merge, push tag `cli-v<version>`.

## Roadmap

Done: V1 (accuracy core, API, dashboard, Gate V1 passed), V2 (state, tests, risk, AI layer), part of V3 (run history and comparison, trends, CI command, packaged CLI).

Not yet built: AI eval on real calls (Gate V2), risk feedback, field-level state impact, OpenAI provider, GitHub App and webhooks, team and permissions, shared Postgres with a repo worker, team report. Details: [docs/plan/implementation-plan.md](docs/plan/implementation-plan.md).

## License

[MIT](LICENSE)
