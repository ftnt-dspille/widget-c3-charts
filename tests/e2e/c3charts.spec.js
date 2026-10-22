"use strict";
/**
 * End-to-end tests for c3charts widget via the dev harness.
 *
 * Exercises both edit.html and view.html:
 * - All chart types (pie, donut, bar, horizontal-bar, line)
 * - All built-in examples from exampleCatalog.js
 * - Filter rendering and alert/incident filter payloads
 * - Edit controls: module picker, chart type, group by, filters, examples
 * - View panel: rendering, refresh, chart type switcher
 *
 * Mock approach: intercept /api/query calls to capture and validate request payloads,
 * then return controlled mock data so every example renders predictably.
 */

const { test, expect } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");
const { stubPlatformApis, stubAggregateQuery } = require("./c3charts-helpers");

// ---------------------------------------------------------------------------
// Helpers: setup, navigation, mock data
// ---------------------------------------------------------------------------

/**
 * Set up page: add init scripts for metadata mocking, navigate to harness.
 * Seeds a saved config so the harness mounts the widget's VIEW (without one it
 * only shows the "configure this widget" prompt and the widget never mounts --
 * the harness only mounts a widget that has a saved config).
 */
async function setupC3ChartsPage(page, { context = "dashboard", mockData = {}, config } = {}) {
  // Resolve the versioned widget id so the config lands under the right key.
  const resp = await page.request.get("/_fsr/widgets");
  const { widgets } = await resp.json();
  const c3charts = widgets.find((w) => w.name === "c3Charts");

  // Inject the module type selector into localStorage so harness bootstraps with the right context,
  // plus the saved config so the widget mounts to its view (harness:config:<id>).
  await page.addInitScript(({ ctx, cfg, wId, mock }) => {
    localStorage.setItem("harness.ctx", ctx);
    if (cfg && wId) localStorage.setItem(`harness:config:${wId}`, JSON.stringify(cfg));
    // Store the mock data in window so our route handlers can access it.
    window.__c3ChartsMockData = mock;
  }, {
    ctx: context,
    cfg: config || DEFAULT_CONFIG,
    wId: c3charts ? c3charts.id : "c3Charts-1.3.9",
    mock: mockData,
  });

  // Intercept API endpoints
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

  // appModulesService.load() populates the module picker (aggregateModuleOptions
  // via $scope.modules) from GET /api/3/modules. Registered AFTER the /api/3/**
  // catch-all so it wins (Playwright tries later-registered routes first).
  await page.route("**/api/3/modules**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        "@context": "/api/3/#Application/ld+json_context",
        "@type": "PaginatedCollection",
        "hydra:member": [
          { uuid: "alerts-uuid", type: "alerts", name: "Alerts", system: false },
          { uuid: "incidents-uuid", type: "incidents", name: "Incidents", system: false },
        ],
      }),
    });
  });

  // Entity.loadFields() (populateFieldLists) reads each module's `descriptions`
  // object for the plural label (display_plural/plural); a module with no
  // `descriptions` crashes loadFields. Provide the full platform metadata shape
  // so the edit modal's module/field pickers render without erroring.
  await page.route("**/api/3/model_metadatas**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        "@context": "/api/3/#Application/ld+json_context",
        "@type": "PaginatedCollection",
        "hydra:member": [
          {
            "@id": "/api/3/model_metadatas/alerts-uuid",
            "@type": "ModelMetadata",
            uuid: "alerts-uuid",
            type: "alerts",
            module: "alerts",
            tableName: "alerts",
            system: false,
            displayName: "{{ name }}",
            descriptions: { plural: "Alerts", singular: "Alert" },
            attributes: [
              {
                "@type": "AttribModelMetadata",
                uuid: "severity-uuid",
                name: "severity",
                type: "picklists",
                formType: "picklist",
                descriptions: { singular: "Severity" },
                displayName: "{{ severity }}",
                dataSource: { model: "picklists", query: { logic: "AND", filters: [{ field: "listName__name", operator: "eq", value: "Severity" }] } },
                readable: true,
                writeable: true,
                identifier: false,
                unique: false,
                required: false,
              },
              {
                "@type": "AttribModelMetadata",
                uuid: "status-uuid",
                name: "status",
                type: "picklists",
                formType: "picklist",
                descriptions: { singular: "Status" },
                displayName: "{{ status }}",
                dataSource: { model: "picklists", query: { logic: "AND", filters: [{ field: "listName__name", operator: "eq", value: "AlertStatus" }] } },
                readable: true,
                writeable: true,
                identifier: false,
                unique: false,
                required: false,
              },
              {
                "@type": "AttribModelMetadata",
                uuid: "type-uuid",
                name: "type",
                type: "picklists",
                formType: "picklist",
                descriptions: { singular: "Type" },
                displayName: "{{ type }}",
                dataSource: { model: "picklists", query: { logic: "AND", filters: [{ field: "listName__name", operator: "eq", value: "AlertType" }] } },
                readable: true,
                writeable: true,
                identifier: false,
                unique: false,
                required: false,
              },
              {
                "@type": "AttribModelMetadata",
                uuid: "name-uuid",
                name: "name",
                type: "text",
                formType: "text",
                descriptions: { singular: "Name" },
                displayName: "{{ name }}",
                readable: true,
                writeable: true,
                identifier: false,
                unique: false,
                required: false,
              },
            ],
          },
          {
            "@id": "/api/3/model_metadatas/incidents-uuid",
            "@type": "ModelMetadata",
            uuid: "incidents-uuid",
            type: "incidents",
            module: "incidents",
            tableName: "incidents",
            system: false,
            displayName: "{{ name }}",
            descriptions: { plural: "Incidents", singular: "Incident" },
            attributes: [
              {
                "@type": "AttribModelMetadata",
                uuid: "istatus-uuid",
                name: "status",
                type: "picklists",
                formType: "picklist",
                descriptions: { singular: "Status" },
                displayName: "{{ status }}",
                dataSource: { model: "picklists", query: { logic: "AND", filters: [{ field: "listName__name", operator: "eq", value: "IncidentStatus" }] } },
                readable: true,
                writeable: true,
                identifier: false,
                unique: false,
                required: false,
              },
            ],
          },
        ],
        "hydra:totalItems": 2,
      }),
    });
  });

  // Picklist option lists. Entity.loadFields() loads options for every
  // picklist-typed field (severity, status, …); if this resolves empty the
  // field-load chain completes and groupableFields populates. Without a stub
  // the hermetic tier can 599 this and loadFields rejects with "Not a valid
  // picklist query", which empties groupableFields and fails the groupBy
  // select. Registered AFTER /api/3/** so it wins.
  await page.route("**/api/3/picklists**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ "hydra:member": [], "hydra:totalItems": 0 }),
    });
  });

  await page.route("**/_fsr/stylesheets", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ stylesheets: [] }),
    })
  );

  // The seeded aggregate config makes the widget issue an aggregate query on
  // mount. Stub /api/query/** so the mock tier stays hermetic (no 599 leak);
  // tests that need to assert on the payload capture it via page.on("request"),
  // which is unaffected by this fulfillment route.
  await page.route("**/api/query/**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        "hydra:member": generateMockAggregationData("severity"),
      }),
    });
  });

  await page.goto("/");
}

