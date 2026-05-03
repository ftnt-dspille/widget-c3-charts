const { test, expect } = require("@playwright/test");

// Benign console errors that don't indicate real bugs
const BENIGN_PATTERNS = [
  /Refused to (load|connect|execute).*Content Security Policy/i,
  /importScripts/i,
];

test.describe("c3Charts bug fixes", () => {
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

  test.afterEach(async () => {
    const unexpected = consoleErrors.filter(
      (e) => !BENIGN_PATTERNS.some((re) => re.test(e))
    );
    if (unexpected.length > 0) {
      console.error("Unexpected console errors:", unexpected);
    }
    consoleErrors = [];
  });

  test("Bug 1: Edit modal opens without 'Possibly unhandled rejection' errors", async () => {
    consoleErrors = [];
    await page.goto("http://localhost:4401");
    await page.waitForLoadState("networkidle");

    // Open the edit modal
    const c3Button = await page.locator('button:has-text("c3Charts")').first();
    await c3Button.click();
    await page.waitForSelector("[role='dialog']", { timeout: 5000 });

    // Wait for any async operations to settle
    await page.waitForTimeout(2000);

    // Filter out benign errors
    const unexpected = consoleErrors.filter(
      (e) => !BENIGN_PATTERNS.some((re) => re.test(e))
    );

    // Look specifically for unhandled rejection messages
    const rejections = unexpected.filter(
      (e) => /Possibly unhandled rejection|Promise|rejection/i.test(e)
    );

    expect(rejections).toEqual([],
      `Edit modal should not show unhandled rejections. Found: ${rejections.join(", ")}`
    );
  });

  test("Bug 2: Demo mode checkbox appears and is functional", async () => {
    consoleErrors = [];
    await page.goto("http://localhost:4401");
    await page.waitForLoadState("networkidle");

    // Open edit modal
    const c3Button = await page.locator('button:has-text("c3Charts")').first();
    await c3Button.click();
    await page.waitForSelector("[role='dialog']", { timeout: 5000 });
    await page.waitForTimeout(1000);

    // Verify we're in the Configure tab and in aggregate mode
    const aggregateRadio = await page
      .locator('input[type="radio"][value="aggregate"]')
      .first();
    if (aggregateRadio && !(await aggregateRadio.isChecked())) {
      await aggregateRadio.click();
      await page.waitForTimeout(500);
    }

    // Select a module
    const moduleSelect = await page
      .locator('select[name="relatedModule"]')
      .first();
    await moduleSelect.selectOption("alerts");
    await page.waitForTimeout(1000);

    // Look for the demo mode checkbox
    const demoCheckbox = await page
      .locator('input[type="checkbox"][data-ng-model="config.demoMode"]')
      .first();
    const isVisible = await demoCheckbox.isVisible();

    expect(isVisible).toBeTruthy(
      "Demo mode checkbox should be visible for pie chart (default) in aggregate mode"
    );

    // Enable demo mode
    if (!(await demoCheckbox.isChecked())) {
      await demoCheckbox.click();
    }
    const isChecked = await demoCheckbox.isChecked();
    expect(isChecked).toBeTruthy("Demo checkbox should be checked");

    // Save the widget
    const saveBtn = await page.locator('button:has-text("Save")').first();
    await saveBtn.click();
    await page.waitForTimeout(2000);

    // Verify the chart renders without an error (demo mode should work)
    // We look for either a rendered chart or the absence of an "error loading" message
    const errorMsg = await page
      .locator("text=Error loading chart data")
      .first()
      .isVisible()
      .catch(() => false);

    expect(!errorMsg).toBeTruthy(
      "When demo mode is enabled, chart should render demo data without error"
    );
  });

  test("Bug 2b: Chart-type changes trigger demo checkbox updates", async () => {
    consoleErrors = [];
    await page.goto("http://localhost:4401");
    await page.waitForLoadState("networkidle");

    const c3Button = await page.locator('button:has-text("c3Charts")').first();
    await c3Button.click();
    await page.waitForSelector("[role='dialog']", { timeout: 5000 });
    await page.waitForTimeout(1000);

    // Set up aggregate mode with a module
    const aggregateRadio = await page
      .locator('input[type="radio"][value="aggregate"]')
      .first();
    if (aggregateRadio && !(await aggregateRadio.isChecked())) {
      await aggregateRadio.click();
      await page.waitForTimeout(500);
    }

    const moduleSelect = await page
      .locator('select[name="relatedModule"]')
      .first();
    await moduleSelect.selectOption("alerts");
    await page.waitForTimeout(1000);

    // Switch to different chart types and verify demo checkbox remains visible
    const chartTypeSelect = await page
      .locator('select[name="chartType"]')
      .first();

    const chartTypes = ["pie", "donut", "bar"];
    for (const chartType of chartTypes) {
      await chartTypeSelect.selectOption(chartType);
      await page.waitForTimeout(500);

      const demoCheckbox = await page
        .locator('input[type="checkbox"][data-ng-model="config.demoMode"]')
        .first();
      const isVisible = await demoCheckbox.isVisible();

      expect(isVisible).toBeTruthy(
        `Demo checkbox should be visible for ${chartType} chart type`
      );
    }
  });
});
