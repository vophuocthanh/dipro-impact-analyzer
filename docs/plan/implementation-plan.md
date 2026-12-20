# DIPRO Impact Analyzer — Kế hoạch triển khai chi tiết

> Nguồn: `plan-feature.md` (PRD 12 module + Technical Architecture & Development Plan).
> Ngày lập: 2026-12-19. Trạng thái code tại thời điểm lập: CLI analysis core đã chạy được (xem §1).
>
> Cách đọc: §1 hiện trạng → §2 các điểm chưa ổn trong plan gốc và đề xuất → §3 quyết định cần chốt → §4 kế hoạch theo phase (task, tiêu chí nghiệm thu) → §5 benchmark & chỉ số → §6 dữ liệu → §7 rủi ro → §8 timeline.

---

## 0. Tiến độ (cập nhật 2026-12-19)

Ký hiệu: ✅ xong · 🟡 xong một phần (lý do ghi ở phase) · ⬜ chưa làm. Mỗi task trong §4 mang cùng ký hiệu.

| Phase                     | Trạng thái | Branch                                                      | Ghi chú                                                       |
| ------------------------- | ---------- | ----------------------------------------------------------- | ------------------------------------------------------------- |
| P0 Nền tảng               | ✅         | (commit đầu)                                                | Branch chính là `dev`, không phải `develop`                   |
| P1 Accuracy core          | ✅         | `feature/phase-1-accuracy`                                  |                                                               |
| P2 Project/Classification | ✅         | `feature/phase-2-project-classification`                    | P2.2 🟡: chưa có `entryPoints` trong config                   |
| P3 Backend API            | ✅         | `feature/phase-3-api`                                       | P3.6 🟡: snapshot ở cache đĩa, chưa có bảng `changed_symbols` |
| P4 Dashboard V1           | ✅         | `feature/phase-4-dashboard`                                 |                                                               |
| Gate V1                   | ✅ Đạt     | `feature/gate-v1-pilot`                                     | Còn chờ dev xác nhận nhãn trong `benchmarks/pilot/sheets/`    |
| P5 State/Test/Risk        | ✅         | `feature/phase-5-state-test-risk`                           | Đã merge vào `dev`                                            |
| P6 AI layer               | ✅         | `feature/phase-6-ai-layer`                                  | Đã lên `dev`; P6.7 🟡: eval thật chờ credential + QA chấm     |
| P7 Team platform          | 🟡         | `feature/phase-7-history-ci`, `feature/phase-7-cli-package` | P7.1–P7.3, P7.7 ✅; P7.4–P7.6 ⬜                              |

## 1. Hiện trạng so với plan gốc

> Bảng dưới là hiện trạng **lúc lập plan**, giữ để đối chiếu. Tiến độ hiện tại xem §0.

Đã có (CLI `dipro-impact analyze | diff`, 4 package: `domain`, `analysis-engine`, `db`, `cli`):

| Mã             | Chức năng                                    | Trạng thái | Ghi chú                                                                                       |
| -------------- | -------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------- |
| M02.1          | Branch comparison + Local changes            | ✅         | merge-base, rename, staged/unstaged/untracked, read-only (`git archive`)                      |
| M03.1          | File change detection                        | ✅         |                                                                                               |
| M03.3          | Symbol-level detection                       | 🟡         | Chỉ symbol top-level. **Chưa có method của class / method trong object literal**              |
| M04.1          | Import/Export                                | ✅         | TypeChecker: alias `@/*`, barrel `export *`, default/named/namespace, shorthand `{ x }`       |
| M04.2          | Function dependency                          | 🟡         | Có edge `references`, chưa phân loại `calls / renders / uses_hook / type_ref`                 |
| M04.3          | Component analysis                           | 🟡         | Nhận diện component/hook; chưa có cây render, props                                           |
| M04.4          | Route analysis                               | ✅         | App Router (group, slot, private), Pages Router, layout → route con. Chưa có middleware/proxy |
| M05.1–3        | Graph + direct/indirect                      | ✅         | In-memory, reverse adjacency, BFS O(V+E), giới hạn depth                                      |
| M06.1–3, M06.7 | Affected files/components/pages + giải thích | ✅         | Có path + evidence `file:line` + confidence                                                   |
| M11.8          | Export Markdown/JSON                         | ✅         |                                                                                               |
| —              | Lưu kết quả                                  | ✅         | Postgres (Neon), `projects` + `analysis_runs` (JSONB)                                         |

Chưa có, nhưng thuộc V1: M01.1–M01.5 (đăng ký/scan/config/index cache), M02.4 Diff viewer, M03.2 Change classification, M04.5 API mapping, M05.4 Interactive graph, M11.2/M11.4 Dashboard, **benchmark suite** (rất quan trọng, xem §5).

---

## 2. Những điểm chưa ổn trong plan gốc và đề xuất cải thiện

Mức độ: 🔴 phải xử lý trước khi đi tiếp · 🟠 nên sửa trong phase liên quan · 🟡 cải thiện.

### 2.1 🔴 Mâu thuẫn "local-first / bảo mật source khách hàng Nhật" với DB cloud

- Plan chọn **SQLite local** và nhấn mạnh M12.5 "local analysis mode, quản lý nơi lưu trữ dữ liệu". Hiện tại dự án dùng **Neon Postgres (cloud, Singapore)**.
- `analysis_runs.result` đang chứa đường dẫn file, tên symbol, **signature** (là một phần source code). Như vậy metadata source code của khách hàng đang rời khỏi máy.
- **Đề xuất:**
  1. Giữ Postgres (tốt cho V3 khi dùng chung team), nhưng đặt **`StoragePort`** để chạy được cả Postgres local (Docker) lẫn cloud.
  2. Mặc định **không lưu signature/snippet** vào DB. Snippet được đọc lại từ Git khi xem (đúng với plan mục 8.3 "Không lưu source code dư thừa").
  3. Có config `storage.redactSource: true` cho dự án khách hàng.
  4. Neon chỉ dùng cho repo nội bộ DIPRO và môi trường dev. Cần xác nhận với PM/khách hàng về data residency trước khi pilot trên dự án khách.

### 2.2 🔴 Không có con số nghiệm thu

- §VII của plan có tiêu chí định tính ("nhận diện đúng", "truy vết được"), nhưng không có ngưỡng. Vì vậy không thể nói M4 "Truy vết đúng impact trong benchmark" là đạt hay chưa.
- **Đề xuất:** đặt ngưỡng cụ thể (§5.3) và chạy benchmark trong CI mỗi PR. Nếu số giảm thì PR fail.

### 2.3 🔴 Pilot nội bộ đang nằm sau AI (Sprint 7), trái với nguyên tắc của chính plan

- Plan nói "nếu dependency graph sai thì mọi nhận định AI phía sau đều sai theo". Nhưng roadmap đặt Risk + AI (Sprint 6) **trước** benchmark và pilot (Sprint 7).
- **Đề xuất:** thêm **Gate V1**: pilot V1 (không AI) trên 1–2 dự án thật, đo precision/recall. Chỉ khi đạt §5.3 mới bắt đầu V2. Benchmark chạy từ Phase 1, không đợi Sprint 7.