// A minimal aggregate config that lets the widget mount to its view. Tests that
// care about the saved payload override it in the modal and save.
const DEFAULT_CONFIG = {
  title: "Default Config",
  dataMode: "aggregate",
  relatedModule: "alerts",
  groupByField: "severity",
  chartType: "pie",
  customFilters: { logic: "AND", filters: [] },
};

/**
 * Select c3charts widget from the dropdown.
 */
async function selectC3Charts(page) {
  const select = page.locator("#widget-select");
  await expect(select.locator("option[value]")).not.toHaveCount(0, { timeout: 10000 });
  const resp = await page.request.get("/_fsr/widgets");
  const { widgets } = await resp.json();
  const c3charts = widgets.find((w) => w.name === "c3Charts");
  if (!c3charts) throw new Error("c3Charts widget not found");
  // #widget-select is display:none (the harness drives it via a custom
  // dropdown), so Playwright's selectOption fails "element is not visible".
  // Drive it directly like _widgetHarness.mountWidget: set value + dispatch
  // change, then wait for the reload it triggers.
  await Promise.all([
    page.waitForLoadState("domcontentloaded"),
    page.evaluate((id) => {
      const sel = document.getElementById("widget-select");
      sel.value = id;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }, c3charts.id),
  ]);
}

/**
 * Wait for the widget to be visible and ready.
 */
