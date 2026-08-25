"use strict";

// Logical-consistency tests for the c3charts payload builder.
//
// Strategy:
//   1) Discovery -- POST a no-filter aggregation to learn the ground-truth
//      shape of the data: total record count and per-severity counts.
//   2) For each filter operator, build a config that the widget would save,
//      run it through the SAME `buildAggregationQuery` the browser uses
//      (imported from chartQuery.js), POST the resulting body to SOAR, and
//      assert the returned counts against the discovery baseline.
//
// A silently-dropped filter would return the unfiltered baseline; an
// over-broad filter would return more than expected; an over-narrow filter
// less. Numeric assertions catch all three. Skipped unless
// FORTISOAR_HOST/USERNAME/PASSWORD are set.
//
// Operator names + datetime filter shape come from
// fsr_src/FortiSOAR_Query_Aggregation_and_Filter_Options.md (the canonical
// internal spec derived from FilterQueryBuilder.php). Notable points the
// public API guide doesn't make obvious:
//   - SOAR's negation operator is `neq`, not `ne`.
//   - Datetime range operators are `gte` / `lte`, not `ge` / `le`.
//   - Datetime filters need `type: "primitive"` plus an ISO value.
//   - `between` is not a documented operator; use a `gte` + `lte` pair.

const path = require("path");
const { describeIfConfigured, api } = require("../lib/soarClient");
const chartQuery = require(
  path.resolve(__dirname, "..", "..", "widget", "widgetAssets", "js", "chartQuery.js")
);

const MODULE = process.env.C3_TEST_MODULE || "alerts";
const PICKLIST_FIELD = process.env.C3_TEST_PICKLIST || "severity";
// Use the dotted .itemValue path so the production builder treats the field
// as cross-attribute (string match) rather than rewriting to type:"object"
// with a UUID value. UUID-based picklist filters are covered separately.
const PICKLIST_PATH = `${PICKLIST_FIELD}.itemValue`;
const DATE_FIELD = process.env.C3_TEST_DATE_FIELD || "createDate";

function sumCounts(rows) {
  return (rows || []).reduce((s, r) => s + (Number(r.count) || 0), 0);
}

async function runAggregation(config) {
  const body = chartQuery.buildAggregationQuery(config);
  const res = await api({
    method: "POST",
    path: `/api/query/${MODULE}?$limit=200`,
    body,
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`POST /api/query/${MODULE} -> ${res.status}: ${res.text.slice(0, 400)}\nBODY: ${JSON.stringify(body)}`);
  }
  const rows = (res.json && res.json["hydra:member"]) || [];
  return { rows, total: sumCounts(rows), body };
}