### 2.4 🟠 `ImpactFinding.severity` ở V1 là sai chỗ

- Plan mục 5.4 đặt `severity: high|medium|low` trong ImpactFinding. Nhưng severity cần Risk Engine (V2), và plan cũng tự nói "Confidence ≠ Severity".
- Bảng M06.6 còn ghi `axios.ts | Direct | Changed file`: file thay đổi là **nguồn**, không phải "direct impact".
- **Đề xuất:** ImpactFinding ở V1 chỉ có `impactType` (changed / direct / indirect / unknown), `depth`, `confidence`. **Severity thuộc `RiskFinding`** (V2). Code hiện tại đã đúng hướng này.

### 2.5 🟠 Mức "Related" và "Unknown" (M06.1) chưa có nguồn dữ liệu

- **Related** = liên hệ nghiệp vụ/kiến trúc, cần M08 (V2).
- **Unknown** = dynamic import, string-based API, DI, event bus.
- **Đề xuất:**
  - V1 chỉ có **Unknown** thật sự: tạo finding `unknown` cho file chứa `import()`/`require()` động, đi kèm danh sách "Analysis limits" như hiện tại.
  - "Related" để sang V2.

### 2.6 🟠 Độ mịn symbol chưa đủ: sẽ gây nhiễu lớn với code frontend thực tế

- Pattern rất phổ biến: `export const authService = { login() {}, logout() {} }`, hoặc `class AuthService { login() {} }`. Hiện tại cả object/class là **1 symbol**, nên sửa `logout` sẽ làm mọi nơi dùng `login` bị báo ảnh hưởng.
- **Đề xuất:** symbol cấp member cho class method và property của object literal được export (`file#authService.login`). Resolve `authService.login` qua property access. Đây là task P0 của Phase 1, vì ảnh hưởng trực tiếp tới precision.

### 2.7 🟠 Edge kinds của plan nhiều hơn mức engine đang phân biệt

- Plan có `imports / calls / renders / uses_hook / calls_api / reads_state / writes_state / tested_by`. Engine hiện tại có `imports / references`.
- **Đề xuất:** suy ra kind từ ngữ cảnh AST của identifier, chi phí thấp:
  - JSX tag → `renders`
  - call tới hook → `uses_hook`
  - call → `calls`
  - type position → **`type_ref`** (mới)
- `type_ref` quan trọng: nếu chỉ **body** của function đổi (signature giữ nguyên) thì consumer chỉ tham chiếu kiểu **không** bị ảnh hưởng. Đây là luật cắt nhiễu đơn giản, có căn cứ, nên áp dụng trong traversal.

### 2.8 🟠 "Parallel processing bằng Worker Threads" (9.3) không áp dụng được cho phân tích ngữ nghĩa

- TypeChecker cần một `Program` chứa toàn bộ project. Program không chia sẻ được giữa worker. Chia file cho N worker thì mỗi worker phải dựng lại Program, tốn N lần RAM.
- **Đề xuất:** 1 Program cho mỗi snapshot. Chỉ song song hóa phần **chỉ cần parse cú pháp** (parse bản base của file thay đổi, test discovery). Tăng tốc chủ yếu bằng **cache snapshot theo commit** (2.9).

### 2.9 🟠 Incremental indexing (6.2) quá phức tạp cho V1. Có cách đơn giản và đúng hơn

- Theo dõi phụ thuộc ngữ nghĩa giữa các file để invalidate từng phần rất dễ sai. Plan cũng tự thừa nhận điểm này.
- **Đề xuất V1:** cache **toàn bộ index theo `(commitSha, configHash, lockfileHash, analyzerVersion)`**. Analyze lại cùng branch (head không đổi) thì cache hit 100%. Commit mới thì rebuild.
- Incremental thật (Language Service) chỉ làm khi benchmark cho thấy cần (V2+, chế độ local/watch).

### 2.10 🟠 Nhiều bảng DB (16 bảng) và lưu graph theo từng node/edge

- Một repo 3.000 file có thể có 100k+ edge mỗi snapshot. Lưu theo row thì insert chậm và DB phình to, trong khi graph luôn được nạp cả khối vào RAM.
- **Đề xuất:**
  - Graph snapshot lưu thành **1 blob nén (JSONB/bytea)** theo snapshot.
  - Chỉ chuẩn hóa những gì cần query: `analysis_runs`, `changed_symbols`, `impact_findings`, `finding_feedback`, `index_snapshots`.

### 2.11 🟠 Feedback (M07.5) và so sánh qua nhiều lần phân tích (M06.8) cần ID ổn định

- **Đề xuất:** `findingFingerprint = hash(sourceSymbolId, affectedSymbolId, kind)`. Feedback gắn vào fingerprint, nên lần phân tích sau vẫn nhận lại được feedback cũ.

### 2.12 🟠 Thiết kế `AIProvider` trong plan (mục 2.2.D) gây trùng lặp và trái nguyên tắc

- Interface có `generateChangeSummary / assessRisks / generateTestCases`, nên mỗi provider phải viết lại mọi tính năng. Thêm nữa, `assessRisks` mâu thuẫn với "Không giao việc tính Risk Score cho AI".
- **Đề xuất:**
  - Provider chỉ có **một hàm chung**: `generateStructured<T>({ system, input, schema }): Promise<T>`.
  - Tính năng (summary, test cases, checklist) là các **pipeline** trong `ai-engine`, dùng chung mọi provider.
  - AI chỉ **giải thích** risk do rule engine tính, không chấm điểm.
- V2 làm **1 provider (Claude)** trước. OpenAI chỉ thêm khi có nhu cầu thật.

### 2.13 🟠 NestJS chạy bằng `tsx` sẽ hỏng Dependency Injection

- `tsx`/esbuild **không emit `emitDecoratorMetadata`**. Constructor injection của NestJS cần metadata này, nên service sẽ bị `undefined` lúc chạy.
- **Đề xuất:** `apps/api` build bằng **SWC** (`nest start -b swc`, có hỗ trợ metadata) hoặc `tsc`. Còn các package nội bộ (`.ts` source) thì bật `erasableSyntaxOnly` để Node (≥22.18 / 26) chạy trực tiếp được, không cần bước build.
- **Phương án thay thế** nếu team không cần NestJS: Fastify thuần + Zod. Ít boilerplate hơn rất nhiều so với 1 dev duy trì NestJS. Mình **giữ NestJS** theo plan nếu DIPRO đã quen dùng.

### 2.14 🟠 M01.1 "Chọn thư mục source trên máy local" từ Web không làm được trực tiếp

- Trình duyệt không trả về đường dẫn tuyệt đối của thư mục.
- **Đề xuất:**
  - Đăng ký project bằng CLI: `dipro-impact project add .`.
  - Hoặc nhập path trên web, server kiểm tra path nằm trong **allowlist root** (`~/projects/**`), dùng realpath và chặn symlink escape.

### 2.15 🟡 Dự án JS và monorepo đích chưa được tính

