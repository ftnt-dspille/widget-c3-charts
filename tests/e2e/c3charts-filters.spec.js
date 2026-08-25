"use strict";
/**
 * E2E test for c3charts widget with custom filters.
 * 
 * Validates that charts render correctly when customFilters are seeded in config.
 * Tests the filter application path without requiring specific picklist UUID values.
 */

const { test, expect } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");

async function setupC3ChartsPage(page, context) {
  await context.addInitScript(() => {
    localStorage.setItem("harness.ctx", "dashboard");
    localStorage.setItem("harness.module", "alerts");
  });
  await page.goto("http://localhost:4401/");
}

async function selectC3Charts(page) {
  const select = page.locator("#widget-select");
  await expect(select.locator("option[value]")).not.toHaveCount(0, { timeout: 10000 });
  const resp = await page.request.get("http://localhost:4401/_fsr/widgets");
  const { widgets } = await resp.json();
  const c3charts = widgets.find((w) => w.name === "c3Charts");
  if (!c3charts) throw new Error("c3Charts widget not found");
  await select.selectOption({ value: c3charts.id });
}

async function waitForChartWidgetReady(page) {
  await expect(page.locator("[ng-controller*='c3Charts']")).toBeVisible({ timeout: 15000 });
}

async function seedWidgetConfig(page, context, widgetId, config) {
  const storageKey = `harness:config:${widgetId}`;
  await context.addInitScript(
    ({ key, cfg }) => {
      localStorage.setItem(key, JSON.stringify(cfg));
    },
    { key: storageKey, cfg: config }
  );
}

