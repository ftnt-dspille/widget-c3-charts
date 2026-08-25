"use strict";

// Regression: on a hard page refresh, c3.js is loaded asynchronously by the
// dynamic <script> tag in view.html. If the SOAR /api/query response resolves
// before c3 finishes downloading, the legacy renderChart path called
// c3.generate() while it was still undefined, the catch flipped noData=true,
// and the chart only appeared after the user clicked the widget refresh
// icon (by which time c3 had loaded).
//
// The fix is in view.controller.js: renderChart retries via $timeout while
// window.c3 is not yet available. These tests bootstrap the real controller
// against angular-mocks and verify both branches -- retry-then-render when c3
// arrives late, and render-immediately when c3 is already on window.

global.jasmine = global.jasmine || {};

require("angular");
require("angular-mocks");

angular.module("cybersponse", []); // eslint-disable-line no-undef

const widgetInfo = require("../widget/info.json");
const versionSlug = widgetInfo.version.replace(/\./g, "");
const ctrlName = `${widgetInfo.name}${versionSlug}DevCtrl`;

require("../widget/view.controller.js");

const ng = window.angular; // eslint-disable-line no-undef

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
                        }
                    };
                }
            };
        }
    };
}

function makeStubs(httpResolver) {
    return {
        $state: { current: { name: "main.viewPanel" }, params: { module: "alerts", id: "rec-1" } },
        $http: makeHttpStub(httpResolver),
        $resource: function () { return { save: function () { return { $promise: { then: function () { return { catch: function () { return { finally: function () {} }; } }; } } }; } }; },
        API: { QUERY: "/api/query/" },
        Query: function (q) { this.q = q; this.getQuery = function () { return q; }; },
        chartService: {
            buildAggregationQuery: function () { return { logic: "AND", filters: [], aggregates: [] }; },
            formatChartData: function () { return { data: { columns: [["x", 1]] } }; },
        },
        config: { dataMode: "aggregate", relatedModule: "alerts", groupByField: "severity", chartType: "pie", correlationValue: "test" },
    };
}

let $controller, $rootScope, $timeout;
beforeEach(() => {
    ng.mock.module("cybersponse");
    ng.mock.inject((_$controller_, _$rootScope_, _$timeout_) => {
        $controller = _$controller_;
        $rootScope = _$rootScope_;
        $timeout = _$timeout_;
    });
});

function instantiate(locals) {
    const $scope = $rootScope.$new();
    $controller(ctrlName, Object.assign({ $scope: $scope, $timeout: $timeout }, locals));
    return { $scope, $timeout };
}

function placeBindContainer(id) {
    while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
    const div = document.createElement("div");
    div.id = "c3Chart-" + id;
    document.body.appendChild(div);
}

describe(`${ctrlName} -- c3 load race`, () => {
    let originalC3;
    beforeEach(() => {
        originalC3 = window.c3;
        delete window.c3;
        // Force the legacy (no-connector) render path so the test exercises
        // c3.generate directly.
        delete window.c3chartsConnectors;
        placeBindContainer("test");
    });
    afterEach(() => {
        if (originalC3 === undefined) delete window.c3;
        else window.c3 = originalC3;
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
    });

    test("retries renderChart while window.c3 is undefined; renders once it loads", () => {
        const httpResolver = {};
        const stubs = makeStubs(httpResolver);
        const { $scope, $timeout } = instantiate(stubs);

        // Resolve /api/query.
        // init() retries up to 10× looking for a connector before falling
        // through to the legacy /api/query path. Flush those retries first.
        for (let i = 0; i < 12 && !httpResolver._ok; i++) $timeout.flush(50);
        expect(typeof httpResolver._ok).toBe("function");
        httpResolver._ok({ data: { "hydra:member": [{ count: 1, groupValue: "High" }] } });
        httpResolver._fin();
        $timeout.flush(0);

        // c3 still not on window: must not have rendered or flipped noData.
        expect($scope.noData).toBeFalsy();

        let generateCalled = 0;
        window.c3 = { generate: () => { generateCalled++; return { destroy: () => {} }; } };

        for (let i = 0; i < 10 && generateCalled === 0; i++) $timeout.flush(50);

        expect(generateCalled).toBe(1);
        expect($scope.noData).toBe(false);
    });

    test("two instances sharing one correlationValue bind to different divs", () => {
        // Regression: the bind div was id'd off config.correlationValue alone,
        // so a second placement carrying the same saved value made both
        // widgets resolve '#c3Chart-<id>' to the FIRST div -- last render won
        // and the other pane stayed blank.
        const bindtos = [];
        window.c3 = { generate: (cfg) => { bindtos.push(cfg.bindto); return { destroy: () => {} }; } };

        const made = [0, 1].map(() => {
            const httpResolver = {};
            const stubs = makeStubs(httpResolver);
            const inst = instantiate(stubs);
            return { httpResolver, ...inst };
        });

        const ids = made.map((m) => m.$scope.chartDomId);
        expect(ids[0]).not.toBe(ids[1]);

        made.forEach((m) => {
            const div = document.createElement("div");
            div.id = m.$scope.chartDomId;
            document.body.appendChild(div);
        });

        made.forEach((m) => {
            for (let i = 0; i < 12 && !m.httpResolver._ok; i++) m.$timeout.flush(50);
            m.httpResolver._ok({ data: { "hydra:member": [{ count: 1, groupValue: "High" }] } });
            m.httpResolver._fin();
            m.$timeout.flush(0);
        });

        expect(bindtos).toEqual(ids.map((id) => "#" + id));
    });

    test("when window.c3 is already present, renders on the first tick (no retry needed)", () => {
        let generateCalled = 0;
        window.c3 = { generate: () => { generateCalled++; return { destroy: () => {} }; } };

        const httpResolver = {};
        const stubs = makeStubs(httpResolver);
        const { $scope, $timeout } = instantiate(stubs);

        // init() retries up to 10× looking for a connector before falling
        // through to the legacy /api/query path. Flush those retries first.
        for (let i = 0; i < 12 && !httpResolver._ok; i++) $timeout.flush(50);
        expect(typeof httpResolver._ok).toBe("function");
        httpResolver._ok({ data: { "hydra:member": [{ count: 1, groupValue: "High" }] } });
        httpResolver._fin();
        $timeout.flush(0);

        expect(generateCalled).toBe(1);
        expect($scope.noData).toBe(false);
    });
});