- Next.js viết bằng JS dùng **`jsconfig.json`** cho alias `@/`. Engine hiện chỉ đọc `tsconfig.json`, nên alias không resolve được.
- Dự án đích là monorepo (workspace package `@acme/ui`, project references) thì cần map package name về source.
- **Đề xuất:** Phase 1 đọc `jsconfig.json`. Workspace package resolution làm ở Phase 2, có benchmark case riêng.

### 2.16 🟡 Thư viện: Graphology và Monaco

- Graphology: traversal tự viết đã đủ. Cycle detection (Tarjan SCC) chỉ khoảng 40 dòng. **Không cần thêm Graphology ở V1.**
- Monaco nặng (~3–5MB), dùng để xem diff thì quá tay. Đề xuất `react-diff-view` hoặc Shiki cho V1, Monaco khi nào cần editor thật.

### 2.17 🟡 Timeline 8 sprint × 1 tuần là không thực tế

- 1 dev xây engine + NestJS + Next.js dashboard + AI + benchmark trong 8 tuần là quá sức. Ước lượng thực tế ở §8 (V1 ≈ 9 tuần, có Gate).

### 2.18 🟡 Job "survives restart" (7.5) với in-process runner

- Job đang chạy không resume được sau khi restart.
- **Đề xuất:** khi khởi động, đánh dấu các run `running` thành `interrupted` và cho phép "Run again". Không cần queue ở V1.

### 2.19 🟡 Node 26

- Máy hiện dùng Node 22. Thêm `.nvmrc` = 26 và `engines >=22.18`. CI chạy cả 22 và 26.

---

## 3. Quyết định cần chốt (đề xuất của mình in đậm)

| #   | Vấn đề                               | Phương án                                      | Đề xuất                                                                                                                                |
| --- | ------------------------------------ | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Nơi lưu dữ liệu với dự án khách hàng | Neon cloud / Postgres local / SQLite           | ✅ **Chốt 2026-12-19:** Postgres qua `StoragePort`; dự án khách: Postgres local (Docker) + redact source; Neon chỉ cho repo nội bộ/dev |
| D2  | Backend framework                    | NestJS / Fastify thuần                         | ✅ **Chốt 2026-12-19:** NestJS + Fastify adapter + SWC builder                                                                         |
| D3  | Pilot V1 trước khi làm AI            | Có / Không                                     | **Có (Gate V1)**                                                                                                                       |
| D4  | AI provider đầu tiên                 | Claude / OpenAI / cả hai                       | **Claude trước**, OpenAI sau qua cùng interface                                                                                        |
| D5  | Dự án benchmark thật                 | Chọn 1–2 repo DIPRO (React/Next) có lịch sử PR | **Cần bạn chọn**. Cần **source code + lịch sử git đầy đủ** (clone local), không phải link web đã deploy                                |
| D6  | Diff viewer                          | Monaco / react-diff-view                       | **react-diff-view (V1)**                                                                                                               |

---

## 4. Kế hoạch theo phase

Quy ước task: `Pn.k`, gồm package, mô tả, **AC** (acceptance criteria). Task nào cũng phải pass `pnpm typecheck && pnpm test && pnpm bench` (từ P1.1).

### Phase 0 — Nền tảng & quyết định (2–3 ngày) — ✅ Hoàn thành 2026-12-19

| Task    | Mô tả                                                                                                                                                          | AC                                                 |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| ✅ P0.1 | ADR-001…006 cho D1–D6 và các quyết định đã có (monorepo, modular monolith, engine độc lập, TypeChecker) trong `docs/adr/`                                      | Mỗi ADR có Context/Options/Decision/Consequences   |
| ✅ P0.2 | Tooling: ESLint (flat) + Prettier, `.nvmrc`, `erasableSyntaxOnly`, rule cấm import ngược layer (`domain` không import gì, `analysis-engine` không import `db`) | `pnpm lint` fail khi vi phạm boundary              |
| ✅ P0.3 | GitHub Actions: install → lint → typecheck → test → bench (Node 22 & 26)                                                                                       | CI xanh trên `main`                                |
| ✅ P0.4 | `StoragePort` trong application layer; `db` implement. Bỏ lưu `signature` khi bật `redactSource`                                                               | Test: redact bật thì JSON lưu không chứa signature |
| ✅ P0.5 | Commit đầu tiên + quy ước Conventional Commits, branch `develop`                                                                                               |                                                    |

### Phase 1 — Độ chính xác của Analysis Core (2 tuần) ⭐ quan trọng nhất — ✅ Hoàn thành 2026-12-19 (branch `feature/phase-1-accuracy`)

**Kết quả đo (2026-12-19):**

- `pnpm bench`: 19 case gán nhãn tay (12 case §5.1 + 7 case bổ sung), changed / impact / routes P = R = 1.000. Ablation: tắt luật `type_ref` hoặc member symbol thì bench FAIL đúng case 02, 05.
- Oracle (`pnpm oracle`, so với `findReferences` của TypeScript, file-level, ≤150 symbol/repo): recall 1.000 trên cả 4 repo; precision 0.996–1.000 sau khi tách edge "structural" (consumer dùng qua property/JSX prop mà không gọi tên symbol, ví dụ `container.task`, `<Button variant>`; findReferences không đếm loại này). FP còn lại là tên symbol xuất hiện trong comment (portfolio, countdown).
- Replay commit thật, 0 crash: portfolio 25 commit (55 file) trung bình 3,2 s, cache hit 0,13 s; english `apps/web` 12 commit (747 file) trung bình 8,5 s, tối đa 12,1 s, cache hit 0,8 s (≈ 10%, đạt P1.11). RSS peak 1,7–2,6 GB khi replay liên tục trong một process; một lần chạy cold 747 file ≈ 1,2 GB.
- Repo thật phát hiện 1 bug (git archive chạy từ thư mục con của monorepo) và 1 nguồn nhiễu lớn: thêm namespace i18n vào `en` làm báo 675 finding. Đã thêm `members_added` + edge `implements`; commit đó còn 116 finding.

**Giới hạn đã biết (đưa vào Gate V1):**

- `Messages['common']` (indexed access): thêm key khác vẫn báo ảnh hưởng mọi locale file khai báo kiểu như vậy. Ở repo english còn khoảng 50 finding thừa loại này.
- Precision trên PR thật cần người gán nhãn (Gate V1); oracle chỉ đo edge, không đo "impact có ý nghĩa".
- Workspace package trong monorepo (`@repo/ui`) chưa resolve, để Phase 2.
- RSS > 2 GB khi giữ nhiều Project trong một process; CLI chạy một lần nên chưa ảnh hưởng.

