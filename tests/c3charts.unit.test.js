"use strict";

// Pure-JS unit tests for the c3charts widget -- no SOAR, no angular bootstrap.
// We load the widget source files, capture their angular registrations via a
// minimal shim, and test the service factory directly. This keeps the tests
// fast and CI-friendly while still exercising the actual production code
// (not a hand-copied parallel implementation).

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const WIDGET_DIR = path.resolve(
    __dirname,
    "..",
    "widget"
);

// --- Angular shim: capture factory(name, fn) registrations -----------------
function makeAngularShim() {
    const factories = {};
    const angular = {
        copy: (v) => JSON.parse(JSON.stringify(v)),
        module() {
            return {
                factory(name, defOrFn) {
                    // Service can be registered as factory(name, [deps..., fn])
                    // or factory(name, fn). Normalize.
                    const fn = Array.isArray(defOrFn) ? defOrFn[defOrFn.length - 1] : defOrFn;
                    factories[name] = fn;
                    return this;
                },
                controller() { return this; }
            };
        }
    };
    return { angular, factories };
}

function loadWidgetService(modelMetadatas) {
    // chartService.buildAggregationQuery now delegates to the standalone
    // chartQuery.js module via window.c3chartsChartQuery -- load that into
    // the same vm context first so the delegation resolves. (chartQuery.js
    // is a UMD that attaches to `self`/`this` in the browser; we map that
    // to a fresh `window` global here.)
    const queryWindow = {};
    const queryCtx = { window: queryWindow, self: queryWindow, console };
    vm.createContext(queryCtx);
    vm.runInContext(
        fs.readFileSync(path.join(WIDGET_DIR, "widgetAssets", "js", "chartQuery.js"), "utf8"),
        queryCtx
    );

    const src = fs.readFileSync(
        path.join(WIDGET_DIR, "widgetAssets", "js", "chartService.js"),
        "utf8"
    );
    const { angular, factories } = makeAngularShim();
    const ctx = { angular, console, window: queryWindow };
    vm.createContext(ctx);
    vm.runInContext(src, ctx);
    // chartService factory's $inject deps aren't actually exercised by the
    // pure helpers we test, so stubs are fine.
    const stubDeps = [
        /* $q */ null,
        /* $http */ null,
        /* API */ {},
        /* Query */ function () {},
        /* Entity */ function () {},
        /* appModulesService */ {},
        /* modelMetadatasService */ modelMetadatas || {}
    ];
    return factories.chartService.apply(null, stubDeps);
}

function loadConnectorRegistry() {
    // Loads index.js (registry UMD) + c3Connectors.js + d3Connectors.js
    // into a fresh vm context. Stubs c3/d3 globals because their render
    // paths aren't exercised here. Returns { registry, ctx }.
    const root = {};
    const ctx = {
        window: root, self: root, console,
        c3: { generate: () => ({ destroy: () => {} }) },
        d3: { max: () => 1, scaleSequential: () => () => '#000', interpolateOrRd: () => '#000', interpolateGreens: () => '#000', select: () => ({ append: () => ({ attr: () => ({}), }) }) },
    };
    // The connector files reference `root.c3chartsConnectors` and
    // `root.c3` -- stash those on `self` so the IIFE wrappers find them.
    Object.assign(root, { c3: ctx.c3, d3: ctx.d3 });
    vm.createContext(ctx);
    vm.runInContext(
        fs.readFileSync(path.join(WIDGET_DIR, "widgetAssets", "js", "connectors", "index.js"), "utf8"),
        ctx
    );
    vm.runInContext(
        fs.readFileSync(path.join(WIDGET_DIR, "widgetAssets", "js", "connectors", "c3Connectors.js"), "utf8"),
        ctx
    );
    // d3Connectors.js calls into d3 at module top-level (var d3 = root.d3) --
    // safe because we stubbed it. Loading it only registers; rendering would
    // need a richer d3 stub which we skip for these tests.
    vm.runInContext(
        fs.readFileSync(path.join(WIDGET_DIR, "widgetAssets", "js", "connectors", "d3Connectors.js"), "utf8"),
        ctx
    );
    return { registry: root.c3chartsConnectors, ctx };
}

