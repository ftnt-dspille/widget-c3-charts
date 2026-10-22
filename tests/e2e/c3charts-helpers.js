"use strict";
/**
 * Shared e2e helpers for the c3charts widget, built on the harness's robust
 * `mountWidget` primitive (SOAR_TEST_KIT_DESIGN.md §4.2).
 *
 * Why this exists: the older c3charts specs hand-rolled mounting against the
 * harness home page with three foot-guns the harness helper already owns:
 *   1. `page.goto("http://localhost:4401")` -- the interactive dev server, not
 *      the per-worker e2e server (14401/14402) that `mountWidget` targets via
 *      the relative `baseURL` "/".
 *   2. `waitForLoadState("networkidle")` -- never settles because the harness
 *      holds an open SSE connection, so it burns the full 90s timeout.
 *   3. `selectOption` on the hidden `#widget-select` -- Playwright requires the
 *      element to be visible; the harness hides it behind a custom dropdown, so
 *      the select is "element is not visible". `mountWidget` drives it directly
 *      (set value + dispatch change) and waits on the real mount signal.
 *
 * This module also stubs the platform API the widget calls on mount so the
 * hermetic mock tier never leaks an un-snapshotted /api/3 path to the proxy.
 */

const { expect } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");
const { mountWidget } = require("../../../../fortisoar-widget-harness/tests/e2e/_widgetHarness");

/**
 * Stub the platform /api/3/ and /_fsr/stylesheets routes so a mounted widget
 * renders without contacting a live box (hermetic mock tier requirement).
 * `overrides` lets a spec replace specific paths (e.g. the model_metadatas
 * collection) with its own payload.
 */
async function stubPlatformApis(page, overrides = {}) {
  const routes = overrides;

  // NOTE: register the /api/3/** catch-all FIRST and the more specific paths
  // AFTER it -- Playwright routes match in reverse registration order
  // (last-registered wins), so the specific module/model_metadatas/picklists
  // stubs must come after the catch-all or they get shadowed and never fire.
  await page.route("**/api/3/**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(routes.api3 || {
        id: "test-record-123",
        name: "Test Record",
        "@id": "/api/3/alerts/test-record-123",
      }),
    });
  });
  await page.route("**/api/3/modules**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(routes.modules || { "@type": "PaginatedCollection", "hydra:member": MODULES }),
    });
  });
  await page.route("**/api/3/model_metadatas**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(routes.model_metadatas || MODEL_METADATA),
    });
  });
  await page.route("**/api/3/picklists**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(routes.picklists || { "hydra:member": [], "hydra:totalItems": 0 }),
    });
  });
  await page.route("**/_fsr/stylesheets", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ stylesheets: [] }),
    })
  );
}

/**
 * Mount the c3charts widget, optionally seeding a saved config and stubbing the
 * platform APIs. Returns the mountWidget handle (w.openEditModal(), w.page…).
 * Throws if the harness mounted a different widget (a known cross-test race
 * under parallel workers) so the caller fails fast instead of hanging.
 */
async function mountC3Charts(page, { config, apiOverrides } = {}) {
  await stubPlatformApis(page, apiOverrides);
  const w = await mountWidget(page, "c3Charts", config ? { config } : {});
  if (w.name !== "c3Charts") {
    throw new Error(
      `mountC3Charts: harness mounted "${w.name}" (${w.id}), expected c3Charts -- ` +
        "likely cross-test widget-select contamination under parallel workers"
    );
  }
  return w;
}

/**
 * Mount c3charts and open its edit modal. Convenience for the modal tests.
 */
async function mountC3ChartsEdit(page, opts = {}) {
  const w = await mountC3Charts(page, opts);
  await w.openEditModal();
  return w;
}

/**
 * Select c3charts in the harness widget dropdown and wait for the reload that
 * follows. `#widget-select` is display:none (a custom dropdown drives it), so
 * Playwright's `selectOption` fails "element is not visible" -- drive it
 * directly (set value + dispatch change), the same technique the harness's
 * own `mountWidget` uses. Returns nothing; callers wait for the widget root.
 */
async function selectC3Charts(page) {
  const { expect: exp } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");
  const select = page.locator("#widget-select");
  await exp(select.locator("option[value]")).not.toHaveCount(0, { timeout: 10000 });
  const resp = await page.request.get("/_fsr/widgets");
  const { widgets } = await resp.json();
  const c3charts = widgets.find((w) => w.name === "c3Charts");
  if (!c3charts) throw new Error("c3Charts widget not found");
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
 * Stub the /api/query/<module> aggregate endpoint so a mounted widget's query
 * resolves deterministically and the hermetic mock tier never leaks an
 * un-snapshotted /api/query path to the proxy.
 */
async function stubAggregateQuery(page, member = []) {
  return page.route("**/api/query/**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        "@context": "/api/3/#Application/ld+json_context",
        "@type": "PaginatedCollection",
        "hydra:member": member,
        "hydra:totalItems": member.length,
      }),
    });
  });
}

// The harness only mounts a widget that has a saved config under
// `harness:config:<id>`; without one it shows the "configure this widget"
// prompt and the widget never mounts. This minimal aggregate config lets the
// widget mount to its view. Tests that care about the saved payload override
// it in the modal and save.
const DEFAULT_CONFIG = {
  title: "Default Config",
  dataMode: "aggregate",
  relatedModule: "alerts",
  groupByField: "severity",
  chartType: "pie",
  customFilters: { logic: "AND", filters: [] },
};