| Task     | Mô tả                                                                                                                                                                                               | AC                                                                 |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| ✅ P1.1  | **Benchmark harness** `benchmarks/`: mỗi case = script dựng repo git (base→head) + `expected.json` (changedSymbols, edges bắt buộc, affected set, unknown). Runner tính precision/recall, xuất bảng | `pnpm bench` in P/R từng case + tổng; CI fail nếu dưới ngưỡng §5.3 |
| ✅ P1.2  | 12 case đầu (§5.1)                                                                                                                                                                                  | Tất cả có expected đã review tay                                   |
| ✅ P1.3  | **Member-level symbols**: class methods, object-literal exports (`file#svc.login`); resolve property access tới member                                                                              | Case "sửa `logout` không báo ảnh hưởng consumer chỉ dùng `login`"  |
| ✅ P1.4  | **Edge kinds** `imports/calls/renders/uses_hook/type_ref` từ ngữ cảnh AST; luật: thay đổi chỉ body → không lan qua `type_ref`                                                                       | Case body-only vs signature change                                 |
| ✅ P1.5  | `jsconfig.json`, `baseUrl`, JS project không có config                                                                                                                                              | Case Next.js JS + `@/`                                             |
| ✅ P1.6  | Dynamic import/`require` với string literal → resolve, confidence 0.8; không literal → finding `unknown`                                                                                            | Case dynamic import                                                |
| ✅ P1.7  | Cycle detection (Tarjan SCC) báo trong report; traversal không lặp                                                                                                                                  | Case cycle                                                         |
| ✅ P1.8  | Deleted/renamed file: consumer còn import path cũ → finding "broken import" (confidence 1)                                                                                                          | Case xóa file                                                      |
| ✅ P1.9  | `export default memo(X)` / `forwardRef` / overloads / `export { a as b }`                                                                                                                           | Case tương ứng                                                     |
| ✅ P1.10 | Next.js: `middleware.ts`/`proxy.ts` (ảnh hưởng mọi route khớp `matcher`), `route.ts` là API route, `generateMetadata`                                                                               | Case layout & middleware                                           |
| ✅ P1.11 | **Index cache theo snapshot** `(commit, configHash, lockfileHash, analyzerVersion)` → blob nén trên đĩa `~/.dipro/cache`                                                                            | Lần 2 cùng head ≤ 20% thời gian lần 1                              |
| ✅ P1.12 | Timing theo stage (9.8) + số file/symbol/edge + RAM peak trong `stats`                                                                                                                              | Có trong JSON report                                               |
| ✅ P1.13 | Giới hạn an toàn: file > 1MB bỏ qua (ghi limit), timeout toàn phân tích, bỏ `*.min.js`/generated                                                                                                    | Case file lớn không crash                                          |

**Exit P1 = Milestone M2–M4 của plan:** benchmark đạt §5.3 và chạy được trên 1 repo thật cỡ ≥ 1.000 file (đo baseline hiệu năng).

### Phase 2 — Project management, Change classification, API mapping (1,5 tuần) — ✅ Hoàn thành 2026-12-19 (branch `feature/phase-2-project-classification`)

**Kết quả đo (2026-12-19):**

- `pnpm bench`: 26 case (7 case mới cho P2.2–P2.7). Changed / impact / routes / categories / api / tests đều P = R = 1.000. Ngưỡng mới: categories ≥ 0,9, api và tests ≥ 0,95.
- Oracle sau thay đổi: english 1.000 / 1.000, countdown 0.996 / 1.000 (không giảm so với Phase 1).
- Replay commit thật, 0 crash: english 12 commit trung bình 12,5 s (tăng từ 8,5 s vì giờ index thêm `@efl/shared` và `@efl/config`), portfolio 25 commit 3,4 s.
- Trên english, rule API tìm ra 56 endpoint qua wrapper `httpClient.get(path) → request() → fetch(buildUrl(path))`, ví dụ `communityApi.week → GET /community/week`.
- Chạy trên repo thật phát hiện 6 lỗi, đã sửa: rule `auth` khớp nhầm `session`/`refreshXp` (494 → 15 nhãn), `business_logic` khớp nhầm `await`/generic, JSX bị nhầm với `Promise<Metadata>`, chữ trong chuỗi hoặc JSDoc bị coi là identifier, `apps/api` (app ngang hàng) bị kéo vào phân tích, và `/api/users/:id` bị map nhầm sang `users/me`.

**Thay đổi so với plan:**

- P2.1 `project add` lưu profile vào cột mới `projects.profile` (JSONB). Từ Phase 3 schema đi bằng migration (`pnpm db:migrate`, ADR-008).
- P2.2 `entryPoints` chưa làm vì V1 chưa có chức năng nào dùng đến (chỉ cần khi phát hiện code chết). `.dipro/config.json` được đọc từ working tree, không lấy theo commit.
- P2.7 ngoài resolve còn map export `dist` về `src/index.*`. Package chỉ có `dist` sẽ được ghi vào limit `workspace-build-output`.

**Giới hạn đã biết:**

- Rule phân loại dựa trên tên nên vẫn khớp nhầm khi tên trùng từ khóa, ví dụ icon `nextauth`/`jwt` trong một bảng icon. Khoảng 50% symbol thay đổi không có nhãn, chủ yếu là property i18n, type và hằng số. Precision theo nhãn cần người gán ở Gate V1.
- API mapping chỉ map tới route handler Next.js trong cùng project. Backend riêng (ví dụ NestJS `apps/api`) chưa được map (Phase 5+). `axios({ url })` dạng object config chưa hỗ trợ.
- Related tests không liên kết e2e qua URL (`page.goto('/login')` → route); hiện chỉ dựa trên import và tên file.
- Workspace package dùng tsconfig của app, nên alias riêng bên trong package (ví dụ `@/` của `packages/ui`) chưa được resolve.

| Task    | Mô tả                                                                                                                                                                                                                                                                                                   | AC                                              |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| ✅ P2.1 | M01.1/M01.2: `dipro-impact project add <path>` → detect framework+version, package manager, router, aliases, test framework                                                                                                                                                                             | Output giống ví dụ M01.2 trên repo thật         |
| 🟡 P2.2 | M01.4: `.dipro/config.json` trong repo đích (ignore, sourceDirs, testDirs, extra entry points, `redactSource`) validate bằng Zod                                                                                                                                                                        | Config sai thì báo lỗi rõ ràng                  |
| ✅ P2.3 | M01.5: `project reindex [--full]` (V1 = rebuild snapshot)                                                                                                                                                                                                                                               |                                                 |
| ✅ P2.4 | M03.2 Change classification bằng **rule** (có confidence): UI (chỉ JSX/className), Validation (zod/yup/RHF), API (call tới http client), State (createSlice/useSelector/Zustand), Config (env, `*.config.*`), Dependency (package.json/lockfile), Test, Auth (token/session/jwt theo identifier + path) | Mỗi rule có fixture; nhãn hiển thị trong report |
| ✅ P2.5 | M04.5 API mapping cơ bản: phát hiện call `axios/fetch/ky` + method + URL (literal/template → pattern `/api/users/:id`), gom về symbol service; map tới `app/api/**/route.ts` cùng repo                                                                                                                  | Case "đổi service → màn hình gọi API đó"        |
| ✅ P2.6 | M04.7 tối thiểu: tìm test file liên quan (`*.test                                                                                                                                                                                                                                                       | spec.*`, `**tests**`) qua graph import          | Report có mục "Related tests" (V1 chỉ liệt kê) |
| ✅ P2.7 | Workspace package resolution cho monorepo đích (pnpm/yarn workspaces)                                                                                                                                                                                                                                   | Case monorepo                                   |

