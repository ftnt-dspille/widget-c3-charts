"use strict";
// Regression test for the cs-conditional filter row showing "[object Object]"
// when a richtext field (e.g. alerts.description) is selected with the Equals
// operator. Two fixes are exercised:
//   1) populateFieldLists coerces richtext/html types to text before handing
//      the field map to cs-conditional.
//   2) On edit-controller load, any saved customFilters row whose `value` is
//      an object on a now-text field is reset to '' (or filtered to strings)
//      so a previously-poisoned saved config doesn't keep showing the bug.

const { test, expect } = require(
  "../../../../fortisoar-widget-harness/tests/e2e/_fixtures"
);

async function openC3ChartsEditModal(page, savedConfig) {
  const resp = await page.request.get("/_fsr/widgets");
  const { widgets } = await resp.json();
  const c3 = widgets.find((w) => w.name === "c3Charts");
  expect(c3, "c3Charts widget not registered").toBeTruthy();
  await page.addInitScript(({ id, cfg }) => {
    localStorage.setItem("harness.widget", id);
    if (cfg) localStorage.setItem("harness:config:" + id, JSON.stringify(cfg));
  }, { id: c3.id, cfg: savedConfig || null });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[ng-controller*='c3Charts']", {
    state: "visible",
    timeout: 15000,
  });
  await page.locator("#edit-config").click();
  await page.waitForFunction(() => {
    const b = document.querySelector("#edit-modal-body");
    return b && b.firstChild && b.firstChild.firstChild;
  }, { timeout: 10000 });
}

async function pickAlertsRelatedModule(page) {
  await page.evaluate(() => {
    const wrap = document.querySelector("#edit-modal-body").firstChild;
    const ng = window.angular;
    let s = (wrap.firstChild && ng.element(wrap.firstChild).scope())
      || ng.element(wrap).scope();
    while (s && !s.config) s = s.$parent;
    s.$apply(() => {
      s.config.dataMode = "aggregate";
      s.config.relatedModule = "alerts";
      if (typeof s.onRelatedModuleChange === "function") s.onRelatedModuleChange();
    });
  });
  // Wait for populateFieldLists -> moduleFields["alerts"] to fill.
  await page.waitForFunction(() => {
    const wrap = document.querySelector("#edit-modal-body").firstChild;
    const ng = window.angular;
    let s = (wrap.firstChild && ng.element(wrap.firstChild).scope())
      || ng.element(wrap).scope();
    while (s && !s.moduleFields) s = s.$parent;
    return s && s.moduleFields
      && s.moduleFields["alerts"]
      && Object.keys(s.moduleFields["alerts"]).length > 0;
  }, { timeout: 12000 });
}

async function readModuleFieldLeaks(page) {
  return page.evaluate(() => {
    const wrap = document.querySelector("#edit-modal-body").firstChild;
    const ng = window.angular;
    let s = (wrap.firstChild && ng.element(wrap.firstChild).scope())
      || ng.element(wrap).scope();
    while (s && !s.moduleFields) s = s.$parent;
    if (!s || !s.moduleFields) return [];
    const out = [];
    Object.keys(s.moduleFields).forEach((mod) => {
      const fields = s.moduleFields[mod] || {};
      Object.keys(fields).forEach((name) => {
        const f = fields[name];
        if (!f) return;
        if (f.type === "richtext" || f.type === "html"
          || f.formType === "richtext" || f.formType === "html") {
          out.push({ module: mod, name: name, type: f.type, formType: f.formType });
        }
      });
    });
    return out;
  });
}

test.describe("c3charts richtext filter coercion", () => {
  test("populateFieldLists coerces richtext/html → text", async ({ page }) => {
    await openC3ChartsEditModal(page);
    await pickAlertsRelatedModule(page);
    const leaks = await readModuleFieldLeaks(page);
    expect(leaks, `richtext/html field types leaked into the filter UI:\n${JSON.stringify(leaks, null, 2)}`).toEqual([]);
  });

  test("stale customFilters row with object value gets sanitized", async ({ page }) => {
    // Seed localStorage with a poisoned saved config: a filter row on
    // `description` whose value is an object -- the exact shape the bug used
    // to leave behind. After the controller boots and populateFieldLists
    // sanitizes, the row's value should be a plain string (and definitely
    // not survive as the literal "[object Object]" in any input).
    const poisoned = {
      dataMode: "aggregate",
      relatedModule: "alerts",
      chartType: "pie",
      groupByField: "severity",
      customFilters: {
        logic: "AND",
        limit: 1000,
        filters: [
          { field: "description", operator: "eq", value: { mdText: "x", html: "<p>x</p>" } },
        ],
      },
    };
    await openC3ChartsEditModal(page, poisoned);
    // Wait for the field-list async work to finish (sanitization happens after
    // crEntity.loadFields() resolves inside populateFieldLists).
    await page.waitForFunction(() => {
      const wrap = document.querySelector("#edit-modal-body").firstChild;
      const ng = window.angular;
      let s = (wrap.firstChild && ng.element(wrap.firstChild).scope())
        || ng.element(wrap).scope();
      while (s && !s.moduleFields) s = s.$parent;
      return s && s.moduleFields && s.moduleFields["alerts"]
        && Object.keys(s.moduleFields["alerts"]).length > 0;
    }, { timeout: 12000 });

    const sanitized = await page.evaluate(() => {
      const wrap = document.querySelector("#edit-modal-body").firstChild;
      const ng = window.angular;
      let s = (wrap.firstChild && ng.element(wrap.firstChild).scope())
        || ng.element(wrap).scope();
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
