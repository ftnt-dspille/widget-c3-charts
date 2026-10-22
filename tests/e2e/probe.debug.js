"use strict";
// One-shot probe of the c3charts edit modal -- opens the widget, opens the
// edit dialog, lets it settle, and asserts the harness captured zero
// meaningful errors. The full diagnostic dump (with $q creation-site
// stacks for any rejection) is written to test-results/ for forensic use.

const { test, expect } = require("@playwright/test");
const path = require("path");
const { probeWidget, meaningfulErrors } = require("../../../../fortisoar-widget-harness/tests/e2e/_probe");

test("probe: c3charts edit modal opens cleanly", async ({ page }, testInfo) => {
  const outDir = testInfo.outputDir;
  const report = await probeWidget(page, "c3Charts", async (p) => {
    await p.locator("#edit-config").click();
    await p.locator("#edit-modal-body").waitFor({ state: "visible", timeout: 10000 });
    await p.locator("#title").waitFor({ state: "visible", timeout: 10000 });
  }, {
    outFile: path.join(outDir, "probe-report.json"),
    screenshotPath: path.join(outDir, "probe-screenshot.png"),
  });

  const errs = meaningfulErrors(report);
  if (errs.length) {
    // Print to test stdout so failures are actionable without opening the file.
    console.log("\n[probe] meaningful errors:\n" + JSON.stringify(errs, null, 2));
  }
  expect(errs).toEqual([]);
});