function loadExampleCatalog() {
    const src = fs.readFileSync(
        path.join(WIDGET_DIR, "widgetAssets", "js", "exampleCatalog.js"),
        "utf8"
    );
    const ctx = { window: {}, console };
    vm.createContext(ctx);
    vm.runInContext(src, ctx);
    return ctx.window.c3ChartsExamples;
}

describe("chartService.buildAggregationQuery", () => {
    let service;
    beforeAll(() => { service = loadWidgetService(); });

    test("scoped: adds <module>.uuid filter when currentModule + recordId provided", () => {
        const q = service.buildAggregationQuery(
            { groupByField: "name", customFilters: { limit: 1000 } },
            "alerts",
            "rec-123"
        );
        expect(q.logic).toBe("AND");
        const scopeFilter = q.filters.find((f) => f.field === "alerts.uuid");
        expect(scopeFilter).toEqual({ field: "alerts.uuid", operator: "in", value: ["rec-123"] });
    });

    // A relation attribute is NOT always named after the module it points at.
    // Stock modules make them coincide (alerts.incidents -> incidents), which
    // hid this for a long time; ZTPF does not (ztpfRunGroups -> ztpf_run_groups)
    // and SOAR rejects the whole query with "Field:ztpf_run_groups does not
    // exist in module definition". Live-verified against 8.0.0: with the
    // attribute name and operator `in`, a 1-device run group aggregates to
    // exactly 1 device; with `eq` the filter is silently ignored and the whole
    // module comes back.
    test("scoped: names the RELATION ATTRIBUTE, not the target module type", () => {
        const svc = loadWidgetService({
            getMetadataByModuleType(type) {
                if (type !== "ztpf_devices") return null;
                return { attributes: [
                    { name: "name", type: "string" },
                    { name: "status", type: "picklists" },
                    { name: "ztpfRunGroups", type: "ztpf_run_groups" }
                ] };
            }
        });
        const q = svc.buildAggregationQuery(
            { groupByField: "status", relatedModule: "ztpf_devices", customFilters: {} },
            "ztpf_run_groups",
            "80e14c9f-0000-0000-0000-000000000000"
        );
        const scope = q.filters.find((f) => String(f.field).indexOf(".uuid") !== -1);
        expect(scope.field).toBe("ztpfRunGroups.uuid");
        expect(scope.operator).toBe("in");
        expect(q.filters.some((f) => f.field === "ztpf_run_groups.uuid")).toBe(false);
    });

    // Metadata shape captured from a live 8.0 ZTPF box. Regression: Stack
    // Series By = Device (a lookup) went out as bare `groupby ztpfDevices`,
    // which /api/query answers with a 500 -- the stacked chart never drew.
    const ztpMeta = {
        getMetadataByModuleType(type) {
            if (type === "ztpf_device_automation_steps") return { attributes: [
                { name: "name", type: "string", formType: "text" },
                { name: "queueStatus", type: "picklists", formType: "picklist" },
                { name: "ztpfDevices", type: "ztpf_devices", formType: "lookup",
                  dataSource: { model: "ztpf_devices" } },
            ] };
            if (type === "ztpf_devices") return { displayName: "{{ name }}", attributes: [] };
            return null;
        }
    };
    const aggFields = (q) => Object.fromEntries(q.aggregates.map((a) => [a.alias, a.field]));

    test("stacked: a lookup series groups by the target's display field", () => {
        const q = loadWidgetService(ztpMeta).buildAggregationQuery({
            relatedModule: "ztpf_device_automation_steps", customFilters: {},
            groupByField: "queueStatus", secondaryGroupByField: "ztpfDevices",
        });
        expect(aggFields(q).seriesValue).toBe("ztpfDevices.name");
        // picklist found by metadata, not by the field name containing "status"
        expect(aggFields(q).groupValue).toBe("queueStatus.itemValue");
        expect(aggFields(q).color).toBe("queueStatus.color");
    });

    test("stacked: a picklist series requests its color via seriesColor", () => {
        const q = loadWidgetService(ztpMeta).buildAggregationQuery({
            relatedModule: "ztpf_device_automation_steps", customFilters: {},
            groupByField: "ztpfDevices", secondaryGroupByField: "queueStatus",
        });
        expect(aggFields(q).seriesValue).toBe("queueStatus.itemValue");
        expect(aggFields(q).seriesColor).toBe("queueStatus.color");
    });

    test("stacked: a lookup series does not request seriesColor", () => {
        const q = loadWidgetService(ztpMeta).buildAggregationQuery({
            relatedModule: "ztpf_device_automation_steps", customFilters: {},
            groupByField: "queueStatus", secondaryGroupByField: "ztpfDevices",
        });
        expect(aggFields(q).seriesColor).toBeUndefined();
        expect(aggFields(q).seriesValue).toBe("ztpfDevices.name");
    });

    test("a lookup primary group-by also gets the display field", () => {
        const q = loadWidgetService(ztpMeta).buildAggregationQuery({
            relatedModule: "ztpf_device_automation_steps", customFilters: {},
            groupByField: "ztpfDevices",
        });
        expect(aggFields(q).groupValue).toBe("ztpfDevices.name");
    });

    test("a scalar whose type names no module is not mistaken for a lookup", () => {
        const q = loadWidgetService(ztpMeta).buildAggregationQuery({
            relatedModule: "ztpf_device_automation_steps", customFilters: {},
            groupByField: "name",
        });
        expect(aggFields(q).groupValue).toBe("name");
    });

    test("scoped: falls back to the module type when metadata cannot answer", () => {
        const svc = loadWidgetService({ getMetadataByModuleType: () => null });
        const q = svc.buildAggregationQuery(
            { groupByField: "status", relatedModule: "ztpf_devices", customFilters: {} },
            "alerts",
            "rec-1"
        );
        expect(q.filters.find((f) => f.field === "alerts.uuid").operator).toBe("in");
    });

    test("unscoped: no <module>.uuid filter when scope args are absent", () => {
        const q = service.buildAggregationQuery(
            { groupByField: "name", customFilters: { limit: 1000 } },
            null,
            null
        );
        expect(q.logic).toBe("AND");
        // No filter should reference a "<module>.uuid" path.
        expect((q.filters || []).some((f) => /\.uuid$/.test(f.field))).toBe(false);
        // count + groupby aggregates still emitted.
        const ops = q.aggregates.map((a) => a.operator).sort();
        expect(ops).toEqual(["count", "groupby"]);
    });

    test("unscoped: omitting either arg leaves the filter off", () => {
        const q1 = service.buildAggregationQuery({ groupByField: "name", customFilters: {} }, "alerts", null);
        const q2 = service.buildAggregationQuery({ groupByField: "name", customFilters: {} }, null, "rec-123");
        expect((q1.filters || []).some((f) => /\.uuid$/.test(f.field))).toBe(false);
        expect((q2.filters || []).some((f) => /\.uuid$/.test(f.field))).toBe(false);
    });

    test("malformed sort entries (string 'ASC') are scrubbed before send", () => {
        // Regression: edit.controller seeds customFilters.sort = ['ASC'].
        // chartService must drop bare-string entries; otherwise SOAR 400s.
        const q = service.buildAggregationQuery(
            { groupByField: "name", customFilters: { limit: 1000, sort: ["ASC"] } },
            null,
            null
        );
        expect(Array.isArray(q.sort) ? q.sort.some((s) => typeof s === "string") : false).toBe(false);
    });

    test("picklist groupby uses .itemValue + adds color/orderIndex aggregates", () => {
        const q = service.buildAggregationQuery(
            { groupByField: "severity", customFilters: { limit: 1000 } },
            null,
            null
        );
        const groupByAgg = q.aggregates.find((a) => a.alias === "groupValue");
        expect(groupByAgg.field).toBe("severity.itemValue");
        expect(q.aggregates.some((a) => a.alias === "color")).toBe(true);
        expect(q.aggregates.some((a) => a.alias === "orderIndex")).toBe(true);
        // Sort is set by the picklist branch.
        expect(q.sort).toEqual([{ field: "severity.orderIndex", direction: "ASC" }]);
    });
});

