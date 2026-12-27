import { type Page } from '@playwright/test';

/** Fill in the tournament's address. It sits behind a disclosure, because most rooms scan a code. */
export async function typeAddress(page: Page, address: string): Promise<void> {
  const field = page.getByLabel('Address from the tournament director');
  if (!(await field.isVisible())) await page.getByText('Type an address instead').click();
  await field.fill(address);
}
