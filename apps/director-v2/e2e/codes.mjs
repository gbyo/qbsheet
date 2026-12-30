/**
 * Results that travel as codes on a screen. One room loses its connection for good. Director scans its first
 * result, and another room scans its second and passes it on.
 *
 * The camera here is a picture of the other device's real screen, turned, shrunk and dimmed a little, and
 * replaced as often as a slow camera would. No lens or glare is involved, so this does not stand in for
 * trying real cameras.
 *
 *   node apps/director-v2/e2e/codes.mjs [folder for screenshots]
 */
import assert from 'node:assert/strict';
import { begin, end, finish, firstTossup, killHub, open, PORT, problems } from './support.mjs';
import { roomBrowser, roomLinks, say, shot, startHub, wait } from './support.mjs';

const TEAMS = ['Greenwood A', 'Bartholomew Consolidated Academy B', 'Lakeside', 'Dixie'];
const button = (page, name) => page.getByRole('button', { name });
let failed = false;
let director;

/** Gives a page a camera that sees whatever `see` last showed it. */
const withCamera = (page) =>
  page.addInitScript(() => {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [1280, 720];
    const pen = canvas.getContext('2d');
    window.see = async (picture) => {
      const image = new Image();
      image.src = `data:image/png;base64,${picture}`;
      await image.decode();
      const scale = 700 / Math.max(image.width, image.height);
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.filter = 'none';
      pen.fillStyle = '#6b6257';
      pen.fillRect(0, 0, 1280, 720);
      pen.setTransform(scale, 0, 0, scale, 640, 360);
      pen.rotate(0.06);
      pen.filter = 'brightness(0.8) contrast(0.85) blur(0.6px)';
      pen.drawImage(image, -image.width / 2, -image.height / 2);
    };
    // A camera sends pictures even when nothing moves.
    let last = null;
    const draw = window.see;
    window.see = (picture) => draw((last = picture));
    setInterval(() => (last ? void draw(last) : pen.fillRect(0, 0, 1280, 720)), 100);
    // Windows laptops have only the slower reader, so test that one.
    delete window.BarcodeDetector;
    // On the prototype, because WebKit forgets what is set on the object itself.
    MediaDevices.prototype.getUserMedia = async () => canvas.captureStream(30);
  });
/** Point one page's camera at another's screen until something happens. */
async function pointAt(camera, screen, until) {
  const started = Date.now();
  let over = false;
  const done = until.waitFor().finally(() => (over = true));
  done.catch(() => {});
  while (!over) {
    // Only what the camera would see: the code and what is around it.
    const picture = await screen
      .locator('dialog[open], [role=dialog]')
      .last()
      .screenshot({ animations: 'allow' });
    await camera.evaluate((p) => window.see(p), picture.toString('base64'));
  }
  await done;
  return Date.now() - started;
}
async function play(page, teams, tossups) {
  for (let i = 0; i < tossups; i++) await firstTossup(page, teams[i % 3 ? 0 : 1], (i % 4) * 10);
}
/** Nothing this page tries can reach Director until it is loaded again. */
const cutOff = (page) =>
  page.evaluate(() => {
    for (const name of ['WebSocket', 'WebTransport', 'RTCPeerConnection'])
      window[name] = class {
        constructor() {
          throw new Error('cut off');
        }
      };
  });