test.describe("c3charts widget - filter rendering", () => {
  let c3chartsWidgetId;
  let requestPayloads = [];

  test.beforeEach(async ({ page, context }) => {
    // Capture all API query requests
    requestPayloads = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/api/query/alerts")) {
        const postData = req.postDataJSON ? req.postDataJSON() : null;
        requestPayloads.push({
          url: req.url(),
          postData,
          timestamp: new Date().toISOString(),
        });
      }
    });

    const resp = await page.request.get("http://localhost:4401/_fsr/widgets");
    const { widgets } = await resp.json();
    const c3charts = widgets.find((w) => w.name === "c3Charts");
    c3chartsWidgetId = c3charts?.id || "c3Charts-1.3.3";

    await setupC3ChartsPage(page, context);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
  });

  test("scenario 1: single-value picklist filter with logic AND", async ({
    page,
    context,
  }) => {
    const config = {
      title: "Alerts with Single Filter",
      dataMode: "aggregate",
      relatedModule: "alerts",
      groupByField: "severity",
      chartType: "donut",
      customFilters: {
        logic: "AND",
        filters: [
          {
            field: "severity",
            operator: "eq",
            value: "mock-critical-uuid",
            type: "object",
          },
        ],
      },
    };

    await seedWidgetConfig(page, context, c3chartsWidgetId, config);
    await page.reload();
    await waitForChartWidgetReady(page);

    // Allow time for API to be called
    await page.waitForTimeout(2000);

    // Check if API was called with correct payload structure
    console.log("Captured requests:", JSON.stringify(requestPayloads, null, 2));
    
    // Verify logic:"AND" is present in at least one request
    const hasAndLogic = requestPayloads.some(
      (r) => r.postData && r.postData.logic === "AND"
    );
    
    // Verify filters array is not empty
    const hasFilters = requestPayloads.some(
      (r) => r.postData && Array.isArray(r.postData.filters) && r.postData.filters.length > 0
    );

    // Either chart renders OR "no data" message appears (both are valid)
    const chartVisible = await page.locator("svg").isVisible().catch(() => false);
    const noDataVisible = await page
      .locator("text=/No data|No records/i")
      .isVisible()
      .catch(() => false);

    expect(hasAndLogic).toBe(true);
    expect(hasFilters).toBe(true);
    expect(chartVisible || noDataVisible).toBe(true);

    // Screenshot
    const timestamp = Date.now();
    const screenshotPath = `/tmp/c3charts-scenario1-${timestamp}.png`;
    await page.screenshot({ path: screenshotPath, fullPage: true });
    console.log(`Screenshot saved: ${screenshotPath}`);
  });

  test("scenario 2: multi-value filter with IN operator", async ({
    page,
    context,
  }) => {
    const config = {
      title: "Alerts with Multi-Value Filter",
      dataMode: "aggregate",
      relatedModule: "alerts",
      groupByField: "severity",
      chartType: "bar",
      customFilters: {
        logic: "AND",
        filters: [
          {
            field: "status",
            operator: "in",
            value: ["mock-open-uuid", "mock-investigating-uuid"],
            type: "object",
          },
        ],
      },
    };

    await seedWidgetConfig(page, context, c3chartsWidgetId, config);
    await page.reload();
    await waitForChartWidgetReady(page);

    await page.waitForTimeout(2000);

    // Verify filter was passed to API
    const hasMultiValueFilter = requestPayloads.some((r) => {
      if (!r.postData || !r.postData.filters) return false;
      return r.postData.filters.some(
        (f) => f.operator === "in" && Array.isArray(f.value) && f.value.length === 2
      );
    });

    const chartVisible = await page.locator("svg").isVisible().catch(() => false);
    const noDataVisible = await page
      .locator("text=/No data|No records/i")
      .isVisible()
      .catch(() => false);

    expect(hasMultiValueFilter).toBe(true);
    expect(chartVisible || noDataVisible).toBe(true);

    const timestamp = Date.now();
    const screenshotPath = `/tmp/c3charts-scenario2-${timestamp}.png`;
    await page.screenshot({ path: screenshotPath, fullPage: true });
    console.log(`Screenshot saved: ${screenshotPath}`);
  });

  test("scenario 3: negation filter with NEQ operator", async ({
    page,
    context,
  }) => {
    const config = {
      title: "Alerts Excluding Low Severity",
      dataMode: "aggregate",
      relatedModule: "alerts",
      groupByField: "severity",
      chartType: "donut",
      customFilters: {
        logic: "AND",
        filters: [
          {
            field: "severity",
            operator: "neq",
            value: "mock-low-uuid",
            type: "object",
          },
        ],
      },
    };

    await seedWidgetConfig(page, context, c3chartsWidgetId, config);
    await page.reload();
    await waitForChartWidgetReady(page);

    await page.waitForTimeout(2000);

    // Verify negation filter was passed
    const hasNegationFilter = requestPayloads.some((r) => {
      if (!r.postData || !r.postData.filters) return false;
      return r.postData.filters.some((f) => f.operator === "neq");
    });

    const chartVisible = await page.locator("svg").isVisible().catch(() => false);
    const noDataVisible = await page
      .locator("text=/No data|No records/i")
      .isVisible()
      .catch(() => false);

    expect(hasNegationFilter).toBe(true);
    expect(chartVisible || noDataVisible).toBe(true);

    const timestamp = Date.now();
    const screenshotPath = `/tmp/c3charts-scenario3-${timestamp}.png`;
    await page.screenshot({ path: screenshotPath, fullPage: true });
    console.log(`Screenshot saved: ${screenshotPath}`);
  });

  test("scenario 4: working baseline - empty filter set (no data filter)", async ({
    page,
    context,
  }) => {
    // This baseline uses no custom filters to demonstrate chart rendering works
    const config = {
      title: "All Alerts by Severity",
      dataMode: "aggregate",
      relatedModule: "alerts",
      groupByField: "severity",
      chartType: "pie",
      customFilters: {
        logic: "AND",
        filters: [],
      },
    };

    await seedWidgetConfig(page, context, c3chartsWidgetId, config);
    await page.reload();
    await waitForChartWidgetReady(page);

    await page.waitForTimeout(2000);

    // This should render a chart since we're not filtering
    const chartVisible = await page.locator("svg").isVisible().catch(() => false);
    
    // Allow for either chart or "no data" message
    const noDataVisible = await page
      .locator("text=/No data|No records/i")
      .isVisible()
      .catch(() => false);

    expect(chartVisible || noDataVisible).toBe(true);

    const timestamp = Date.now();
    const screenshotPath = `/tmp/c3charts-scenario4-baseline-${timestamp}.png`;
    await page.screenshot({ path: screenshotPath, fullPage: true });
    console.log(`Screenshot saved: ${screenshotPath}`);
  });
});
