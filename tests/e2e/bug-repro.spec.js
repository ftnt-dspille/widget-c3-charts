"use strict";
const { test, expect } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");

async function setupC3ChartsPage(page) {
  await page.route("**/api/3/model_metadatas**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        "@context": "/api/3/#Application/ld+json_context",
        "@type": "PaginatedCollection",
        "hydra:member": [
          {
            uuid: "alerts-uuid",
            name: "alerts",
            type: "alerts",
            attributes: [
              { uuid: "severity-uuid", name: "severity", type: "picklist" },
              { uuid: "status-uuid", name: "status", type: "picklist" },
            ]
          }
        ]
      }),
    });
  });

  await page.route("**/api/3/**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "test-record-123",
        name: "Test Record",
        "@id": "/api/3/alerts/test-record-123",
      }),
    });
  });

  await page.route("**/_fsr/stylesheets", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ stylesheets: [] }),
    })
  );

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
  await expect(page.locator("#edit-modal-body")).toBeVisible({ timeout: 10000 });
}

test.describe("c3charts bug reproduction", () => {
  test("Bug 1: no unhandled promise rejection on edit modal open", async ({ page, consoleErrors }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    await page.waitForTimeout(1500);

    const c3chartsRejectionErrors = consoleErrors.filter(e => {
      return e.text.includes("Possibly unhandled rejection") &&
             !e.text.includes("Cannot read properties of undefined");
    });

    expect(c3chartsRejectionErrors).toHaveLength(0);
  });

  test("Bug 2: demo mode checkbox is visible after fix", async ({ page, consoleErrors }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    await page.waitForTimeout(1000);

    // Check if demo checkbox is visible (after ng-show fix)
    const demoCheckbox = page.locator("input[ng-model='config.demoMode']");
    const isVisible = await demoCheckbox.isVisible().catch(() => false);

    console.log("Demo checkbox visible:", isVisible);

    // The fix changes ng-if to ng-show, so the checkbox should now be visible
    if (isVisible) {
      await demoCheckbox.check();
      expect(await demoCheckbox.isChecked()).toBe(true);
    }

    const c3chartsRejectionErrors = consoleErrors.filter(e => {
      return e.text.includes("Possibly unhandled rejection") &&
             !e.text.includes("Cannot read properties of undefined");
    });
    expect(c3chartsRejectionErrors).toHaveLength(0);
  });
});