### Phase 3 — Backend API & Persistence (2 tuần) — ✅ Hoàn thành 2026-12-19

| Task    | Mô tả                                                                                                                                                                                              | AC                                    |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| ✅ P3.1 | `packages/application`: use cases `RegisterProject`, `StartAnalysis`, `GetAnalysis`, `GetGraph(center, depth, kinds, limit)`; ports `StoragePort`, `GitPort`, `AnalyzerPort`, `JobRunnerPort`      | Unit test use case với fake port      |
| ✅ P3.2 | `packages/contracts`: Zod schema request/response dùng chung API + Web                                                                                                                             | Không có type trùng lặp               |
| ✅ P3.3 | `apps/api` NestJS + Fastify + **SWC**; controller mỏng; bind `127.0.0.1`, CORS strict, **local token**                                                                                             | DI chạy được, có e2e test             |
| ✅ P3.4 | Job runner in-process: concurrency 1–2, cancel (AbortSignal xuyên pipeline), status lưu DB, restart thì `interrupted`                                                                              | Test lifecycle + cancel               |
| ✅ P3.5 | SSE `/analyses/:id/events`                                                                                                                                                                         | Web nhận progress theo stage          |
| 🟡 P3.6 | DB: `index_snapshots` (blob), `changed_symbols`, `impact_findings` (+fingerprint), `finding_feedback`; migration bằng drizzle-kit **generate + migrate** (không dùng `push` sau khi đã có dữ liệu) | Migration test trên DB trống          |
| ✅ P3.7 | API theo bảng mục 7 của plan (`/api/v1/...`), graph query có giới hạn                                                                                                                              | Không endpoint nào trả > `limit` node |
| ✅ P3.8 | Security: repository root allowlist, realpath, chặn symlink escape, validate ref (`-` prefix)                                                                                                      | Test path traversal                   |

**Trạng thái Phase 3 (2026-12-19): xong**, branch `feature/phase-3-api`. Điểm lệch so với bảng trên ghi ở [ADR-008](../adr/ADR-008-api-runtime-and-persistence.md):
snapshot ở cache đĩa thay vì bảng blob; `changed_symbols`/`finding_feedback` hoãn; node API nằm dưới `/projects/:id/nodes/...`.

- P3.1–P3.4: use case + port trong `packages/application` (unit test với fake port); job runner FIFO, cancel, `interrupted` khi khởi động lại.
- P3.3: engine chạy trong worker thread, nên API vẫn phản hồi trong lúc index (`/health` ~1 ms). Hủy dừng trong ~1,5 s và dọn thư mục tạm.
- P3.5: SSE gửi trạng thái hiện tại trước, sau đó từng stage, rồi đóng khi run kết thúc.
- P3.6: migration `0000_init` chạy được trên DB trống, chạy lại lần 2 vẫn an toàn; CI kiểm tra schema và migration khớp nhau.
- P3.7/P3.8: e2e (Postgres thật) kiểm tra token, path traversal / symlink, ref bắt đầu bằng `-`, giới hạn graph 500 node, vòng đời analyze → SSE → kết quả.
- Đã thử trên portfolio và english: đăng ký project, analyze, SSE, graph, hủy.
- OpenAPI 3.1 sinh từ schema Zod của `packages/contracts`, Swagger UI ở `/api/docs` (chạy offline). Test đối chiếu tài liệu với route thật và validate theo chuẩn.
- Nhiều người cùng lúc ([ADR-009](../adr/ADR-009-concurrent-analyses.md)): concurrency 2, gộp yêu cầu trùng, hàng đợi tối đa 20 (503 + `Retry-After`), `queuePosition`. 6 yêu cầu đồng thời trên 3 repo thật: 40,8 s → 22,7 s.

### Phase 4 — Dashboard V1 (2 tuần) — ✅ Hoàn thành 2026-12-19

| Task    | Mô tả                                                                                                                                       | AC                                     |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| ✅ P4.1 | `apps/web` Next.js + Tailwind + shadcn/ui + TanStack Query; feature folders                                                                 |                                        |
| ✅ P4.2 | Projects list/detail (M11.1 rút gọn)                                                                                                        |                                        |
| ✅ P4.3 | New analysis: chọn base/target branch hoặc local → start → progress SSE → cancel                                                            | E2E Playwright luồng chính             |
| ✅ P4.4 | **Analysis Overview** (M11.2): summary, changed files/symbols, phân loại, affected routes                                                   |                                        |
| ✅ P4.5 | **Impact Explorer** (M11.4): bảng theo route → component → symbol, lọc direct/indirect/unknown, mở path + evidence, snippet tải lazy từ Git | Mỗi finding có link `file:line`        |
| ✅ P4.6 | **Dependency Explorer** (M05.4–M05.6) bằng React Flow: graph quanh 1 node, depth 1–3, highlight impact, path giữa 2 node; giới hạn 300 node | Không lag với 300 node                 |
| ✅ P4.7 | Diff viewer (M02.4) bằng react-diff-view                                                                                                    |                                        |
| ✅ P4.8 | Feedback trên finding (M07.5 dạng tối thiểu: Correct / Not relevant / False positive)                                                       | Feedback giữ qua các run (fingerprint) |

**Trạng thái Phase 4 (2026-12-19): xong**, branch `feature/phase-4-dashboard`. Quyết định ở [ADR-010](../adr/ADR-010-dashboard.md).

- P4.1: Next.js 16 + Tailwind 4 + TanStack Query, thư mục theo feature. Không dùng shadcn/ui (Tailwind + HTML gốc). Token API chỉ nằm ở proxy phía server.
- P4.2–P4.3: danh sách dự án, thêm dự án, tạo phân tích (hai nhánh hoặc thay đổi chưa commit), tiến độ qua SSE, vị trí hàng đợi, hủy. Nhánh mặc định bỏ qua nhánh trùng commit (ví dụ `origin/dev` cạnh `dev`).
- P4.4: Tổng quan gồm số liệu, symbol thay đổi kèm phân loại, route, test, và giới hạn phân tích.
- P4.5: Impact Explorer nhóm theo route → component → hook → còn lại, lọc trực tiếp/gián tiếp, chuỗi ảnh hưởng có `file:line` ở từng bước, snippet tải từ git khi cần.
- P4.6: React Flow, 1–3 bước, tối đa 300 node, đánh dấu chỗ thay đổi và bị ảnh hưởng, tìm đường giữa 2 node.
- P4.7: react-diff-view, một cột hoặc hai cột.
- P4.8: feedback Đúng / Không quan trọng / Báo sai, lưu theo fingerprint và giữ qua các lần phân tích (có test).
- Làm lại giao diện (2026-12-20), thử trên commit thật của repo english (186 symbol, 114 chỗ ảnh hưởng, 72 route): Tổng quan mở đầu bằng hình thay đổi lan qua từng bước; danh sách dài được gom nhóm và rút gọn; lý do rủi ro bằng tiếng Việt; từ rủi ro và symbol mở thẳng diff, từ chỗ ảnh hưởng mở thẳng đồ thị. Sửa lỗi Tổng quan tràn ngang khi có nhiều symbol và lỗi key trùng ở trang So sánh.
- E2E Playwright cho luồng chính chạy trong CI. Đã thử trên repo english: kiểm tra giao diện qua ảnh chụp ở 1440px và 390px.

