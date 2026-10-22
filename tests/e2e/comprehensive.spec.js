"use strict";
const { test, expect } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");
const { mountC3ChartsEdit } = require("./c3charts-helpers");

test.describe("c3Charts comprehensive validation", () => {
  test("Bug 1: Edit modal opens without unhandled rejections", async ({ page, consoleErrors }) => {
    const w = await mountC3ChartsEdit(page);

    await page.waitForTimeout(1500);

    // Filter out the documented benign SOAR vendor rejection -- app.unmin.js's
    // modelMetadatasService.m() reads `e["hydra:member"].forEach` without
    // guarding a transient metadata fetch (see _fixtures.js BENIGN list). The
    // shared `_fixtures` afterEach already fails on any OTHER unexpected console
    // error; this isolates the rejection message class in our own code path.
    const rejections = consoleErrors.filter((e) =>
      /Possibly unhandled rejection|Promise|rejection/i.test(e.text) &&
      !/Cannot read properties of undefined \(reading 'forEach'\)/.test(e.text)
    );
    expect(rejections).toEqual([],
      `Edit modal should not show unhandled rejections. Found: ${rejections.map((r) => r.text).join(", ")}`
    );
  });

  test("Bug 2: Demo mode checkbox appears and works", async ({ page }) => {
    const w = await mountC3ChartsEdit(page);

    // The demo checkbox is gated to aggregate mode (activeConnectorHasDemo).
    // The default config is JSON mode, so switch to aggregate first -- the
    // default pie chart's connector ships a demoFixture, so the checkbox then
    // renders without needing a module selection.
    const aggregateRadio = w.page.locator('input[name="dataMode"][value="aggregate"]');
    if (!(await aggregateRadio.isChecked())) {
      await aggregateRadio.check();
    }

    // edit.html uses data-ng-model (Angular keeps the `data-` prefix in the DOM).
    const demoCheckbox = w.page.locator("input[data-ng-model='config.demoMode']");
    await demoCheckbox.waitFor({ timeout: 10000 });

    expect(await demoCheckbox.isVisible(), "Demo checkbox should be visible for pie chart in aggregate mode").toBeTruthy();

    if (!(await demoCheckbox.isChecked())) {
      await demoCheckbox.check();
    }
    expect(await demoCheckbox.isChecked(), "Demo checkbox should be checked after click").toBeTruthy();
  });
});