describe("chartService chart-type compatibility classes", () => {
    let service;
    beforeAll(() => { service = loadWidgetService(); });

    test("classOfChartType returns the correct group", () => {
        expect(service.classOfChartType("pie")).toBe("categorical");
        expect(service.classOfChartType("donut")).toBe("categorical");
        expect(service.classOfChartType("bar")).toBe("categorical");
        expect(service.classOfChartType("horizontal-bar")).toBe("categorical");
        expect(service.classOfChartType("line")).toBe("timeseries");
        expect(service.classOfChartType("stacked-bar")).toBe("stacked");
        expect(service.classOfChartType("nope")).toBe(null);
    });

    test("compatibleChartTypes returns the full class for a member", () => {
        const compat = service.compatibleChartTypes("pie");
        expect(compat).toContain("pie");
        expect(compat).toContain("donut");
        expect(compat).toContain("bar");
        expect(compat).toContain("horizontal-bar");
    });

    test("compatibleChartTypes is a defensive copy (caller can mutate)", () => {
        const a = service.compatibleChartTypes("pie");
        a.push("nope");
        const b = service.compatibleChartTypes("pie");
        expect(b).not.toContain("nope");
    });
});

describe("chartService.formatChartData with override type", () => {
    let service;
    beforeAll(() => { service = loadWidgetService(); });

    const rows = [
        { groupValue: "high", count: 5 },
        { groupValue: "low", count: 2 }
    ];

    test("uses overrideType when provided (viewer switcher)", () => {
        const out = service.formatChartData(rows, { chartType: "pie" }, "bar");
        expect(out.data.type).toBe("bar");
        expect(out.axis).toBeDefined();
        expect(out.axis.x.type).toBe("category");
    });

    test("horizontal-bar maps to c3 bar with axis.rotated=true", () => {
        const out = service.formatChartData(rows, { chartType: "horizontal-bar" });
        expect(out.data.type).toBe("bar");
        expect(out.axis.rotated).toBe(true);
    });

    test("falls back to config.chartType when overrideType missing", () => {
        const out = service.formatChartData(rows, { chartType: "donut" });
        expect(out.data.type).toBe("donut");
        expect(out.donut).toBeDefined();
    });
});

