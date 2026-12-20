import type { AnalysisStatus } from "@dipro/domain";

export const short = (commit: string | null | undefined) =>
  !commit ? "—" : commit === "WORKING_TREE" ? "thay đổi chưa commit" : commit.slice(0, 8);

export const STATUS_LABEL: Record<AnalysisStatus, string> = {
  pending: "Đang chờ",
  running: "Đang chạy",
  completed: "Hoàn tất",
  failed: "Lỗi",
  cancelled: "Đã hủy",
  interrupted: "Bị gián đoạn",
};

export const when = (iso: string) =>
  new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" }).format(new Date(iso));

/** `src/a/b.tsx#Foo.bar` → { file: "src/a/b.tsx", name: "Foo.bar" }; a module (`#*`) is named after its file. */
export function splitSymbol(id: string) {
  const i = id.lastIndexOf("#");
  if (i < 0) return { file: id, name: id };
  const file = id.slice(0, i);
  const name = id.slice(i + 1);
  return { file, name: name === "*" ? basename(file) : name };
}

export const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const dirname = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

export const percent = (x: number) => `${Math.round(x * 100)}%`;

export const CHANGE_LABEL: Record<string, string> = {
  added: "thêm mới",
  removed: "đã xóa",
  signature_changed: "đổi chữ ký",
  members_added: "thêm thuộc tính",
  body_changed: "đổi nội dung",
  export_changed: "đổi export",
};

export const CATEGORY_LABEL: Record<string, string> = {
  ui: "Giao diện",
  business_logic: "Nghiệp vụ",
  api: "API",
  state: "State",
  auth: "Xác thực",
  validation: "Validation",
  database: "Database",
  config: "Cấu hình",
  dependency: "Thư viện",
  test: "Test",
};

export const KIND_LABEL: Record<string, string> = {
  component: "Component",
  hook: "Hook",
  function: "Hàm",
  method: "Method",
  property: "Thuộc tính",
  class: "Class",
  interface: "Interface",
  type: "Type",
  enum: "Enum",
  variable: "Biến",
  module: "Module",
};

export const LIMIT_LABEL: Record<string, string> = {
  "unresolved-import": "Import không tìm thấy",
  "dynamic-import": "Import động",
  "file-too-large": "File quá lớn, bỏ qua",
  "generated-skipped": "File sinh tự động, bỏ qua",
  "parse-error": "Không đọc được cú pháp",
  config: "Cấu hình",
  "workspace-build-output": "Package workspace trỏ vào bản build",
};

export const RISK_CATEGORY_LABEL: Record<string, string> = {
  authentication: "Xác thực",
  security: "Bảo mật",
  api_compatibility: "Tương thích API",
  data_integrity: "Toàn vẹn dữ liệu",
  state_management: "Quản lý state",
  validation: "Validation",
  ui_behavior: "Giao diện",
  test_coverage: "Test",
  shared_code: "Code dùng chung",
  configuration: "Cấu hình",
};

export const RISK_LEVEL_LABEL: Record<string, string> = {
  high: "Cao",
  medium: "Trung bình",
  low: "Thấp",
  info: "Tham khảo",
};

export const STATE_KIND_LABEL: Record<string, string> = {
  redux_slice: "Redux slice",
  zustand_store: "Zustand store",
  react_context: "React context",
  query_key: "Query key",
};

export const TEST_KIND_LABEL: Record<string, string> = {
  unit: "unit",
  component: "component",
  integration: "integration",
  e2e: "e2e",
  api: "API",
};

/** What each risk category asks the reviewer to check (the engine's own text is English, for the CLI). */
export const SUGGESTION_LABEL: Record<string, string> = {
  authentication: "Thử đăng nhập, đăng xuất, làm mới token và mở trang cần đăng nhập khi phiên đã hết hạn.",
  security: "Xem middleware giờ áp dụng cho route nào, rồi mở các trang được bảo vệ khi chưa đăng nhập.",
  api_compatibility: "Đối chiếu từng nơi gọi với chữ ký hoặc response mới, và chạy test của API.",
  data_integrity: "Thử ghi và migration trên bản sao dữ liệu thật; tìm trường bị mất hoặc bị ghi đè.",
  state_management: "Mở các màn hình đọc state này sau khi thực hiện hành động làm đổi nó (dữ liệu cũ, cache).",
  validation: "Nhập dữ liệu hợp lệ, không hợp lệ và giá trị biên ở các form bị ảnh hưởng.",
  ui_behavior: "Mở các màn hình bị ảnh hưởng, gồm cả trạng thái đang tải, trống và lỗi.",
  shared_code: "Nhiều màn hình phụ thuộc vào thay đổi này: mở nhanh từng route bị ảnh hưởng.",
  test_coverage: "Chưa thấy test liên quan: chạy hoặc viết thêm test cho thay đổi này.",
  configuration: "Cài đặt lại từ đầu, kiểm tra build, biến môi trường và phiên bản thư viện.",
};

const AREA: Record<string, string> = {
  Ui: "giao diện",
  "Business logic": "nghiệp vụ",
  Api: "gọi API",
  State: "state",
  Auth: "xác thực",
  Validation: "validation",
  Database: "database",
  Config: "cấu hình",
  Dependency: "thư viện",
  Test: "test",
};
const area = (a: string) => AREA[a] ?? a;

const REASONS: [RegExp, (...m: string[]) => string][] = [
  [/^(.+) code changed \(rule .+\)$/, (a) => `Đổi code ${area(a!)}`],
  [/^(.+) file \w+ \(rule .+\)$/, (a) => `Đổi file ${area(a!)}`],
  [/^Middleware changed/, () => "Đổi middleware: chạy trước mọi route mà nó khớp"],
  [/^Removed, but still used in (\d+)/, (n) => `Đã xóa nhưng còn ${n} nơi đang dùng`],
  [/^Signature or export changed; (\d+)/, (n) => `Đổi chữ ký hoặc export; ${n} nơi gọi trực tiếp phải khớp theo`],
  [/^Writes shared state (.+) \(.+\) read by (\d+)/, (s, n) => `Ghi vào state dùng chung ${s}, có ${n} nơi đọc`],
  [/^Reaches (\d+) route\(s\) and (\d+) component/, (r, c) => `Lan tới ${r} route và ${c} component`],
  [/^No related test found among (\d+)/, (n) => `Không thấy test liên quan trong ${n} file test`],
];

/** A risk rule's reason in Vietnamese; wording this table does not know is shown as the engine wrote it. */
export function reasonLabel(reason: string): string {
  for (const [re, to] of REASONS) {
    const m = re.exec(reason);
    if (m) return to(...m.slice(1));
  }
  return reason;
}

export const refName = (ref: string) => (ref === "WORKING_TREE" ? "thay đổi chưa commit" : ref);