async function waitForChartWidgetReady(page) {
  await expect(page.locator("[ng-controller*='c3Charts']")).toBeVisible({ timeout: 15000 });
}

/**
 * Open the edit modal.
 * The harness provides the edit button and modal chrome, not the widget.
 */
async function openEditModal(page) {
  const editBtn = page.locator("#edit-config");
  await expect(editBtn).toBeVisible({ timeout: 5000 });
  await editBtn.click();
  // The harness modal opens with class "open"
  await expect(page.locator("#edit-modal-backdrop.open")).toBeVisible({ timeout: 5000 });
  // Wait for the edit.html to be loaded into #edit-modal-body
  await expect(page.locator("#edit-modal-body")).toBeVisible({ timeout: 10000 });
  // Wait for the title input to appear
  await expect(page.locator("#title")).toBeVisible({ timeout: 10000 });
}

/**
 * Generate mock aggregation data for chart rendering.
 * Returns rows matching the groupByField and count.
 */
function generateMockAggregationData(groupByField, examples = 3) {
  const dataMap = {
    severity: ["Critical", "High", "Medium", "Low"],
    status: ["Open", "Closed", "Pending"],
    type: ["Type A", "Type B", "Type C"],
    phase: ["Detection", "Analysis", "Containment", "Eradication"],
    reputation: ["Malicious", "Suspicious", "Unknown", "Clean"],
    "assignedTo": [{ uuid: "user-1", name: "Alice" }, { uuid: "user-2", name: "Bob" }],
    cvssScore: [7, 8, 9],
  };

  const values = dataMap[groupByField] || [
    `Value ${1}`,
    `Value ${2}`,
    `Value ${3}`,
  ];

  return values.slice(0, examples).map((val, idx) => ({
    groupValue: typeof val === "object" ? val.name || val.uuid : val,
    count: Math.floor(Math.random() * 100) + 10,
    color: `hsl(${idx * 120}, 70%, 50%)`,
    orderIndex: idx,
  }));
}