// appModulesService.load() populates the module picker from GET /api/3/modules.
const MODULES = [
  { uuid: "alerts-uuid", type: "alerts", name: "Alerts", system: false },
  { uuid: "incidents-uuid", type: "incidents", name: "Incidents", system: false },
];

// Entity.loadFields() reads each module's `descriptions` object for the plural
// label (display_plural/plural); a module with no `descriptions` crashes
// loadFields. Provide the full platform metadata shape so the edit modal's
// module/field pickers render without erroring, and shape picklist fields'
// dataSource so picklist loading resolves.
const MODEL_METADATA = {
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
          "@type": "AttribModelMetadata", uuid: "severity-uuid", name: "severity", type: "picklists", formType: "picklist",
          descriptions: { singular: "Severity" }, displayName: "{{ severity }}",
          dataSource: { model: "picklists", query: { logic: "AND", filters: [{ field: "listName__name", operator: "eq", value: "Severity" }] } },
          readable: true, writeable: true,
        },
        {
          "@type": "AttribModelMetadata", uuid: "status-uuid", name: "status", type: "picklists", formType: "picklist",
          descriptions: { singular: "Status" }, displayName: "{{ status }}",
          dataSource: { model: "picklists", query: { logic: "AND", filters: [{ field: "listName__name", operator: "eq", value: "AlertStatus" }] } },
          readable: true, writeable: true,
        },
        {
          "@type": "AttribModelMetadata", uuid: "type-uuid", name: "type", type: "picklists", formType: "picklist",
          descriptions: { singular: "Type" }, displayName: "{{ type }}",
          dataSource: { model: "picklists", query: { logic: "AND", filters: [{ field: "listName__name", operator: "eq", value: "AlertType" }] } },
          readable: true, writeable: true,
        },
        {
          "@type": "AttribModelMetadata", uuid: "name-uuid", name: "name", type: "text", formType: "text",
          descriptions: { singular: "Name" }, displayName: "{{ name }}", readable: true, writeable: true,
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
          "@type": "AttribModelMetadata", uuid: "istatus-uuid", name: "status", type: "picklists", formType: "picklist",
          descriptions: { singular: "Status" }, displayName: "{{ status }}",
          dataSource: { model: "picklists", query: { logic: "AND", filters: [{ field: "listName__name", operator: "eq", value: "IncidentStatus" }] } },
          readable: true, writeable: true,
        },
      ],
    },
  ],
  "hydra:totalItems": 2,
};

function generateMockAggregationData(groupByField, examples = 3) {
  const dataMap = {
    severity: ["Critical", "High", "Medium", "Low"],
    status: ["Open", "Closed", "Pending"],
    type: ["Type A", "Type B", "Type C"],
  };
  const values = dataMap[groupByField] || ["Value 1", "Value 2", "Value 3"];
  return values.slice(0, examples).map((val, idx) => ({
    groupValue: val,
    count: 10 + idx * 7,
    color: `hsl(${idx * 120}, 70%, 50%)`,
    orderIndex: idx,
  }));
}

/**
 * Set up the c3charts page in the dev harness: seed a saved config so the
 * widget mounts to its view (the harness only mounts a widget that has one),
 * and stub the platform APIs the widget + edit modal call so the mock tier
 * stays hermetic and the module/field/picklist pickers populate. Mirror of the
 * proven setup in c3charts.spec.js. Register routes in this order -- the
 * more specific ones (modules/model_metadatas/picklists) must come AFTER the
 * /api/3/** catch-all so Playwright (last-registered wins) routes them right.
 */
async function setupC3ChartsPage(page, { context = "dashboard", config, mockData = {} } = {}) {
  const resp = await page.request.get("/_fsr/widgets");
  const { widgets } = await resp.json();
  const c3charts = widgets.find((w) => w.name === "c3Charts");
  const wId = c3charts ? c3charts.id : "c3Charts-1.3.9";

  await page.addInitScript(({ ctx, cfg, wId, mock }) => {
    localStorage.setItem("harness.ctx", ctx);
    if (cfg && wId) localStorage.setItem(`harness:config:${wId}`, JSON.stringify(cfg));
    window.__c3ChartsMockData = mock;
  }, { ctx: context, cfg: config || DEFAULT_CONFIG, wId, mock: mockData });

  await page.route("**/api/3/**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: "test-record-123", name: "Test Record", "@id": "/api/3/alerts/test-record-123" }),
    });
  });
  await page.route("**/api/3/modules**", (route) => {
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ "@type": "PaginatedCollection", "hydra:member": MODULES }) });
  });
  await page.route("**/api/3/model_metadatas**", (route) => {
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(MODEL_METADATA) });
  });
  await page.route("**/api/3/picklists**", (route) => {
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ "hydra:member": [], "hydra:totalItems": 0 }) });
  });
  await page.route("**/_fsr/stylesheets", (route) => {
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ stylesheets: [] }) });
  });
  await page.route("**/api/query/**", (route) => {
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ "hydra:member": generateMockAggregationData("severity") }),
    });
  });

  await page.goto("/");
}

module.exports = {
  mountWidget,
  mountC3Charts,
  mountC3ChartsEdit,
  selectC3Charts,
  stubPlatformApis,
  stubAggregateQuery,
  setupC3ChartsPage,
  DEFAULT_CONFIG,
  MODULES,
  MODEL_METADATA,
  expect,
};
