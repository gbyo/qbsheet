import { type Page } from '@playwright/test';

export type ScoringLayoutName = 'Scoresheet' | 'Table';

/** Use the switch above the players. A game opens in the layout this device used last. */
export async function chooseScoringLayout(page: Page, layout: ScoringLayoutName): Promise<void> {
  await page.getByRole('radio', { name: layout, exact: true }).click();
}

/** The rules sit behind a disclosure on the new-game page, because most games use a ready-made set. */
export async function openRules(page: Page): Promise<void> {
  await page.getByText('Change the rules', { exact: true }).click();
}