describe("example catalog", () => {
    let catalog;
    beforeAll(() => { catalog = loadExampleCatalog(); });

    test("loads a non-empty array", () => {
        expect(Array.isArray(catalog)).toBe(true);
        expect(catalog.length).toBeGreaterThan(0);
    });

    test("every entry has the required shape", () => {
        for (const ex of catalog) {
            expect(typeof ex.id).toBe("string");
            expect(typeof ex.title).toBe("string");
            expect(Array.isArray(ex.appliesTo)).toBe(true);
            expect(ex.appliesTo.length).toBeGreaterThan(0);
            expect(ex.config).toBeDefined();
            expect(["json", "aggregate"]).toContain(ex.config.dataMode);
            if (ex.config.dataMode === "aggregate") {
                expect(typeof ex.config.relatedModule).toBe("string");
                expect(typeof ex.config.chartType).toBe("string");
                // groupByField is required for c3 categorical/stacked/gauge
                // chart types but not for d3 connectors that derive their
                // own dimensions (mitre-heatmap, calendar-heatmap). The
                // connector registry is the source of truth, but we don't
                // bootstrap angular here -- list the connector ids that
                // legitimately omit groupByField.
                const NO_GROUPBY = ["mitre-heatmap", "calendar-heatmap"];
                if (NO_GROUPBY.indexOf(ex.config.chartType) === -1) {
                    expect(typeof ex.config.groupByField).toBe("string");
                }
            }
        }
    });

    test("filter-by-module: alerts entries surface when module=alerts", () => {
        const filtered = catalog.filter((ex) => ex.appliesTo.includes("alerts"));
        expect(filtered.length).toBeGreaterThan(0);
        // None of the alerts entries should leak entries scoped to other modules.
        for (const ex of filtered) {
            expect(ex.appliesTo).toContain("alerts");
        }
    });

    test("ids are unique", () => {
        const ids = catalog.map((e) => e.id);
        expect(new Set(ids).size).toBe(ids.length);
    });
});

