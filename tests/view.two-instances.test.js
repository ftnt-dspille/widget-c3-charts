"use strict";

// Regression: two C3 Charts widgets placed on ONE page rendered into a single
// container. The chart div was id'd off the SAVED config
// (id="c3Chart-{{config.correlationValue}}"), so two placements carrying the
// same correlationValue -- which is what you get when the second widget is
// configured from a copy of the first -- produced two divs with the same id.
// document.querySelector then returned the FIRST one for both controllers:
// whichever rendered last won, and the other pane sat blank with its footer
// still drawn.
//
// Unlike the sibling controller tests, this one compiles the REAL view.html so
// the assertion is about the actual page DOM: two widgets, two distinct
// containers, and each controller binding c3 to its OWN element.

global.jasmine = global.jasmine || {};

require("angular");
require("angular-mocks");

angular.module("cybersponse", []); // eslint-disable-line no-undef

const fs = require("fs");
const path = require("path");

const widgetInfo = require("../widget/info.json");
const versionSlug = widgetInfo.version.replace(/\./g, "");
const ctrlName = `${widgetInfo.name}${versionSlug}DevCtrl`;

require("../widget/view.controller.js");

const ng = window.angular; // eslint-disable-line no-undef

// The real template, minus its <script> tags -- those pull c3 off a CDN and
// load the widgetAssets bundles, neither of which jsdom should attempt.
const VIEW_HTML = fs
    .readFileSync(path.join(__dirname, "..", "widget", "view.html"), "utf8")
    .replace(/<script[\s\S]*?<\/script>/g, "");

function makeHttpStub(httpResolver) {
    return {
        post: function () {
            return {
                then: function (ok) {
                    httpResolver._ok = ok;
                    return {
                        catch: function (er) {
                            httpResolver._er = er;
                            return { finally: function (f) { httpResolver._fin = f; return this; } };
                        },
                    };
                },
            };
        },
    };
}

// Both placements deliberately carry the SAME correlationValue -- that is the
// collision the fix has to survive.
const SHARED_CORRELATION_VALUE = "same-saved-uuid";

function makeStubs(httpResolver, title) {
    return {
        $state: { current: { name: "main.viewPanel" }, params: { module: "ztpfDevices", id: "rec-1" } },
        $http: makeHttpStub(httpResolver),
        $resource: function () { return { save: function () { return { $promise: { then: function () { return { catch: function () { return { finally: function () {} }; } }; } } }; } }; },
        API: { QUERY: "/api/query/" },
        Query: function (q) { this.q = q; this.getQuery = function () { return q; }; },
        chartService: {
            buildAggregationQuery: function () { return { logic: "AND", filters: [], aggregates: [] }; },
            formatChartData: function () { return { data: { columns: [["x", 1]] } }; },
        },
        config: {
            title: title,
            dataMode: "aggregate",
            relatedModule: title,
            groupByField: "status",
            chartType: "pie",
            correlationValue: SHARED_CORRELATION_VALUE,
        },
    };
}

let $controller, $rootScope, $timeout, $compile;
beforeEach(() => {
    ng.mock.module("cybersponse");
    ng.mock.inject((_$controller_, _$rootScope_, _$timeout_, _$compile_) => {
        $controller = _$controller_;
        $rootScope = _$rootScope_;
        $timeout = _$timeout_;
        $compile = _$compile_;
    });
});

// Mount one widget the way the host does: a fresh scope, the controller on it,
// then the real template compiled against that scope, appended to the page.
function mountWidget(page, title) {
    const httpResolver = {};
    const $scope = $rootScope.$new();
    $controller(ctrlName, Object.assign({ $scope: $scope, $timeout: $timeout }, makeStubs(httpResolver, title)));
    // Wrap: the template starts with a comment node, so compiling it bare
    // and appending el[0] would append only that comment.
    const el = $compile('<div class="widget-host">' + VIEW_HTML + "</div>")($scope);
    page.appendChild(el[0]);
    $scope.$digest();
    return { $scope, httpResolver, el };
}

function settle(w) {
    // init() retries up to 10x looking for a connector before falling through
    // to the legacy /api/query path. Flush those, then resolve the query.
    for (let i = 0; i < 12 && !w.httpResolver._ok; i++) $timeout.flush(50);
    w.httpResolver._ok({ data: { "hydra:member": [{ count: 3, groupValue: "Complete" }] } });
    w.httpResolver._fin();
    w.$scope.$digest();
    $timeout.flush(0);
}

describe(`${ctrlName} -- two widgets on one page`, () => {
    let page, originalC3, bindtos;

    beforeEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        page = document.createElement("div");
        document.body.appendChild(page);
        // Force the legacy (no-connector) render path so c3.generate is what
        // receives the bind target.
        delete window.c3chartsConnectors;
        originalC3 = window.c3;
        bindtos = [];
        window.c3 = {
            generate: (cfg) => {
                bindtos.push(cfg.bindto);
                return { destroy: () => {} };
            },
        };
    });

    afterEach(() => {
        if (originalC3 === undefined) delete window.c3;
        else window.c3 = originalC3;
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
    });

    test("each widget gets its own chart container in the page DOM", () => {
        const devices = mountWidget(page, "ztpfDevices");
        const steps = mountWidget(page, "ztpfDeviceAutomationSteps");
        settle(devices);
        settle(steps);

        const containers = Array.from(page.querySelectorAll("[id^='c3Chart-']"));
        expect(containers).toHaveLength(2);
        const ids = containers.map((c) => c.id);
        expect(new Set(ids).size).toBe(2);
    });

    test("each widget binds c3 to its OWN container, not the first one", () => {
        const devices = mountWidget(page, "ztpfDevices");
        const steps = mountWidget(page, "ztpfDeviceAutomationSteps");
        settle(devices);
        settle(steps);

        expect(bindtos).toHaveLength(2);
        expect(new Set(bindtos).size).toBe(2);
        expect(bindtos).toEqual([
            "#" + devices.$scope.chartDomId,
            "#" + steps.$scope.chartDomId,
        ]);

        // And every bind target actually resolves to an element that lives
        // inside its own widget -- the pre-fix failure was both selectors
        // resolving to the SAME node.
        const resolved = bindtos.map((sel) => page.querySelector(sel));
        expect(resolved[0]).toBeTruthy();
        expect(resolved[1]).toBeTruthy();
        expect(resolved[0]).not.toBe(resolved[1]);
    });
});
