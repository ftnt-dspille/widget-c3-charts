"use strict";

// Walk every entry in c3ChartsExamples, build the query the production
// widget would send, POST it to SOAR, and assert each example resolves
// without an HTTP error. Catches example regressions where a `groupByField`,
// filter shape, or operator name drifts away from what the live API accepts.
//
// Iterates ALL examples in one pass and asserts `failures === []` so a
// single accidental 2xx can't mask a broken sibling -- see the
// `feedback_integration_test_strict` memory for why.
//
// Examples targeting modules without records (or with renamed picklist
// values) still pass HTTP-wise -- empty hydra:member is a successful
// 2xx, not a failure. We're validating payload acceptance, not data
// presence.

const path = require("path");
const fs = require("fs");
const vm = require("vm");
const { describeIfConfigured, api } = require("../lib/soarClient");
const chartQuery = require(
  path.resolve(__dirname, "..", "..", "widget", "widgetAssets", "js", "chartQuery.js")
);

function loadExamples() {
  const src = fs.readFileSync(
    path.resolve(__dirname, "..", "..", "widget", "widgetAssets", "js", "exampleCatalog.js"),
    "utf8"
  );
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.window.c3ChartsExamples || [];
}

describeIfConfigured("c3charts example catalog × SOAR", () => {
  jest.setTimeout(180000);

  test("every example produces a payload the live API accepts", async () => {
    const examples = loadExamples();
    expect(examples.length).toBeGreaterThan(0);

    const results = [];
    for (const ex of examples) {
      if (!ex || !ex.config || ex.config.dataMode !== "aggregate") {
        // Static-mode examples would need a target record -- skip with a
        // note rather than failing. None ship today.
        results.push({ id: ex.id, skipped: true, reason: `dataMode=${ex.config && ex.config.dataMode}` });
        continue;
      }
      // Demo-mode examples (mostly d3 connectors that ship with bundled
      // synthetic data) deliberately don't hit SOAR. Skip the request
      // test -- the unit suite still validates their shape.
      if (ex.config.demoMode === true) {
        results.push({ id: ex.id, skipped: true, reason: "demoMode" });
        continue;
      }
      const mod = ex.config.relatedModule;

      // d3 connectors run their own loader instead of the standard
      // aggregate query. Mirror what the connector would POST so this
      // test catches loader regressions too.
      let body, requestModule;
      if (ex.config.chartType === 'mitre-heatmap') {
        // Mirrors loadMitreData in connectors/d3Connectors.js -- pivots
        // onto the alerts module and groups by m2m mitre_techniques.name.
        requestModule = ex.config.relatedModule || 'alerts';
        body = {
          logic: 'AND',
          filters: (ex.config.customFilters && ex.config.customFilters.filters) || [],
          aggregates: [
            { operator: 'groupby', field: 'mitre_techniques.name',         alias: 'technique' },
            { operator: 'groupby', field: 'mitre_techniques.tactics.name', alias: 'tactic' },
            { operator: 'count',   field: '*', alias: 'count' },
          ],
        };
      } else if (ex.config.chartType === 'calendar-heatmap') {
        // Mirrors loadCalendarData first page.
        requestModule = ex.config.relatedModule || 'alerts';
        const since = new Date(Date.now() - 365 * 24 * 3600 * 1000).toISOString();
        body = {
          logic: 'AND',
          filters: [{ field: ex.config.dateField || 'createDate', operator: 'gte', type: 'primitive', value: since }],
          sort: [{ field: ex.config.dateField || 'createDate', direction: 'DESC' }],
          __selectFields: [ex.config.dateField || 'createDate'],
        };
      } else {
        requestModule = mod;
        try {
          body = chartQuery.buildAggregationQuery(ex.config);
        } catch (err) {
          results.push({ id: ex.id, ok: false, stage: "build", error: String(err && err.message || err) });
          continue;
        }
      }

      let res;
      try {
        res = await api({
          method: "POST",
          path: `/api/query/${requestModule}?$limit=200`,
          body,
        });
      } catch (err) {
        results.push({ id: ex.id, ok: false, stage: "request", error: String(err && err.message || err) });
        continue;
      }
      const ok = res.status >= 200 && res.status < 300;
      const member = (res.json && res.json["hydra:member"]) || [];
      results.push({
        id: ex.id,
        module: requestModule,
        ok,
        status: res.status,
        rowCount: member.length,
        bodyPreview: ok ? undefined : JSON.stringify(body).slice(0, 300),
        responsePreview: ok ? undefined : (res.text || "").slice(0, 300),
      });
    }

    // eslint-disable-next-line no-console
    console.table(results.map(({ id, module, ok, status, rowCount, skipped }) => ({
      id, module, status: ok ? `${status} ✓` : (skipped ? "skip" : `${status} ✗`), rowCount: rowCount == null ? "" : rowCount,
    })));

    const failures = results.filter((r) => r.ok === false);
    expect(failures).toEqual([]);
  });

  test("every example resolves to a relatedModule that exists on this SOAR", async () => {
    // Use model_metadatas with a generous $limit -- /api/3/modules paginates
    // at 100 and many installs go past that alphabetically. See the
    // existing soar_metadata_shape memory for endpoint shape.
    const examples = loadExamples();
    const modulesRes = await api({
      method: "GET",
      path: "/api/3/model_metadatas?$limit=1000&$orderby=type",
    });
    expect(modulesRes.status).toBe(200);
    const known = new Set(((modulesRes.json && modulesRes.json["hydra:member"]) || [])
      .map((m) => m && (m.type || m.name))
      .filter(Boolean));

    const missing = [];
    for (const ex of examples) {
      const mod = ex && ex.config && ex.config.relatedModule;
      if (!mod) continue;
      if (!known.has(mod)) missing.push({ id: ex.id, module: mod });
    }
    // eslint-disable-next-line no-console
    if (missing.length) console.warn("[example-catalog] examples reference modules absent on this SOAR install:", missing);
    expect(missing).toEqual([]);
  });
});
