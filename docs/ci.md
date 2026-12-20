# Chạy phân tích trong CI (Phase 7)

Lệnh `dipro-impact ci` phân tích một pull request (GitHub Actions) hoặc merge request (GitLab CI) bằng chính engine của CLI. Base và head được lấy tự động từ biến môi trường của CI. Không cần server hay DB, và không gửi gì cho AI.

| Kết quả                                                                     | Ở đâu                                                                                           |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Báo cáo Markdown đầy đủ                                                     | `-o` (mặc định `dipro-impact-report.md`); nên upload làm artifact                               |
| Kết quả JSON đầy đủ                                                         | `--json <file>` (tùy chọn)                                                                      |
| Tóm tắt ngắn: số lượng, điểm cần review trước, route, symbol chưa thấy test | stdout, và job summary trên GitHub (`GITHUB_STEP_SUMMARY`)                                      |
| Comment trên PR/MR                                                          | **chỉ khi có `--comment`**. Lần push sau sửa lại comment cũ, không đăng thêm.                   |
| Chặn merge                                                                  | `--fail-on high\|medium\|low`: job thất bại khi có risk từ mức đó trở lên. Mặc định không chặn. |

Yêu cầu:

- **Đủ lịch sử git** để tìm merge-base: GitHub `fetch-depth: 0`, GitLab `GIT_DEPTH: 0`.
- Node ≥ 22.18.
- `-p` trỏ tới thư mục dự án; với monorepo là thư mục con (ví dụ `apps/web`).

## Cài CLI

CLI là package npm `@dipro/impact-cli` (lệnh `dipro-impact`), phát hành dưới dạng file `.tgz` trên GitHub Releases của repo này. Không cần checkout repo hay cài pnpm.

```bash
# Luôn lấy bản mới nhất
npm install -g https://github.com/vophuocthanh/dipro-impact-analyzer/releases/latest/download/dipro-impact-cli.tgz

# Ghim một phiên bản cụ thể
npm install -g https://github.com/vophuocthanh/dipro-impact-analyzer/releases/download/cli-v0.7.3/dipro-impact-cli-0.7.3.tgz

# Nếu repo này chuyển sang private: tải bằng gh (token chỉ cần quyền đọc repo này), rồi cài file
gh release download -R vophuocthanh/dipro-impact-analyzer -p dipro-impact-cli.tgz
npm install -g ./dipro-impact-cli.tgz
```

Phát hành bản mới (người bảo trì): tăng `version` trong `apps/cli/package.json`, merge, rồi push tag `cli-v<version>`. Workflow `release-cli.yml` build và đính kèm file `.tgz` dưới hai tên: có số phiên bản và tên cố định `dipro-impact-cli.tgz` (cho link "mới nhất"). Dự án dùng link mới nhất tự nhận bản mới ở lần chạy CI kế tiếp, kể cả khi bản đó có lỗi; cần ổn định thì ghim phiên bản. Build thử trên máy: `pnpm --filter @dipro/cli package` (ra `apps/cli/dist/`).

## GitHub Actions

`.github/workflows/impact.yml` trong repo dự án:

```yaml
name: Impact analysis
on: pull_request

permissions:
  contents: read
  pull-requests: write # chỉ cần khi dùng --comment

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
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: impact-report
          path: impact-report.md
```

Base mặc định là `origin/<nhánh đích của PR>`; head là commit merge mà `actions/checkout` tạo cho PR. Monorepo thì thêm `-p apps/web`.

## GitLab CI

`.gitlab-ci.yml` trong repo dự án. Cần biến CI/CD `GITLAB_TOKEN` (project access token, scope `api`, role Reporter trở lên, đánh dấu Masked) khi dùng `--comment`; `CI_JOB_TOKEN` không đăng được note. `DIPRO_CLI_URL` là URL file `.tgz` mà runner tải được (release public, hoặc bản sao trong Generic Package Registry của GitLab).

```yaml
impact:
  image: node:22
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  variables:
    GIT_DEPTH: 0
  script:
    - npm install -g "$DIPRO_CLI_URL"
    - dipro-impact ci -o impact-report.md --comment
  artifacts:
    when: always
    paths: [impact-report.md]
```

Base mặc định là `CI_MERGE_REQUEST_DIFF_BASE_SHA` (đúng diff mà tab "Changes" của MR hiển thị); head là `CI_COMMIT_SHA`.

## Ngoài CI

```bash
dipro-impact ci -p /path/to/project --base origin/dev   # không có PR/MR: chỉ ghi báo cáo, --comment bị bỏ qua
# Trong repo này, không cần cài: pnpm cli ci -p /path/to/project --base origin/dev
```

## Giới hạn

- Chỉ tìm comment cũ trong 100 comment đầu của PR/MR; PR có nhiều hơn có thể bị đăng comment thứ hai.
- Không có cache index giữa các lần chạy CI: mỗi lần index lại từ đầu (repo english khoảng 10–15 giây).
- Fork PR trên GitHub nhận `GITHUB_TOKEN` chỉ đọc, nên `--comment` sẽ báo lỗi và job thất bại; dùng `--comment` chỉ cho PR trong cùng repo.