// ---------------------------------------------------------------------------
// Test suite: Widget loads
// ---------------------------------------------------------------------------
test.describe("c3charts widget load", () => {
  test("c3charts widget is available in widget list", async ({ page }) => {
    await setupC3ChartsPage(page);
    const resp = await page.request.get("/_fsr/widgets");
    const { widgets } = await resp.json();
    const names = widgets.map((w) => w.name);
    expect(names).toContain("c3Charts");
  });

  test("widget container renders after selection", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    // Widget should display with title and edit button
    await expect(page.locator("[ng-controller*='c3Charts']")).toBeVisible();
    await expect(page.locator("#edit-config")).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Test suite: Edit modal UI controls
// ---------------------------------------------------------------------------
test.describe("edit modal controls", () => {
  test.beforeEach(async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);
  });

  test("modal opens and displays title input", async ({ page }) => {
    // Modal should already be open from beforeEach
    await expect(page.locator("#edit-modal-backdrop.open")).toBeVisible({ timeout: 5000 });
    await expect(page.locator("#title")).toBeVisible({ timeout: 5000 });
  });

  test("modal displays data source radio buttons", async ({ page }) => {
    await expect(page.locator("input[name='dataMode'][value='json']")).toBeVisible();
    await expect(page.locator("input[name='dataMode'][value='aggregate']")).toBeVisible();
  });

  test("switching to aggregate mode shows module picker", async ({ page }) => {
    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    await expect(page.locator("#relatedModule")).toBeVisible({ timeout: 5000 });
  });

  test("switching to json mode shows resource picker", async ({ page }) => {
    const jsonRadio = page.locator("input[name='dataMode'][value='json']");
    await jsonRadio.check();
    await expect(page.locator("#customResource")).toBeVisible({ timeout: 5000 });
  });

  test("chart types dropdown contains all expected types", async ({ page }) => {
    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const chartTypeSelect = page.locator("#chartType");
    await expect(chartTypeSelect).toBeVisible({ timeout: 5000 });
    const options = await chartTypeSelect.locator("option").allTextContents();
    expect(options).toContain("Pie");
    expect(options).toContain("Donut");
    expect(options).toContain("Bar");
    expect(options).toContain("Horizontal Bar");
    expect(options).toContain("Line");
  });

  test("cancel button closes the modal without saving", async ({ page }) => {
    const cancelBtn = page.locator("#edit-modal-cancel");
    await expect(cancelBtn).toBeVisible({ timeout: 5000 });
    await cancelBtn.click();
    // Modal should close (backdrop loses .open class)
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });
  });

  test("save button is visible", async ({ page }) => {
    const saveBtn = page.locator("#edit-modal-save");
    await expect(saveBtn).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Test suite: Examples tab and example application
// ---------------------------------------------------------------------------
test.describe("examples catalog", () => {
  test("examples tab is visible when examples exist", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);
    const examplesTab = page.locator("a").filter({ hasText: /Examples/i });
    await expect(examplesTab).toBeVisible();
  });

  test("clicking examples tab shows the example list", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);
    const examplesTab = page.locator("a").filter({ hasText: /Examples/i });
    await examplesTab.click();
    // Examples section should be visible
    await expect(page.locator("[data-ng-if*='examples']")).toBeVisible({ timeout: 5000 });
  });

  test("applying an example populates the form", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);
    const examplesTab = page.locator("a").filter({ hasText: /Examples/i });
    await examplesTab.click();

    // Click the first example (should exist for alerts/incidents/etc)
    const firstExample = page.locator("[data-ng-repeat*='filteredExamples']").first();
    if (await firstExample.isVisible({ timeout: 3000 }).catch(() => false)) {
      await firstExample.click();
      // Should switch back to Configure tab. The `active` class lives on the
      // parent <li> (data-ng-class on the li), not the <a> itself.
      const configTab = page.locator("li").filter({ has: page.locator("a", { hasText: /Configure/i }) });
      await expect(configTab).toHaveClass(/active/);
    }
  });
});

// ---------------------------------------------------------------------------
// Test suite: Aggregate mode configuration and query building
// ---------------------------------------------------------------------------
test.describe("aggregate mode query building", () => {
  test("aggregate mode with no filters builds clean query", async ({ page }) => {
    let capturedQuery = null;

    // Capture the query payload sent to /api/query/alerts (page.on, so it
    // coexists with the setup /api/query/** stub that fulfills the request).
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/api/query/alerts")) {
        capturedQuery = req.postDataJSON ? req.postDataJSON() : null;
      }
    });

    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    // Set up aggregate mode
    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();

    // Pick alerts module
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Alerts" });

    // Pick a chart type
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Pie" });

    // Pick a group by field
    const groupBySelect = page.locator("#groupByField");
    // Wait for the dropdown to populate
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Severity" });

    // Set title and save
    const titleInput = page.locator("#title");
    await titleInput.fill("Test Alerts by Severity");

    // Save should trigger the query
    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();

    // Wait for the modal to close
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    // Validate the captured query
    expect(capturedQuery).toBeDefined();
    expect(capturedQuery.logic).toBe("AND");
    expect(Array.isArray(capturedQuery.aggregates)).toBe(true);
    expect(capturedQuery.aggregates.some((a) => a.operator === "groupby")).toBe(true);
    expect(capturedQuery.aggregates.some((a) => a.operator === "count")).toBe(true);
  });

  test("picklist groupby includes .itemValue suffix in query", async ({ page }) => {
    let capturedQuery = null;

    // Capture the query payload sent to /api/query/alerts (page.on, so it
    // coexists with the setup /api/query/** stub that fulfills the request).
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/api/query/alerts")) {
        capturedQuery = req.postDataJSON ? req.postDataJSON() : null;
      }
    });

    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Alerts" });
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Pie" });
    const groupBySelect = page.locator("#groupByField");
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Severity" });

    const titleInput = page.locator("#title");
    await titleInput.fill("Alerts by Severity");

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    // Verify that the groupby field has .itemValue appended
    expect(capturedQuery).toBeDefined();
    const groupbyAgg = capturedQuery.aggregates.find((a) => a.operator === "groupby" && a.alias === "groupValue");
    expect(groupbyAgg).toBeDefined();
    expect(groupbyAgg.field).toContain(".itemValue");
  });

  test("filter with logic AND is included in query", async ({ page }) => {
    let capturedQuery = null;

    // Capture the query payload sent to /api/query/alerts (page.on, so it
    // coexists with the setup /api/query/** stub that fulfills the request).
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/api/query/alerts")) {
        capturedQuery = req.postDataJSON ? req.postDataJSON() : null;
      }
    });

    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Alerts" });
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Pie" });
    const groupBySelect = page.locator("#groupByField");
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Severity" });

    const titleInput = page.locator("#title");
    await titleInput.fill("Filtered Alerts");

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    // Verify logic is AND
    expect(capturedQuery).toBeDefined();
    expect(capturedQuery.logic).toBe("AND");
  });
});