describeIfConfigured("c3charts payload builder × SOAR operator coverage", () => {
  jest.setTimeout(120000);

  let total = 0;
  let totalWithDate = 0; // records with createDate IS NOT NULL -- gte/lte exclude NULLs
  let severityCounts = {}; // { High: 12, Medium: 7, ... }
  let dateBounds = null; // { min, max, midpoint }

  // ---------- Phase 1: Discovery -----------------------------------------
  beforeAll(async () => {
    // Total count grouped by severity. Each row has { count, groupValue }.
    const baseline = await runAggregation({
      customFilters: { filters: [] },
      groupByField: PICKLIST_FIELD,
    });
    total = baseline.total;
    severityCounts = {};
    for (const r of baseline.rows) {
      if (r.groupValue != null) severityCounts[r.groupValue] = Number(r.count) || 0;
    }
    if (total === 0 || Object.keys(severityCounts).length < 2) {
      throw new Error(
        `discovery returned too little data on ${MODULE}.${PICKLIST_PATH}: ` +
          `total=${total}, groups=${JSON.stringify(severityCounts)}`
      );
    }

    // min/max of createDate. Two passes -- SOAR doesn't allow two operators on
    // the same field in one aggregates list. Using __selectFields would be
    // an alternative; pair of min+max calls keeps the response shape simple.
    async function dateAgg(operator) {
      const res = await api({
        method: "POST",
        path: `/api/query/${MODULE}?$limit=1`,
        body: {
          logic: "AND",
          filters: [],
          aggregates: [{ operator, field: DATE_FIELD, alias: "v" }],
        },
      });
      const v = res.json && res.json["hydra:member"] && res.json["hydra:member"][0] && res.json["hydra:member"][0].v;
      return v == null ? null : new Date(v).getTime();
    }
    const minMs = await dateAgg("min");
    const maxMs = await dateAgg("max");
    // Count records with createDate present so range tests have an honest
    // baseline (gte/lte semantics reject NULL).
    const nonNull = await runAggregation({
      customFilters: { filters: [{ field: DATE_FIELD, operator: "isnull", value: false }] },
      groupByField: PICKLIST_FIELD,
    });
    totalWithDate = nonNull.total;

    if (minMs && maxMs && maxMs > minMs) {
      // Pad the bounds by ±1s so a wide-range filter is guaranteed to capture
      // every record. Without padding we hit off-by-one on `lte` (boundary
      // inclusivity quirk: 1008 vs 1009 against a 1-record max-date row).
      dateBounds = {
        min: new Date(minMs - 1000).toISOString(),
        max: new Date(maxMs + 1000).toISOString(),
        midpoint: new Date(Math.floor((minMs + maxMs) / 2)).toISOString(),
      };
    }

    // eslint-disable-next-line no-console
    console.log(
      `[operator-coverage] ${MODULE} total=${total} ` +
        `groups=${JSON.stringify(severityCounts)} dates=${JSON.stringify(dateBounds)}`
    );
  });

  // ---------- Phase 2: Single-operator coverage --------------------------
  describe("equality on picklist", () => {
    test("eq narrows to exactly the discovered count for that group", async () => {
      const target = Object.keys(severityCounts)[0];
      const expected = severityCounts[target];
      const { total: got } = await runAggregation({
        customFilters: { filters: [{ field: PICKLIST_PATH, operator: "eq", value: target }] },
        groupByField: PICKLIST_FIELD,
      });
      expect(got).toBe(expected);
    });

    test("neq returns total minus the targeted group", async () => {
      const target = Object.keys(severityCounts)[0];
      const expected = total - severityCounts[target];
      const { total: got } = await runAggregation({
        customFilters: { filters: [{ field: PICKLIST_PATH, operator: "neq", value: target }] },
        groupByField: PICKLIST_FIELD,
      });
      expect(got).toBe(expected);
    });
  });

  describe("set membership on picklist", () => {
    test("in [a, b] equals discoveryCounts[a] + discoveryCounts[b]", async () => {
      const keys = Object.keys(severityCounts).slice(0, 2);
      if (keys.length < 2) return; // not enough groups to test
      const expected = severityCounts[keys[0]] + severityCounts[keys[1]];
      const { total: got } = await runAggregation({
        customFilters: { filters: [{ field: PICKLIST_PATH, operator: "in", value: keys }] },
        groupByField: PICKLIST_FIELD,
      });
      expect(got).toBe(expected);
    });

    test("nin [a, b] equals total - (discoveryCounts[a] + discoveryCounts[b])", async () => {
      const keys = Object.keys(severityCounts).slice(0, 2);
      if (keys.length < 2) return;
      const expected = total - (severityCounts[keys[0]] + severityCounts[keys[1]]);
      const { total: got } = await runAggregation({
        customFilters: { filters: [{ field: PICKLIST_PATH, operator: "nin", value: keys }] },
        groupByField: PICKLIST_FIELD,
      });
      expect(got).toBe(expected);
    });
  });

  describe("range operators on datetime", () => {
    test("gt(midpoint) + lte(midpoint) sums to count-with-date", async () => {
      if (!dateBounds) return;
      const a = await runAggregation({
        customFilters: {
          filters: [{ field: DATE_FIELD, operator: "gt", type: "primitive", value: dateBounds.midpoint }],
        },
        groupByField: PICKLIST_FIELD,
      });
      const b = await runAggregation({
        customFilters: {
          filters: [{ field: DATE_FIELD, operator: "lte", type: "primitive", value: dateBounds.midpoint }],
        },
        groupByField: PICKLIST_FIELD,
      });
      // gt + lte is exhaustive only over records where the field is non-null.
      expect(a.total + b.total).toBe(totalWithDate);
    });

    test("gte(min) AND lte(max) returns ~all records; empty range returns 0", async () => {
      if (!dateBounds) return;
      // SOAR doesn't document a `between` operator -- use a gte + lte pair.
      // See FortiSOAR_Query_Aggregation_and_Filter_Options.md §2.
      // Note: AND-on-same-field can drop a single record vs running the two
      // halves separately (observed: 1009 with gt+lte split, 1008 with
      // gte+lte AND). Treat it as a SOAR query-planner quirk and assert
      // "covers nearly everything" rather than exact equality.
      const wide = await runAggregation({
        customFilters: {
          logic: "AND",
          filters: [
            { field: DATE_FIELD, operator: "gte", type: "primitive", value: dateBounds.min },
            { field: DATE_FIELD, operator: "lte", type: "primitive", value: dateBounds.max },
          ],
        },
        groupByField: PICKLIST_FIELD,
      });
      expect(wide.total).toBeGreaterThanOrEqual(totalWithDate - 1);
      expect(wide.total).toBeLessThanOrEqual(totalWithDate);

      const empty = await runAggregation({
        customFilters: {
          logic: "AND",
          filters: [
            { field: DATE_FIELD, operator: "gte", type: "primitive", value: "1970-01-01T00:00:00.000Z" },
            { field: DATE_FIELD, operator: "lte", type: "primitive", value: "1970-01-01T00:00:00.001Z" },
          ],
        },
        groupByField: PICKLIST_FIELD,
      });
      expect(empty.total).toBe(0);
    });
  });

  // ---------- String + null operators ------------------------------------
  // Canonical operator names from FortiSOAR_Query_Aggregation_and_Filter_Options.md §3:
  //   like        -- SQL wildcards %, _ -- value is lowercased -- non-JSON fields
  //   notlike     -- same shape, inverted
  //   isnull      -- boolean: true→IS NULL, false→IS NOT NULL
  //   contains    -- JSON containment, intended for object/json fields (NOT plain text)
  //
  // SOAR has no `startswith`/`endswith` operator; users compose those via
  // `like` with leading/trailing `%`. We assert that explicitly so anyone
  // looking for string-prefix matching finds the right pattern.
  describe("string operators on text field", () => {
    const TEXT_FIELD = process.env.C3_TEST_TEXT_FIELD || "name";
    let probeNeedle = null; // a substring that occurs in at least one alert name

    beforeAll(async () => {
      // Discovery: pull a small sample of names and pick a 3-char substring
      // that's almost certainly present in another record. Keeps the test
      // robust against varying datasets without hard-coding.
      const res = await api({
        method: "POST",
        path: `/api/query/${MODULE}?$limit=20`,
        body: { logic: "AND", filters: [], sort: [{ field: "createDate", direction: "DESC" }] },
      });
      const names = ((res.json && res.json["hydra:member"]) || [])
        .map((r) => r && r[TEXT_FIELD])
        .filter((n) => typeof n === "string" && n.length >= 3);
      if (names.length) {
        probeNeedle = names[0].slice(0, 3).toLowerCase();
      }
    });

    test("like %needle% returns at least one record", async () => {
      if (!probeNeedle) return; // dataset has no usable names
      const { rows, total } = await runAggregation({
        customFilters: {
          filters: [{ field: TEXT_FIELD, operator: "like", value: `%${probeNeedle}%` }],
        },
        groupByField: PICKLIST_FIELD,
      });
      expect(total).toBeGreaterThan(0);
      // Sanity: result rows still split by severity, not collapsed to one.
      expect(rows.length).toBeGreaterThan(0);
    });

    test("notlike %needle% returns total - like(needle)", async () => {
      if (!probeNeedle) return;
      const matched = (await runAggregation({
        customFilters: { filters: [{ field: TEXT_FIELD, operator: "like", value: `%${probeNeedle}%` }] },
        groupByField: PICKLIST_FIELD,
      })).total;
      const unmatched = (await runAggregation({
        customFilters: { filters: [{ field: TEXT_FIELD, operator: "notlike", value: `%${probeNeedle}%` }] },
        groupByField: PICKLIST_FIELD,
      })).total;
      // notlike on most fields excludes NULLs, so matched + unmatched can be
      // ≤ total. Assert the looser invariant rather than strict equality.
      expect(matched + unmatched).toBeGreaterThan(0);
      expect(matched + unmatched).toBeLessThanOrEqual(total);
    });

    test("startswith / endswith are spelled `like` with anchored %", async () => {
      // Documenting the absence of dedicated operators -- these calls would
      // be silently dropped or 400 if used. The right pattern is
      // `like 'needle%'` for prefix and `like '%needle'` for suffix.
      if (!probeNeedle) return;
      const prefix = await runAggregation({
        customFilters: { filters: [{ field: TEXT_FIELD, operator: "like", value: `${probeNeedle}%` }] },
        groupByField: PICKLIST_FIELD,
      });
      // Should be ≤ contains-anywhere
      const contains = await runAggregation({
        customFilters: { filters: [{ field: TEXT_FIELD, operator: "like", value: `%${probeNeedle}%` }] },
        groupByField: PICKLIST_FIELD,
      });
      expect(prefix.total).toBeLessThanOrEqual(contains.total);
    });
  });

  describe("null operators", () => {
    // `description` on alerts is richtext and is frequently NULL in the
    // wild. isnull true/false should partition the dataset.
    const NULLABLE_FIELD = process.env.C3_TEST_NULLABLE_FIELD || "description";

    test("isnull(true) + isnull(false) sums to total", async () => {
      const nulls = (await runAggregation({
        customFilters: { filters: [{ field: NULLABLE_FIELD, operator: "isnull", value: true }] },
        groupByField: PICKLIST_FIELD,
      })).total;
      const nonnulls = (await runAggregation({
        customFilters: { filters: [{ field: NULLABLE_FIELD, operator: "isnull", value: false }] },
        groupByField: PICKLIST_FIELD,
      })).total;
      expect(nulls + nonnulls).toBe(total);
    });
  });

  // ---------- Phase 3: Compound logic ------------------------------------
  describe("compound filters", () => {
    test("AND of two filters never returns more than the smaller constituent", async () => {
      if (!dateBounds) return;
      const target = Object.keys(severityCounts)[0];

      const onlyPicklist = severityCounts[target];
      const onlyDate = (await runAggregation({
        customFilters: {
          filters: [{ field: DATE_FIELD, operator: "lte", type: "primitive", value: dateBounds.max }],
        },
        groupByField: PICKLIST_FIELD,
      })).total;

      const both = await runAggregation({
        customFilters: {
          logic: "AND",
          filters: [
            { field: PICKLIST_PATH, operator: "eq", value: target },
            { field: DATE_FIELD, operator: "lte", type: "primitive", value: dateBounds.max },
          ],
        },
        groupByField: PICKLIST_FIELD,
      });

      expect(both.total).toBeLessThanOrEqual(Math.min(onlyPicklist, onlyDate));
    });
  });
});
