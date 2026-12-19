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