### ⛳ Gate V1 — Pilot nội bộ (1 tuần) — ✅ Đạt 2026-12-19 (chờ dev xác nhận nhãn)

- Chạy trên **20–30 PR thật** của 1–2 dự án (D5). Dev làm PR gán nhãn "thực sự bị ảnh hưởng" làm ground truth.
- Đo §5.3 + thời gian + feedback.
- **Chỉ sang V2 khi đạt ngưỡng.** Nếu không đạt, quay lại Phase 1 với các case thất bại được thêm vào benchmark.

**Kết quả Gate V1 (2026-12-19): ĐẠT** ([phương pháp](gate-v1.md), [số liệu](../../benchmarks/reports/gate-v1.md)). 36 commit thật của 3 repo, 825 component/route được so sánh:

- Recall **100%**, precision **99,9%**. Trước khi sửa là 99,6% / 83,4%.
- Evidence 803/803, 0 crash, changed file 100%. Lần đầu tối đa 13,5 s, lần có cache 1,8 s (repo ~800 file).
- 6 nguyên nhân báo thừa và 1 nguyên nhân bỏ sót tìm được đều đã sửa ([ADR-011](../adr/ADR-011-member-precision.md)), mỗi cái có case benchmark (27–32).
- **Còn chờ:** nhãn hiện do Claude gán, có oracle `findReferences` độc lập hỗ trợ. Cần dev xác nhận các mục trong `benchmarks/pilot/sheets/` thì Gate mới chính thức (plan yêu cầu người viết PR gán nhãn).
- Chưa đo: repo ~5.000 file (§5.3 ≤ 2 phút, ≤ 2 GB). RSS 3,2 GB trong pilot là của một process chạy cả tool hai lần lẫn oracle, không phải của một lần phân tích (~1,6 GB).

### Phase 5 — V2: State, Test, Risk (3 tuần) — ✅ Hoàn thành 2026-12-19

| Task    | Mô tả                                                                                                                                                                     | AC                                                                         |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| ✅ P5.1 | M04.6 State: Redux Toolkit (slice, actions, `useSelector` path), Zustand store, Context provider/consumer, TanStack Query key + invalidate                                | Case "đổi slice" (từ §5.1)                                                 |
| ✅ P5.2 | M06.4/M06.5 API & State impact (cấp slice; cấp field best-effort, confidence < 1)                                                                                         |                                                                            |
| ✅ P5.3 | M09.1/M09.2 test detection + test impact mapping (unit/component/e2e theo framework)                                                                                      | Không bao giờ kết luận "chưa có test", chỉ "không tìm thấy test liên quan" |
| ✅ P5.4 | M07 Risk Engine rule-based: rule có ID, điều kiện, weight, evidence bắt buộc; weight cấu hình trong `.dipro/config.json`; score = Σ wᵢ·fᵢ, **ghi rõ không phải xác suất** | Mỗi risk có lý do + evidence                                               |
| ✅ P5.5 | M10.2 Review hotspots (từ risk + change classification)                                                                                                                   |                                                                            |
| ✅ P5.6 | Risk Center (M11.5)                                                                                                                                                       |                                                                            |

**Chạy lại Gate V1 sau Phase 5 (2026-12-19): vẫn ĐẠT.** 747 mục, recall 100%, precision 99,9%, 0 crash.

- Khi thêm cạnh state, pilot lộ ra một lỗi cũ ở cả tool lẫn oracle: layout của một route group, ví dụ `(app)/layout.tsx`, được tính là bao luôn các route của group khác, vì các group có chung URL `/`. Như vậy 78 mục trước đây được tính là đúng thực ra là sai. Cả hai bên đều đã được sửa để xét theo thư mục (case 38).
- Precision 99,9% của lần đo trước vì thế bị đánh giá cao hơn thực tế.

**Trạng thái Phase 5 (2026-12-19): đã làm P5.1–P5.6** ([ADR-012](../adr/ADR-012-state-and-risk.md)). Benchmark có thêm case 33–36. Risk Engine có unit test. E2E đi qua Risk Center. Còn lại:

- State mới ở cấp slice/khóa (field chỉ được liệt kê, chưa dùng để lọc).
- Chưa có feedback cho risk (M07.5).
- Chưa có luật cho các nhóm Concurrency, Performance, Error handling.

### Phase 6 — V2: AI layer (2,5 tuần) — ✅ Xong, chờ chạy eval thật (P6.7 🟡)

| Task    | Mô tả                                                                                                                                                                            | AC                                         |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| ✅ P6.1 | `ai-engine`: `AIProvider.generateStructured` + `ClaudeProvider`; model cấu hình được; timeout/retry/rate limit; token budget                                                     | Hệ thống chạy đầy đủ khi tắt AI            |
| ✅ P6.2 | Context builder: chỉ gửi changed symbols + paths + snippet đã lọc; **chặn `.env`, secrets (regex + entropy)**; tôn trọng `redactSource` (không gửi source nếu khách chưa đồng ý) | Test: file `.env` không bao giờ vào prompt |
| ✅ P6.3 | Validator: Zod + **mọi evidence ID / file / line phải tồn tại trong input**, nếu sai thì reject                                                                                  | Test hallucinated evidence bị loại         |
| ✅ P6.4 | Pipelines: Change summary + logic change explanation (M03.4/M03.5), Regression test scenarios (M09.4), Review checklist (M10.5), comment draft (M10.6, chỉ hiển thị, không post) | Output mang nhãn "AI-inferred"             |
| ✅ P6.5 | Cache theo `(model, promptVersion, inputHash)`                                                                                                                                   | Chạy lại không tốn token                   |
| ✅ P6.6 | Test Planner (M11.6) + export                                                                                                                                                    |                                            |
| 🟡 P6.7 | Eval AI: bộ 20 case, đo tỉ lệ claim không evidence, đánh giá test scenario bởi QA                                                                                                | Ngưỡng §5.3                                |

**Trạng thái Phase 6 (2026-12-19): đã làm P6.1–P6.6** ([ADR-013](../adr/ADR-013-ai-insights.md)), branch `feature/phase-6-ai-layer`.

- P6.1: package `ai-engine`, `ClaudeProvider` dùng SDK chính thức. Model và effort cấu hình được qua env; có timeout, retry, giới hạn số lần gọi cùng lúc và ngân sách đầu vào. AI tắt theo mặc định (`DIPRO_AI=claude` để bật); khi tắt, mọi chức năng khác vẫn chạy, e2e có kiểm tra điều này.
- P6.2: mặc định không gửi code. Code chỉ được gửi khi dự án đặt `redactSource: false`. File `.env` và key bị bỏ hẳn; dòng trông giống secret bị thay bằng `[REDACTED]`. Có test cho cả hai.
- P6.3: nhận định trích dẫn id bằng chứng không có trong input thì bị loại và được đếm. Comment phải nằm trong vùng code của bằng chứng được trích dẫn.
- P6.4: một lần gọi tạo đủ tóm tắt, thay đổi hành vi, kịch bản test, checklist và comment draft (chỉ hiển thị, không post). Tất cả mang nhãn "AI-inferred".
- P6.5: cache theo `(provider, model, PROMPT_VERSION, input)`; có test xác nhận gọi lần hai không tốn token.
- P6.6: tab "AI & kế hoạch test", xuất kế hoạch test ra Markdown/CSV.
- P6.7 🟡: harness eval (`pnpm --filter @dipro/benchmarks ai-eval`) đã chạy được với provider giả trên 20 case. **Chưa chạy với Claude thật** vì máy chưa có credential và việc này tốn token. QA chưa chấm kịch bản test.

