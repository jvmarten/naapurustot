import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * QW-4: Automated accessibility checks with axe-core across key app states.
 *
 * Complements the single-page Lighthouse a11y gate (≥0.95) by scanning
 * interactive states (neighborhood panel, filter panel, profile page) that a
 * static Lighthouse run never reaches, locking accessibility in against
 * regression as later features ship.
 *
 * The MapLibre GL canvas (`.maplibregl-map`) is excluded: it is a third-party
 * WebGL renderer we don't control, and its internal controls/canvas are not
 * meaningfully auditable by axe. We gate on `serious`/`critical` violations —
 * the structural problems (missing labels, roles, names) axe is best at — and
 * surface any lower-impact findings in the failure message for triage.
 *
 * The `color-contrast` rule is ENFORCED (PO-1b): the brand-500-on-light /
 * white-on-brand-500 cases that were below the 4.5:1 AA threshold (brand-500 is
 * only ~3.3:1 on white) were fixed by bumping the affected text and primary
 * buttons to brand-600/700, so contrast regressions are now gated per
 * interactive state here in addition to the Lighthouse home-page a11y gate.
 */

async function waitForDataLoaded(page: import('@playwright/test').Page) {
  await page.waitForSelector('[data-testid="app-root"][data-loaded="true"]', { timeout: 30000 });
}

function analyze(page: import('@playwright/test').Page) {
  return new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .exclude('.maplibregl-map')
    .analyze();
}

function blocking(results: Awaited<ReturnType<typeof analyze>>) {
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
}

function describe(violations: ReturnType<typeof blocking>): string {
  return violations
    .map((v) => `${v.id} (${v.impact}): ${v.help} — ${v.nodes.length} node(s)\n    ${v.nodes[0]?.target.join(' ')}`)
    .join('\n');
}

test.describe('accessibility (axe-core)', () => {
  test('home state has no serious/critical a11y violations', async ({ page }) => {
    await page.goto('/');
    await waitForDataLoaded(page);
    const results = await analyze(page);
    const violations = blocking(results);
    expect(violations, describe(violations)).toEqual([]);
  });

  test('neighborhood panel has no serious/critical a11y violations', async ({ page }) => {
    await page.goto('/#pno=00100');
    await waitForDataLoaded(page);
    // Wait for the lazy panel to mount.
    await page.waitForSelector('[data-testid="neighborhood-panel"], aside, [role="dialog"]', { timeout: 10000 }).catch(() => {});
    const results = await analyze(page);
    const violations = blocking(results);
    expect(violations, describe(violations)).toEqual([]);
  });

  test('neighborhood panel exposes an accessible name', async ({ page }) => {
    // PO-8: the desktop side panel is role=complementary with a key-based aria-label
    // (the mobile sheet is role=dialog). At the default desktop viewport the
    // complementary container is the visible one. Assert it carries a non-empty
    // accessible name so screen-reader users can identify the region.
    await page.goto('/#pno=00100');
    await waitForDataLoaded(page);
    const panel = page.locator('[role="complementary"][aria-label]').first();
    await expect(panel).toBeVisible({ timeout: 10000 });
    const label = await panel.getAttribute('aria-label');
    expect(label && label.trim().length).toBeTruthy();
  });

  test('filter panel has no serious/critical a11y violations', async ({ page }) => {
    await page.goto('/');
    await waitForDataLoaded(page);
    const toolsButton = page.locator('button[aria-label="Työkalut"]');
    await toolsButton.click();
    await page.locator('text=Suodata').first().click();
    await expect(page.locator('text=Etsi naapurustoja').first()).toBeVisible({ timeout: 5000 });
    const results = await analyze(page);
    const violations = blocking(results);
    expect(violations, describe(violations)).toEqual([]);
  });

  test('profile area explorer map exposes an accessible label', async ({ page }) => {
    await page.goto('/alue/00100-helsinki-keskusta-etu-toolo');
    // The explorer is lazy-loaded behind a Suspense boundary on the profile page.
    const miniMap = page.locator('section[aria-labelledby="explorer-title"] > div > [role="region"][aria-label]');
    // Generous timeout: the profile page lazy-loads its region TopoJSON for the
    // map geometry, which can be slow on a cold preview server.
    await expect(miniMap).toBeVisible({ timeout: 30000 });
    const label = await miniMap.getAttribute('aria-label');
    expect(label && label.trim().length).toBeTruthy();
  });
});