// ---- Connector registry --------------------------------------------------
describe("connector registry", () => {
    let registry;
    beforeAll(() => { registry = loadConnectorRegistry().registry; });

    test("exposes register/get/list/ids", () => {
        expect(typeof registry.register).toBe("function");
        expect(typeof registry.get).toBe("function");
        expect(typeof registry.list).toBe("function");
        expect(typeof registry.ids).toBe("function");
    });

    test("registers all shipped c3 + d3 connectors", () => {
        const ids = registry.ids();
        // c3 set
        ["pie", "donut", "bar", "horizontal-bar", "line", "area",
         "stacked-bar", "stacked-area", "gauge"].forEach((id) => {
            expect(ids).toContain(id);
        });
        // d3 set
        expect(ids).toContain("mitre-heatmap");
        expect(ids).toContain("calendar-heatmap");
    });

    test("get returns the registered connector by id", () => {
        const pie = registry.get("pie");
        expect(pie).not.toBeNull();
        expect(pie.id).toBe("pie");
        expect(pie.engine).toBe("c3");
        expect(Array.isArray(pie.needs)).toBe(true);
    });

    test("get returns null for unknown id", () => {
        expect(registry.get("does-not-exist")).toBeNull();
    });

    test("register is idempotent on id collision", () => {
        const before = registry.list().length;
        registry.register({ id: "pie", name: "DUPE", engine: "c3", render: () => {} });
        const after = registry.list().length;
        expect(after).toBe(before);
        // Original wins; the dupe must NOT have replaced it.
        expect(registry.get("pie").name).not.toBe("DUPE");
    });

    test("ignores registrations missing an id", () => {
        const before = registry.list().length;
        registry.register({});
        registry.register(null);
        registry.register({ name: "no-id" });
        expect(registry.list().length).toBe(before);
    });

    test("list returns a defensive copy (caller mutation doesn't affect registry)", () => {
        const a = registry.list();
        a.push({ id: "junk" });
        expect(registry.list().length).toBe(a.length - 1);
    });

    test("gauge connector ships defaultsByModule + defaultsForModule()", () => {
        const gauge = registry.get("gauge");
        expect(gauge.defaultsByModule).toBeDefined();
        expect(typeof gauge.defaultsForModule).toBe("function");
        expect(gauge.defaultsForModule("alerts")).toEqual({
            groupByField: "ackSlaStatus", gaugeNumeratorValue: "Met",
        });
        expect(gauge.defaultsForModule("incidents").groupByField).toBe("state");
        expect(gauge.defaultsForModule("nope")).toBeNull();
    });

    test("d3 connectors expose loadData + demoFixture", () => {
        ["mitre-heatmap", "calendar-heatmap"].forEach((id) => {
            const c = registry.get(id);
            expect(c.engine).toBe("d3");
            expect(typeof c.loadData).toBe("function");
            expect(typeof c.demoFixture).toBe("function");
        });
    });
});

// ---- chartService formatter branches -------------------------------------
describe("chartService.formatChartData -- gauge", () => {
    let service;
    beforeAll(() => { service = loadWidgetService(); });

    test("emits 0% gauge for empty rows", () => {
        const out = service.formatChartData([], { chartType: "gauge", gaugeNumeratorValue: "Met" });
        expect(out.data.type).toBe("gauge");
        expect(out.data.columns[0][1]).toBe(0);
    });

    test("uses exact gaugeNumeratorValue match for numerator", () => {
        const rows = [
            { groupValue: "Met", count: 75 },
            { groupValue: "Missed", count: 25 },
        ];
        const out = service.formatChartData(rows, { chartType: "gauge", gaugeNumeratorValue: "Met" });
        expect(out.data.columns[0][0]).toBe("Met");
        expect(out.data.columns[0][1]).toBe(75); // 75/100 = 75%
    });

    test("falls back to positive-status hint when no exact match", () => {
        const rows = [
            { groupValue: "Open", count: 30 },
            { groupValue: "Closed", count: 70 },
        ];
        // No gaugeNumeratorValue specified -- should pick "Closed" via hint list.
        const out = service.formatChartData(rows, { chartType: "gauge" });
        expect(out.data.columns[0][0]).toBe("Closed");
        expect(out.data.columns[0][1]).toBe(70);
    });

    test("falls back to first row when neither exact nor hint matches", () => {
        const rows = [
            { groupValue: "Alpha", count: 4 },
            { groupValue: "Beta", count: 6 },
        ];
        const out = service.formatChartData(rows, { chartType: "gauge" });
        expect(out.data.columns[0][0]).toBe("Alpha");
        expect(out.data.columns[0][1]).toBe(40);
    });
});

