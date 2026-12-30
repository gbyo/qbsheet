/**
 * Three to five answer values put four to six buttons on every row, the zero being one of them. None may
 * end up off the edge of a team's column, whatever the width: a ruling that has to be scrolled to is one
 * nobody gives.
 */
import { expect, test } from '@playwright/test';
import { validPackage } from '../tests/packages';

for (const values of [
  [15, 10, -5],
  [20, 15, 10, -5],
  [20, 15, 10, -5, -10],
])
  test(`every one of ${values.length + 1} answer buttons is in sight at any width`, async ({ page }) => {
    await page.goto('/');
    const packageValue = validPackage();
    const [first] = packageValue.scorekeeperFormat.answerTypes;
    packageValue.scorekeeperFormat.answerTypes = values.map((value, index) => ({
      ...first,
      index,
      qbjId: `value-${value}`,
      value,
      label: String(value),
      shortLabel: String(value),
      isPower: value > 10,
      isNeg: value < 0,
      awardsBonus: value > 0,
    }));
    packageValue.scorekeeperFormat.players.maximumActive = 2;
    await page.locator('.file-open-input').setInputFiles({
      name: 'many-values.qbg',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(packageValue)),
    });
    const prompt = page.getByLabel('Starting lineups');
    for (const [team, players] of [
      ['Ninety Six A', ['Sarah Mitchell', 'James Okafor']],
      ['Greenwood', ['Emma Chen', 'Jordan Blake']],
    ] as const)
      for (const player of players)
        await prompt
          .getByLabel(`${team} starters`)
          .getByRole('button', { name: `Start ${player}` })
          .click();
    await page.getByRole('button', { name: 'Start game' }).click();
    await expect(page.getByText('Tossup 1 of 20', { exact: true })).toBeVisible();

    // Two columns beside the rail, two columns over it, and one column, at both ends of each.
    for (const width of [390, 560, 561, 820, 821, 960, 961, 1100, 1101, 1280, 1600]) {
      await page.setViewportSize({ width, height: 800 });
      const hidden = await page
        .locator('.scorer-team')
        .evaluateAll(
          (teams) =>
            teams.flatMap((team) =>
              [...team.querySelectorAll('.scorer-answer')].filter(
                (button) => button.getBoundingClientRect().right > team.getBoundingClientRect().right + 0.5,
              ),
            ).length,
        );
      expect.soft(hidden, `buttons out of sight at ${width}px`).toBe(0);
    }
  });
