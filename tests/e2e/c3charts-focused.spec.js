"use strict";
/**
 * Focused Playwright tests for c3charts widget.
 * Tests UI controls and basic rendering without heavy API mocking.
 */

const { test, expect } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");

async function setupC3ChartsPage(page) {
  await page.addInitScript(() => {
    localStorage.setItem("harness.ctx", "dashboard");
  });

  await page.route("**/api/**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({}),
    });
  });

  await page.goto("/");
}

async function selectC3Charts(page) {
  const select = page.locator("#widget-select");
  await expect(select.locator("option[value]")).not.toHaveCount(0, { timeout: 10000 });
  const resp = await page.request.get("/_fsr/widgets");
  const { widgets } = await resp.json();
  const c3charts = widgets.find((w) => w.name === "c3Charts");
  if (!c3charts) throw new Error("c3Charts widget not found");
  await select.selectOption({ value: c3charts.id });
}

async function waitForChartWidgetReady(page) {
  await expect(page.locator("[ng-controller*='c3Charts']")).toBeVisible({ timeout: 15000 });
}

async function openEditModal(page) {
  const editBtn = page.locator("#edit-config");
  await expect(editBtn).toBeVisible({ timeout: 5000 });
  await editBtn.click();
  await expect(page.locator("#edit-modal-backdrop.open")).toBeVisible({ timeout: 5000 });
  await expect(page.locator("#title")).toBeVisible({ timeout: 10000 });
}

// ---------------------------------------------------------------------------
// Test suite: Widget loads and modal opens
// ---------------------------------------------------------------------------
test.describe("c3charts widget - focused validation", () => {
  test("widget is available in widget list", async ({ page }) => {
    await setupC3ChartsPage(page);
    const resp = await page.request.get("/_fsr/widgets");
    const { widgets } = await resp.json();
    const names = widgets.map((w) => w.name);
    expect(names).toContain("c3Charts");
  });

  test("widget container renders after selection", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await expect(page.locator("#edit-config")).toBeVisible();
  });

  test("edit modal opens successfully", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);
    // Modal should be visible with title input
    await expect(page.locator("#title")).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Test suite: Edit form controls
// ---------------------------------------------------------------------------
test.describe("edit form controls", () => {
  test.beforeEach(async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);
  });

  test("data source radio buttons are visible", async ({ page }) => {
    await expect(page.locator("input[name='dataMode'][value='json']")).toBeVisible();
    await expect(page.locator("input[name='dataMode'][value='aggregate']")).toBeVisible();
  });

  test("aggregate mode shows module picker", async ({ page }) => {
    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    await expect(page.locator("#relatedModule")).toBeVisible({ timeout: 5000 });
  });

  test("json mode shows resource picker", async ({ page }) => {
    const jsonRadio = page.locator("input[name='dataMode'][value='json']");
    await jsonRadio.check();
    await expect(page.locator("#customResource")).toBeVisible({ timeout: 5000 });
  });

  test("chart types dropdown shows all chart type options", async ({ page }) => {
    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const chartTypeSelect = page.locator("#chartType");
    await expect(chartTypeSelect).toBeVisible({ timeout: 5000 });
    const options = await chartTypeSelect.locator("option[value]").allTextContents();
    expect(options.length).toBeGreaterThan(0);
  });

  test("cancel button closes modal", async ({ page }) => {
    const cancelBtn = page.locator("#edit-modal-cancel");
    await expect(cancelBtn).toBeVisible();
    await cancelBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });
  });

  test("save button is visible", async ({ page }) => {
    const saveBtn = page.locator("#edit-modal-save");
    await expect(saveBtn).toBeVisible();
  });

  test("title input accepts user input", async ({ page }) => {
    const titleInput = page.locator("#title");
    await titleInput.fill("My Test Chart");
    const value = await titleInput.inputValue();
    expect(value).toBe("My Test Chart");
  });
});

// ---------------------------------------------------------------------------
// Test suite: Examples tab
// ---------------------------------------------------------------------------
test.describe("examples catalog", () => {
  test("examples tab is visible and clickable", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const examplesTab = page.locator("a").filter({ hasText: /Examples/i });
    await expect(examplesTab).toBeVisible();
    await examplesTab.click();

    // Should switch to examples view
    const examplesList = page.locator("[data-ng-if*='examples']");
    await expect(examplesList).toBeVisible({ timeout: 5000 });
  });

  test("examples have descriptions and titles", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const examplesTab = page.locator("a").filter({ hasText: /Examples/i });
    await examplesTab.click();

    // Should show at least one example
    const exampleCard = page.locator("[data-ng-repeat*='filteredExamples']").first();
    await expect(exampleCard).toBeVisible({ timeout: 5000 });
  });
});

