"use strict";

// The harness's root jest.config.js auto-discovers this widget as a project
// when `tests/` exists. This file just locks in the jsdom environment so the
// controller IIFEs (which call angular.module on a real DOM/global) execute.
module.exports = {
  testEnvironment: "jsdom",
  testEnvironmentOptions: { url: "http://localhost/c3Charts-dev/" },
  testMatch: ["<rootDir>/tests/**/*.test.js"],
};
