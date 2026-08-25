"use strict";

// Integration tests for the c3charts widget's SOAR query patterns. Skipped
// unless FORTISOAR_HOST/USERNAME/PASSWORD are present in the environment so
// CI / contributors without a SOAR instance don't break the suite.
//
// Validates:
//   1. /api/3/model_metadatas returns enough relationship info for
//      chartService.getRelatedModules to find linked modules.
//   2. The aggregation query shape that chartService.buildAggregationQuery
//      emits is accepted by /api/query/<module> and returns a hydra
//      collection (or sane error) when filtering by `<currentModule>.@id`.
//   3. A representative end-to-end run against alerts: pick a related
//      module, run the aggregation, and assert the response shape.

const { describeIfConfigured, api, isConfigured } = require("../lib/soarClient");

// Replicates the pure helpers in widgetAssets/js/chartService.js so the
// tests don't have to bootstrap angular. Keep this in sync with the widget.
function attrTargetModule(attr) {
  if (!attr) return null;
  return (attr.dataSource && attr.dataSource.model) || attr.type || null;
}
function getRelatedModules(modules, currentModule) {
  const byType = {};
  modules.forEach((m) => { byType[m.type] = m; });
  const current = byType[currentModule];
  if (!current) return [];
  const related = {};
  (current.attributes || []).forEach((a) => {
    const t = attrTargetModule(a);
    if (t && t !== currentModule && byType[t]) related[t] = true;
  });
  modules.forEach((m) => {
    if (m.type === currentModule) return;
    if ((m.attributes || []).some((a) => attrTargetModule(a) === currentModule)) {
      related[m.type] = true;
    }
  });
  return Object.keys(related).sort();
}
function buildAggregationQuery(currentModule, currentRecordId, groupByField, opts) {
  const isPicklist = !!(opts && opts.picklist);
  const effectiveField = isPicklist ? `${groupByField}.itemValue` : groupByField;
  const aggregates = [
    { operator: "count", field: "*", alias: "count" },
    { operator: "groupby", field: effectiveField, alias: "groupValue" },
  ];
  if (isPicklist) {
    aggregates.push({ operator: "groupby", field: `${groupByField}.color`, alias: "color" });
    aggregates.push({ operator: "groupby", field: `${groupByField}.orderIndex`, alias: "orderIndex" });
  }
  return {
    limit: 1000,
    logic: "AND",
    sort: [{ field: effectiveField, direction: "ASC" }],
    filters: [{ field: `${currentModule}.uuid`, operator: "in", value: [currentRecordId] }],
    aggregates,
  };
}

const CURRENT_MODULE = process.env.C3_TEST_MODULE || "alerts";

let modules = [];
let relatedTypes = [];

