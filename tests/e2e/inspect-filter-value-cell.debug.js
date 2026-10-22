const { test, expect } = require("../../../../fortisoar-widget-harness/tests/e2e/_fixtures");

test.describe("cs-conditional filter value cell visibility", () => {
  test("inspect value cell for 'eq' operator (baseline)", async ({ page }) => {
    await page.goto("/");

    // Select c3charts widget
    const widgetInput = page.locator('input[placeholder*="widget"], input[type="text"]').first();
    await widgetInput.fill("c3charts");
    await page.waitForTimeout(600);

    // Click on c3charts in dropdown
    await page.locator("text=c3charts").first().click();
    await page.waitForTimeout(800);

    // Click Edit Config
    const editBtn = page.locator("button").filter({ hasText: "Edit Config" });
    await editBtn.click({ timeout: 3000 });
    await page.waitForTimeout(1200);

    console.log("\n===== EQ OPERATOR (baseline) =====");

    // Inspect the first value cell
    const valueCell = page.locator(".condition-div .col-md-5").first();
    const exists = await valueCell.count().catch(() => 0);
    console.log(`Value cell .col-md-5 exists: ${exists > 0}`);

    if (exists > 0) {
      const styles = await valueCell.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const comp = getComputedStyle(el);
        return {
          display: comp.display,
          visibility: comp.visibility,
          width: comp.width,
          height: comp.height,
          zIndex: comp.zIndex,
          position: comp.position,
          overflow: comp.overflow,
          opacity: comp.opacity,
          boundingRect: {
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          },
          html: el.outerHTML.substring(0, 300),
        };
      });
      console.log("EQ operator value cell styles:");
      console.log(JSON.stringify(styles, null, 2));

      // Check for directives
      const directives = await valueCell.evaluate((el) => {
        const attrs = Array.from(el.attributes).map((a) => a.name);
        return attrs.filter((a) => a.includes("cs-") || a.includes("data-") || a.includes("ng-"));
      });
      console.log("Directives/data attributes:", directives);
    }

    await page.waitForTimeout(1000);
  });

  test("inspect value cell for 'in' operator", async ({ page }) => {
    await page.goto("/");

    // Select c3charts widget
    const widgetInput = page.locator('input[placeholder*="widget"], input[type="text"]').first();
    await widgetInput.fill("c3charts");
    await page.waitForTimeout(600);

    // Click on c3charts in dropdown
    await page.locator("text=c3charts").first().click();
    await page.waitForTimeout(800);

    // Click Edit Config
    const editBtn = page.locator("button").filter({ hasText: "Edit Config" });
    await editBtn.click({ timeout: 3000 });
    await page.waitForTimeout(1200);

    console.log("\n===== IN OPERATOR (problematic) =====");

    // Find operator dropdown and change it to "in"
    const operatorSelect = page.locator("select").filter({ hasText: /eq|in|ne/ }).first();
    const operatorDropdown = page.locator(".condition-div select").first();

    if (await operatorDropdown.count()) {
      console.log("Changing operator to 'in'...");
      await operatorDropdown.selectOption("in");
      await page.waitForTimeout(800);

      // Now inspect the value cell
      const valueCell = page.locator(".condition-div .col-md-5").first();
      const exists = await valueCell.count().catch(() => 0);
      console.log(`Value cell .col-md-5 exists after 'in': ${exists > 0}`);

      if (exists > 0) {
        const styles = await valueCell.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          const comp = getComputedStyle(el);
          const operatorCell = el.parentElement?.querySelector(".col-md-3");
          const operatorRect = operatorCell ? operatorCell.getBoundingClientRect() : null;

          return {
            display: comp.display,
            visibility: comp.visibility,
            width: comp.width,
            height: comp.height,
            zIndex: comp.zIndex,
            position: comp.position,
            overflow: comp.overflow,
            opacity: comp.opacity,
            boundingRect: {
              top: rect.top,
              left: rect.left,
              width: rect.width,
              height: rect.height,
            },
            operatorCellRect: operatorRect ? {
              left: operatorRect.left,
              width: operatorRect.width,
            } : null,
            isOverlapped: operatorRect ? rect.left < (operatorRect.left + operatorRect.width) : null,
            html: el.outerHTML.substring(0, 300),
          };
        });
        console.log("IN operator value cell styles:");
        console.log(JSON.stringify(styles, null, 2));

        // Check for directives
        const directives = await valueCell.evaluate((el) => {
          const attrs = Array.from(el.attributes).map((a) => a.name);
          return attrs.filter((a) => a.includes("cs-") || a.includes("data-") || a.includes("ng-"));
        });
        console.log("Directives/data attributes:", directives);
      }

      // Check console for errors
      page.on("console", (msg) => {
        if (msg.type() === "error" || msg.type() === "warning") {
          console.log(`CONSOLE ${msg.type()}: ${msg.text()}`);
        }
      });
    }

    await page.waitForTimeout(1000);
  });
});
