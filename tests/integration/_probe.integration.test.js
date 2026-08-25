"use strict";
// Reusable diagnostic test. Tweak the path/probe inline as needed and re-run
// with: pnpm test -- --selectProjects c3charts -t "probe"
//
// Filename starts with `_` so it's easy to spot as a scratch test; it still
// runs as part of the integration suite. Edit freely -- this file exists to
// answer one-off "what does the live API return for X?" questions without
// having to re-derive the soarClient + module wiring each time.
const { describeIfConfigured, api } = require("../lib/soarClient");
describeIfConfigured("probe", () => {
  test("SOC chart-ideation probes", async () => {
    // Helper -- POST an aggregation and dump the rows trimmed to top 10.
    async function agg(mod, body, label) {
      const r = await api({ method: "POST", path: `/api/query/${mod}?$limit=200`, body });
      const rows = (r.json && r.json["hydra:member"]) || [];
      console.log(`\n[${label}] ${mod} status=${r.status} rows=${rows.length}`);
      console.log(JSON.stringify(rows.slice(0, 8), null, 2));
    }

    // 1. SLA status distribution -- useful for an SLA breach widget.
    await agg("alerts", {
      logic: "AND", filters: [],
      aggregates: [
        { operator: "count", field: "*", alias: "count" },
        { operator: "groupby", field: "ackSlaStatus.itemValue", alias: "groupValue" },
      ],
    }, "ack-sla");

    // 2. Time series -- alerts created per day, last 30d.
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
    await agg("alerts", {
      logic: "AND",
      filters: [{ field: "createDate", operator: "gte", type: "primitive", value: since }],
      aggregates: [
        { operator: "count", field: "*", alias: "count" },
        { operator: "groupby", field: "createDate", alias: "groupValue", interval: "day" },
      ],
    }, "alerts-per-day-30d");

    // 3. Mean time to ack/resolve by severity -- durations in seconds (or ms).
    await agg("alerts", {
      logic: "AND",
      filters: [{ field: "ackDate", operator: "isnull", value: false }],
      aggregates: [
        { operator: "groupby", field: "severity.itemValue", alias: "groupValue" },
        { operator: "avg", field: "ackDate,createDate", alias: "avgAckSeconds" },
        { operator: "count", field: "*", alias: "count" },
      ],
    }, "mttack-by-severity");

    // 4. Top alert sources / source IPs.
    await agg("alerts", {
      logic: "AND", filters: [],
      aggregates: [
        { operator: "count", field: "*", alias: "count" },
        { operator: "groupby", field: "source", alias: "groupValue" },
      ],
    }, "by-source");

    // 5. Open vs closed by week -- pivot for stacked-bar.
    await agg("alerts", {
      logic: "AND",
      filters: [{ field: "createDate", operator: "gte", type: "primitive", value: since }],
      aggregates: [
        { operator: "count", field: "*", alias: "count" },
        { operator: "groupby", field: "createDate", alias: "week", interval: "week" },
        { operator: "groupby", field: "status.itemValue", alias: "groupValue" },
      ],
    }, "open-vs-closed-by-week");

    // 6. Incidents by phase -- funnel data.
    await agg("incidents", {
      logic: "AND", filters: [],
      aggregates: [
        { operator: "count", field: "*", alias: "count" },
        { operator: "groupby", field: "phase.itemValue", alias: "groupValue" },
      ],
    }, "incidents-by-phase");

    // 7. Indicators by reputation × type -- heatmap candidate.
    await agg("indicators", {
      logic: "AND", filters: [],
      aggregates: [
        { operator: "count", field: "*", alias: "count" },
        { operator: "groupby", field: "reputation.itemValue", alias: "reputation" },
        { operator: "groupby", field: "typeofindicator.itemValue", alias: "groupValue" },
      ],
    }, "indicators-rep-x-type");
  });

  test("mitre data shape on alerts", async () => {
    // What's actually populated for MITRE on this dataset? Try several
    // groupbys to pick the most useful field for the heatmap loader.
    var probes = [
      { alias: "by_mitreTechnique", field: "mitreTechnique" },
      { alias: "by_mitreattackid",  field: "mitreattackid" },
    ];
    for (const p of probes) {
      const r = await api({
        method: "POST",
        path: `/api/query/alerts?$limit=200`,
        body: {
          logic: "AND", filters: [],
          aggregates: [
            { operator: "count", field: "*", alias: "count" },
            { operator: "groupby", field: p.field, alias: "groupValue" },
          ],
        },
      });
      console.log(`\n[${p.alias}] status=${r.status}`);
      console.log(JSON.stringify(((r.json && r.json["hydra:member"]) || []).slice(0, 12), null, 2));
    }
    // Also probe mitre_techniques module -- we can groupby mitre_techniques.tactics on alerts
    // if SOAR resolves the dotted path correctly.
    const r2 = await api({
      method: "POST",
      path: `/api/query/alerts?$limit=200`,
      body: {
        logic: "AND", filters: [],
        aggregates: [
          { operator: "count", field: "*", alias: "count" },
          { operator: "groupby", field: "mitre_techniques.name", alias: "technique" },
          { operator: "groupby", field: "mitre_techniques.tacticId", alias: "tactic" },
        ],
      },
    });
    console.log(`\n[mitre_techniques.name × tacticId] status=${r2.status}`);
    console.log(JSON.stringify(((r2.json && r2.json["hydra:member"]) || []).slice(0, 12), null, 2));
  });

  test("mitre_techniques module attrs", async () => {
    const r = await api({
      method: "GET",
      path: `/api/3/model_metadatas?type=mitre_techniques&$limit=1&$relationships=true`,
    });
    const m = (r.json && r.json["hydra:member"] && r.json["hydra:member"][0]) || null;
    const attrs = (m && m.attributes) || [];
    console.log(`mitre_techniques status=${r.status} attrs=${attrs.length}`);
    console.log(attrs.map(a => `${a.name}(${a.type}${a.formType ? "/" + a.formType : ""})`).join(", "));
    // Total record count + sample
    const r2 = await api({ method: "GET", path: `/api/3/mitre_techniques?$limit=3` });
    console.log(`mitre_techniques records status=${r2.status} total=${r2.json && r2.json["hydra:totalItems"]}`);
    console.log(JSON.stringify((r2.json && r2.json["hydra:member"]) || [], null, 2).slice(0, 600));
  });

  test("mitre_techniques aggregation paths", async () => {
    // Path A: aggregate ON mitre_techniques module -- count alerts per technique
    const a = await api({
      method: "POST",
      path: `/api/query/mitre_techniques?$limit=200`,
      body: {
        logic: "AND", filters: [],
        aggregates: [
          { operator: "groupby", field: "name", alias: "technique" },
          { operator: "groupby", field: "tactics.name", alias: "tactic" },
          { operator: "count", field: "alerts", alias: "count" },
        ],
      },
    });
    console.log(`[A: techniques w/ tactics, count alerts] status=${a.status}`);
    console.log(JSON.stringify(((a.json && a.json["hydra:member"]) || []).slice(0, 8), null, 2));

    // Path B: simpler -- count alerts per technique without joining tactic
    const b = await api({
      method: "POST",
      path: `/api/query/mitre_techniques?$limit=200`,
      body: {
        logic: "AND", filters: [],
        aggregates: [
          { operator: "groupby", field: "name", alias: "technique" },
          { operator: "groupby", field: "mitreId", alias: "mitreId" },
          { operator: "count", field: "alerts", alias: "count" },
        ],
      },
    });
    console.log(`\n[B: techniques + mitreId + alert count] status=${b.status} rows=${(b.json && b.json["hydra:member"] || []).length}`);
    const rows = (b.json && b.json["hydra:member"] || []).filter(r => r.count > 0);
    console.log(`techniques with alerts: ${rows.length}`);
    console.log(JSON.stringify(rows.slice(0, 12), null, 2));
  });

  test("__selectFields honoring + count-related-records filtering", async () => {
    // Q1: does __selectFields actually trim each record to the listed fields?
    const r1 = await api({
      method: "POST",
      path: `/api/query/alerts?$limit=3`,
      body: { logic: "AND", filters: [], __selectFields: ["createDate"] },
    });
    const sample1 = (r1.json && r1.json["hydra:member"] && r1.json["hydra:member"][0]) || {};
    console.log(`__selectFields=[createDate] returned ${Object.keys(sample1).length} keys per record`);
    console.log("keys:", Object.keys(sample1).join(","));

    // Q2: same with $select query param (alternative documented spelling)
    const r2 = await api({
      method: "POST",
      path: `/api/query/alerts?$limit=3&$select=createDate`,
      body: { logic: "AND", filters: [] },
    });
    const sample2 = (r2.json && r2.json["hydra:member"] && r2.json["hydra:member"][0]) || {};
    console.log(`$select=createDate returned ${Object.keys(sample2).length} keys per record`);

    // Q3: aggregating `count(alerts)` on mitre_techniques -- can we add a
    // filter on alerts.severity to narrow what's counted? Try the
    // dotted-path filter (works for groupby in the operator-coverage tests).
    const r3 = await api({
      method: "POST",
      path: `/api/query/mitre_techniques?$limit=3`,
      body: {
        logic: "AND",
        filters: [
          { field: "alerts.severity.itemValue", operator: "eq", value: "Critical" },
        ],
        aggregates: [
          { operator: "groupby", field: "name", alias: "technique" },
          { operator: "count",   field: "alerts", alias: "count" },
        ],
      },
    });
    console.log(`mitre_techniques + alerts.severity=Critical filter status=${r3.status} rows=${(r3.json && r3.json["hydra:member"] || []).length}`);
    if (r3.status >= 400) console.log("err:", (r3.text || "").slice(0, 300));

    // Q4: alternative -- keep the chart filter, but pivot the query onto
    // alerts and groupby mitre_techniques.name (m2m groupby).
    const r4 = await api({
      method: "POST",
      path: `/api/query/alerts?$limit=10`,
      body: {
        logic: "AND",
        filters: [
          { field: "severity.itemValue", operator: "eq", value: "Critical" },
        ],
        aggregates: [
          { operator: "groupby", field: "mitre_techniques.name", alias: "technique" },
          { operator: "groupby", field: "mitre_techniques.tactics.name", alias: "tactic" },
          { operator: "count",   field: "*", alias: "count" },
        ],
      },
    });
    console.log(`alerts pivoted (groupby m2m mitre_techniques) status=${r4.status}`);
    if (r4.status >= 400) console.log("err:", (r4.text || "").slice(0, 300));
    else console.log("rows:", JSON.stringify((r4.json && r4.json["hydra:member"] || []).slice(0, 4), null, 2));
  });

  test("module list", async () => {
    const r = await api({ method: "GET", path: "/api/3/modules?$limit=100" });
    console.log("STATUS", r.status);
    const m = (r.json && r.json["hydra:member"]) || [];
    console.log("MODS", m.map((x) => x.type || x.name).slice(0, 60).join(","));
    if (m[0]) console.log("M0 KEYS", Object.keys(m[0]));
  });

  test("module attrs via model_metadatas", async () => {
    // Stock SOAR exposes per-module attribute metadata under
    // /api/3/model_metadatas?type=<module>. Use this to discover field
    // names when authoring example-catalog entries.
    for (const mod of ["alerts", "incidents", "tasks", "indicators", "assets", "vulnerabilities"]) {
      const r = await api({
        method: "GET",
        path: `/api/3/model_metadatas?type=${mod}&$limit=1&$relationships=true`,
      });
      const m = (r.json && r.json["hydra:member"] && r.json["hydra:member"][0]) || null;
      const attrs = (m && m.attributes) || [];
      console.log(`${mod} -> ${r.status} attrs=${attrs.length}`);
      if (attrs.length) {
        console.log("  all:", attrs.map((a) => `${a.name}(${a.type}${a.formType ? `/${a.formType}` : ""})`).join(", "));
      }
    }
  });
});