try {
  await startHub();
  director = await open('Director', { width: 1366, height: 900 });
  await withCamera(director);
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Hotel Classic');
  await button(director, 'Create').click();
  await director.getByLabel('Teams, one per line').fill(TEAMS.join('\n'));
  await button(director, 'Add 4 teams').click();
  await button(director, 'Next: Format').click();
  await button(director, 'Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill('10');
  await director.getByRole('button', { name: 'Save', exact: true }).click();
  await button(director, 'Use the suggested format').click();
  await button(director, 'Next: Rooms').click();
  await button(director, 'Next: Run the day').click();
  const links = await roomLinks();
  const [one, two] = await Promise.all(
    [0, 1].map(async (i) => {
      const page = await open(`Room ${i + 1}`, { width: 820, height: 1100 }, roomBrowser);
      await withCamera(page);
      await page.goto(links[i]);
      await page.getByText('Connected', { exact: true }).waitFor();
      return page;
    }),
  );
  await button(director, 'Start round 1').click();
  const games = await Promise.all([begin(one), begin(two)]);
  await killHub();
  await cutOff(one);
  await Promise.all([play(one, games[0].teams, 9), play(two, games[1].teams, 9)]);
  await Promise.all([finish(one), finish(two)]);
  await startHub('Hotel Classic');
  await two.getByText('Connected', { exact: true }).waitFor();
  say('one room is cut off with a finished game');

  await one.getByText('Saved on this device. Sends').waitFor();
  await shot(one, 'codes-after');
  await button(one, 'Show a code to scan').click();
  const codes = one.getByRole('dialog', { name: 'Send result' });
  await codes.getByRole('img', { name: /^Code for/ }).waitFor();
  await shot(one, 'codes-shown');
  const parts = Number(
    /in (\d+) part/.exec(await codes.getByRole('img', { name: /^Code for/ }).getAttribute('aria-label'))[1],
  );
  assert(parts > 1, 'this game should need more than one code');

  await button(director, 'Import results').first().click();
  await shot(director, 'codes-import');
  await button(director, 'Scan a result').click();
  await director.getByText('Looking for a code…').waitFor();
  const took = await pointAt(director, one, director.locator('.import-lines').getByText('Counted.'));
  await shot(director, 'codes-scanned');
  say(`Director read ${parts} codes in ${(took / 1000).toFixed(1)} s`);
  // It keeps seeing the same screen, and says nothing more about it.
  await pointAt(director, one, { waitFor: () => wait(1500) });
  assert.equal(await director.locator('.import-lines li').count(), 1);
  await director.getByRole('button', { name: 'Done' }).click();
  await director.getByRole('button', { name: 'Close' }).click();

  await button(one, 'It was scanned').click();
  await shot(one, 'codes-was-scanned');
  await button(one, 'Close dialog').click();
  await one.getByText('Someone scanned it. The director has not confirmed it yet.').waitFor();

  // The next round starts, and this room plays on from what it already knew.
  await button(director, 'Start round 2').click();
  const again = await begin(one);
  await play(one, again.teams, 9);
  await finish(one);
  await button(one, 'Show a code to scan').click();
  await codes.getByRole('img', { name: /^Code for/ }).waitFor();
  await two.setViewportSize({ width: 390, height: 844 });
  await button(two, /^Go to round/).click();
  await button(two, 'Scan a result').click();
  await two.getByText('Camera ready').waitFor();
  await shot(two, 'codes-room-scanning');
  await pointAt(two, one, two.getByText('The director has this result.'));
  await shot(two, 'codes-room-scanned');
  await button(two, 'Scan another result').click();
  await pointAt(two, one, two.getByText('The director already has this result.'));
  await button(two, 'Done').click();
  say('another room scanned a result and passed it on');

  // Connected at last. Director already has everything, so there is nothing to ask about.
  await one.setViewportSize({ width: 390, height: 844 });
  await shot(one, 'codes-shown-phone');
  await one.reload();
  await one.getByText('The director has this result').first().waitFor();
  assert.equal(await director.getByRole('button', { name: /^Use / }).count(), 0);
  await director.locator('.game.final').first().waitFor();
  for (const page of [director.locator('.game.final').first(), one.locator('.room-score').first()])
    assert.match((await page.innerText()).replace(/\s+/g, ' '), /160.*95/);
  say('it reconnected, and Director had nothing to ask');
  assert.deepEqual(problems, []);
} catch (error) {
  failed = true;
  console.error(error, problems);
  if (director) await shot(director, 'failed').catch(() => {});
}
await end(failed);
