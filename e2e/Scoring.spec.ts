/**
 * The scoring page as a browser receives it.
 *
 * Served as HTML rather than assembled by a script, reachable rather than orphaned, and resolving from
 * two directories deep — the same three properties every page here is checked for, and none of them
 * visible to a unit test.
 */
import { expect, test, type Page } from '@playwright/test';

/** Whether the document fits its own viewport. A sideways scrollbar on a phone is a defect. */
async function fits(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
}

test('the scoring page explains the job to somebody who has not done it', async ({ page }) => {
  await page.goto('/about/scoring/');

  await expect(page).toHaveTitle('QBSheet Scorer: quiz bowl scoresheet');
  await expect(page.getByRole('heading', { level: 1, name: 'A better way to keep score' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Scoring rules' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'In a tournament room' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Corrections and recovery' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Games and results' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeVisible();

  expect(await fits(page)).toBe(true);
});

test('the product page reaches it from the footer, and it comes back', async ({ page }) => {
  await page.goto('/about/');

  // The header carries the products; the content pages are reached from the footer navigation.
  await page
    .getByRole('navigation', { name: 'Footer navigation' })
    .getByRole('link', { name: 'Scorer' })
    .click();
  await expect(page).toHaveURL(/\/about\/scoring\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'A better way to keep score' })).toBeVisible();

  await page
    .getByRole('navigation', { name: 'Footer navigation' })
    .getByRole('link', { name: 'About' })
    .click();
  await expect(page).toHaveURL(/\/about\/$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Quiz bowl tournaments, start to finish' }),
  ).toBeVisible();
});

test('the call to action opens the scorer', async ({ page }) => {
  await page.goto('/about/scoring/');

  // Two directories up, and the assertion is that it lands on the real application rather than a 404.
  await page.getByRole('main').getByRole('link', { name: 'Open Scorer' }).first().click();
  await expect(page.getByRole('link', { name: 'About QBSheet' })).toBeVisible();
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the page is served as complete HTML', async ({ page }) => {
    await page.goto('/about/scoring/');

    await expect(page.getByRole('heading', { level: 1, name: 'A better way to keep score' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: 'Earlier questions' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: 'Recovery', exact: true })).toBeVisible();
    // The keyboard bindings are the part somebody would actually come back to read.
    await expect(page.getByText('Ctrl/⌘ + Shift + Z', { exact: true })).toBeVisible();
  });
});

for (const width of [1280, 900, 820, 768, 680, 390, 320]) {
  test(`the layout fits a ${width}px viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/about/scoring/');

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
    await expect(page.locator('.about-points > li')).toHaveCount(8);
    await expect(page.locator('.about-assurance-grid > article')).toHaveCount(4);
    // The key names are set `nowrap`, so this is the width at which they would push the page sideways.
    expect(await fits(page)).toBe(true);
  });
}