describe("chartService.formatChartData -- pivotForStacked", () => {
    let service;
    beforeAll(() => { service = loadWidgetService(); });

    test("two-dimensional groupby produces one column per series + groups", () => {
        const rows = [
            { groupValue: "High",   seriesValue: "Open",   count: 10 },
            { groupValue: "High",   seriesValue: "Closed", count: 5 },
            { groupValue: "Medium", seriesValue: "Open",   count: 20 },
            { groupValue: "Medium", seriesValue: "Closed", count: 15 },
        ];
        const out = service.formatChartData(rows, {
            chartType: "stacked-bar",
            secondaryGroupByField: "status",
        });
        expect(out.data.type).toBe("bar");
        expect(out.data.groups[0]).toEqual(["Open", "Closed"]);
        // X categories
        expect(out.axis.x.categories).toEqual(["High", "Medium"]);
        // Series columns: each is [name, ...counts in xCategory order]
        const open = out.data.columns.find((c) => c[0] === "Open");
        const closed = out.data.columns.find((c) => c[0] === "Closed");
        expect(open).toEqual(["Open", 10, 20]);
        expect(closed).toEqual(["Closed", 5, 15]);
    });

    test("missing cells fill in as 0", () => {
        const rows = [
            { groupValue: "A", seriesValue: "X", count: 7 },
            { groupValue: "B", seriesValue: "Y", count: 3 },
        ];
        const out = service.formatChartData(rows, {
            chartType: "stacked-bar", secondaryGroupByField: "s",
        });
        const x = out.data.columns.find((c) => c[0] === "X");
        const y = out.data.columns.find((c) => c[0] === "Y");
        // X has only A=7 → [X,7,0]; Y has only B=3 → [Y,0,3]
        expect(x).toEqual(["X", 7, 0]);
        expect(y).toEqual(["Y", 0, 3]);
    });

    test("topN collapses long-tail X buckets into Other", () => {
        const rows = [
            { groupValue: "A", seriesValue: "S", count: 100 },
            { groupValue: "B", seriesValue: "S", count: 80 },
            { groupValue: "C", seriesValue: "S", count: 5 },
            { groupValue: "D", seriesValue: "S", count: 3 },
            { groupValue: "E", seriesValue: "S", count: 1 },
        ];
        const out = service.formatChartData(rows, {
            chartType: "stacked-bar", secondaryGroupByField: "s", topN: 2,
        });
        expect(out.axis.x.categories).toEqual(["A", "B", "Other"]);
        const s = out.data.columns.find((c) => c[0] === "S");
        // A=100, B=80, Other=5+3+1=9
        expect(s).toEqual(["S", 100, 80, 9]);
    });

    test("stacked series take the picklist color keyed by seriesValue", () => {
        const rows = [
            { groupValue: "dev1", seriesValue: "Canceled", count: 2, seriesColor: "#808080" },
            { groupValue: "dev1", seriesValue: "Complete", count: 3, seriesColor: "#48f209" },
            { groupValue: "dev2", seriesValue: "Fail",     count: 1, seriesColor: "#ea0707" },
        ];
        const out = service.formatChartData(rows, {
            chartType: "stacked-bar", secondaryGroupByField: "status",
        });
        // Series colors keyed by the stack dimension, not the X bucket.
        expect(out.data.colors).toEqual({
            Canceled: "#808080",
            Complete: "#48f209",
            Fail:     "#ea0707",
        });
        // No primary-group color function (that path is single-dimension only).
        expect(out.data.color).toBeUndefined();
    });

    test("stacked without seriesColor leaves c3's default palette", () => {
        const rows = [
            { groupValue: "dev1", seriesValue: "Canceled", count: 2 },
            { groupValue: "dev1", seriesValue: "Complete", count: 3 },
        ];
        const out = service.formatChartData(rows, {
            chartType: "stacked-bar", secondaryGroupByField: "status",
        });
        expect(out.data.colors).toBeUndefined();
    });
});

describe("chartService.formatChartData -- single-dim topN", () => {
    let service;
    beforeAll(() => { service = loadWidgetService(); });

    test("collapses tail into Other and preserves the kept order desc", () => {
        const rows = [
            { groupValue: "Splunk",   count: 31 },
            { groupValue: "Armis",    count: 938 },
            { groupValue: "Sentinel", count: 22 },
            { groupValue: "Cortex",   count: 9 },
            { groupValue: "Elastic",  count: 14 },
        ];
        const out = service.formatChartData(rows, { chartType: "bar", topN: 2 });
        // Sorted desc, then top-2 kept + Other -- one series over the categories.
        expect(out.axis.x.categories).toEqual(["Armis", "Splunk", "Other"]);
        expect(out.data.columns).toEqual([["Count", 938, 31, 22 + 9 + 14]]);
    });

    test("topN is a no-op when count <= topN", () => {
        const rows = [
            { groupValue: "A", count: 5 },
            { groupValue: "B", count: 2 },
        ];
        const out = service.formatChartData(rows, { chartType: "bar", topN: 5 });
        expect(out.axis.x.categories).toEqual(["A", "B"]);
    });

    test("topN <= 0 / unset is a no-op", () => {
        const rows = [
            { groupValue: "A", count: 5 },
            { groupValue: "B", count: 2 },
            { groupValue: "C", count: 1 },
        ];
        const out = service.formatChartData(rows, { chartType: "bar" });
        expect(out.axis.x.categories.length).toBe(3);
    });
});

