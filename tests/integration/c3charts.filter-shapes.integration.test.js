"use strict";

// Probes which filter shape SOAR actually accepts when restricting an
// /api/query/<relatedModule> aggregation to records linked to a specific
// record on another module. Sweeps the field path × operator × value
// permutations the UI has been observed emitting and reports which return
// 2xx AND a non-zero count (i.e. truly link the records, not just parse).
//
// Skipped unless FORTISOAR_HOST/USERNAME/PASSWORD are set.

const { describeIfConfigured, api } = require("../lib/soarClient");

const CURRENT_MODULE = process.env.C3_TEST_MODULE || "alerts";
// Pin the related module so the matrix stays small and interpretable.
// Override with C3_TEST_RELATED if alerts↔incidents isn't set up.
const RELATED_MODULE = process.env.C3_TEST_RELATED || "incidents";

function fieldPaths(currentModule) {
  return [
    `${currentModule}.uuid`,
    `${currentModule}.uuid.uuid`,
    `${currentModule}.@id`,
    currentModule,
  ];
}

// Each row is one filter object SOAR will see. We try `in` with an array
// and `eq` with a scalar, against every field path, with both bare-uuid and
// IRI values. The matrix is small enough to enumerate exhaustively.
function permutations(currentModule, recordId) {
  const iri = `/api/3/${currentModule}/${recordId}`;
  const out = [];
  for (const field of fieldPaths(currentModule)) {
    for (const value of [recordId, iri]) {
      out.push({ field, operator: "in", value: [value] });
      out.push({ field, operator: "eq", value });
    }
  }
  return out;
}

describeIfConfigured("c3charts filter-shape discovery", () => {
  jest.setTimeout(60000);

  let currentRecordId = null;
  let baselineCount = 0;

  beforeAll(async () => {
    // Find a record on RELATED_MODULE that actually links back to a
    // CURRENT_MODULE record. Without a real link, every "filtered" count
    // would equal the unfiltered baseline by accident, defeating the test.
    const seed = await api({
      method: "GET",
      path: `/api/3/${RELATED_MODULE}?$limit=50&$relationships=true&$fsr_max_relation_count=10`,
    });
    const seedItems = (seed.json && seed.json["hydra:member"]) || [];
    for (const it of seedItems) {
      const back = it[CURRENT_MODULE];
      if (Array.isArray(back) && back.length > 0) {
        currentRecordId = back[0].uuid || (back[0]["@id"] || "").split("/").pop() || back[0];
        if (currentRecordId) break;
      }
    }
    if (!currentRecordId) {
      throw new Error(`no ${RELATED_MODULE} record links to a ${CURRENT_MODULE} record -- pick a different C3_TEST_RELATED`);
    }

    // Baseline: total records on the related module (no filter). Lets us
    // detect the false-positive case where a malformed filter is silently
    // dropped and SOAR returns the full collection.
    const all = await api({
      method: "POST",
      path: `/api/query/${RELATED_MODULE}?$limit=1&$relationships=true&$fsr_max_relation_count=100`,
      body: { aggregates: [{ operator: "count", field: "*", alias: "count" }] },
    });
    baselineCount = ((all.json && all.json["hydra:member"]) || [{}])[0].count || 0;
    console.log(
      `[filter-shapes] ${CURRENT_MODULE}/${currentRecordId} → ${RELATED_MODULE}; baseline (unfiltered) count=${baselineCount}`
    );
  });

  test("matrix: log every shape, classify by status + count", async () => {
    const rows = [];
    for (const filter of permutations(CURRENT_MODULE, currentRecordId)) {
      const res = await api({
        method: "POST",
        path: `/api/query/${RELATED_MODULE}?$limit=1&$relationships=true&$fsr_max_relation_count=100`,
        body: {
          logic: "AND",
          filters: [filter],
          aggregates: [{ operator: "count", field: "*", alias: "count" }],
        },
      });
      const items = (res.json && res.json["hydra:member"]) || [];
      const count = items[0] && typeof items[0].count === "number" ? items[0].count : null;
      const ok = res.status >= 200 && res.status < 300;
      const filtered = ok && count != null && count < baselineCount;
      const valuePreview = Array.isArray(filter.value)
        ? `[${String(filter.value[0]).slice(0, 12)}…]`
        : String(filter.value).slice(0, 18) + (String(filter.value).length > 18 ? "…" : "");
      rows.push({
        field: filter.field,
        op: filter.operator,
        val: valuePreview,
        status: res.status,
        count,
        // "filter": shape parsed AND narrowed the result set (real link)
        // "ignored": 2xx but returned baseline (filter silently dropped)
        // "reject": non-2xx
        verdict: !ok ? "reject" : filtered ? "filter" : "ignored",
        msg: ok ? "" : ((res.json && (res.json.message || res.json["hydra:description"])) || res.text.slice(0, 120)),
      });
    }
    console.table(rows);

    // We need at least one shape that genuinely filters (count < baseline).
    // The `filter` verdict -- not `ignored` -- proves the link works.
    const filtering = rows.filter((r) => r.verdict === "filter");
    if (filtering.length === 0) {
      console.error("[filter-shapes] NO shape narrowed the result set -- every accepted shape returned the baseline (likely silently ignored).");
    }
    expect(filtering.length).toBeGreaterThan(0);
  });

  test("filters are silently ignored unless `logic` is set on the body", async () => {
    const filter = { field: `${CURRENT_MODULE}.uuid`, operator: "in", value: [currentRecordId] };
    const without = await api({
      method: "POST",
      path: `/api/query/${RELATED_MODULE}?$limit=1`,
      body: { filters: [filter] },
    });
    const withLogic = await api({
      method: "POST",
      path: `/api/query/${RELATED_MODULE}?$limit=1`,
      body: { logic: "AND", filters: [filter] },
    });
    const wo = (without.json && without.json["hydra:totalItems"]) ?? null;
    const w = (withLogic.json && withLogic.json["hydra:totalItems"]) ?? null;
    console.log(`[filter-shapes] no-logic total=${wo}; with-logic total=${w}; baseline=${baselineCount}`);
    expect(wo).toBe(baselineCount); // omitting `logic` ⇒ filter ignored ⇒ baseline
    expect(w).toBeLessThan(baselineCount); // with `logic` ⇒ filter applied ⇒ narrowed
    expect(w).toBeGreaterThan(0);
  });
});