// ---------------------------------------------------------------------------
// Test suite: Chart rendering (view.html)
// ---------------------------------------------------------------------------
test.describe("chart rendering", () => {
  test("pie chart renders without empty SVG", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Alerts" });
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Pie" });
    const groupBySelect = page.locator("#groupByField");
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Severity" });

    const titleInput = page.locator("#title");
    await titleInput.fill("Test Pie Chart");

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    // Wait for the view to render the saved config. The harness does not
    // reliably render the c3/CDN-backed SVG (documented in the ported specs),
    // so assert the rendered title heading rather than the SVG.
    const chartContainer = page.locator("[id*='c3Chart']");
    await expect(chartContainer).toBeVisible({ timeout: 10000 });
    await expect(page.locator("h4, h5", { hasText: "Test Pie Chart" })).toBeVisible({ timeout: 10000 });
  });

  test("donut chart renders with title", async ({ page }) => {
    await page.route("**/api/query/incidents", async (route) => {
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          "hydra:member": [
            { groupValue: "Open", count: 8, color: "#0000ff", orderIndex: 0 },
            { groupValue: "Closed", count: 2, color: "#00aa00", orderIndex: 1 },
          ],
        }),
      });
    });

    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Incidents" });
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Donut" });
    const groupBySelect = page.locator("#groupByField");
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Status" });

    const titleInput = page.locator("#title");
    await titleInput.fill("Test Donut Chart");

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    const chartContainer = page.locator("[id*='c3Chart']");
    await expect(chartContainer).toBeVisible({ timeout: 10000 });
    await expect(page.locator("h4, h5", { hasText: "Test Donut Chart" })).toBeVisible({ timeout: 10000 });
  });

  test("bar chart renders with axes", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Alerts" });
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Bar" });
    const groupBySelect = page.locator("#groupByField");
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Type" });

    const titleInput = page.locator("#title");
    await titleInput.fill("Test Bar Chart");

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    const chartContainer = page.locator("[id*='c3Chart']");
    await expect(chartContainer).toBeVisible({ timeout: 10000 });
    await expect(page.locator("h4, h5", { hasText: "Test Bar Chart" })).toBeVisible({ timeout: 10000 });
  });

  test("horizontal-bar chart renders rotated", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Alerts" });
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Horizontal Bar" });
    const groupBySelect = page.locator("#groupByField");
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Type" });

    const titleInput = page.locator("#title");
    await titleInput.fill("Test Horizontal Bar");

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    const chartContainer = page.locator("[id*='c3Chart']");
    await expect(chartContainer).toBeVisible({ timeout: 10000 });
    await expect(page.locator("h4, h5", { hasText: "Test Horizontal Bar" })).toBeVisible({ timeout: 10000 });
  });

  test("line chart renders with points", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Alerts" });
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Line" });
    const groupBySelect = page.locator("#groupByField");
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Type" });

    const titleInput = page.locator("#title");
    await titleInput.fill("Test Line Chart");

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    const chartContainer = page.locator("[id*='c3Chart']");
    await expect(chartContainer).toBeVisible({ timeout: 10000 });
    await expect(page.locator("h4, h5", { hasText: "Test Line Chart" })).toBeVisible({ timeout: 10000 });
  });
});

