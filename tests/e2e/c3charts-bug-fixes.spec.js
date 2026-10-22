"use strict";
const { test, expect } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");
const { mountC3ChartsEdit } = require("./c3charts-helpers");

test.describe("c3Charts bug fixes", () => {
  test("Bug 1: Edit modal opens without 'Possibly unhandled rejection' errors", async ({ page, consoleErrors }) => {
    const w = await mountC3ChartsEdit(page);

    // Wait for any async operations to settle.
    await page.waitForTimeout(2000);

    // Exclude the documented benign SOAR vendor rejection (app.unmin.js's
    // modelMetadatasService.m() reading `hydra:member.forEach` on a transient
    // metadata fetch -- see _fixtures.js BENIGN list); it is not a widget bug.
    const rejections = consoleErrors.filter((e) =>
      /Possibly unhandled rejection|Promise|rejection/i.test(e.text) &&
      !/Cannot read properties of undefined \(reading 'forEach'\)/.test(e.text)
    );
    expect(rejections).toEqual([],
      `Edit modal should not show unhandled rejections. Found: ${rejections.map((r) => r.text).join(", ")}`
    );
  });

  test("Bug 2: Demo mode checkbox appears, works, and stays visible across chart types", async ({ page }) => {
    // One mount (keeps the suite off the parallel worker's cross-test
    // widget-select race), then drive the edit modal through aggregate mode.
    const w = await mountC3ChartsEdit(page);

    // The demo checkbox is gated to aggregate mode (activeConnectorHasDemo);
    // the default config is JSON mode, so switch to aggregate first. The
    // default pie chart's connector ships a demoFixture, so the checkbox then
    // renders without needing a module selection (the harness mock module list
    // is intentionally empty).
    const aggregateRadio = w.page.locator('input[name="dataMode"][value="aggregate"]');
    if (!(await aggregateRadio.isChecked())) {
      await aggregateRadio.check();
    }

    // edit.html uses data-ng-model (Angular keeps the `data-` prefix in the DOM).
    const demoCheckbox = w.page.locator("input[data-ng-model='config.demoMode']");
    await demoCheckbox.waitFor({ timeout: 10000 });

    expect(await demoCheckbox.isVisible(), "Demo mode checkbox should be visible in aggregate mode").toBeTruthy();

    if (!(await demoCheckbox.isChecked())) {
      await demoCheckbox.check();
    }
    expect(await demoCheckbox.isChecked(), "Demo checkbox should be checked").toBeTruthy();

    // Chart-type changes keep the demo checkbox visible. Every connector in the
    // registry ships a demoFixture. Select by option LABEL (the registry's
    // connector names, e.g. "Pie") since the select binds `type.value as
    // type.label` -- matching the label avoids any value-binding drift.
    const chartTypeSelect = w.page.locator("#chartType");
    for (const chartType of ["Pie", "Donut", "Bar"]) {
      await chartTypeSelect.selectOption({ label: chartType });
      await demoCheckbox.waitFor({ timeout: 5000 });
      expect(await demoCheckbox.isVisible(), `Demo checkbox should be visible for ${chartType} chart type`).toBeTruthy();
    }
  });
});