### Phase 7 — V3: Team platform (≥ 4 tuần) — 🟡 Xong lịch sử, CI và đóng gói CLI; GitHub App, worker, team chưa làm

GitHub App (PR → phân tích tự động, comment báo cáo khi được bật), GitLab MR, CI action dùng CLI, history + so sánh (M06.8, M11.9), team/permission, Postgres dùng chung + worker có quyền truy cập repo (không để web server đọc filesystem của từng dev), BullMQ khi nhiều worker.

Đợt 1 (2026-12-19) làm phần không cần AI và không cần hạ tầng mới, theo ADR-014. Gate V2 vẫn chờ eval P6.7.

| Task    | Mô tả                                                                                                                                                                       | AC                                                                                        |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| ✅ P7.1 | So sánh hai run (M06.8, M11.9): vùng ảnh hưởng, route, symbol thay đổi, risk mới/mất/đổi mức. `GET /analyses/:id/compare?with=`; dashboard chọn 2 run ở trang dự án         | Test `application/history`; e2e so sánh 2 run thật                                        |
| ✅ P7.2 | Xu hướng qua nhiều run (M06.8): hay bị ảnh hưởng, hay bị sửa, phụ thuộc chung. `GET /projects/:id/trends`; mục trên trang dự án                                             | Đếm 1 lần/run, chỉ symbol ở ≥ 2 run (test)                                                |
| ✅ P7.3 | CI dùng CLI: `dipro-impact ci` cho GitHub Actions + GitLab CI; báo cáo file, job summary, comment chỉ khi `--comment` (sửa comment cũ), `--fail-on`. Hướng dẫn `docs/ci.md` | Test đọc env CI, upsert comment (API giả lập); chạy thật trên repo english                |
| ⬜ P7.4 | GitHub App + webhook: PR mở/cập nhật → phân tích tự động trên server dùng chung                                                                                             | Cần URL công khai, App đã đăng ký                                                         |
| ⬜ P7.5 | Postgres dùng chung + worker clone repo (web server không đọc filesystem của dev); BullMQ khi nhiều worker                                                                  |                                                                                           |
| ⬜ P7.6 | Team, đăng nhập, phân quyền (Developer/Tester/Reviewer/Admin), Team Report                                                                                                  | Thay token đơn                                                                            |
| ✅ P7.7 | Đóng gói CLI: package npm `@dipro/impact-cli` (bundle `@dipro/*` bằng esbuild), phát hành `.tgz` qua GitHub Releases khi push tag `cli-v*` (ADR-015)                        | Cài từ `.tgz` ngoài monorepo, `ci` cho kết quả giống bản source; CI kiểm tra mỗi lần push |

**Chạy thử CI thật (2026-12-19, repo english, PR định dạng lại code):** CI chạy đúng từ đầu đến cuối (job summary, comment trên PR). Phát hiện một lỗi báo thừa: định dạng lại code (tham số xuống dòng có dấu phẩy cuối, chuỗi `.then().catch()` xuống dòng) bị coi là đổi chữ ký và thân hàm → kéo theo 72 route. Đã sửa: chữ ký bỏ khoảng trắng quanh dấu ngoặc/phân cách, thân hàm so theo chuỗi token; thêm case 40; CLI 0.7.1. Kết quả trên commit thật của repo english không đổi (186/114/72).

**Chạy lại pilot sau khi sửa (2026-12-19):** recall 100%, precision 99,9% (747 mục, 736 đúng, 1 báo thừa). 10 nhãn của `english@924c1e9` được sửa từ "bị ảnh hưởng" thành "không": phần web của commit chỉ định dạng lại code, JS biên dịch trước và sau giống hệt nhau. Khi rà lại, CLI 0.7.1 bị phát hiện **bỏ sót** thay đổi trong chữ JSX có `//`, khoảng trắng giữa các thẻ JSX và regex chứa `//`; pilot không bắt được lỗi này. Đã sửa bằng cách so theo cây cú pháp, thêm `formatting.test.ts`; CLI 0.7.2.

#### Để sau: thêm repo bằng link GitHub, đăng nhập GitHub (ghi chú 2026-12-19, chưa làm)

Hiện chỉ thêm được repo có sẵn trên máy (đường dẫn local). Thêm repo bằng link GitHub chỉ có ý nghĩa khi tool chạy trên **server dùng chung**; lúc mỗi dev tự chạy trên máy thì dev tự `git clone` là đủ. Gom vào P7.4–P7.6.

- **Đăng nhập bằng GitHub App, không dùng OAuth App.** OAuth App scope `repo` cho quyền đọc **và ghi** mọi repo private của người dùng. GitHub App chỉ được quyền trên repo đã cài App, chỉ cần `Contents: read` (thêm `Pull requests: write` nếu comment), token cài đặt hết hạn sau 1 giờ, và có sẵn webhook PR cho P7.4.
- **Luồng:**
  1. Người dùng đăng nhập bằng GitHub.
  2. Người dùng dán link repo; server gọi GitHub API kiểm tra người đó có quyền đọc repo, không có thì từ chối.
  3. Worker clone repo bằng token của App, chỉ đọc, `git fetch` lại trước mỗi lần phân tích (cần đủ lịch sử để tìm merge-base).
  4. Ai xem được kết quả của repo nào theo đúng quyền GitHub của người đó.
- **Giữ cả hai chế độ:** link GitHub khi chạy trên server, đường dẫn local khi chạy trên máy.
- **Cần quyết trước khi làm:**
  - Server đặt ở đâu: code khách hàng sẽ nằm trên server, trái với ADR-004 hiện tại ("dự án khách hàng chỉ dùng Postgres local"). Server phải nằm trong hạ tầng công ty; cần ADR mới quy định repo nào được đưa lên.
  - Có ai dùng chung không: nếu chỉ vài dev, chạy trên máy cộng với CI (đã chạy được với repo GitHub, không cần đăng nhập) là đủ.
  - Cần URL công khai cho callback đăng nhập và webhook.
  - GitLab: nếu team dùng GitLab thì cần một luồng tương tự (OAuth application của GitLab).
- **Ước lượng:** 2–3 tuần (đăng nhập, thêm repo bằng link, worker clone, phân quyền theo repo).
- **Điều kiện bắt đầu:** dùng thử CI và dashboard trên repo thật trước; làm khi team cần một dashboard dùng chung.

---

## 5. Benchmark & chỉ số nghiệm thu

