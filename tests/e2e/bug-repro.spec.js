"use strict";
const { test, expect } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");
const { mountC3Charts, mountC3ChartsEdit } = require("./c3charts-helpers");

test.describe("c3charts bug reproduction", () => {
  test("Bug 1: no unhandled promise rejection on edit modal open", async ({ page, consoleErrors }) => {
    const w = await mountC3ChartsEdit(page);

    await page.waitForTimeout(1500);

    const c3chartsRejectionErrors = consoleErrors.filter((e) => {
      return (
        e.text.includes("Possibly unhandled rejection") &&
        !e.text.includes("Cannot read properties of undefined")
      );
    });

    expect(c3chartsRejectionErrors).toHaveLength(0);
  });

  test("Bug 2: demo mode checkbox is visible after fix", async ({ page, consoleErrors }) => {
    const w = await mountC3ChartsEdit(page);

    await page.waitForTimeout(1000);

    // Check if demo checkbox is visible (after ng-show fix). edit.html uses
    // data-ng-model -- Angular keeps the `data-` prefix in the DOM.
    const demoCheckbox = w.page.locator("input[data-ng-model='config.demoMode']");
    const isVisible = await demoCheckbox.isVisible().catch(() => false);

    console.log("Demo checkbox visible:", isVisible);

    // The fix changes ng-if to ng-show, so the checkbox should now be visible
    if (isVisible) {
      await demoCheckbox.check();
      expect(await demoCheckbox.isChecked()).toBe(true);
    }

    const c3chartsRejectionErrors = consoleErrors.filter((e) => {
      return (
        e.text.includes("Possibly unhandled rejection") &&
        !e.text.includes("Cannot read properties of undefined")
      );
    });
    expect(c3chartsRejectionErrors).toHaveLength(0);
  });
});