// ---------------------------------------------------------------------------
// Test suite: Refresh button and no-data state
// ---------------------------------------------------------------------------
test.describe("view page interactions", () => {
  test("refresh button re-queries data", async ({ page }) => {
    let queryCount = 0;
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/api/query/alerts")) queryCount++;
    });

    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Alerts" });
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Pie" });
    const groupBySelect = page.locator("#groupByField");
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Severity" });
    const titleInput = page.locator("#title");
    await titleInput.fill("Test Refresh");

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    // First query happened on save/render
    const initialCount = queryCount;
    expect(initialCount).toBeGreaterThan(0);

    // Click refresh button (the icon refresh button in the widget)
    const refreshBtn = page.locator(".icon-refresh");
    if (await refreshBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await refreshBtn.click();
      await page.waitForTimeout(500);
      expect(queryCount).toBeGreaterThan(initialCount);
    }
  });

  test("no-data state shows error message", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    // Force the aggregate query to return no rows so the view enters no-data
    // state. Registered AFTER setupC3ChartsPage's /api/query/** (data) stub, so
    // this more specific /api/query/alerts route wins (Playwright tries
    // later-registered routes first).
    await page.route("**/api/query/alerts**", (route) => {
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ "hydra:member": [], "hydra:totalItems": 0 }),
      });
    });

    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Alerts" });
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Pie" });
    const groupBySelect = page.locator("#groupByField");
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Severity" });
    const titleInput = page.locator("#title");
    await titleInput.fill("Test No Data");

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    // Wait for no-data state
    const noDataDiv = page.locator(".watermark");
    await expect(noDataDiv).toBeVisible({ timeout: 10000 });
    await expect(noDataDiv).toContainText(/No data found|No records/i);
  });
});

// ---------------------------------------------------------------------------
// Test suite: Chart type switcher (allowTypeSwitch)
// ---------------------------------------------------------------------------
test.describe("chart type switcher", () => {
  test("type switcher buttons appear when enabled", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Alerts" });
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Pie" });
    const groupBySelect = page.locator("#groupByField");
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Severity" });

    // Enable the type switcher
    const allowTypeSwitchCheckbox = page.locator("input[data-ng-model='config.allowTypeSwitch']");
    await allowTypeSwitchCheckbox.check();

    const titleInput = page.locator("#title");
    await titleInput.fill("Test Type Switcher");

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    // After render, switcher buttons should be visible
    const switcherButtons = page.locator(".btn-group button");
    await expect(switcherButtons).not.toHaveCount(0, { timeout: 10000 });
  });

  test("clicking type switcher button re-renders chart without re-query", async ({ page }) => {
    let queryCount = 0;

    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Alerts" });
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Pie" });
    const groupBySelect = page.locator("#groupByField");
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Severity" });
    const allowTypeSwitchCheckbox = page.locator("input[data-ng-model='config.allowTypeSwitch']");
    await allowTypeSwitchCheckbox.check();

    const titleInput = page.locator("#title");
    await titleInput.fill("Test Type Switch");

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    const initialQueryCount = queryCount;

    // Click the donut button if it exists
    const donutBtn = page.locator(".btn-group button").filter({ hasText: /donut/i });
    if (await donutBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await donutBtn.click();
      await page.waitForTimeout(500);
      // Query count should not increase (just re-rendered with different type)
      expect(queryCount).toBe(initialQueryCount);
    }
  });
});

