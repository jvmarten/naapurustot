import { test, expect } from '@playwright/test';

async function waitForDataLoaded(page: import('@playwright/test').Page) {
  await page.waitForSelector('[data-testid="app-root"][data-loaded="true"]', { timeout: 30000 });
}

test.describe('neighborhood panel flow', () => {
  test('select neighborhood via search → view panel → verify stats → close panel', async ({ page }) => {
    await page.goto('/');
    await waitForDataLoaded(page);

    // Search for a known postal code (use role="combobox" to target main search)
    const searchInput = page.locator('input[role="combobox"]');
    await searchInput.fill('00100');

    // Click the search result to select the neighborhood
    const result = page.locator('text=00100').first();
    await expect(result).toBeVisible({ timeout: 5000 });
    await result.click();

    // The neighborhood panel should appear (desktop: side panel with h2 containing the name)
    const panelHeading = page.locator('h2').first();
    await expect(panelHeading).toBeVisible({ timeout: 10000 });

    // Verify key stat labels are shown in the panel
    // The app defaults to Finnish — "Väestö" = Population, "Mediaanitulo" = Median Income
    await expect(page.locator('text=Väestö').first()).toBeVisible();
    await expect(page.locator('text=Mediaanitulo').first()).toBeVisible();

    // Verify the Quality Index section is shown
    await expect(page.locator('text=Laatuindeksi').first()).toBeVisible();

    // Verify the postal code is displayed in the panel
    await expect(page.locator('p:has-text("00100")').first()).toBeVisible();

    // Close the panel by clicking the close button (X icon in the panel header)
    const panel = page.locator('.hidden.md\\:block.absolute');
    const panelCloseBtn = panel.locator('button').filter({
      has: page.locator('svg path[d="M6 18L18 6M6 6l12 12"]'),
    }).first();
    await panelCloseBtn.click();

    // Panel should be gone — heading no longer visible
    await expect(panelHeading).not.toBeVisible({ timeout: 3000 });
  });

  test('selecting neighborhood via URL hash shows panel with stats', async ({ page }) => {
    await page.goto('/#pno=00100&layer=median_income');
    await waitForDataLoaded(page);

    // Panel should be displayed with the neighborhood data
    const panelHeading = page.locator('.hidden.md\\:block.absolute h2').first();
    await expect(panelHeading).toBeVisible({ timeout: 10000 });

    // Verify stats are rendered (at least population and median income rows)
    await expect(page.locator('text=Väestö').first()).toBeVisible();
    await expect(page.locator('text=Mediaanitulo').first()).toBeVisible();
  });

  test('map panel keeps to the essentials and leads to the full profile', async ({ page }) => {
    await page.goto('/#pno=00100');
    await waitForDataLoaded(page);

    const panel = page.locator('.hidden.md\\:block.absolute');
    await expect(panel.locator('h2').first()).toBeVisible({ timeout: 10000 });

    // The desktop panel shows the essentials only; the housing rows live on the profile.
    await expect(panel.locator('text=Laatuindeksi').first()).toBeVisible();
    await expect(panel.locator('text=Omistusaste')).toHaveCount(0);

    // "Näytä alueen koko profiili" heads the panel and opens the full profile,
    // whose Alue tab carries the housing section (default open).
    await panel.locator('a:has-text("Näytä alueen koko profiili")').first().click();
    await expect(page).toHaveURL(/\/alue\/00100/);
    await expect(page.locator('text=Omistusaste').first()).toBeVisible({ timeout: 30000 });
  });
});