describe("chartService.formatChartData -- single-dim axis charts", () => {
    let service;
    beforeAll(() => { service = loadWidgetService(); });

    const rows = [
        { groupValue: "Canceled", count: 2, color: "#808080" },
        { groupValue: "Complete", count: 2, color: "#48f209" },
        { groupValue: "Fail",     count: 1, color: "#ea0707" },
    ];

    // Regression: the pie shape ([label, count] per group) on an axis chart
    // made N one-point series -- every bar in slot 0, only the first label on
    // the axis, tooltip title "0".
    test.each(["bar", "horizontal-bar", "line"])("%s: one series, one category per group", (type) => {
        const out = service.formatChartData(rows, { chartType: type });
        expect(out.data.columns).toEqual([["Count", 2, 2, 1]]);
        expect(out.axis.x.categories).toEqual(["Canceled", "Complete", "Fail"]);
        expect(out.legend).toEqual({ show: false });
    });

    test("bars keep their picklist color per category", () => {
        const out = service.formatChartData(rows, { chartType: "horizontal-bar" });
        expect(out.data.colors).toBeUndefined();
        expect(out.data.color("#000", { index: 0 })).toBe("#808080");
        expect(out.data.color("#000", { index: 2 })).toBe("#ea0707");
        expect(out.data.color("#000", "Count")).toBe("#000");
    });

    test("tooltip title is the category name, not its index", () => {
        const out = service.formatChartData(rows, { chartType: "bar" });
        expect(out.tooltip.format.title(1)).toBe("Complete");
    });

    test("count axis ticks whole numbers only", () => {
        const out = service.formatChartData(rows, { chartType: "horizontal-bar" });
        expect(out.axis.y.tick.values).toEqual([0, 1, 2]);
        expect(out.axis.y.tick.format(0.2)).toBe("");
        expect(out.axis.y.tick.format(2)).toBe(2);
    });

    test("large counts leave tick placement to c3 but still blank fractions", () => {
        const big = [{ groupValue: "A", count: 400 }, { groupValue: "B", count: 12 }];
        const out = service.formatChartData(big, { chartType: "bar" });
        expect(out.axis.y.tick.values).toBeUndefined();
        expect(out.axis.y.tick.format(12.5)).toBe("");
    });

    test("stacked count axis sizes to the tallest stack, not the tallest segment", () => {
        const rows2 = [
            { groupValue: "Complete", seriesValue: "dev1", count: 3 },
            { groupValue: "Complete", seriesValue: "dev2", count: 4 },
        ];
        const out = service.formatChartData(rows2, { chartType: "stacked-bar", secondaryGroupByField: "device" });
        expect(out.axis.y.tick.values).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    });

    test("hideLegend / hideAxisLabel strip those labels", () => {
        const out = service.formatChartData(rows, { chartType: "pie", hideLegend: true });
        expect(out.legend).toEqual({ show: false });
        const bar = service.formatChartData(rows, { chartType: "bar", hideAxisLabel: true });
        expect(bar.axis.y.label).toBeUndefined();
        expect(bar.axis.y.tick).toBeDefined();
        const plain = service.formatChartData(rows, { chartType: "pie" });
        expect(plain.legend).toBeUndefined();
        expect(service.formatChartData(rows, { chartType: "bar" }).axis.y.label).toBe("Count");
    });

    test("pie keeps one column per slice", () => {
        const out = service.formatChartData(rows, { chartType: "pie" });
        expect(out.data.columns).toEqual([["Canceled", 2], ["Complete", 2], ["Fail", 1]]);
        expect(out.data.colors).toEqual({ Canceled: "#808080", Complete: "#48f209", Fail: "#ea0707" });
    });
});