describeIfConfigured("c3charts SOAR integration", () => {
  jest.setTimeout(30000);

  beforeAll(async () => {
    const res = await api({
      method: "GET",
      path: "/api/3/model_metadatas?$limit=1000&$relationships=true&$orderby=type",
    });
    expect(res.status).toBe(200);
    expect(res.json).toBeTruthy();
    modules = (res.json["hydra:member"] || []).map((m) => ({
      type: m.type,
      name: m.displayName || m.type,
      attributes: m.attributes || [],
    }));
    expect(modules.length).toBeGreaterThan(0);
    relatedTypes = getRelatedModules(modules, CURRENT_MODULE);
  });

  test("model_metadatas exposes the current module", () => {
    expect(modules.find((m) => m.type === CURRENT_MODULE)).toBeTruthy();
  });

  test("getRelatedModules returns at least one linked module", () => {
    // Diagnostic -- prints what was found so a failing run is debuggable.
    console.log(`[c3charts.integration] related to ${CURRENT_MODULE}:`, relatedTypes);
    expect(relatedTypes.length).toBeGreaterThan(0);
  });

  test("can fetch a recent record of the current module", async () => {
    const res = await api({
      method: "POST",
      path: `/api/query/${CURRENT_MODULE}?$limit=1`,
      body: { sort: [{ field: "createDate", direction: "DESC" }] },
    });
    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(300);
    const items = (res.json && res.json["hydra:member"]) || [];
    if (items.length === 0) {
      console.warn(`[c3charts.integration] ${CURRENT_MODULE} has no records -- related-record aggregation cannot run`);
    } else {
      expect(items[0]["@id"]).toMatch(/^\/api\/3\//);
    }
  });

  test("aggregation query shape is accepted by /api/query/<relatedModule>", async () => {
    if (relatedTypes.length === 0) return;
    const sample = await api({
      method: "POST",
      path: `/api/query/${CURRENT_MODULE}?$limit=1`,
      body: { sort: [{ field: "createDate", direction: "DESC" }] },
    });
    const items = (sample.json && sample.json["hydra:member"]) || [];
    if (items.length === 0) {
      console.warn("[c3charts.integration] no current-module record to anchor aggregation; skipping");
      return;
    }
    const currentRecordId = items[0].uuid || (items[0]["@id"] || "").split("/").pop();
    expect(currentRecordId).toBeTruthy();

    // Run the query against EVERY related module that has a groupable
    // attribute. Each must succeed -- a single 4xx on any related module is
    // a real bug in our query shape, not a quirky module to skip past.
    const failures = [];
    let successes = 0;
    for (const relType of relatedTypes) {
      const related = modules.find((m) => m.type === relType);
      // Only test with `string` attrs -- picklists require `.itemValue`
      // suffix (handled by chartService's picklist branch, exercised
      // separately) and would conflate two failure modes here.
      const groupable = (related.attributes || []).find((a) => a.name && a.type === "string");
      if (!groupable) continue;
      const q = buildAggregationQuery(CURRENT_MODULE, currentRecordId, groupable.name);
      const res = await api({
        method: "POST",
        path: `/api/query/${relType}?$limit=1000`,
        body: q,
      });
      if (res.status >= 200 && res.status < 300 && Array.isArray(res.json && res.json["hydra:member"])) {
        successes += 1;
      } else {
        failures.push({
          relType,
          groupBy: groupable.name,
          status: res.status,
          message: (res.json && (res.json.message || res.json["hydra:description"])) || res.text.slice(0, 200),
        });
      }
    }
    if (failures.length) {
      console.error("[c3charts.integration] aggregation rejected by SOAR:", failures);
    }
    expect(failures).toEqual([]);
    expect(successes).toBeGreaterThan(0);
  });

  test("malformed sort entries (e.g. 'ASC' string) are rejected by SOAR", async () => {
    // Regression: edit.controller seeds customFilters.sort = ['ASC'] as a
    // placeholder. If that string survives into the body, SOAR's
    // FilterQueryBuilder warns + AggregateDataProvider 400s. Confirm SOAR
    // really does reject so the chartService scrub stays load-bearing.
    const sample = await api({
      method: "POST",
      path: `/api/query/${CURRENT_MODULE}?$limit=1`,
      body: { logic: "AND", sort: [{ field: "createDate", direction: "DESC" }] },
    });
    const items = (sample.json && sample.json["hydra:member"]) || [];
    if (items.length === 0) return;
    const currentRecordId = items[0].uuid || (items[0]["@id"] || "").split("/").pop();
    const relType = relatedTypes.find((t) => {
      const m = modules.find((mm) => mm.type === t);
      return (m.attributes || []).some((a) => a.name && a.type === "string");
    });
    if (!relType) return;
    const groupByField = (modules.find((m) => m.type === relType).attributes || [])
      .find((a) => a.name && a.type === "string").name;

    const broken = await api({
      method: "POST",
      path: `/api/query/${relType}?$limit=1000`,
      body: {
        logic: "AND",
        sort: ["ASC"],
        filters: [{ field: `${CURRENT_MODULE}.uuid`, operator: "in", value: [currentRecordId] }],
        aggregates: [
          { operator: "count", field: "*", alias: "count" },
          { operator: "groupby", field: groupByField, alias: "groupValue" },
        ],
      },
    });
    expect(broken.status).toBe(400);
  });

  test("unscoped aggregation (any-module mode) is accepted by SOAR", async () => {
    // Regression for the new "Aggregate from a module" mode that runs on
    // dashboards / reporting (no current record). The query body has no
    // cross-module uuid filter; SOAR must still accept it and return a
    // hydra:member array of {count, groupValue, ...} rows.
    const groupable = (modules.find((m) => m.type === CURRENT_MODULE).attributes || [])
      .find((a) => a.name && a.type === "string");
    if (!groupable) {
      console.warn(`[c3charts.integration] ${CURRENT_MODULE} has no string attribute for unscoped groupby; skipping`);
      return;
    }
    const body = {
      limit: 1000,
      logic: "AND",
      filters: [],
      aggregates: [
        { operator: "count", field: "*", alias: "count" },
        { operator: "groupby", field: groupable.name, alias: "groupValue" }
      ]
    };
    const res = await api({
      method: "POST",
      path: `/api/query/${CURRENT_MODULE}?$limit=1000`,
      body
    });
    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(300);
    expect(Array.isArray(res.json && res.json["hydra:member"])).toBe(true);
  });

  test("picklist groupby uses .itemValue and is accepted", async () => {
    const sample = await api({
      method: "POST",
      path: `/api/query/${CURRENT_MODULE}?$limit=1`,
      body: { sort: [{ field: "createDate", direction: "DESC" }] },
    });
    const items = (sample.json && sample.json["hydra:member"]) || [];
    if (items.length === 0) return;
    const currentRecordId = items[0].uuid || (items[0]["@id"] || "").split("/").pop();

    const failures = [];
    let successes = 0;
    for (const relType of relatedTypes) {
      const related = modules.find((m) => m.type === relType);
      const picklist = (related.attributes || []).find((a) => a.name && a.type === "picklists");
      if (!picklist) continue;
      const q = buildAggregationQuery(CURRENT_MODULE, currentRecordId, picklist.name, { picklist: true });
      const res = await api({
        method: "POST",
        path: `/api/query/${relType}?$limit=1000`,
        body: q,
      });
      if (res.status >= 200 && res.status < 300 && Array.isArray(res.json && res.json["hydra:member"])) {
        successes += 1;
      } else {
        failures.push({
          relType, picklist: picklist.name, status: res.status,
          message: (res.json && (res.json.message || res.json["hydra:description"])) || res.text.slice(0, 200),
        });
      }
    }
    if (failures.length) {
      console.error("[c3charts.integration] picklist aggregation rejected:", failures);
    }
    expect(failures).toEqual([]);
    expect(successes).toBeGreaterThan(0);
  });
});

if (!isConfigured) {
  // Surface the skip reason in test output so it's not silently green.
  // eslint-disable-next-line no-console
  console.warn(
    "[c3charts.integration] skipped: set FORTISOAR_HOST, FORTISOAR_USERNAME, FORTISOAR_PASSWORD to run"
  );
}
