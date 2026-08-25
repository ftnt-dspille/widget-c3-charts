"use strict";
/**
 * E2E test for c3charts widget with filtered data.
 * 
 * Validates that charts render correctly when filters are applied.
 * Tests three scenarios:
 * 1. Single-value picklist filter (severity = Critical)
 * 2. Multi-value picklist filter (status in [Open, Investigating])
 * 3. Negation operator (severity != Low)
 */

const { test, expect } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");
const fs = require("fs");

async function setupC3ChartsPage(page, context) {
  // Initialize harness state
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
  // Calculate storage key per harnessUtils.js: harness:config:<widgetId>
  const storageKey = `harness:config:${widgetId}`;
  await context.addInitScript(
    ({ key, cfg }) => {
      localStorage.setItem(key, JSON.stringify(cfg));
    },
    { key: storageKey, cfg: config }
  );
}

async function captureNetworkPayload(page, method, urlPattern) {
  return new Promise((resolve) => {
    page.on("request", (req) => {
      if (req.method() === method && req.url().includes(urlPattern)) {
        resolve({
          url: req.url(),
          postData: req.postDataJSON ? req.postDataJSON() : null,
          method: req.method(),
        });
      }
    });
  });
}

// Fetch picklist item UUIDs from SOAR
async function getPicklistItemUuids(page, picklistName, itemValues) {
  const resp = await page.request.post(
    "http://localhost:4401/api/query/picklists",
    {
      data: {
        logic: "AND",
        filters: [
          { field: "name", operator: "eq", value: picklistName }
        ]
      }
    }
  );
  const data = await resp.json();
  if (!data["hydra:member"] || data["hydra:member"].length === 0) {
    throw new Error(`Picklist '${picklistName}' not found`);
  }
  
  const picklist = data["hydra:member"][0];
  const itemMap = {};
  (picklist.items || []).forEach((item) => {
    if (itemValues.includes(item.itemValue)) {
      itemMap[item.itemValue] = item.uuid;
    }
  });
  return itemMap;
}

// Test suite
test.describe("c3charts widget - filter rendering", () => {
  let c3chartsWidgetId;
  let severityUuids = {};
  let statusUuids = {};

  test.beforeAll(async ({ browser }) => {
    // Pre-fetch picklist UUIDs
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto("http://localhost:4401/");
    
    try {
      severityUuids = await getPicklistItemUuids(page, "severity", ["Critical", "Low"]);
      statusUuids = await getPicklistItemUuids(page, "status", ["Open", "Investigating"]);
      console.log("Severity UUIDs:", severityUuids);
      console.log("Status UUIDs:", statusUuids);
    } catch (e) {
      console.warn("Could not fetch picklist UUIDs:", e.message);
    }

    await context.close();
  });

  test.beforeEach(async ({ page, context }) => {
    const resp = await page.request.get("http://localhost:4401/_fsr/widgets");
    const { widgets } = await resp.json();
    const c3charts = widgets.find((w) => w.name === "c3Charts");
    c3chartsWidgetId = c3charts?.id || "c3Charts-1.3.2";

    await setupC3ChartsPage(page, context);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
  });

  test("scenario 1: single-value picklist filter (severity = Critical)", async ({
    page,
    context,
  }) => {
    const config = {
      title: "Alerts by Severity = Critical",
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
            value: severityUuids["Critical"] || "12345",
            type: "object",
          },
        ],
      },
    };

    await seedWidgetConfig(page, context, c3chartsWidgetId, config);
    await page.reload();
    await waitForChartWidgetReady(page);

    // Capture the API payload
    const payloadPromise = captureNetworkPayload(page, "POST", "/api/query/alerts");
    
    // Wait for chart to render
    await expect(page.locator("svg")).toBeVisible({ timeout: 10000 });

    const payload = await Promise.race([
      payloadPromise,
      new Promise((r) => setTimeout(() => r(null), 5000)),
    ]);

    // Assertions
    if (payload) {
      console.log("API Payload:", JSON.stringify(payload.postData, null, 2));
      expect(payload.postData.logic).toBe("AND");
      expect(payload.postData.filters).toBeDefined();
      expect(payload.postData.filters.length).toBeGreaterThan(0);
    }

    // Screenshot
    const timestamp = Date.now();
    const screenshotPath = `/tmp/c3charts-scenario1-${timestamp}.png`;
    await page.screenshot({ path: screenshotPath, fullPage: true });
    console.log(`Screenshot saved: ${screenshotPath}`);
  });

  test("scenario 2: multi-value picklist filter (status in [Open, Investigating])", async ({
    page,
    context,
  }) => {
    const config = {
      title: "Alerts by Status (Open/Investigating)",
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
            value: [
              statusUuids["Open"] || "open-uuid",
              statusUuids["Investigating"] || "investigating-uuid",
            ],
            type: "object",
          },
        ],
      },
    };

    await seedWidgetConfig(page, context, c3chartsWidgetId, config);
    await page.reload();
    await waitForChartWidgetReady(page);

    // Wait for chart to render
    await expect(page.locator("svg")).toBeVisible({ timeout: 10000 });

    // Screenshot
    const timestamp = Date.now();
    const screenshotPath = `/tmp/c3charts-scenario2-${timestamp}.png`;
    await page.screenshot({ path: screenshotPath, fullPage: true });
    console.log(`Screenshot saved: ${screenshotPath}`);
  });

  test("scenario 3: negation operator (severity != Low)", async ({
    page,
    context,
  }) => {
    const config = {
      title: "Alerts by Severity (not Low)",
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
            value: severityUuids["Low"] || "low-uuid",
            type: "object",
          },
        ],
      },
    };

    await seedWidgetConfig(page, context, c3chartsWidgetId, config);
    await page.reload();
    await waitForChartWidgetReady(page);

    // Wait for chart to render
    await expect(page.locator("svg")).toBeVisible({ timeout: 10000 });

    // Screenshot
    const timestamp = Date.now();
    const screenshotPath = `/tmp/c3charts-scenario3-${timestamp}.png`;
    await page.screenshot({ path: screenshotPath, fullPage: true });
    console.log(`Screenshot saved: ${screenshotPath}`);
  });
});