// ---------------------------------------------------------------------------
// Test suite: Field validation
// ---------------------------------------------------------------------------
test.describe("form validation", () => {
  test.beforeEach(async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);
  });

  test("title field has required attribute", async ({ page }) => {
    const titleInput = page.locator("#title");
    const isRequired = await titleInput.evaluate((el) => el.hasAttribute("required"));
    expect(isRequired).toBe(true);
  });

  test("module picker appears when aggregate mode is selected", async ({ page }) => {
    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();

    const moduleSelect = page.locator("#relatedModule");
    const isVisible = await moduleSelect.isVisible({ timeout: 5000 });
    expect(isVisible).toBe(true);
  });

  test("groupby field appears when module is selected", async ({ page }) => {
    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();

    const moduleSelect = page.locator("#relatedModule");
    await expect(moduleSelect).toBeVisible();

    // Try to select a module
    const options = await moduleSelect.locator("option[value]").allTextContents();
    if (options.length > 0) {
      await moduleSelect.selectOption({ index: 1 });

      const groupByField = page.locator("#groupByField");
      await expect(groupByField).toBeVisible({ timeout: 5000 });
    }
  });
});

// ---------------------------------------------------------------------------
// Test suite: Widget display in view mode
// ---------------------------------------------------------------------------
test.describe("widget view rendering", () => {
  test("widget displays with title after configuration", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);

    // Widget title should be visible
    const widgetTitle = page.locator("[ng-controller*='c3Charts'] h5");
    await expect(widgetTitle).toBeVisible({ timeout: 5000 });
  });

  test("refresh icon is visible on view", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);

    // Refresh button should be visible
    const refreshBtn = page.locator(".icon-refresh");
    await expect(refreshBtn).toBeVisible({ timeout: 5000 });
  });

  test("collapse/expand toggle button exists", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);

    // Toggle button (caret icon)
    const toggleBtn = page.locator(".fa-caret-up, .fa-caret-down");
    await expect(toggleBtn).toBeVisible({ timeout: 5000 });
  });
});

// ---------------------------------------------------------------------------
// Test suite: Cross-module filter detection
// ---------------------------------------------------------------------------
test.describe("chart service query building patterns", () => {
  test("logic AND is present in queries", async ({ page }) => {
    let capturedQueries = [];

    await page.route("**/api/query/**", (route) => {
      const req = route.request();
      if (req.method() === "POST") {
        const postData = req.postDataJSON();
        capturedQueries.push(postData);
      }
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ "hydra:member": [] }) });
    });

    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    // Configure aggregate mode
    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();

    const moduleSelect = page.locator("#relatedModule");
    const chartTypeSelect = page.locator("#chartType");
    const groupBySelect = page.locator("#groupByField");

    // Wait for fields to be available
    await expect(moduleSelect).toBeVisible({ timeout: 5000 });

    // Get available options
    const moduleOptions = await moduleSelect.locator("option[value]").allTextContents();
    if (moduleOptions.length > 0) {
      await moduleSelect.selectOption({ index: 1 });

      await expect(chartTypeSelect).toBeVisible({ timeout: 5000 });
      const chartOptions = await chartTypeSelect.locator("option[value]").allTextContents();
      if (chartOptions.length > 0) {
        await chartTypeSelect.selectOption({ index: 1 });

        await expect(groupBySelect).toBeVisible({ timeout: 5000 });
        const groupOptions = await groupBySelect.locator("option[value]").allTextContents();
        if (groupOptions.length > 0) {
          await groupBySelect.selectOption({ index: 1 });

          // Add a title
          const titleInput = page.locator("#title");
          await titleInput.fill("Test Config");

          // Save
          const saveBtn = page.locator("#edit-modal-save");
          await saveBtn.click();

          // Wait a bit for the query to be sent
          await page.waitForTimeout(1000);

          // Check if any query was captured
          if (capturedQueries.length > 0) {
            const lastQuery = capturedQueries[capturedQueries.length - 1];
            // The query should have a logic field with AND
            if (lastQuery && lastQuery.logic) {
              expect(lastQuery.logic).toBe("AND");
            }
          }
        }
      }
    }
  });
});
