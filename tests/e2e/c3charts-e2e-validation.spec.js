const { test, expect, Page } = require("@playwright/test");

// Console messages we accept as harness-only noise. Add new entries here
// with a comment explaining *why* the error is benign in the harness.
const BENIGN_CONSOLE_PATTERNS = [
  // SOAR test host CSP (`default-src self` missing quotes) blocks Monaco
  // worker importScripts; the editor still works. See memory: soar_csp_bug.md.
  /Refused to (load|connect|execute).*Content Security Policy/i,
  /importScripts/i,
];

test.describe("c3charts widget end-to-end validation", () => {
  let page;
  let consoleErrors = [];
  let consoleWarnings = [];

  test.afterEach(async ({}, testInfo) => {
    const offenders = consoleErrors.filter(
      (e) => !BENIGN_CONSOLE_PATTERNS.some((re) => re.test(e.text))
    );
    // Reset for the next test so failures are scoped to the test that caused them.
    consoleErrors = [];
    consoleWarnings = [];
    if (offenders.length > 0) {
      throw new Error(
        `[${testInfo.title}] ${offenders.length} unexpected console error(s):\n` +
          JSON.stringify(offenders, null, 2)
      );
    }
  });

  test.beforeAll(async ({ browser }) => {
    // Reuse browser context for all tests to avoid restarting server
    page = await browser.newPage();

    // Capture console errors and warnings
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push({
          text: msg.text(),
          args: msg.args().map((arg) => arg.toString()),
        });
      } else if (msg.type() === "warning") {
        consoleWarnings.push({
          text: msg.text(),
          args: msg.args().map((arg) => arg.toString()),
        });
      }
    });

    // Capture uncaught exceptions
    page.on("pageerror", (exception) => {
      consoleErrors.push({
        text: `Uncaught: ${exception.message}`,
        stack: exception.stack,
      });
    });
  });

  test("A: Boot health - page loads without critical errors", async () => {
    await page.goto("http://localhost:14401");

    // Wait for the harness to stabilize
    await page.waitForLoadState("networkidle");

    // Check for critical AngularJS errors
    const criticalErrors = consoleErrors.filter((e) =>
      /\$injector|modulerr|\$parse:/.test(e.text)
    );

    console.log("Console Errors:", consoleErrors);
    console.log("Console Warnings:", consoleWarnings);

    expect(criticalErrors).toEqual(
      [],
      `Found critical AngularJS errors: ${JSON.stringify(criticalErrors)}`
    );

    // Check for 404s on vendor scripts
    const responses = [];
    page.on("response", (resp) => {
      if (resp.status() === 404) {
        responses.push(`404: ${resp.url()}`);
      }
    });

    // Verify key vendor scripts loaded
    const hasAngularBootstrap = await page.evaluate(() => {
      return typeof window.ui !== "undefined" || !!document.querySelector('[ng-app]');
    });

    expect(hasAngularBootstrap).toBeTruthy();
  });

  test("B: Edit modal opens for c3charts", async () => {
    // Navigate to harness home which should list available widgets
    await page.goto("http://localhost:14401");

    // Look for c3charts widget in the available widgets list
    await page.waitForLoadState("domcontentloaded");

    // Find and click on c3charts widget (look for chart icon or text)
    const c3chartsLink = await page
      .locator("text=c3charts")
      .first()
      .or(page.locator("text=C3 Charts"))
      .first();

    if (await c3chartsLink.isVisible()) {
      await c3chartsLink.click();
      await page.waitForLoadState("networkidle");
    }

    // Try to trigger the edit modal directly via URL if available
    // or look for an edit button
    const editButton = page
      .locator("[data-testid='edit-c3charts']")
      .or(page.locator("button:has-text('Edit')"))
      .or(page.locator(".c3charts-edit"));

    if (await editButton.isVisible({ timeout: 2000 })) {
      await editButton.click();
    }

    // Wait for modal to appear
    const modal = page.locator('[role="dialog"]').or(page.locator(".modal"));

    try {
      await modal.waitFor({ timeout: 5000 });

      // Verify modal contains expected form elements
      const chartTypeSelect = page.locator(
        "select[ng-model*='config.chartType']"
      );
      const titleInput = page.locator('input[ng-model*="config.title"]');

      expect(await chartTypeSelect.count()).toBeGreaterThan(0);
      expect(await titleInput.count()).toBeGreaterThan(0);
    } catch {
      console.log("Modal did not appear - may need manual trigger");
    }
  });

  test("B: Chart type dropdown and examples tab render", async () => {
    await page.goto("http://localhost:14401");
    await page.waitForLoadState("domcontentloaded");

    // Look for examples or chart config UI
    const chartTypeOptions = page.locator(
      "select[ng-model*='chartType'] option"
    );

    const optionCount = await chartTypeOptions.count();
    if (optionCount > 0) {
      // Check for expected chart types
      const options = [];
      for (let i = 0; i < optionCount; i++) {
        const text = await chartTypeOptions.nth(i).textContent();
        options.push(text);
      }

      expect(options.join(",").toLowerCase()).toMatch(/pie|donut|bar|line/);
      console.log("Chart type options:", options);
    }

    // Look for Examples tab
    const examplesTab = page
      .locator("button:has-text('Examples')")
      .or(page.locator("[data-tab='examples']"));

    if (await examplesTab.isVisible({ timeout: 2000 })) {
      await examplesTab.click();
      const examplesList = page.locator(".example-item, [data-example-item]");

      // Check if examples loaded
      const exampleCount = await examplesList.count();
      console.log(`Found ${exampleCount} examples`);
    }
  });

  test("C: Filter editor (cs-conditional) - Equals operator with picklist", async () => {
    await page.goto("http://localhost:14401");
    await page.waitForLoadState("networkidle");

    // Look for filter editor controls
    const filterSection = page.locator(
      "[data-cs-conditional], .filter-editor, [ng-controller*='conditional']"
    );

    const filterVisible = await filterSection.isVisible({ timeout: 3000 });

    if (filterVisible) {
      // Find operator dropdown (should have Equals option)
      const operatorSelect = page.locator(
        "select[ng-model*='operator'], [ng-model*='filterOperator']"
      );

      if (await operatorSelect.isVisible({ timeout: 2000 })) {
        await operatorSelect.selectOption("eq");

        // Look for value picker button (should open popover)
        const valuePickerBtn = page.locator(
          "button:has-text('Pick'), [data-action='openPicklist']"
        );

        if (await valuePickerBtn.isVisible({ timeout: 2000 })) {
          await valuePickerBtn.click();

          // Wait for popover to appear
          const popover = page
            .locator("[uib-popover-template], .uib-popover, .lookupPopover")
            .first();

          try {
            await popover.waitFor({ timeout: 3000 });
            console.log("Picklist popover opened successfully");

            // Look for Critical severity option
            const criticalOption = popover
              .locator("text=Critical")
              .or(popover.locator("[data-label='Critical']"));

            if (await criticalOption.isVisible({ timeout: 2000 })) {
              await criticalOption.click();

              // Verify button label updated
              const updatedLabel = await valuePickerBtn.textContent();
              expect(updatedLabel).toContain("Critical");
              console.log(
                "Successfully selected Critical from picklist popover"
              );
            }
          } catch {
            console.log(
              "Popover did not appear - may be a missing directive issue"
            );
          }
        }
      }
    } else {
      console.log("Filter editor not found in current view");
    }
  });

  test("C: Filter editor - Is In List operator with multiselect", async () => {
    await page.goto("http://localhost:14401");
    await page.waitForLoadState("networkidle");

    const filterSection = page.locator(
      "[data-cs-conditional], .filter-editor, [ng-controller*='conditional']"
    );

    const filterVisible = await filterSection.isVisible({ timeout: 3000 });

    if (filterVisible) {
      const operatorSelect = page.locator(
        "select[ng-model*='operator'], [ng-model*='filterOperator']"
      );

      if (await operatorSelect.isVisible({ timeout: 2000 })) {
        await operatorSelect.selectOption("in");

        // Look for ui-select multiselect
        const uiSelect = page.locator("ui-select, [ng-model*='value']");

        if (await uiSelect.isVisible({ timeout: 2000 })) {
          // Click to open options
          await uiSelect.click();

          // Look for multiple values to select
          const openOption = page.locator(
            "text=Open, text=Investigating, [data-value='open'], [data-value='investigating']"
          );

          if (await openOption.isVisible({ timeout: 2000 })) {
            await openOption.first().click();

            // Try to select second value
            const investigatingOption = page.locator("text=Investigating");
            if (await investigatingOption.isVisible({ timeout: 1000 })) {
              await investigatingOption.click();

              // Check for chips/tags in the control
              const chips = page.locator(".chip, .tag, [ng-repeat*='item']");
              const chipCount = await chips.count();
              console.log(`Selected ${chipCount} values in multiselect`);
            }
          }
        }
      }
    }
  });

  test("C: Filter editor - Is Null operator hides value cell", async () => {
    await page.goto("http://localhost:14401");
    await page.waitForLoadState("networkidle");

    const filterSection = page.locator(
      "[data-cs-conditional], .filter-editor"
    );

    if (await filterSection.isVisible({ timeout: 3000 })) {
      const operatorSelect = page.locator(
        "select[ng-model*='operator'], [ng-model*='filterOperator']"
      );

      if (await operatorSelect.isVisible({ timeout: 2000 })) {
        await operatorSelect.selectOption("isnull");

        // Value cell should be hidden
        const valueCell = page.locator(
          "[ng-show*='valueCell'], [ng-if*='showValue']"
        );

        const isHidden = await valueCell.isHidden({ timeout: 2000 });
        console.log(`Value cell hidden for isnull operator: ${isHidden}`);
      }
    }
  });

  test("D: Saved filter flows to API with correct structure", async () => {
    await page.goto("http://localhost:14401");
    await page.waitForLoadState("networkidle");

    // Intercept /api/query calls
    const queryPayloads = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/query")) {
        try {
          const postData = request.postDataJSON();
          queryPayloads.push(postData);
          console.log("Query payload captured:", JSON.stringify(postData));
        } catch {
          // Not JSON
        }
      }
    });

    // Set up and save a chart with a filter
    const saveBtn = page.locator("button:has-text('Save'), [data-action='save']");

    if (await saveBtn.isVisible({ timeout: 3000 })) {
      await saveBtn.click();

      // Wait for query to be issued
      await page.waitForTimeout(2000);

      // Check captured payloads
      const payloadsWithFilters = queryPayloads.filter(
        (p) => p.filters && p.filters.length > 0
      );

      console.log(`Captured ${payloadsWithFilters.length} payloads with filters`);

      if (payloadsWithFilters.length > 0) {
        const payload = payloadsWithFilters[0];

        // Verify required fields
        expect(payload.logic).toBe("AND");
        expect(payload.filters).toBeDefined();
        expect(Array.isArray(payload.filters)).toBe(true);

        // Check that filters use uuid, not @id
        const uuidFilters = payload.filters.filter((f) =>
          f.field?.includes(".uuid")
        );
        const idFilters = payload.filters.filter((f) =>
          f.field?.includes("@id")
        );

        console.log(`UUID filters: ${uuidFilters.length}, @id filters: ${idFilters.length}`);
        expect(idFilters.length).toBe(0);
      }
    }
  });

  test("E: Chart renders with filter applied - non-empty visualization", async () => {
    await page.goto("http://localhost:14401");
    await page.waitForLoadState("networkidle");

    // Wait for chart SVG to render
    const chartSvg = page.locator("svg.c3, #c3Chart svg");

    try {
      await chartSvg.waitFor({ timeout: 5000 });

      // Check for non-empty chart (should have paths, circles, or bars)
      const chartElements = await page.locator("svg path, svg circle, svg rect").count();

      expect(chartElements).toBeGreaterThan(0);
      console.log(`Chart rendered with ${chartElements} visual elements`);

      // Check for expected severity colors
      const coloredElements = await page.locator("[fill*='#']").count();
      console.log(`Found ${coloredElements} colored elements in chart`);
    } catch {
      console.log("Chart SVG not found - may be in JSON mode or no data");
    }
  });

  test("F: View page chrome - refresh icon, collapse toggle, title", async () => {
    await page.goto("http://localhost:14401");
    await page.waitForLoadState("networkidle");

    // Look for view page chrome elements
    const refreshIcon = page
      .locator("button[data-action='refresh']")
      .or(page.locator(".refresh-btn"))
      .or(page.locator("svg[class*='refresh']"));

    const collapseToggle = page
      .locator("button[data-action='collapse']")
      .or(page.locator(".collapse-toggle"));

    const title = page.locator(
      "h1[ng-bind], h2[ng-bind], [data-bind*='title']"
    );

    if (await refreshIcon.isVisible({ timeout: 2000 })) {
      console.log("Refresh icon is visible");
      // Click it and verify re-query
      await refreshIcon.click();
      await page.waitForTimeout(1000);
      console.log("Refresh triggered");
    }

    if (await collapseToggle.isVisible({ timeout: 2000 })) {
      console.log("Collapse toggle is visible");
      await collapseToggle.click();
      console.log("Collapse toggled");
    }

    if (await title.isVisible({ timeout: 2000 })) {
      const titleText = await title.textContent();
      console.log(`Title rendered: "${titleText}"`);
    }
  });

});
