"use strict";
// Regression test for the cs-conditional filter row showing "[object Object]"
// when a richtext field (e.g. alerts.description) is selected with the Equals
// operator. Two fixes are exercised:
//   1) populateFieldLists coerces richtext/html types to text before handing
//      the field map to cs-conditional.
//   2) On edit-controller load, any saved customFilters row whose `value` is
//      an object on a now-text field is reset to '' (or filtered to strings)
//      so a previously-poisoned saved config doesn't keep showing the bug.
//
// Ported from the hand-rolled page.goto("/") original onto the hermetic
// mountC3Charts primitive + platform stubs so it never leaks an un-snapshotted
// /api/3 path to the proxy (see c3charts-helpers.js).

const { test, expect } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");
const {
  mountC3Charts,
  stubAggregateQuery,
  DEFAULT_CONFIG,
  MODEL_METADATA,
} = require("./c3charts-helpers");

// Clone MODEL_METADATA and inject a realistic richtext description field on the
// alerts module (SOAR shape: type:"string" + formType:"richtext"). The widget's
// populateFieldLists must coerce this to text before cs-conditional sees it.
function metadataWithRichtext() {
  const meta = JSON.parse(JSON.stringify(MODEL_METADATA));
  const alerts = meta["hydra:member"].find((m) => m.module === "alerts");
  alerts.attributes.push({
    "@type": "AttribModelMetadata",
    uuid: "description-uuid",
    name: "description",
    type: "string",
    formType: "richtext",
    descriptions: { singular: "Description" },
    displayName: "{{ description }}",
    readable: true,
    writeable: true,
  });
  return meta;
}

// Wait for populateFieldLists to fill the alerts module field map on the edit
// modal scope, then return it.
async function waitForModuleFields(page) {
  await page.waitForFunction(() => {
    const wrap = document.querySelector("#edit-modal-body");
    if (!wrap) return false;
    const ng = window.angular;
    let s = ng.element(wrap.firstChild).scope();
    while (s && !s.moduleFields) s = s.$parent;
    return (
      s && s.moduleFields && s.moduleFields["alerts"]
      && Object.keys(s.moduleFields["alerts"]).length > 0
    );
  }, { timeout: 12000 });
  return page.evaluate(() => {
    const wrap = document.querySelector("#edit-modal-body");
    const ng = window.angular;
    let s = ng.element(wrap.firstChild).scope();
    while (s && !s.moduleFields) s = s.$parent;
    const out = [];
    const fields = s.moduleFields["alerts"] || {};
    Object.keys(fields).forEach((name) => {
      const f = fields[name];
      if (!f) return;
      if (f.type === "richtext" || f.type === "html"
        || f.formType === "richtext" || f.formType === "html") {
        out.push({ name, type: f.type, formType: f.formType });
      }
    });
    return out;
  });
}

test.describe("c3charts richtext filter coercion", () => {
  test("populateFieldLists coerces richtext/html → text", async ({ page }) => {
    await stubAggregateQuery(page);
    const w = await mountC3Charts(page, {
      config: DEFAULT_CONFIG,
      apiOverrides: { model_metadatas: metadataWithRichtext() },
    });
    await w.openEditModal();
    const leaks = await waitForModuleFields(page);
    expect(leaks, `richtext/html field types leaked into the filter UI:\n${JSON.stringify(leaks, null, 2)}`).toEqual([]);
    // Sanity: the description field made it into the map as a text field, so
    // the coercion actually ran rather than the field silently vanishing.
    const description = await page.evaluate(() => {
      const wrap = document.querySelector("#edit-modal-body");
      const ng = window.angular;
      let s = ng.element(wrap.firstChild).scope();
      while (s && !s.moduleFields) s = s.$parent;
      return (s.moduleFields["alerts"] || {})["description"]
        ? { type: s.moduleFields["alerts"]["description"].type, formType: s.moduleFields["alerts"]["description"].formType }
        : null;
    });
    expect(description, "description field missing from moduleFields after populateFieldLists").toBeTruthy();
    expect(description.type).toBe("text");
    expect(description.formType).toBe("text");
  });

  test("stale customFilters row with object value gets sanitized", async ({ page }) => {
    // Seed a poisoned saved config: a filter row on `description` whose value is
    // an object -- the exact shape the bug used to leave behind. After the
    // controller boots and populateFieldLists sanitizes, the row's value should
    // be a plain string (and definitely not survive as "[object Object]").
    const poisoned = {
      ...DEFAULT_CONFIG,
      groupByField: "severity",
      customFilters: {
        logic: "AND",
        limit: 1000,
        filters: [
          { field: "description", operator: "eq", value: { mdText: "x", html: "<p>x</p>" } },
        ],
      },
    };
    await stubAggregateQuery(page);
    const w = await mountC3Charts(page, {
      config: poisoned,
      apiOverrides: { model_metadatas: metadataWithRichtext() },
    });
    await w.openEditModal();
    await waitForModuleFields(page);

    const sanitized = await page.evaluate(() => {
      const wrap = document.querySelector("#edit-modal-body");
      const ng = window.angular;
      let s = ng.element(wrap.firstChild).scope();
      while (s && !s.config) s = s.$parent;
      const filters = s && s.config && s.config.customFilters
        && s.config.customFilters.filters || [];
      const desc = filters.find((f) => f.field === "description");
      return desc ? { value: desc.value, valueType: typeof desc.value } : null;
    });

    expect(sanitized, "description row missing from customFilters after load").toBeTruthy();
    // Value should now be a string (likely empty), never an object.
    expect(sanitized.valueType).toBe("string");

    // Final guard: no input in the modal renders "[object Object]".
    // (The fixture afterEach also enforces this page-wide.)
    const offenders = await page.evaluate(() => {
      return Array.from(document.querySelectorAll("input, textarea"))
        .map((el) => ({ value: el.value, name: el.name || el.id || "(unnamed)" }))
        .filter((x) => x.value === "[object Object]");
    });
    expect(offenders, JSON.stringify(offenders, null, 2)).toEqual([]);
  });
});
