"use strict";
// The Labels toggles: the "(MODULE)" suffix on the title is template-driven,
// so it is covered here; legend / axis-title are chartService output and are
// covered by the unit suite. demoMode keeps the view off the SOAR query.

const { test, expect } = require(
  "../../../../fortisoar-widget-harness/tests/e2e/_fixtures"
);

async function loadC3Widget(page, savedConfig) {
  const resp = await page.request.get("/_fsr/widgets");
  const { widgets } = await resp.json();
  const c3 = widgets.find((w) => w.name === "c3Charts");
  expect(c3, "c3Charts widget not registered").toBeTruthy();
  await page.addInitScript(({ id, cfg }) => {
    localStorage.setItem("harness.widget", id);
    localStorage.setItem("harness:config:" + id, JSON.stringify(cfg));
  }, { id: c3.id, cfg: savedConfig });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[ng-controller*='c3Charts']", { state: "visible", timeout: 15000 });
}

const base = {
  title: "Steps by Status",
  dataMode: "aggregate",
  relatedModule: "alerts",
  chartType: "pie",
  groupByField: "severity",
  demoMode: true,
};

test("module name shows next to the title by default", async ({ page }) => {
  await loadC3Widget(page, base);
  await expect(page.getByTestId("c3-module-label")).toHaveText(/\(ALERTS\)/);
});

test("hideModuleLabel removes the module name from the title", async ({ page }) => {
  await loadC3Widget(page, Object.assign({}, base, { hideModuleLabel: true }));
  await expect(page.locator("h5", { hasText: "Steps by Status" })).toBeVisible();
  await expect(page.getByTestId("c3-module-label")).toHaveCount(0);
});

test("edit modal groups the four label toggles", async ({ page }) => {
  // The modal's module list (appModulesService) has no harness snapshot yet;
  // stub it so the hermetic tier never reaches for a box.
  await page.route("**/api/3/modules?**", (route) => route.fulfill({
    contentType: "application/ld+json",
    body: JSON.stringify({ "hydra:member": [{ type: "alerts", name: "Alerts" }] }),
  }));
  await loadC3Widget(page, base);
  await page.locator("#edit-config").click();
  await page.locator("#edit-modal-body").waitFor({ state: "visible", timeout: 10000 });
  for (const id of ["c3-hide-module-label", "c3-hide-legend", "c3-hide-axis-label", "c3-hide-chart-info"]) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
});
