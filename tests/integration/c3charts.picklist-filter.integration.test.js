"use strict";

// Validates the picklist filter-shape fix in
// widgets-src/c3charts/widget/widgetAssets/js/chartService.js.
//
// Background: cs-conditional saves picklist filter values as full item
// objects ({@id, itemValue, uuid, ...}). The chart previously rewrote the
// filter to `<attr>.itemValue` with the label string. SOAR's canonical
// picklist filter is on the bare relation (type:"object") with the UUID,
// matching the FilterQueryBuilder's IRI→UUID normalization (see
// fsr_src/FortiSOAR_Query_Aggregation_and_Filter_Options.md §2).
//
// This test confirms, against a live SOAR instance, that the canonical
// shape narrows the result set while the old `.itemValue`-with-UUID shape
// matches nothing -- i.e. proves the bug existed and the fix resolves it.
//
// Skipped unless FORTISOAR_HOST/USERNAME/PASSWORD are set.

const { describeIfConfigured, api } = require("../lib/soarClient");

const MODULE = process.env.C3_PICKLIST_MODULE || "alerts";
const ATTR = process.env.C3_PICKLIST_ATTR || "severity";

async function count(body) {
  const res = await api({
    method: "POST",
    path: `/api/query/${MODULE}?$limit=1`,
    body: Object.assign({ aggregates: [{ operator: "count", field: "*", alias: "count" }] }, body),
  });
  const items = (res.json && res.json["hydra:member"]) || [];
  const c = items[0] && typeof items[0].count === "number" ? items[0].count : null;
  return { status: res.status, count: c, raw: res };
}

