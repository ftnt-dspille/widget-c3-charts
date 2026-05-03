const { test, expect } = require("@playwright/test");

const BENIGN_PATTERNS = [
  /Refused to (load|connect|execute).*Content Security Policy/i,
  /importScripts/i,
];

test.describe("c3Charts comprehensive validation", () => {
  let page;
  let consoleErrors = [];

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (exc) => {
      consoleErrors.push(`Uncaught: ${exc.message}`);
    });
  });

  test("Bug 1: Edit modal opens without unhandled rejections", async () => {
    consoleErrors = [];
    await page.goto("http://localhost:4401");
    await page.waitForLoadState("networkidle");

    // Open edit modal
    await page.locator('button:has-text("c3Charts")').first().click();
    await page.waitForSelector("[role='dialog']", { timeout: 5000 });
    await page.waitForTimeout(2000);

    // Check for unexpected errors
    const unexpected = consoleErrors.filter(
      (e) => !BENIGN_PATTERNS.some((re) => re.test(e))
    );
    expect(unexpected).toEqual([],
      `Unexpected console errors:\n${unexpected.join('\n')}`
    );
  });

  test("Bug 2: Demo mode checkbox appears and works", async () => {
    consoleErrors = [];
    await page.goto("http://localhost:4401");
    await page.waitForLoadState("networkidle");

    // Open edit modal
    await page.locator('button:has-text("c3Charts")').first().click();
    await page.waitForSelector("[role='dialog']", { timeout: 5000 });

    // Select pie chart (aggregate mode)
    const chartSelect = await page.locator('select[name="chartType"]').first();
    await chartSelect.selectOption("pie");
    await page.waitForTimeout(1000);

    // Select module (alerts)
    const moduleSelect = await page.locator('select[name="relatedModule"]').first();
    await moduleSelect.selectOption("alerts");
    await page.waitForTimeout(1000);

    // Check for demo checkbox
    const demoCheckbox = await page
      .locator('input[type="checkbox"][data-ng-model="config.demoMode"]')
      .first();
    const isVisible = await demoCheckbox.isVisible().catch(() => false);

    if (!isVisible) {
      // Log scope state for debugging
      const scopeState = await page.evaluate(() => {
        const el = document.querySelector('[role="dialog"]');
        if (!el) return "No modal found";
        const scope = angular.element(el).scope();
        return {
          activeConnectorHasDemo: scope.activeConnectorHasDemo,
          chartType: scope.config.chartType,
          hasRegistry: !!window.c3chartsConnectors,
          registryList: window.c3chartsConnectors
            ? window.c3chartsConnectors.list().map((c) => c.id)
            : [],
        };
      }).catch((e) => `Error: ${e.message}`);
      console.log("Scope state:", JSON.stringify(scopeState, null, 2));
    }

    expect(isVisible).toBeTruthy(
      "Demo checkbox should be visible for pie chart"
    );

    // Enable demo mode
    await demoCheckbox.click();
    const isChecked = await demoCheckbox.isChecked();
    expect(isChecked).toBeTruthy("Demo checkbox should be checked after click");

    // Save widget
    const saveBtn = await page.locator('button:has-text("Save")').first();
    await saveBtn.click();
    await page.waitForTimeout(2000);

    // Verify chart renders (no "no data" error)
    const noDataMsg = await page
      .locator("text=No records matching")
      .first()
      .isVisible()
      .catch(() => false);

    expect(!noDataMsg).toBeTruthy(
      "When demo mode is on, chart should not show 'no data' message"
    );
  });
});
