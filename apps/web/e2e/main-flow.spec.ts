import { join } from "node:path";
import { expect, test } from "@playwright/test";

test.skip(!process.env.DIPRO_TEST_DATABASE_URL, "needs DIPRO_TEST_DATABASE_URL");

test("add a project, analyze a branch, follow the impact to its evidence", async ({ page }) => {
  test.setTimeout(180_000); // two analyses in one flow
  const repo = join(process.env.DIPRO_E2E_ROOT!, "shop");
  // The first-visit tour would cover the page and block the clicks below.
  await page.addInitScript(() => localStorage.setItem("dipro-tour-seen", "1"));

  // M01: register the repository.
  await page.goto("/");
  await page.getByLabel("Đường dẫn tới repository trên máy").fill(repo);
  await page.getByRole("button", { name: "Thêm dự án" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "shop" })).toBeVisible();
  await expect(page.getByText("Next.js App Router")).toBeVisible();

  // P4.3: pick branches, start, watch progress to completion.
  await expect(page.getByRole("combobox", { name: "Nhánh gốc" })).toHaveText("main");
  await expect(page.getByRole("combobox", { name: "Nhánh thay đổi" })).toHaveText("feature/double-price");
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
  await page.getByRole("link", { name: /^Rủi ro/ }).click();
  await expect(page.getByText("Không phải xác suất có bug.")).toBeVisible();
  const risk = page.getByRole("listitem").filter({ hasText: "no-related-test" }).first();
  await expect(risk).toContainText("total");
  await expect(risk).toContainText("wide-reach");
  await risk.getByRole("button", { name: "src/lib/price.ts:1", exact: true }).first().click();
  await expect(page.getByLabel("src/lib/price.ts, quanh dòng 1")).toContainText("return a * 2;");
  await page.getByRole("link", { name: "Tổng quan", exact: true }).click();

  // P4.5: the chain total → Cart → Checkout, with the line that proves the first hop.
  await page.getByRole("link", { name: /^Ảnh hưởng/ }).click();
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
  await page.getByRole("link", { name: /^Diff/ }).click();
  await expect(page.locator(".diff")).toContainText("return a * 2;");

  // P6.1: with AI off (the default), the AI tab says how to turn it on and nothing else breaks.
  await page.getByRole("link", { name: "AI & kế hoạch test" }).click();
  await expect(page.getByText("AI đang tắt.")).toBeVisible();

  // P6.4/P6.6: stored insights render with their label, evidence and export links (API response stubbed: no AI here).
  await page.route("**/api/v1/analyses/*/insights", (route) =>
    route.fulfill({
      json: {
        enabled: true,
        provider: "claude",
        model: "claude-opus-5-5",
        insights: {
          label: "AI-inferred",
          provider: "claude",
          model: "claude-opus-5-5",
          promptVersion: "insights-v1",
          generatedAt: new Date().toISOString(),
          sourceSent: false,
          summary: "total now doubles its input, so every cart total changes.",
          summaryEvidence: ["E1"],
          behaviorChanges: [],
          testScenarios: [
            {
              id: "TC01",
              title: "Cart shows the doubled total",
              objective: "o",
              preconditions: [],
              steps: ["Open the cart"],
              expected: "Total is doubled",
              priority: "high",
              evidence: ["E1"],
            },
          ],
          checklist: [],
          commentDrafts: [],
          evidence: [
            {
              id: "E1",
              kind: "changed_symbol",
              filePath: "src/lib/price.ts",
              startLine: 1,
              endLine: 1,
              ref: "src/lib/price.ts#total",
            },
          ],
          claims: { total: 3, rejected: 1 },
          omitted: { budget: 0, secrets: 0 },
        },
      },
    }),
  );
  await page.reload();
  await expect(page.getByText("AI-inferred")).toBeVisible();
  await expect(page.getByText("Đã loại 1/3 nhận định")).toBeVisible();
  await page.getByText("Cart shows the doubled total").click();
  await page.getByRole("button", { name: "src/lib/price.ts:1" }).last().click();
  await expect(page.getByLabel("src/lib/price.ts, quanh dòng 1").last()).toContainText("return a * 2;");
  await expect(page.getByRole("link", { name: "CSV" })).toHaveAttribute("href", /test-plan\?format=csv/);
  await page.unroute("**/api/v1/analyses/*/insights");

  // A hotspot on the overview opens the diff of its file.
  await page.getByRole("link", { name: "Tổng quan", exact: true }).click();
  await page.getByRole("link", { name: "src/lib/price.ts:1" }).click();
  await expect(page.getByRole("heading", { name: "src/lib/price.ts" })).toBeVisible();

  // P4.6: the graph around the changed symbol.
  await page.getByRole("link", { name: "Đồ thị phụ thuộc" }).click();
  await expect(page.locator(".react-flow__node").filter({ hasText: "Cart" })).toBeVisible({ timeout: 60_000 });

  // Phase 7: a second run with nothing changed (main ← main), then compare the two from the project page.
  await page.getByRole("main").getByRole("link", { name: "shop", exact: true }).click();
  await page.getByRole("combobox", { name: "Nhánh thay đổi" }).click();
  await page.getByRole("option", { name: "main", exact: true }).click();
  await page.getByRole("button", { name: "Bắt đầu phân tích" }).click();
  await expect(page.getByText("Hoàn tất")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("main").getByRole("link", { name: "shop", exact: true }).click();
  const boxes = page.getByRole("checkbox", { name: /để so sánh/ });
  await expect(boxes).toHaveCount(2);
  await boxes.first().check();
  await boxes.last().check();
  await page.getByRole("link", { name: "So sánh 2 lần đã chọn" }).click();
  const affected = page.getByRole("region", { name: "Vùng ảnh hưởng" });
  await expect(affected).toContainText("Cart");
  await expect(affected.getByRole("heading", { name: /Không còn/ })).toHaveText("Không còn 2"); // Cart and the Checkout page
  await expect(page.getByRole("region", { name: "Route bị ảnh hưởng" })).toContainText("/checkout");
});