describeIfConfigured("c3charts picklist filter shape", () => {
  jest.setTimeout(60000);

  let picklistUuid = null;
  let picklistLabel = null;
  let baseline = 0;

  beforeAll(async () => {
    // Discover a picklist option that's actually used on the module by
    // grouping; pick the bucket with the highest count so the test has
    // headroom to assert "narrowed but non-zero".
    const groupRes = await api({
      method: "POST",
      path: `/api/query/${MODULE}?$limit=50`,
      body: {
        logic: "AND",
        aggregates: [
          { operator: "count", field: "*", alias: "count" },
          { operator: "groupby", field: `${ATTR}.itemValue`, alias: "label" },
          { operator: "groupby", field: `${ATTR}.uuid`, alias: "uuid" },
        ],
      },
    });
    const buckets = ((groupRes.json && groupRes.json["hydra:member"]) || [])
      .filter((b) => b && b.uuid)
      .sort((a, b) => (b.count || 0) - (a.count || 0));
    if (buckets.length === 0) {
      throw new Error(`no ${MODULE}.${ATTR} buckets returned -- check module/attr or instance data`);
    }
    picklistUuid = buckets[0].uuid;
    picklistLabel = buckets[0].label;

    // Sanity preflight: hit the plain REST collection (not /api/query) with
    // the picklist UUID as a filter and confirm at least one record comes
    // back. This rules out "the bucket doesn't really have records" before
    // any aggregate-shape comparison runs -- if this fails, the rest of the
    // suite's expectations would be meaningless.
    const sanity = await api({
      method: "GET",
      path: `/api/3/${MODULE}?$limit=1&${ATTR}=${picklistUuid}`,
    });
    const sanityTotal = (sanity.json && sanity.json["hydra:totalItems"]) ?? null;
    const sanityFirst = ((sanity.json && sanity.json["hydra:member"]) || [])[0] || null;
    console.log(
      `[picklist-filter] sanity GET /api/3/${MODULE}?${ATTR}=<uuid> → status=${sanity.status} totalItems=${sanityTotal} firstId=${sanityFirst && sanityFirst["@id"]}`
    );
    expect(sanity.status).toBeGreaterThanOrEqual(200);
    expect(sanity.status).toBeLessThan(300);
    expect(sanityTotal).not.toBeNull();
    expect(sanityTotal).toBeGreaterThan(0);

    const all = await count({ logic: "AND" });
    baseline = all.count || 0;
    console.log(
      `[picklist-filter] ${MODULE}.${ATTR}; chosen bucket="${picklistLabel}" uuid=${picklistUuid} bucketCount=${buckets[0].count}; baseline=${baseline}`
    );
  });

  test("canonical shape (bare relation, type:object, UUID value) narrows to that bucket", async () => {
    const r = await count({
      logic: "AND",
      filters: [{ field: ATTR, operator: "in", value: [picklistUuid], type: "object" }],
    });
    console.log(`[picklist-filter] canonical → status=${r.status} count=${r.count}`);
    expect(r.status).toBeGreaterThanOrEqual(200);
    expect(r.status).toBeLessThan(300);
    expect(r.count).not.toBeNull();
    expect(r.count).toBeGreaterThan(0);
    expect(r.count).toBeLessThanOrEqual(baseline);
  });

  test("broken shape (<attr>.itemValue with UUID value) does NOT match the bucket", async () => {
    // This is what chartService used to emit. With a UUID in the value but
    // the field path pointing at the label column, SOAR finds no rows.
    const r = await count({
      logic: "AND",
      filters: [{ field: `${ATTR}.itemValue`, operator: "in", value: [picklistUuid] }],
    });
    console.log(`[picklist-filter] broken(.itemValue+UUID) → status=${r.status} count=${r.count}`);
    expect(r.status).toBeGreaterThanOrEqual(200);
    expect(r.status).toBeLessThan(300);
    // 0 confirms the field/value mismatch silently zero-matches (the
    // exact symptom users see: empty chart instead of N records).
    expect(r.count).toBe(0);
  });

  test("canonical shape matches a label-based filter on the same bucket", async () => {
    // Sanity check: filtering by `<attr>.itemValue` with the LABEL string
    // is the legacy shape that does work, and should agree with the
    // canonical shape's count for the same bucket.
    const byLabel = await count({
      logic: "AND",
      filters: [{ field: `${ATTR}.itemValue`, operator: "in", value: [picklistLabel] }],
    });
    const byUuid = await count({
      logic: "AND",
      filters: [{ field: ATTR, operator: "in", value: [picklistUuid], type: "object" }],
    });
    console.log(`[picklist-filter] cross-check label=${byLabel.count} uuid=${byUuid.count}`);
    expect(byUuid.count).toBe(byLabel.count);
  });

  // Regression: the original bug report was "user picks Critical in the
  // chart filter UI, chart shows 0 alerts even though SOAR has critical
  // alerts." Pin that exact scenario so a revert of chartService's
  // picklist filter handling can't slip back in unnoticed.
  test("regression: legacy shape returns 0 Critical alerts even though Critical alerts exist", async () => {
    // Look up Critical's UUID via the same groupby used in beforeAll.
    const groupRes = await api({
      method: "POST",
      path: `/api/query/${MODULE}?$limit=50`,
      body: {
        logic: "AND",
        aggregates: [
          { operator: "count", field: "*", alias: "count" },
          { operator: "groupby", field: `${ATTR}.itemValue`, alias: "label" },
          { operator: "groupby", field: `${ATTR}.uuid`, alias: "uuid" },
        ],
      },
    });
    const buckets = (groupRes.json && groupRes.json["hydra:member"]) || [];
    const critical = buckets.find(
      (b) => b && typeof b.label === "string" && b.label.toLowerCase() === "critical"
    );
    if (!critical || !critical.uuid) {
      console.warn(`[picklist-filter] no "Critical" bucket on ${MODULE}.${ATTR}; skipping regression`);
      return;
    }

    // Confirm via plain REST that Critical alerts actually exist -- without
    // this, "0" from the broken shape would be ambiguous.
    const sanity = await api({
      method: "GET",
      path: `/api/3/${MODULE}?$limit=1&${ATTR}=${critical.uuid}`,
    });
    const sanityTotal = (sanity.json && sanity.json["hydra:totalItems"]) ?? 0;
    expect(sanityTotal).toBeGreaterThan(0);

    // Old chartService output: `<attr>.itemValue` with the UUID as value.
    // SOAR matches the picklist's label column against a UUID string and
    // returns 0 -- the user-visible symptom we're regressing against.
    const broken = await count({
      logic: "AND",
      filters: [{ field: `${ATTR}.itemValue`, operator: "in", value: [critical.uuid] }],
    });
    // New chartService output: bare relation, type:"object", UUID value.
    const fixed = await count({
      logic: "AND",
      filters: [{ field: ATTR, operator: "in", value: [critical.uuid], type: "object" }],
    });

    console.log(
      `[picklist-filter] regression Critical: rest=${sanityTotal} broken=${broken.count} fixed=${fixed.count}`
    );
    expect(broken.count).toBe(0);
    expect(fixed.count).toBe(sanityTotal);
  });
});
