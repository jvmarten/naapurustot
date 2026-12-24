import { test, expect } from '@playwright/test';

async function waitForDataLoaded(page: import('@playwright/test').Page) {
  await page.waitForSelector('[data-testid="app-root"][data-loaded="true"]', { timeout: 30000 });
}

/** Wait for map tiles to settle — the canvas keeps painting while tiles stream in. */
async function waitForMapIdle(page: import('@playwright/test').Page) {
  await page.waitForSelector('.maplibregl-canvas', { timeout: 15000 });
  // Allow map tiles and choropleth paint to finish
  await page.waitForTimeout(2000);
  // The basemap credit folds to its (i) five seconds after the map is created
  // (addBasemapAttribution). Shoot the folded state every time: a test finishing
  // near that mark would otherwise catch either one, depending on runner speed.
  await page.waitForFunction(
    () => !document.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show'),
    null,
    { timeout: 15000 },
  );
}

test.describe('visual regression', () => {
  // One retry, not zero. These now gate the merge path for every branch, so a single
  // transient flake blocks everyone's merges, and the cost of that is far worse than
  // re-shooting a screenshot. A real regression fails both attempts — it is not the
  // tolerance that is relaxed here, only the number of chances to produce a stable
  // frame. Anything that needs more than one retry is a test to fix, not to re-run.
  test.describe.configure({ retries: 1 });

  test('default map load', async ({ page }) => {
    await page.goto('/');
    await waitForDataLoaded(page);
    await waitForMapIdle(page);

    await expect(page).toHaveScreenshot('default-map-load.png', {
      maxDiffPixelRatio: 0.01,
    });
  });

  test('dark mode', async ({ page }) => {
    await page.goto('/?city=all');
    await waitForDataLoaded(page);
    await waitForMapIdle(page);

    // Open settings dropdown and switch to dark mode
    const settingsButton = page.locator(`button[aria-label="${await getSettingsLabel(page)}"]`);
    await settingsButton.click();

    // Click the dark mode button (moon icon — third theme button)
    const darkButton = page.locator('button[title="Tumma"], button[title="Dark"]').first();
    await darkButton.click();

    // Close dropdown by clicking elsewhere (avoid header bar at top)
    await page.locator('.maplibregl-canvas').click({ position: { x: 10, y: 100 } });
    await page.waitForTimeout(500);

    // Verify dark class is applied
    const htmlClass = await page.locator('html').getAttribute('class');
    expect(htmlClass).toContain('dark');

    await waitForMapIdle(page);

    await expect(page).toHaveScreenshot('dark-mode.png', {
      maxDiffPixelRatio: 0.01,
    });
  });

  test('neighborhood panel open', async ({ page }) => {
    await page.goto('/#pno=00100&layer=quality_index');
    await waitForDataLoaded(page);
    await waitForMapIdle(page);

    // Wait for panel content to render: the slim map panel's profile chart, last card in it.
    await expect(page.locator('text=Alueen profiili').first()).toBeVisible({ timeout: 15000 });

    // Longer stabilisation budget than the other views, and NOT a looser
    // maxDiffPixelRatio. Unlike them, this test opens an area from the URL hash, which
    // flies the map to it — so the canvas is still animating when the screenshot is
    // first attempted. toHaveScreenshot re-shoots until two consecutive frames match,
    // and the run that caught this showed the diff converging (0.30 -> 0.10 of pixels)
    // and then hitting the default 5s budget mid-flight. The picture settles; it just
    // needs longer than a static view. Raising the tolerance instead would have hidden
    // real regressions across a third of the frame.
    await expect(page).toHaveScreenshot('neighborhood-panel-open.png', {
      maxDiffPixelRatio: 0.01,
      timeout: 25000,
    });
  });

  test('comparison panel with 3 neighborhoods', async ({ page }) => {
    await page.goto('/#pno=00100&compare=00200,00300&layer=median_income');
    await waitForDataLoaded(page);
    await waitForMapIdle(page);

    // Wait for comparison panel
    const comparisonTitle = page.locator('h2:has-text("Vertailu")').first();
    await expect(comparisonTitle).toBeVisible({ timeout: 10000 });

    // Ensure table data is rendered
    await expect(page.locator('text=Väestö').first()).toBeVisible({ timeout: 10000 });

    await expect(page).toHaveScreenshot('comparison-panel-3-neighborhoods.png', {
      maxDiffPixelRatio: 0.01,
    });
  });

  test('filter panel active', async ({ page }) => {
    await page.goto('/?city=all');
    await waitForDataLoaded(page);
    await waitForMapIdle(page);

    // Open tools dropdown
    const toolsButton = page.locator('button[aria-label="Työkalut"]');
    await expect(toolsButton).toBeVisible({ timeout: 5000 });
    await toolsButton.click();

    // Click "Suodata" (Filter)
    await page.locator('text=Suodata').first().click();

    // Wait for filter panel
    await expect(page.locator('text=Etsi naapurustoja').first()).toBeVisible({ timeout: 5000 });

    // Apply a preset to show results
    await page.locator('text=Lapsiperheille').first().click();
    await expect(page.locator('text=osumaa').first()).toBeVisible({ timeout: 5000 });

    await expect(page).toHaveScreenshot('filter-panel-active.png', {
      maxDiffPixelRatio: 0.01,
    });
  });

  test('colorblind mode', async ({ page }) => {
    await page.goto('/?city=all');
    await waitForDataLoaded(page);
    await waitForMapIdle(page);

    // Open settings dropdown
    const settingsButton = page.locator(`button[aria-label="${await getSettingsLabel(page)}"]`);
    await settingsButton.click();

    // The display tweaks sit behind the "More settings" disclosure, which starts
    // collapsed — until it is expanded the <select> is not in the DOM at all, so this
    // test spent 30s timing out on every run. Nothing reported it: ci.yml's `ci` job is
    // skipped for claude/* branches, auto-merge had no visual job, and the visual step's
    // old inline bash regenerated baselines and compared the build against itself.
    // Found by name: the language row above it is a collapsed disclosure too.
    await page.locator('.z-50').getByRole('button', { name: /^(Lisäasetukset|More settings)$/ }).click();

    // Identify the colorblind select by an option it owns rather than by position: a
    // second <select> (quality display scale) was added to this panel afterwards, so
    // .first() silently depended on source order.
    const cbSelect = page
      .locator('.z-50 select')
      .filter({ has: page.locator('option[value="protanopia"]') });
    await cbSelect.selectOption('protanopia');

    // Close dropdown (avoid header bar at top)
    await page.locator('.maplibregl-canvas').click({ position: { x: 10, y: 100 } });
    await page.waitForTimeout(500);

    await waitForMapIdle(page);

    await expect(page).toHaveScreenshot('colorblind-protanopia.png', {
      maxDiffPixelRatio: 0.01,
    });
  });
});

/** Get the settings button aria-label (varies by language). */
async function getSettingsLabel(page: import('@playwright/test').Page): Promise<string> {
  // Try Finnish first (default), fallback to English
  const fiButton = page.locator('button[aria-label="Asetukset"]');
  if (await fiButton.isVisible({ timeout: 2000 }).catch(() => false)) {
    return 'Asetukset';
  }
  return 'Settings';
}
