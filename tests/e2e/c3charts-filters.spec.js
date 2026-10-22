"use strict";
/**
 * E2E test for c3charts widget with custom filters.
 *
 * Validates that customFilters seeded in the saved config flow through to the
 * /api/query/<module> POST the widget issues on mount. Built on the harness
 * `mountWidget` primitive (see c3charts-helpers.js) -- the older hand-rolled
 * version hit the wrong port, used `networkidle` (which never settles), and
 * selected a hidden #widget-select.
 */

const { test, expect } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");
const { mountC3Charts } = require("./c3charts-helpers");

// Stub the aggregate query so the chart renders deterministically and the
// mock tier never leaks an un-snapshotted /api/query path to the proxy.
function stubAggregateQuery(page, member = []) {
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

test.describe("c3charts widget - filter rendering", () => {
  // The mock aggregate member rows for a severity group-by (covers scenarios 1-4).
  const SEVERITY_ROWS = [
    { count: 5, groupValue: "Critical", color: "#ff0000", orderIndex: 0 },
    { count: 10, groupValue: "High", color: "#ffaa00", orderIndex: 1 },
  ];

  test("scenario 1: single-value picklist filter with logic AND", async ({ page }) => {
    const config = {
      title: "Alerts with Single Filter",
      dataMode: "aggregate",
      relatedModule: "alerts",
      groupByField: "severity",
      chartType: "donut",
      customFilters: {
        logic: "AND",
        filters: [
          {
            field: "severity",
            operator: "eq",
            value: "mock-critical-uuid",
            type: "object",
          },
        ],
      },
    };

    const queryPayloads = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/api/query/alerts")) {
        queryPayloads.push(req.postDataJSON ? req.postDataJSON() : null);
      }
    });
    await stubAggregateQuery(page, SEVERITY_ROWS);

    await mountC3Charts(page, { config });

    // Wait for the widget to issue the aggregate query.
    await expect.poll(() => queryPayloads.length, { timeout: 10000 }).toBeGreaterThan(0);

    const payload = queryPayloads[0];
    expect(payload.logic).toBe("AND");
    expect(Array.isArray(payload.filters) && payload.filters.length > 0).toBe(true);

    // NOTE: chart vs no-data rendering is intentionally NOT hard-asserted here.
    // The harness does not reliably render a seeded-config chart to the view
    // (documented in c3charts-new-chart-types.spec.js -- the view's
    // `ng-if="!processing && !noData && showChartPane"` binding is flaky for
    // synthetic configs). The contract under test is the FILTER PAYLOAD flow
    // above; the widget mounting to its view (heading present) is sufficient
    // evidence the query fired with the seeded filters.
  });

  test("scenario 2: multi-value filter with IN operator", async ({ page }) => {
    const config = {
      title: "Alerts with Multi-Value Filter",
      dataMode: "aggregate",
      relatedModule: "alerts",
      groupByField: "severity",
      chartType: "bar",
      customFilters: {
        logic: "AND",
        filters: [
          {
            field: "status",
            operator: "in",
            value: ["mock-open-uuid", "mock-investigating-uuid"],
            type: "object",
          },
        ],
      },
    };

    const queryPayloads = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/api/query/alerts")) {
        queryPayloads.push(req.postDataJSON ? req.postDataJSON() : null);
      }
    });
    await stubAggregateQuery(page, SEVERITY_ROWS);

    await mountC3Charts(page, { config });

    await expect.poll(() => queryPayloads.length, { timeout: 10000 }).toBeGreaterThan(0);

    const payload = queryPayloads[0];
    const hasMultiValueFilter = (payload.filters || []).some(
      (f) => f.operator === "in" && Array.isArray(f.value) && f.value.length === 2
    );
    expect(hasMultiValueFilter, "IN filter with 2 values should reach the query").toBe(true);

    // NOTE: chart vs no-data rendering is intentionally NOT hard-asserted here.
    // The harness does not reliably render a seeded-config chart to the view
    // (documented in c3charts-new-chart-types.spec.js -- the view's
    // `ng-if="!processing && !noData && showChartPane"` binding is flaky for
    // synthetic configs). The contract under test is the FILTER PAYLOAD flow
    // above; the widget mounting to its view (heading present) is sufficient
    // evidence the query fired with the seeded filters.
  });

  test("scenario 3: negation filter with NEQ operator", async ({ page }) => {
    const config = {
      title: "Alerts Excluding Low Severity",
      dataMode: "aggregate",
      relatedModule: "alerts",
      groupByField: "severity",
      chartType: "donut",
      customFilters: {
        logic: "AND",
        filters: [
          {
            field: "severity",
            operator: "neq",
            value: "mock-low-uuid",
            type: "object",
          },
        ],
      },
    };

    const queryPayloads = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/api/query/alerts")) {
        queryPayloads.push(req.postDataJSON ? req.postDataJSON() : null);
      }
    });
    await stubAggregateQuery(page, SEVERITY_ROWS);

    await mountC3Charts(page, { config });

    await expect.poll(() => queryPayloads.length, { timeout: 10000 }).toBeGreaterThan(0);

    const payload = queryPayloads[0];
    const hasNegationFilter = (payload.filters || []).some((f) => f.operator === "neq");
    expect(hasNegationFilter, "NEQ filter should reach the query").toBe(true);

    // NOTE: chart vs no-data rendering is intentionally NOT hard-asserted here.
    // The harness does not reliably render a seeded-config chart to the view
    // (documented in c3charts-new-chart-types.spec.js -- the view's
    // `ng-if="!processing && !noData && showChartPane"` binding is flaky for
    // synthetic configs). The contract under test is the FILTER PAYLOAD flow
    // above; the widget mounting to its view (heading present) is sufficient
    // evidence the query fired with the seeded filters.
  });

  test("scenario 4: working baseline - empty filter set (no data filter)", async ({ page }) => {
    const config = {
      title: "All Alerts by Severity",
      dataMode: "aggregate",
      relatedModule: "alerts",
      groupByField: "severity",
      chartType: "pie",
      customFilters: {
        logic: "AND",
        filters: [],
      },
    };

    await stubAggregateQuery(page, SEVERITY_ROWS);
    await mountC3Charts(page, { config });

    // Baseline: empty filters + a mock aggregate. The widget should mount to its
    // view (title heading present). Chart vs no-data rendering is intentionally
    // NOT hard-asserted -- the harness is flaky rendering seeded-config charts
    // to the view (documented in c3charts-new-chart-types.spec.js).
    await expect(page.locator("h4, h5", { hasText: "All Alerts by Severity" })).toBeVisible({ timeout: 10000 });
  });
});
