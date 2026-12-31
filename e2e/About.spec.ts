/**
 * The product page as a browser actually receives it.
 *
 * Three properties here cannot be checked anywhere else. That the page is served as HTML rather than
 * assembled by a script, which is the whole point of prerendering it and is invisible to a unit test.
 * That a reader who asked for less movement is given the finished composition immediately rather than a
 * page of invisible blocks. And that nothing overflows sideways at the widths the layout changes at,
 * which is a property of the real stylesheet and of nothing else.
 */
import { expect, test, type Page } from '@playwright/test';
import { aboutAppearanceStorageKey } from '../src/about/appearance';

/** Whether the document fits its own viewport. A sideways scrollbar on a phone is a defect. */
async function fits(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
}

const headline = 'Software for running quiz bowl tournaments';

test('the front page introduces the three programs and links to them', async ({ page }) => {
  await page.goto('/about/');

  await expect(page).toHaveTitle('QBSheet: software for quiz bowl tournaments');
  await expect(page.getByRole('heading', { level: 1, name: headline })).toBeVisible();
  for (const name of [
    'Director runs the tournament',
    'Use the parts you need',
    'Files and source code',
    'Get started',
  ]) {
    await expect(page.getByRole('heading', { name })).toBeVisible();
  }
  const nav = page.getByRole('navigation', { name: 'Primary navigation' });
  await expect(nav.getByRole('link')).toHaveCount(4);
  for (const [name, href] of [
    ['Director', './director/'],
    ['Scorer', './scoring/'],
    ['Live', './qblive/'],
    ['Open Scorer', '../'],
  ] as const) {
    await expect(nav.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
  }
  await expect(page.getByRole('main').getByRole('link', { name: 'Open Scorer' })).toHaveCount(2);
  expect(await fits(page)).toBe(true);

  await page.getByRole('link', { name: 'About Live' }).click();
  await expect(page).toHaveURL(/\/about\/qblive\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Follow a quiz bowl tournament' })).toBeVisible();
});

test('the steps for a question are visible once they have been scrolled to', async ({ page }) => {
  await page.goto('/about/scoring/');

  const stages = page.locator('.about-stages > li');
  await expect(stages).toHaveCount(3);
  await stages.first().scrollIntoViewIfNeeded();
  // The reveal is one-time and driven by an IntersectionObserver, so the assertion is that the stages
  // end up visible, not that they were hidden at some particular moment.
  for (const [index, name] of ['Record the answer', 'Resolve the tossup', 'Score the bonus'].entries()) {
    await expect(stages.nth(index).getByText(name)).toBeVisible();
  }
  await expect(page.locator('.about-stages')).not.toHaveAttribute('data-reveal', 'pending');
});

test.describe('on a dark device', () => {
  test.use({ colorScheme: 'dark' });

  test('the pictures are dark, unless Scorer was set to light', async ({ page }) => {
    const shown = () =>
      page
        .locator('.about-scene img')
        .first()
        .evaluate((image: HTMLImageElement) => image.currentSrc);
    await page.goto('/about/');
    await expect.poll(shown).toContain('about-mac-run-dark');

    await page.evaluate((key) => localStorage.setItem(key, 'light'), aboutAppearanceStorageKey);
    await page.reload();
    await expect.poll(shown).toMatch(/about-mac-run(?!-dark)/);
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the page is served as complete HTML', async ({ page }) => {
    await page.goto('/about/');

    // Every section, from a document that ran no script. This is what prerendering buys and it is the
    // assertion that fails the moment somebody puts the page back behind a client-side mount.
    await expect(page.getByRole('heading', { level: 1, name: headline })).toBeVisible();
    await expect(page.locator('.about-scene img')).toHaveCount(3);
    await expect(page.getByRole('heading', { name: 'Scorer keeps score in each room' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Files and source code' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Read the QBJ documentation' })).toHaveAttribute(
      'href',
      'https://github.com/gbyo/qbsheet/blob/main/docs/QBJ_ASSIGNMENT_PROFILE.md',
    );

    // The largest paint is in the markup, where the preload scanner finds it before any script runs.
    await expect(page.getByRole('img', { name: /^Director on a laptop during round 4/ })).toBeVisible();
  });
});

test.describe('with reduced motion', () => {
  test('nothing is hidden and nothing is animated', async ({ page }) => {
    // Emulated explicitly rather than through `test.use({ reducedMotion })`, which does not reach the
    // page under this project's context options. It has to be set before the navigation, because the
    // question is what `reveal.ts` decides as the document loads.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/about/scoring/');

    // No block is ever marked pending, so there is no state in which the page is incomplete.
    await expect(page.locator('[data-reveal]')).toHaveCount(0);

    for (const heading of ['Score a question', 'Corrections and recovery']) {
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    }
    await expect(page.getByText('If the format uses bonuses')).toBeVisible();

    // The hero's entrance and the workflow's rules are both inside `prefers-reduced-motion:
    // no-preference`, so this device is given the finished composition with no transform on it.
    expect(
      await page.evaluate(() => {
        const heading = document.querySelector('#scoring-title');
        const rule = document.querySelector('.about-stages > li');
        return {
          heading: heading === null ? null : getComputedStyle(heading).animationName,
          opacity: heading === null ? null : getComputedStyle(heading).opacity,
          rule: rule === null ? null : getComputedStyle(rule, '::before').transform,
        };
      }),
    ).toEqual({ heading: 'none', opacity: '1', rule: 'none' });
  });
});

for (const width of [1280, 900, 820, 768, 680, 390, 320]) {
  test(`the layout fits a ${width}px viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/about/');

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
    // Each grid has to collapse rather than push the document sideways.
    await expect(page.locator('.about-scene img')).toHaveCount(3);
    await expect(page.locator('.about-assurance-grid > article')).toHaveCount(4);
    expect(await fits(page)).toBe(true);
  });
}

test('the scorer welcome screen offers a quiet path to About', async ({ page }) => {
  await page.goto('/');

  const aboutLink = page.getByRole('link', { name: 'About QBSheet' });
  await expect(aboutLink).toBeVisible();
  await expect(aboutLink).toHaveAttribute('href', 'about/');
});

/** The pages for the programs, as a browser receives them. */
test.describe('the product pages', () => {
  test('the Live page shows the application and opens it', async ({ page }) => {
    await page.goto('/about/qblive/');

    await expect(page).toHaveTitle('QBSheet Live: live quiz bowl scores and stats');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Follow a quiz bowl tournament' }),
    ).toBeVisible();
    const open = page.getByRole('link', { name: /^Open Live/ });
    await expect(open).toHaveCount(2);
    await expect(open.first()).toHaveAttribute('href', 'https://live.qbsheet.com/');
    await expect(open.first()).toHaveAttribute('target', '_blank');
    await expect(open.first()).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(
      page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Live' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  test('the Director page offers the download', async ({ page }) => {
    await page.goto('/about/director/');

    await expect(page).toHaveTitle('QBSheet Director: quiz bowl tournament software');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Run your tournament from one computer' }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /^Download Director/ }).first()).toHaveAttribute(
      'href',
      'https://github.com/gbyo/qbsheet/releases',
    );
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('both are served as complete HTML', async ({ page }) => {
      await page.goto('/about/qblive/');
      await expect(page.getByRole('heading', { name: 'On a TV', exact: true })).toBeVisible();
      await page.goto('/about/director/');
      await expect(page.getByRole('heading', { name: 'Directing from a phone' })).toBeVisible();
    });
  });

  for (const path of ['/about/', '/about/scoring/', '/about/qblive/', '/about/director/']) {
    test(`${path} loads every picture, and fits every width`, async ({ page }) => {
      await page.goto(path);
      for (const picture of await page.locator('main img').all()) {
        await picture.scrollIntoViewIfNeeded();
        await expect
          .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
          .toBeGreaterThan(0);
      }
      for (const width of [1280, 900, 820, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
        expect(await fits(page), `${width}px`).toBe(true);
      }
    });
  }
});
