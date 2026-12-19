import { join } from "node:path";
import { expect, test } from "@playwright/test";

test.skip(!process.env.DIPRO_TEST_DATABASE_URL, "needs DIPRO_TEST_DATABASE_URL");

test("add a project, analyze a branch, follow the impact to its evidence", async ({ page }) => {
  const repo = join(process.env.DIPRO_E2E_ROOT!, "shop");

  // M01: register the repository.
  await page.goto("/");
  await page.getByLabel("Đường dẫn tới repository trên máy").fill(repo);
  await page.getByRole("button", { name: "Thêm dự án" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "shop" })).toBeVisible();
  await expect(page.getByText("Next.js App Router")).toBeVisible();

  // P4.3: pick branches, start, watch progress to completion.
  await expect(page.getByLabel("Nhánh gốc")).toHaveValue("main");
  await expect(page.getByLabel("Nhánh thay đổi")).toHaveValue("feature/double-price");
  await page.getByRole("button", { name: "Bắt đầu phân tích" }).click();
  await expect(page).toHaveURL(/\/analyses\//);
  await expect(page.getByText("Hoàn tất")).toBeVisible({ timeout: 60_000 });

  // P4.4: overview.
  await expect(page.getByRole("region", { name: "Symbol đã thay đổi" }).getByText("total")).toBeVisible();
  await expect(page.getByRole("region", { name: "Route bị ảnh hưởng" }).getByText("/checkout")).toBeVisible();

  // P5.5 / P5.6: hotspots on the overview, then every risk with its rules, evidence and what to check.
  await expect(
    page.getByRole("region", { name: "Điểm cần review trước" }).getByText("src/lib/price.ts:1"),
  ).toBeVisible();
  await page.getByRole("link", { name: "Rủi ro", exact: true }).click();
  await expect(page.getByText("Không phải xác suất có bug.")).toBeVisible();
  const risk = page.getByRole("listitem").filter({ hasText: "no-related-test" }).first();
  await expect(risk).toContainText("total");
  await expect(risk).toContainText("wide-reach");
  await risk.getByRole("button", { name: "src/lib/price.ts:1" }).first().click();
  await expect(page.getByLabel("src/lib/price.ts, quanh dòng 1")).toContainText("return a * 2;");
  await page.getByRole("link", { name: "Tổng quan", exact: true }).click();

  // P4.5: the chain total → Cart → Checkout, with the line that proves the first hop.
  await page.getByRole("link", { name: "Ảnh hưởng", exact: true }).click();
  const checkout = page.getByRole("button", { name: /Checkout/ }).first();
  await checkout.click();
  await page.getByRole("button", { name: /được dùng tại src\/components\/cart\.tsx:3/ }).click();
  await expect(page.getByLabel("src/components/cart.tsx, quanh dòng 3")).toContainText("return <b>{total(1)}</b>;");

  // P4.8: feedback is stored and comes back after a reload.
  await page.getByRole("button", { name: "Đúng", exact: true }).click();
  await expect(page.getByRole("button", { name: "Đúng", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await page
    .getByRole("button", { name: /Checkout/ })
    .first()
    .click();
  await expect(page.getByRole("button", { name: "Đúng", exact: true })).toHaveAttribute("aria-pressed", "true");

  // P4.7: the diff of the changed file.
  await page.getByRole("link", { name: "Diff", exact: true }).click();
  await expect(page.locator(".diff")).toContainText("return a * 2;");

  // P4.6: the graph around the changed symbol.
  await page.getByRole("link", { name: "Đồ thị phụ thuộc" }).click();
  await expect(page.locator(".react-flow__node").filter({ hasText: "Cart" })).toBeVisible({ timeout: 60_000 });
});