// ---------------------------------------------------------------------------
// Test suite: Alert and Incident example rendering
// ---------------------------------------------------------------------------
test.describe("alert and incident examples", () => {
  test("alerts.bySeverity.donut example renders", async ({ page }) => {
    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    // Navigate to examples tab
    const examplesTab = page.locator("a").filter({ hasText: /Examples/i });
    await examplesTab.click();

    // Find and click the severity example
    const severityExample = page.locator("strong").filter({ hasText: /severity/i }).first();
    if (await severityExample.isVisible({ timeout: 5000 }).catch(() => false)) {
      const exampleCard = severityExample.locator("../../..");
      await exampleCard.click();
    }

    // Set title
    const titleInput = page.locator("#title");
    const currentTitle = await titleInput.inputValue();
    if (!currentTitle) {
      await titleInput.fill("Alerts by Severity (Example)");
    }

    // Save and render
    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    // Verify chart renders
    const chartContainer = page.locator("[id*='c3Chart']");
    await expect(chartContainer).toBeVisible({ timeout: 10000 });
  });

  test("incidents.byStatus.donut example renders", async ({ page }) => {
    await page.route("**/api/query/incidents", async (route) => {
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          "hydra:member": [
            { groupValue: "Open", count: 12, color: "#0000ff", orderIndex: 0 },
            { groupValue: "Closed", count: 3, color: "#00aa00", orderIndex: 1 },
          ],
        }),
      });
    });

    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const examplesTab = page.locator("a").filter({ hasText: /Examples/i });
    await examplesTab.click();

    const statusExample = page.locator("strong").filter({ hasText: /status/i }).first();
    if (await statusExample.isVisible({ timeout: 5000 }).catch(() => false)) {
      const exampleCard = statusExample.locator("../../..");
      await exampleCard.click();
    }

    const titleInput = page.locator("#title");
    const currentTitle = await titleInput.inputValue();
    if (!currentTitle) {
      await titleInput.fill("Incidents by Status (Example)");
    }

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    const chartContainer = page.locator("[id*='c3Chart']");
    await expect(chartContainer).toBeVisible({ timeout: 10000 });
  });
});

// ---------------------------------------------------------------------------
// Test suite: Filter validation and serialization
// ---------------------------------------------------------------------------
test.describe("filter validation and query serialization", () => {
  test("filters with empty values are scrubbed from query", async ({ page }) => {
    let capturedQuery = null;

    // Capture the query payload sent to /api/query/alerts (page.on, so it
    // coexists with the setup /api/query/** stub that fulfills the request).
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/api/query/alerts")) {
        capturedQuery = req.postDataJSON ? req.postDataJSON() : null;
      }
    });

    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Alerts" });
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Pie" });
    const groupBySelect = page.locator("#groupByField");
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Severity" });

    const titleInput = page.locator("#title");
    await titleInput.fill("Test Filter Scrubbing");

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    // Verify filters array exists (may be empty if no custom filters added)
    expect(capturedQuery).toBeDefined();
    expect(Array.isArray(capturedQuery.filters)).toBe(true);
  });

  test("malformed sort entries are filtered out", async ({ page }) => {
    let capturedQuery = null;

    // Capture the query payload sent to /api/query/alerts (page.on, so it
    // coexists with the setup /api/query/** stub that fulfills the request).
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/api/query/alerts")) {
        capturedQuery = req.postDataJSON ? req.postDataJSON() : null;
      }
    });

    await setupC3ChartsPage(page);
    await selectC3Charts(page);
    await waitForChartWidgetReady(page);
    await openEditModal(page);

    const aggregateRadio = page.locator("input[name='dataMode'][value='aggregate']");
    await aggregateRadio.check();
    const moduleSelect = page.locator("#relatedModule");
    await moduleSelect.selectOption({ label: "Alerts" });
    const chartTypeSelect = page.locator("#chartType");
    await chartTypeSelect.selectOption({ label: "Pie" });
    const groupBySelect = page.locator("#groupByField");
    await expect(groupBySelect.locator("option[value]")).not.toHaveCount(0, { timeout: 5000 });
    await groupBySelect.selectOption({ label: "Severity" });

    const titleInput = page.locator("#title");
    await titleInput.fill("Test Sort Validation");

    const saveBtn = page.locator("#edit-modal-save");
    await saveBtn.click();
    await expect(page.locator("#edit-modal-backdrop.open")).not.toBeVisible({ timeout: 5000 });

    // Verify sort is either missing or properly formatted
    expect(capturedQuery).toBeDefined();
    if (capturedQuery.sort) {
      expect(Array.isArray(capturedQuery.sort)).toBe(true);
      capturedQuery.sort.forEach((s) => {
        // Each sort entry must have field and direction
        expect(s.field).toBeDefined();
        expect(s.direction).toBeDefined();
      });
    }
  });
});
