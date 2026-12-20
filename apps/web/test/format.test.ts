import { describe, expect, it } from "vitest";
import { reasonLabel } from "../src/lib/format";

// Left: text as packages/analysis-engine/src/risk writes it.
describe("risk reasons in Vietnamese", () => {
  it.each([
    ["Ui code changed (rule ui:jsx)", "Đổi code giao diện"],
    ["Dependency file modified (rule dependency:manifest)", "Đổi file thư viện"],
    ["Reaches 44 route(s) and 1 component(s)", "Lan tới 44 route và 1 component"],
    ["Removed, but still used in 3 place(s)", "Đã xóa nhưng còn 3 nơi đang dùng"],
    [
      "No related test found among 61 test file(s); this does not prove none exists",
      "Không thấy test liên quan trong 61 file test",
    ],
    ["Writes shared state cart (redux slice) read by 2 place(s)", "Ghi vào state dùng chung cart, có 2 nơi đọc"],
    ["A rule added later", "A rule added later"],
  ])("%s", (en, vi) => expect(reasonLabel(en)).toBe(vi));
});
