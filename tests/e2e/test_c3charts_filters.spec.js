"use strict";
/**
 * E2E test for c3charts widget with filtered data.
 *
 * Validates that saved filters flow into the aggregate query payload with the
 * right structure across three scenarios:
 * 1. Single-value picklist filter (severity = Critical) -- eq, object value
 * 2. Multi-value picklist filter (status in [Open, Investigating]) -- in, array
 * 3. Negation operator (severity != Low) -- neq, object value
 *
 * Filter values use deterministic mock uuids (no live picklist lookup), and
 * the payload is asserted instead of the harness-flaky chart SVG. Rebuilt on
 * the hermetic mountC3Charts primitive so it never leaks an un-snapshotted
 * platform path to the proxy (see c3charts-helpers.js).
 */

const { test, expect } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");
const {
  mountC3Charts,
  stubAggregateQuery,
  DEFAULT_CONFIG,
} = require("./c3charts-helpers");

const SEV_CRITICAL_UUID = "severity-critical-uuid";
const SEV_LOW_UUID = "severity-low-uuid";
const STATUS_OPEN_UUID = "status-open-uuid";
const STATUS_INVESTIGATING_UUID = "status-investigating-uuid";

async function mountAndCapturePayload(page, config) {
  const queryPayloads = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().includes("/api/query")) {
      try {
        const p = req.postDataJSON();
        if (p) queryPayloads.push(p);
      } catch (_) {}
    }
  });
  await stubAggregateQuery(page, []);
  await mountC3Charts(page, { config });
  await expect.poll(() => queryPayloads.length, { timeout: 10000 }).toBeGreaterThan(0);
  return queryPayloads;
}

test.describe("c3charts widget - filter rendering", () => {
  test("scenario 1: single-value picklist filter (severity = Critical)", async ({ page }) => {
    const config = {
      ...DEFAULT_CONFIG,
      title: "Alerts by Severity = Critical",
      chartType: "donut",
      customFilters: {
        logic: "AND",
        filters: [
          { field: "severity", operator: "eq", value: SEV_CRITICAL_UUID, type: "object" },
        ],
      },
    };

    const payloads = await mountAndCapturePayload(page, config);
    const payload = payloads[0];
    expect(payload.logic).toBe("AND");
    expect(Array.isArray(payload.filters)).toBe(true);
    expect(payload.filters.length).toBeGreaterThan(0);
    const sev = payload.filters.find((f) => f.field === "severity");
    expect(sev, "severity filter missing from payload").toBeTruthy();
    expect(sev.operator).toBe("eq");
    expect(sev.value).toBe(SEV_CRITICAL_UUID);
  });

  test("scenario 2: multi-value picklist filter (status in [Open, Investigating])", async ({ page }) => {
    const config = {
      ...DEFAULT_CONFIG,
      title: "Alerts by Status (Open/Investigating)",
      chartType: "bar",
      customFilters: {
        logic: "AND",
        filters: [
          {
            field: "status",
            operator: "in",
            value: [STATUS_OPEN_UUID, STATUS_INVESTIGATING_UUID],
            type: "object",
          },
        ],
      },
    };

    const payloads = await mountAndCapturePayload(page, config);
    const payload = payloads[0];
    expect(payload.logic).toBe("AND");
    const status = payload.filters.find((f) => f.field === "status");
    expect(status, "status filter missing from payload").toBeTruthy();
    expect(status.operator).toBe("in");
    expect(Array.isArray(status.value)).toBe(true);
    expect(status.value).toEqual([STATUS_OPEN_UUID, STATUS_INVESTIGATING_UUID]);
  });

  test("scenario 3: negation operator (severity != Low)", async ({ page }) => {
    const config = {
      ...DEFAULT_CONFIG,
      title: "Alerts by Severity (not Low)",
      chartType: "donut",
      customFilters: {
        logic: "AND",
        filters: [
          { field: "severity", operator: "neq", value: SEV_LOW_UUID, type: "object" },
        ],
      },
    };

    const payloads = await mountAndCapturePayload(page, config);
    const payload = payloads[0];
    expect(payload.logic).toBe("AND");
    const sev = payload.filters.find((f) => f.field === "severity");
    expect(sev, "severity filter missing from payload").toBeTruthy();
    expect(sev.operator).toBe("neq");
    expect(sev.value).toBe(SEV_LOW_UUID);
  });
});
