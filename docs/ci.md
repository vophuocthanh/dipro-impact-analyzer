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
- Node ≥ 22.18 và pnpm. CLI chưa được đóng gói, nên pipeline checkout repo DIPRO Impact Analyzer bên cạnh repo dự án.
- `-p` trỏ tới thư mục dự án; với monorepo là thư mục con (ví dụ `apps/web`).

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
          path: app
          fetch-depth: 0
      - uses: actions/checkout@v4
        with:
          repository: <owner>/dipro-impact-analyzer
          path: dipro
          token: ${{ secrets.DIPRO_REPO_TOKEN }} # repo private: token chỉ có quyền đọc repo này
      - uses: pnpm/action-setup@v4
        with:
          package_json_file: dipro/package.json
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - run: pnpm install --frozen-lockfile
        working-directory: dipro
      - run: pnpm cli ci -p ../app -o ../impact-report.md --comment
        working-directory: dipro
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: impact-report
          path: impact-report.md
```

Base mặc định là `origin/<nhánh đích của PR>`; head là commit merge mà `actions/checkout` tạo cho PR.

## GitLab CI

`.gitlab-ci.yml` trong repo dự án. Cần biến CI/CD `GITLAB_TOKEN` (project access token, scope `api`, role Reporter trở lên, đánh dấu Masked) khi dùng `--comment`; `CI_JOB_TOKEN` không đăng được note.

```yaml
impact:
  image: node:24
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  variables:
    GIT_DEPTH: 0
  script:
    - corepack enable
    - git clone --depth 1 https://gitlab-ci-token:${CI_JOB_TOKEN}@gitlab.example.com/tools/dipro-impact-analyzer.git /dipro
    - cd /dipro && pnpm install --frozen-lockfile
    - pnpm cli ci -p "$CI_PROJECT_DIR" -o "$CI_PROJECT_DIR/impact-report.md" --comment
  artifacts:
    when: always
    paths: [impact-report.md]
```

Base mặc định là `CI_MERGE_REQUEST_DIFF_BASE_SHA` (đúng diff mà tab "Changes" của MR hiển thị); head là `CI_COMMIT_SHA`.

## Ngoài CI

```bash
pnpm cli ci -p /path/to/project --base origin/dev   # không có PR/MR: chỉ ghi báo cáo, --comment bị bỏ qua
```

## Giới hạn

- Chỉ tìm comment cũ trong 100 comment đầu của PR/MR; PR có nhiều hơn có thể bị đăng comment thứ hai.
- Không có cache index giữa các lần chạy CI: mỗi lần index lại từ đầu (repo english khoảng 10–15 giây).
- Fork PR trên GitHub nhận `GITHUB_TOKEN` chỉ đọc, nên `--comment` sẽ báo lỗi và job thất bại; dùng `--comment` chỉ cho PR trong cùng repo.
