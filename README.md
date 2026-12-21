# DIPRO Impact Analyzer

[![CI](https://github.com/vophuocthanh/dipro-impact-analyzer/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/vophuocthanh/dipro-impact-analyzer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Mở PR là biết ngay cần test lại trang nào và review chỗ nào trước, kèm dòng code chứng minh.**

Dành cho dự án TypeScript/JavaScript, mạnh nhất với React và Next.js.

![Phân tích một nhánh trong dashboard: từ 2 symbol đã đổi lan tới 8 route, mở chuỗi phụ thuộc và dòng code chứng minh](docs/images/demo.gif)

<sub>Dự án mẫu: sửa 3 dòng trong 2 file, và 8 route bị ảnh hưởng.</sub>

## Vì sao nên dùng

- **Kết luận nào cũng có bằng chứng.** Mỗi trang bị ảnh hưởng đi kèm đường phụ thuộc và `file:line` ở từng bước. Chỗ không chứng minh được thì ghi rõ là không biết, không đoán.
- **Chính xác tới từng hàm.** Sửa một hàm thì chỉ những nơi dùng hàm đó bị tính, không phải cả file hay cả package. Đổi format hay comment không tính là thay đổi.
- **Code ở lại máy bạn.** Chạy trên máy hoặc trong CI của bạn, chỉ đọc repo. AI là tùy chọn và tắt mặc định.

Trong pilot trên 36 commit thật của 3 dự án, công cụ đạt **recall 100%, precision 99,9%**. Nhãn đối chiếu chưa được dev xác nhận; cách đo và giới hạn ở [gate-v1.md](docs/plan/gate-v1.md).

## Thử ngay

Cần Node ≥ 22.18 và git. Trong thư mục dự án của bạn:

```bash
npm install -g https://github.com/vophuocthanh/dipro-impact-analyzer/releases/latest/download/dipro-impact-cli.tgz
dipro-impact analyze -p . -b main -H feature/cua-ban
```

Hoặc để nó tự comment vào mọi PR: thêm [workflow GitHub Actions hoặc GitLab CI](docs/ci.md). Comment trông như sau (rút gọn từ kết quả thật trên dự án mẫu):

> **Impact analysis**
>
> 2 files and 2 symbols changed, 15 symbols and 8 routes affected.
>
> | Level       | Where                                  | Why                                                                                                      |
> | ----------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------- |
> | Medium (50) | `src/lib/pricing.ts:11` calculateTotal | Signature or export changed; 4 direct caller(s) must still match; Reaches 8 route(s) and 10 component(s) |
>
> **Affected routes:** `/account/orders`, `/admin/orders`, `/api/orders`, `/cart`, `/checkout`, …

## Xem trong dashboard

**Vì sao trang này bị ảnh hưởng?** Đi từ hàm đã sửa tới trang, mở từng bước để xem dòng code.

![Chuỗi phụ thuộc calculateTotal, useCart, CartSummary, CheckoutPage với dòng code làm bằng chứng](docs/images/impacts.png)

**Nên review chỗ nào trước?** Điểm ưu tiên cộng từ các luật cố định, mỗi luật đều chỉ ra nơi nó áp dụng. Đây không phải xác suất có bug.

![Rủi ro của calculateTotal: 50 trên 100, gồm hai luật và các dòng code liên quan](docs/images/risks.png)

**Thay đổi nằm ở đâu trong hệ thống?** Màu vàng là chỗ đã sửa, viền đỏ là chỗ bị ảnh hưởng.

![Đồ thị phụ thuộc quanh calculateTotal](docs/images/graph.png)

Dashboard còn có diff, so sánh hai lần phân tích, xu hướng qua nhiều lần, và kế hoạch test do AI gợi ý (khi bật). Cách chạy: [Dashboard và API](#dashboard-và-api).

## Cách dùng

Có 3 cách, chọn theo việc bạn cần:

| Bạn muốn                                    | Dùng                                       |
| ------------------------------------------- | ------------------------------------------ |
| Xem nhanh trên máy mình                     | [1. CLI](#1-cli-chạy-trên-máy)             |
| PR nào cũng tự có comment báo ảnh hưởng     | [2. CI](#2-ci-tự-comment-vào-mỗi-pr)       |
| Bấm xem chi tiết, đồ thị, lịch sử phân tích | [3. Dashboard](#3-dashboard-xem-trực-quan) |

### 1. CLI: chạy trên máy

Cài một lần (cần Node ≥ 22.18 và git). Chạy lại lệnh này để lên bản mới nhất.

```bash
npm install -g https://github.com/vophuocthanh/dipro-impact-analyzer/releases/latest/download/dipro-impact-cli.tgz
```

Trong thư mục dự án:

```bash
dipro-impact analyze -p . -b dev -H feature/xyz        # nhánh của bạn so với nhánh gốc, giống diff của PR
dipro-impact analyze -p . -b HEAD                      # thay đổi chưa commit
dipro-impact analyze -p . -b dev -H feature/xyz -f json -o impact.json
dipro-impact project scan .                            # framework, router, thư viện của dự án
```

Kết quả gồm chỗ đã đổi, trang và API bị ảnh hưởng, chỗ nên review trước, và hàm chưa thấy test. Công cụ chỉ đọc repo, không sửa gì. Chi tiết: [Cài CLI](#cài-cli).

### 2. CI: tự comment vào mỗi PR

Thêm `.github/workflows/impact.yml` vào repo dự án:

```yaml
name: Impact analysis
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  impact:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm install -g https://github.com/vophuocthanh/dipro-impact-analyzer/releases/latest/download/dipro-impact-cli.tgz
      - run: dipro-impact ci -o impact-report.md --comment
```

- Push thêm vào PR thì công cụ sửa lại đúng comment cũ, không đăng thêm.
- Thêm `--fail-on high` nếu muốn job fail khi có rủi ro cao.
- Link `latest` tự lấy bản mới, không phải sửa version ở từng repo.
- GitLab CI và các tùy chọn khác: [docs/ci.md](docs/ci.md).

### 3. Dashboard: xem trực quan

Chạy từ source của repo này:

```bash
pnpm install
pnpm db:local                    # Postgres local trong Docker, cổng 5433
pnpm --filter @dipro/api dev     # API ở http://127.0.0.1:4000
pnpm --filter @dipro/web dev     # dashboard ở http://127.0.0.1:3000
```

Mở dashboard, bấm **Thêm dự án** (đường dẫn thư mục trên máy), chọn 2 nhánh rồi **Bắt đầu phân tích**. Mỗi lần phân tích có các tab Tổng quan, Ảnh hưởng, Rủi ro, Diff, Đồ thị phụ thuộc và AI & kế hoạch test. Trang dự án có lịch sử, so sánh 2 lần phân tích và xu hướng. Chi tiết: [Dashboard và API](#dashboard-và-api).

**AI (tùy chọn, tính phí):** đăng nhập một lần bằng `ant auth login` (hoặc đặt `ANTHROPIC_API_KEY`), rồi chạy API với `DIPRO_AI=claude`. AI thêm tóm tắt, kịch bản test, checklist review và kế hoạch test xuất CSV. Xem [AI](#ai).

### Gợi ý dùng hằng ngày

- **Dev:** chạy `dipro-impact analyze -p . -b HEAD` trước khi commit để biết mình đang ảnh hưởng tới đâu.
- **Reviewer:** đọc comment trên PR, review theo thứ tự trong bảng "Review first".
- **Tester:** lấy danh sách "Affected routes" để biết trang nào cần test lại.

## Khác gì cách làm thông thường

| Cách thường làm                                       | Hạn chế                                                                | DIPRO Impact Analyzer                                                                                             |
| ----------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Đọc diff trên GitHub                                  | Chỉ thấy dòng bị sửa, không thấy nơi đang dùng code đó                 | Liệt kê component, hook, route bị ảnh hưởng, kèm chuỗi phụ thuộc tới từng chỗ                                     |
| "Find All References" trong IDE                       | Tìm từng symbol một, một cấp, phải tự lần tiếp                         | Tự lần nhiều cấp cho mọi symbol thay đổi trong cả PR, ra luôn danh sách route                                     |
| `grep` / tìm theo chữ                                 | Sót khi đổi tên qua alias hay barrel `export *`; khớp nhầm chữ trùng   | Dùng TypeChecker: resolve đúng qua alias và barrel. Đổi format hay comment không tính là thay đổi                 |
| "Affected" của Nx / Turborepo, đồ thị import (madge…) | Tính ở cấp package hoặc file: sửa 1 hàm là cả file/package bị đánh dấu | Tính ở cấp symbol và member (`authService.login`), nên ít báo thừa (pilot Gate V1: precision 99,9%)               |
| `jest --findRelatedTests`                             | Chỉ dựa vào import của file                                            | Theo chuỗi ảnh hưởng thật; báo rõ symbol nào chưa thấy test                                                       |
| AI review PR                                          | Có thể bịa, không giải thích được vì sao                               | Chỉ báo những gì TypeChecker chứng minh được. AI là tùy chọn, và nhận định không trích được bằng chứng sẽ bị loại |
| Tester hỏi dev "cần test lại trang nào?"              | Phụ thuộc trí nhớ của dev                                              | Danh sách route bị ảnh hưởng; kế hoạch test xuất CSV (khi bật AI)                                                 |

Những điểm riêng khác:

- **Nói rõ chỗ không chắc.** Import động, import không resolve được hay file quá lớn nằm ở _Giới hạn phân tích_, không đoán. Mỗi kết quả có độ tin cậy riêng, tách bạch với mức nghiêm trọng.
- **Hiểu state dùng chung.** Redux, Context, TanStack Query, Zustand: sửa chỗ ghi cache thì chỉ ra component đang đọc cache đó, kiểu liên kết mà IDE không theo được.
- **Gợi ý review trước chỗ nào.** Risk theo luật, có bằng chứng, chỉnh được trọng số. Đây là thứ tự ưu tiên review, không phải dự đoán có bug.
- **Nhìn theo thời gian.** So sánh 2 lần phân tích; tìm code "hay bị ảnh hưởng" hoặc "hay bị sửa" qua nhiều PR, làm dữ liệu cho việc refactor.
- **An toàn cho code khách hàng.** Chạy trên máy hoặc DB local, chỉ đọc repo, mặc định không lưu và không gửi source đi đâu.
- **Độ chính xác được đo bằng số.** Benchmark có nhãn chạy trong CI; pilot trên 36 commit thật đạt recall 100%.

Hạn chế hiện tại:

- Chỉ hỗ trợ TypeScript/JavaScript, mạnh nhất với React/Next.js.
- Không thấy liên kết chỉ có lúc chạy: chuỗi i18n `t("key")`, gọi API sang service khác, cấu hình động.
- Pilot mới trên 3 repo, nhãn chưa được dev xác nhận.
- Chưa có GitHub App: mỗi repo tự thêm workflow CI.

## Mục lục

- [Vì sao nên dùng](#vì-sao-nên-dùng)
- [Thử ngay](#thử-ngay)
- [Xem trong dashboard](#xem-trong-dashboard)
- [Cách dùng](#cách-dùng)
- [Khác gì cách làm thông thường](#khác-gì-cách-làm-thông-thường)
- [Cài CLI](#cài-cli)
- [Chạy từ source](#chạy-từ-source)
- [CI](#ci)
- [Dashboard và API](#dashboard-và-api)
- [Cấu hình dự án](#cấu-hình-dự-án)
- [Rủi ro, state và test](#rủi-ro-state-và-test)
- [AI](#ai)
- [Cách hoạt động](#cách-hoạt-động)
- [Cấu trúc repo](#cấu-trúc-repo)
- [Phát triển](#phát-triển)
- [Lộ trình](#lộ-trình)
- [License](#license)

## Cài CLI

Cần Node ≥ 22.18 và git.

```bash
npm install -g https://github.com/vophuocthanh/dipro-impact-analyzer/releases/latest/download/dipro-impact-cli.tgz

dipro-impact analyze -p /path/to/project -b dev -H feature/update-auth   # so sánh 2 nhánh (từ điểm rẽ nhánh)
dipro-impact analyze -p /path/to/project -b HEAD                          # thay đổi chưa commit so với HEAD
dipro-impact analyze ... -f json -o reports/impact.json                   # thêm: -d <độ sâu>, --no-cache
dipro-impact project scan /path/to/project                                # framework, router, thư viện, module
dipro-impact --help
```

Công cụ chỉ **đọc** repo: không checkout, không ghi vào worktree hay index. Các bản phát hành: [GitHub Releases](https://github.com/vophuocthanh/dipro-impact-analyzer/releases) (tag `cli-v*`).

## Chạy từ source

```bash
nvm use                       # Node 26 (.nvmrc); >= 22.18 là được
pnpm install
cp .env.example .env          # DATABASE_URL...; không bao giờ commit file này
pnpm db:local                 # Postgres local trong Docker ở 127.0.0.1:5433 (bắt buộc với dự án khách hàng, ADR-004)
pnpm db:migrate               # chạy migration (API cũng tự chạy khi khởi động)

pnpm cli analyze -p /path/to/project -b dev -H feature/update-auth
pnpm cli analyze -p /path/to/project -b HEAD --save           # lưu lần phân tích vào DB (đã ẩn source)
pnpm cli diff dev feature/update-auth -p /path/to/project     # chỉ liệt kê file thay đổi
pnpm cli project add /path/to/project                         # quét + đăng ký dự án vào DATABASE_URL
pnpm cli project reindex /path/to/project                     # cache snapshot của HEAD [-r <ref>] [--full]
```

`--save` lưu kết quả với các đoạn source đã bị ẩn, trừ khi có `--keep-source` và cấu hình dự án cho phép.

## CI

```bash
dipro-impact ci -o impact-report.md --comment --fail-on high
```

Base và head được lấy từ môi trường CI (event `pull_request` của GitHub, pipeline merge request của GitLab).

- Báo cáo đầy đủ ghi ra file; tóm tắt ngắn in ra stdout và job summary của GitHub.
- Chỉ comment lên PR/MR khi có `--comment`; các lần push sau sửa lại đúng comment đó, không đăng thêm.
- Job chỉ fail khi có `--fail-on`.
- Không gửi gì cho AI.

File workflow mẫu cho GitHub Actions và GitLab CI: [docs/ci.md](docs/ci.md). Quyết định thiết kế: [ADR-014](docs/adr/ADR-014-history-and-ci.md), [ADR-015](docs/adr/ADR-015-cli-package.md).

## Dashboard và API

```bash
pnpm --filter @dipro/api dev    # API tại http://127.0.0.1:4000/api/v1 (tạo token ở ~/.dipro/api-token)
pnpm --filter @dipro/web dev    # dashboard tại http://127.0.0.1:3000
open http://127.0.0.1:4000/api/docs   # Swagger UI; bấm "Authorize" và dán token để gọi thử
```

**Dashboard.**

- Danh sách dự án; tạo lần phân tích mới (2 nhánh hoặc thay đổi chưa commit) và xem tiến độ trực tiếp.
- Mỗi lần phân tích có các tab: Tổng quan (kèm điểm cần review trước), Ảnh hưởng (chuỗi phụ thuộc với bằng chứng `file:line`, đoạn code, feedback), Rủi ro, Đồ thị phụ thuộc, Diff, AI & kế hoạch test.
- Trang dự án: lịch sử phân tích, so sánh 2 lần phân tích (ảnh hưởng mới xuất hiện hay không còn, risk thay đổi), và xu hướng qua nhiều lần (code hay bị ảnh hưởng, hay bị sửa, phụ thuộc chung).
- Dashboard gọi API qua proxy phía server của nó, proxy tự gắn token: trình duyệt không bao giờ giữ token. Đặt `DIPRO_API_URL` nếu API không chạy ở `127.0.0.1:4000`.

**API.** Spec OpenAPI 3.1 ở `/api/docs/json` (YAML: `/api/docs/yaml`), sinh từ schema Zod trong `packages/contracts`; có test bảo đảm spec liệt kê đúng các route API đang phục vụ.

- Mọi request cần `Authorization: Bearer <token>`: lấy từ `DIPRO_TOKEN`, hoặc file `~/.dipro/api-token` được tạo tự động.
- Chỉ đăng ký được dự án nằm trong `DIPRO_ALLOWED_ROOTS` (phân cách bằng dấu phẩy, mặc định: thư mục home). CORS chỉ cho phép `DIPRO_WEB_ORIGIN` (mặc định `http://localhost:3000`).
- Chạy cùng lúc tối đa `DIPRO_CONCURRENCY` lần phân tích (mặc định 2, mỗi lần khoảng 1–1,5 GB RAM). Tối đa `DIPRO_MAX_QUEUE` (mặc định 20) lần được xếp hàng; vượt quá thì `POST .../analyses` trả 503 kèm `Retry-After`. Request giống hệt một lần đang chạy thì dùng chung lần đó (`reused: true`).
- Route chính: `POST /projects {path}`, `POST /projects/:id/analyses {base, head?}` → 202, `GET /analyses/:id/events` (SSE), `/status`, `/changes`, `/impacts`, `/risks`, `/state`, `/tests`, `/result`, `/report` (Markdown), `/compare?with=`, `GET /projects/:id/trends`, `/projects/:id/graph`, `/projects/:id/nodes/:nodeId[/dependencies|/consumers|/paths?to=]`.

## Cấu hình dự án

File `.dipro/config.json` (không bắt buộc) đặt trong dự án được phân tích. File được kiểm tra hợp lệ; sai ở trường nào thì báo đúng trường đó.

```json
{
  "ignore": ["src/legacy", "**/*.stories.tsx"],
  "sourceDirs": ["src"],
  "testDirs": ["e2e"],
  "redactSource": true,
  "risk": { "weights": { "ui-change": 0, "auth-change": 40 } }
}
```

- `redactSource` (mặc định `true`): không lưu đoạn source vào DB và không gửi source cho AI.
- `risk.weights`: đặt trọng số 0 để tắt một luật; ID luật không tồn tại sẽ bị từ chối.

## Rủi ro, state và test

- **State dùng chung:** Redux Toolkit slice (theo khóa trong store), React Context (provider → nơi gọi `useContext`), khóa TanStack Query (`invalidateQueries` / `setQueryData` → nơi gọi `useQuery`, khớp theo tiền tố qua key factory) và store Zustand. Hiển thị ở mục _State bị ảnh hưởng_, qua cạnh `state` có độ tin cậy < 1 ([ADR-012](docs/adr/ADR-012-state-and-risk.md)).
- **Rủi ro:** 13 luật có ID (`auth-change`, `contract-change`, `removed-in-use`, `state-change`, `wide-reach`, `no-related-test`, …). Điểm = Σ trọng số × mức khớp, tối đa 100: đây là **độ ưu tiên review, không phải xác suất có bug**. Mỗi yếu tố đều có bằng chứng `file:line`. Mức: ≥ 60 cao, ≥ 35 trung bình, ≥ 15 thấp, còn lại là info. Các risk cao nhất được hiện thành _điểm cần review trước_.
- **Test:** test liên quan là test mà phép duyệt đi tới, nếu không có thì là test đặt tên theo file thay đổi. Danh sách test của dự án được nhóm theo loại (unit, component, integration, e2e, api). "Chưa thấy test liên quan" không có nghĩa là chắc chắn không có test.

## AI

Tắt mặc định; mọi chức năng ở trên chạy được khi không có AI.

Để bật: đăng nhập Claude API một lần (`ant auth login`, hoặc đặt `ANTHROPIC_API_KEY`), rồi chạy API với `DIPRO_AI=claude`. Tùy chọn thêm: `DIPRO_AI_MODEL`, `DIPRO_AI_EFFORT`, `DIPRO_AI_LANGUAGE` (mặc định tiếng Việt). Chi phí tính vào tài khoản Claude Console, tách biệt với gói claude.ai.

- Mỗi lần phân tích gọi AI một lần, tạo ra: tóm tắt thay đổi, thay đổi hành vi, kịch bản test hồi quy, checklist review, bản nháp comment review (chỉ hiển thị, không bao giờ tự đăng). Tất cả gắn nhãn **AI-inferred**.
- Mọi nhận định phải trích ID bằng chứng có trong kết quả phân tích; nhận định trích thứ khác bị loại và được đếm ([ADR-013](docs/adr/ADR-013-ai-insights.md)).
- Dữ liệu gửi đi: đường dẫn file, tên symbol, loại thay đổi, phân loại, risk. Chỉ gửi code khi dự án đặt `redactSource: false`. File `.env`/key và các dòng trông giống secret thì không bao giờ gửi.
- Có cache theo (model, phiên bản prompt, đầu vào): hỏi lại cùng một kết quả thì không tốn token.
- Xuất kế hoạch test: `GET /analyses/:id/test-plan?format=md|csv`, hoặc tab _AI & kế hoạch test_.

## Cách hoạt động

1. `git merge-base` + `git diff --name-status -M`, chỉ đọc: bản head được giải nén bằng `git archive` vào thư mục tạm, không checkout.
2. Bản head được nạp cùng `tsconfig.json` / `jsconfig.json` (alias đường dẫn hoạt động). TypeChecker resolve từng identifier qua import, barrel `export *` và alias tới symbol khai báo nó, xuống tới method của class và member của object literal được export (`file#authService.login`). Kết quả là cạnh `consumer → dependency` có loại (`imports/calls/renders/uses_hook/type_ref/implements/references/http/state`) và bằng chứng `file:line`. Index được cache theo commit ở `~/.dipro/cache`.
3. Bản base của các file thay đổi được parse và so sánh theo từng symbol, trên text đã chuẩn hóa (đổi format hay comment không tính là thay đổi): added / removed / signature_changed / members_added / body_changed / export_changed. Mỗi thay đổi được phân loại theo luật (ui, business_logic, api, state, auth, validation, database, config, dependency, test), kèm luật và dòng đã khớp.
4. BFS nhiều nguồn trên cạnh ngược, bắt đầu từ các symbol thay đổi, có giới hạn độ sâu.
   - Thay đổi chỉ trong thân hàm không lan qua cạnh chỉ dùng kiểu.
   - Chỉ mở rộng shape thì chỉ lan tới code phải tuân theo shape đó.
   - Gặp `layout`/`template` hoặc `middleware` của Next.js thì kéo theo các route nó bao.
   - Vòng import được báo cáo.

Lời gọi HTTP (`fetch`, axios / ky và instance của chúng, wrapper tự viết) được báo dạng `METHOD /path/:param` và nối tới handler `route.ts` của Next.js trong cùng dự án. Trong monorepo, các package workspace mà dự án phụ thuộc được phân tích từ source.

Độ tin cậy:

| Giá trị  | Ý nghĩa                                                  |
| -------- | -------------------------------------------------------- |
| `1.0`    | TypeChecker resolve được                                 |
| `0.8`    | `import()` / `require()` động với đường dẫn literal      |
| `0.7`    | import một tên không còn resolve được (export đã bị xóa) |
| thấp hơn | liên kết `http` và `state`                               |

Import động không literal, import không resolve được, file > 1 MB và file sinh tự động được liệt kê ở _Giới hạn phân tích_.

Độ chính xác được đo, không phải giả định: `pnpm bench` chạy các tình huống đã gán nhãn tay và fail khi dưới ngưỡng plan §5.3. Kết quả pilot Gate V1 trên repo thật: [docs/plan/gate-v1.md](docs/plan/gate-v1.md).

## Cấu trúc repo

| Package                    | Vai trò                                                                                      |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| `packages/domain`          | Kiểu dữ liệu không phụ thuộc framework (CodeSymbol, DependencyEdge, ImpactFinding, …)        |
| `packages/analysis-engine` | Git adapter, indexer ts-morph, so sánh symbol, route, state, risk, BFS ảnh hưởng, báo cáo    |
| `packages/application`     | Use case và port (storage, repository, job, AI), job runner, so sánh run và xu hướng         |
| `packages/ai-engine`       | Claude provider, dựng context có lọc secret, kiểm bằng chứng, cache, kế hoạch test           |
| `packages/contracts`       | Schema Zod của request, kiểu response và tài liệu OpenAPI của `/api/v1`                      |
| `packages/db`              | Drizzle + Postgres: dự án, lần phân tích, finding, feedback; migration                       |
| `apps/api`                 | NestJS + Fastify + SWC; phân tích trong worker thread; tiến độ qua SSE; Swagger UI           |
| `apps/web`                 | Dashboard Next.js (Tailwind, TanStack Query, React Flow, react-diff-view); gọi API qua proxy |
| `apps/cli`                 | `dipro-impact analyze / ci / diff / project`; đóng gói thành `@dipro/impact-cli`             |
| `benchmarks`               | Tình huống gán nhãn (`pnpm bench`), oracle trên repo thật, pilot Gate V1, eval AI            |

## Phát triển

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm bench   # giống CI (Node 22 + 26)
pnpm format
DIPRO_TEST_DATABASE_URL=postgres://... pnpm test         # test e2e của API cần một Postgres dùng-xong-bỏ
DIPRO_TEST_DATABASE_URL=postgres://... pnpm --filter @dipro/web e2e   # luồng dashboard trên trình duyệt thật
pnpm oracle /path/to/real/project 150                    # precision/recall của cạnh so với findReferences của TypeScript
pnpm --filter @dipro/cli package                         # build file .tgz của CLI vào apps/cli/dist/
```

- Ranh giới giữa các layer được ESLint kiểm tra ([ADR-002](docs/adr/ADR-002-modular-monolith.md)). Quyết định thiết kế: [docs/adr](docs/adr/README.md). Plan và tiến độ: [docs/plan](docs/plan/implementation-plan.md).
- Commit theo Conventional Commits (`feat(engine): …`, `fix(cli): …`); làm việc trên nhánh `dev`.
- Phát hành CLI: tăng `version` trong `apps/cli/package.json`, merge, rồi push tag `cli-v<version>`.

## Lộ trình

**Đã xong:**

- V1: lõi phân tích chính xác, API, dashboard; Gate V1 đạt.
- V2: state, test, risk, lớp AI.
- Một phần V3: lịch sử và so sánh lần phân tích, xu hướng, lệnh CI, đóng gói CLI.

**Chưa làm:** eval AI với lời gọi thật (Gate V2), feedback cho risk, ảnh hưởng state ở cấp field, provider OpenAI, GitHub App và webhook, team và phân quyền, Postgres dùng chung kèm worker, báo cáo theo team. Chi tiết: [docs/plan/implementation-plan.md](docs/plan/implementation-plan.md).

## License

[MIT](LICENSE)
