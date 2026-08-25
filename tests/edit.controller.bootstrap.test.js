"use strict";

// DI bootstrap test for the c3charts edit controller.
//
// The class of bug this catches: a controller's $inject lists a name that
// isn't registered on the cybersponse module at modal-open time (e.g. a
// service that lives in widgetAssets/js/<x>.js but isn't <script>-tagged
// from view.html/edit.html). Pure-function unit tests miss this because
// they call the controller fn directly and never touch Angular's $injector.
//
// Approach: register a known allowlist of platform-provided services as
// $provide.value stubs, then ask the real $injector to instantiate the
// controller. If $inject contains anything outside core Angular + this
// allowlist, AngularJS throws "Unknown provider: …Provider <- …" and the
// test fails with a clear message naming the offender.

global.jasmine = global.jasmine || {}; // angular-mocks lifecycle gate

require("angular");
require("angular-mocks");

// `cybersponse` is the module widgets register against. Create it before
// the controller IIFE runs so its .controller(...) call lands here.
angular.module("cybersponse", []); // eslint-disable-line no-undef

// Derive the controller name from info.json so a version bump only touches
// info.json -- tests follow automatically. SOAR's harness suffixes "Dev"; the
// version dots are stripped (1.3.0 -> 130).
const widgetInfo = require("../widget/info.json");
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const versionSlug = widgetInfo.version.replace(/\./g, "");
const editCtrlName = `edit${cap(widgetInfo.name)}${versionSlug}DevCtrl`;

// Side-effect require -- registers the edit controller on cybersponse.
require("../widget/edit.controller.js");

const ng = window.angular; // eslint-disable-line no-undef
const ngModule = ng.mock.module;
const ngInject = ng.mock.inject;

// Allowlist mirroring what harness.module.js + the SOAR bundle provide at
// runtime. If a controller injects something not on this list (and not a
// core Angular built-in), instantiation will throw -- that's the bug we
// want to catch. Keep this list minimal so additions are deliberate.
const PLATFORM_STUBS = {
  appModulesService: { load: () => Promise.resolve([]) },
  modelMetadatasService: { getMetadataByModuleType: () => null },
  Entity: function () {
    this.fields = {};
    this.loadFields = () => Promise.resolve();
    this.getFormFieldsArray = () => [];
  },
  CommonUtils: { isUndefined: (v) => v === undefined, generateUUID: () => "uuid" },
  SORT_ORDER: [{ value: "ASC", label: "Ascending" }],
  $uibModalInstance: { close: () => {}, dismiss: () => {} },
  config: {},
  // ui.router providers -- present in the SOAR bundle, not in vanilla angular-mocks.
  $state: { current: { name: "" }, params: {} },
  $stateParams: {},
  picklistsService: { getPicklistByName: () => Promise.resolve([]) },
};

let $controller;

beforeEach(() => {
  ngModule("cybersponse", ($provide) => {
    for (const [name, value] of Object.entries(PLATFORM_STUBS)) {
      $provide.value(name, value);
    }
  });
  ngInject((_$controller_) => {
    $controller = _$controller_;
  });
});

describe(`${editCtrlName} -- applyExample sets widget title`, () => {
  test("clicking an example copies its title onto config.title", () => {
    const $rootScope = ng.injector(["ng"]).get("$rootScope");
    const $scope = $rootScope.$new();
    $controller(editCtrlName, { $scope: $scope });
    $scope.config.title = "Old title";
    // Use json mode so applyExample doesn't try to populate moduleFields,
    // which is only initialized after a real module-load tick.
    $scope.applyExample({ title: "Alerts by severity", config: { dataMode: "json" } });
    expect($scope.config.title).toBe("Alerts by severity");
  });

  test("the example's display title overrides any title embedded in ex.config", () => {
    const $rootScope = ng.injector(["ng"]).get("$rootScope");
    const $scope = $rootScope.$new();
    $controller(editCtrlName, { $scope: $scope });
    $scope.applyExample({ title: "Display title", config: { title: "Embedded title", dataMode: "json" } });
    expect($scope.config.title).toBe("Display title");
  });
});

describe(`${editCtrlName} -- DI bootstrap`, () => {
  test("instantiates against the cybersponse injector with only platform stubs", () => {
    const $rootScope = ng.injector(["ng"]).get("$rootScope");
    // We pass $scope and the modal locals as `locals` so the test doesn't
    // depend on $rootScope mocking -- every other dep MUST resolve through
    // the injector. That's what enforces the contract.
    let instance;
    expect(() => {
      instance = $controller(editCtrlName, {
        $scope: $rootScope.$new(),
        // $uibModalInstance + config are also "locals" in real SOAR (passed
        // by $uibModal.open), so we keep them in PLATFORM_STUBS to assert
        // they're declared correctly in $inject.
      });
    }).not.toThrow();
    expect(instance).toBeDefined();
  });
});