### 5.1 Bộ case benchmark đầu tiên (P1.2)

| #    | Case                                                 | Kỳ vọng chính                            |
| ---- | ---------------------------------------------------- | ---------------------------------------- |
| 1    | Sửa custom hook dùng ở 5 component                   | Đủ 5 component + route của chúng         |
| 2    | Sửa body function, consumer chỉ dùng type            | Không báo consumer type-only             |
| 3    | Đổi signature exported function                      | Mọi callsite                             |
| 4    | Xóa exported function / xóa file                     | Consumer bị gãy, confidence 1            |
| 5    | Sửa method trong object service                      | Chỉ consumer của method đó               |
| 6    | Barrel `export *` + alias `@/` + `export { a as b }` | Resolve đúng                             |
| 7    | Sửa shared axios interceptor (side-effect module)    | Consumer qua side-effect import          |
| 8    | Sửa layout / middleware                              | Đúng tập route                           |
| 9    | Dynamic import `React.lazy(() => import(...))`       | Resolve literal; không literal → unknown |
| 10   | Dependency cycle                                     | Không lặp vô hạn, báo cycle              |
| 11   | Dự án JS + `jsconfig.json`                           | Alias resolve                            |
| 12   | Monorepo dự án đích (workspace package)              | Resolve tới source                       |
| (P5) | Đổi Redux slice, đổi API response type               | Nơi đọc/ghi state, consumer type         |

### 5.2 Cách đo

- **Edge level:** so edge engine với `expected.edges`. Trên repo thật dùng thêm **oracle chéo**: TypeScript LanguageService `findReferences` cho một mẫu ngẫu nhiên symbol. Cách này cho recall gần đúng mà không phải gán nhãn tay.
- **Impact level:** so tập affected (component/route) với nhãn của dev làm PR.
- **Noise:** tỉ lệ finding bị đánh "Not relevant / False positive" trong pilot.

### 5.3 Ngưỡng đề xuất (điều chỉnh sau baseline P1)

| Chỉ số                                                | Ngưỡng                                       |
| ----------------------------------------------------- | -------------------------------------------- |
| Changed file detection (fixture)                      | 100%                                         |
| Changed symbol P / R (construct hỗ trợ)               | ≥ 98% / ≥ 98%                                |
| Dependency edge P / R (construct hỗ trợ)              | ≥ 98% / ≥ 95%                                |
| Impact component+route trên PR thật: Recall           | ≥ 90%                                        |
| Impact trên PR thật: Precision                        | ≥ 75%                                        |
| Construct không hỗ trợ có mặt trong "Analysis limits" | 100% (không bỏ sót im lặng)                  |
| Finding có evidence `file:line`                       | 100%                                         |
| Crash trên corpus (file lỗi cú pháp, file lớn)        | 0                                            |
| Hiệu năng repo ~1.000 file: lần đầu / cache hit       | ≤ 30s / ≤ 5s                                 |
| Hiệu năng repo ~5.000 file: lần đầu, RAM              | ≤ 2 phút, ≤ 2 GB                             |
| AI (V2): claim có evidence ID hợp lệ sau validate     | 100% (claim sai bị loại); tỉ lệ bị loại < 5% |

---

## 6. Mô hình dữ liệu (tiến hóa từ schema hiện tại)

```
projects(id, name, path unique, config jsonb, created_at)
index_snapshots(id, project_id, commit_sha, config_hash, lockfile_hash, analyzer_version,
                files, symbols, edges, graph_blob bytea(zstd), created_at)       -- P1.11/P3.6
analysis_runs(id, project_id, base_ref, head_ref, base_commit, head_commit,
              status[pending|running|completed|failed|cancelled|interrupted],
              stage, stats jsonb, error, created_at, finished_at)
changed_symbols(run_id, symbol_id, kind, file_path, changes[], start_line, end_line)
impact_findings(run_id, fingerprint, source_symbol_id, affected_symbol_id, affected_kind,
                impact_type, depth, confidence, path text[], evidence jsonb)
finding_feedback(fingerprint, project_id, verdict, note, created_at)        -- giữ qua các run
risk_findings / test_suggestions / ai_artifacts                              -- V2
```

Index: `(project_id, created_at)`, `(run_id)`, `(fingerprint)`, `(project_id, commit_sha, analyzer_version)` unique.
Không lưu snippet. Signature chỉ lưu khi `redactSource=false`.

---

## 7. Rủi ro chính

| Rủi ro                                                           | Ảnh hưởng                 | Giảm thiểu                                                                              |
| ---------------------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------- |
| Nhiễu do shared module (axios, utils) làm "mọi thứ bị ảnh hưởng" | Dev bỏ qua tool           | Member-level symbols, `type_ref`, group theo route, cấu hình "hub modules" hiển thị gọn |
| TypeChecker chậm/tốn RAM trên repo lớn                           | Không dùng được hằng ngày | Cache snapshot, giới hạn file, đo sớm ở P1 trên repo thật                               |
| Pattern runtime (DI, event bus, string API)                      | Bỏ sót                    | Đánh dấu `unknown` thay vì im lặng; rule bổ sung theo framework                         |
| Rò rỉ source khách hàng (DB cloud, AI)                           | Pháp lý/uy tín            | D1, `redactSource`, lọc secrets, AI opt-in theo project                                 |
| AI bịa bằng chứng                                                | Mất niềm tin              | Validator evidence, nhãn "AI-inferred", eval set                                        |
| Scope phình (12 module, 1 dev)                                   | Trễ, chất lượng thấp      | Gate V1/V2, không làm V3 khi V1 chưa đạt §5.3                                           |

---

## 8. Timeline ước lượng (1 dev full-time, có AI hỗ trợ)

| Phase                         | Thời gian | Cộng dồn | Milestone plan gốc |
| ----------------------------- | --------- | -------- | ------------------ |
| P0 Nền tảng                   | 0,5 tuần  | 0,5      | —                  |
| P1 Accuracy core              | 2 tuần    | 2,5      | M1–M4              |
| P2 Project/Classification/API | 1,5 tuần  | 4        | —                  |
| P3 Backend                    | 2 tuần    | 6        | —                  |
| P4 Dashboard                  | 2 tuần    | 8        | M5                 |
| Gate V1 Pilot                 | 1 tuần    | **9**    | —                  |
| P5 State/Test/Risk            | 3 tuần    | 12       | —                  |
| P6 AI                         | 2,5 tuần  | **14,5** | M6, M7             |
| P7 Team platform              | ≥ 4 tuần  | ≥ 18,5   | V3                 |

Nếu làm song song với công việc chính, nhân hệ số ~1,5–2.

---

## 9. Definition of Done (áp dụng mọi task)

- AC của task đạt; `pnpm lint && pnpm typecheck && pnpm test && pnpm bench` xanh.
- Không vi phạm layer boundary (lint rule).
- Hành vi phân tích mới có case benchmark hoặc test fixture.
- Finding mới đều có evidence + confidence; phân biệt rõ confirmed / inferred / unknown.
- Cập nhật ADR khi đổi quyết định kiến trúc; README khi đổi CLI/API.
