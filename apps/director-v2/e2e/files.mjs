/**
 * Results that travel as files: a room that cannot reach Director at all, files that were changed or cut
 * short, files from another app, and dropping a whole pile of them on the window at once.
 *
 *   node apps/director-v2/e2e/files.mjs [folder for screenshots]
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { begin, end, finish, firstTossup, killHub, open, PORT, problems } from './support.mjs';
import { roomBrowser, roomLinks, say, shot, startHub } from './support.mjs';

const TEAMS = ['Greenwood A', 'Bartholomew Consolidated Academy B', 'Lakeside', 'Dixie'];
const FORM = 'https://docs.google.com/forms/d/e/1a2b/viewform';
/** What Director's own computer would find at Google. crates/qb-hub/src/form.rs tests the looking. */
const FOUND = { to: FORM, fill: { result: '13', room: '11', round: '12' } };
const SIGN_IN = 'Google asks people to sign in to this form.';
const button = (page, name) => page.getByRole('button', { name });
let failed = false;
let director;
const line = (text) => director.locator('.import-lines li').filter({ hasText: text });
const folder = process.argv[2];
const total = (text) => director.locator('.import-total').getByText(text).waitFor();
/** Files dragged from the desktop onto the window. */
async function drop(files) {
  await director.evaluate((given) => {
    const dataTransfer = new DataTransfer();
    for (const { name, text } of given) dataTransfer.items.add(new File([text], name));
    for (const kind of ['dragover', 'drop'])
      document.body.dispatchEvent(new DragEvent(kind, { dataTransfer, bubbles: true, cancelable: true }));
  }, files);
}
async function sendFile(page, way) {
  const dialog = page.getByRole('dialog', { name: /^Send (game|result)$/ });
  await dialog.getByRole('button', { name: way }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: /^Download/ }).click(),
  ]);
  await dialog.getByText('Downloaded as').waitFor();
  return { name: download.suggestedFilename(), text: readFileSync(await download.path(), 'utf8') };
}
/** Buttons in one place share their edges, or stand side by side in equal widths. */
async function tidy(page, inside) {
  const boxes = await page.locator(`${inside} .shell-button:visible`).evaluateAll((all) =>
    all.map((b) => {
      const { left, right, width, height, top } = b.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(b);
      const t = text.getBoundingClientRect();
      const off =
        Math.abs((t.left + t.right - left - right) / 2) + Math.abs((t.top + t.bottom) / 2 - top - height / 2);
      return { name: b.textContent, left, right, top, width, height, off };
    }),
  );
  assert(boxes.length > 0);
  const end = Math.max(...boxes.map((b) => b.right));
  const start = Math.min(...boxes.map((b) => b.left));
  const said = JSON.stringify(boxes, null, 1);
  // One in the middle of three.
  const alike = (b) => boxes.filter((x) => x.top === b.top).every((x) => Math.abs(x.width - b.width) < 1);
  assert(
    boxes.every((b) => Math.abs(b.height - 52) < 1 && b.off < 3),
    said,
  );
  assert(
    boxes.every((b) => Math.abs(b.right - end) < 1 || Math.abs(b.left - start) < 1 || alike(b)),
    said,
  );
}
const close = (page) => button(page, 'Close dialog').click();

try {
  await startHub();
  director = await open('Director', { width: 1366, height: 900 });
  await director.goto(`http://127.0.0.1:${PORT}/#token=test`);
  await director.getByLabel('Tournament name').fill('Hotel Classic');
  await button(director, 'Create').click();
  await director.getByLabel('Teams, one per line').fill(TEAMS.join('\n'));
  await button(director, 'Add 4 teams').click();
  await button(director, 'Next: Format').click();
  await button(director, 'Change scoring').click();
  await director.getByLabel('Tossups', { exact: true }).fill('2');
  await director.getByRole('button', { name: 'Save', exact: true }).click();
  await button(director, 'Use the suggested format').click();
  await button(director, 'Next: Rooms').click();
  await shot(director, 'files-rooms');
  await button(director, 'Set up the form').click();
  await shot(director, 'files-ways');
  const way = (name) => director.getByRole('checkbox', { name });
  await way(/^Google Form/).check();
  await director.route('**/api/form', (r) => {
    const { link } = r.request().postDataJSON();
    const found = link.includes('/edit') ? FOUND : { to: link, trouble: SIGN_IN };
    return r.fulfill({ json: found });
  });
  await director.getByLabel('Link to the form').fill('https://docs.google.com/forms/d/e/locked/viewform');
  await director.getByText(SIGN_IN).waitFor();
  await director.getByRole('button', { name: 'Save anyway' }).waitFor();
  await shot(director, 'files-form-trouble');
  // The link in the address bar right after copying the form.
  await director.getByLabel('Link to the form').fill('https://docs.google.com/forms/d/1a2b/edit');
  await director.getByText('This form opens with the result already in it.').waitFor();
  await director.getByText('More options').click();
  await way(/^Email/).check();
  await director.getByLabel('Your email address').fill('director@example.org');
  await way(/^Shared folder/).check();
  await director.getByLabel('Link to the folder').fill('https://drive.google.com/drive/folders/1a2b3c');
  await director
    .getByLabel('Message to scorekeepers')
    .fill('Bring the packet back to the library after each round.');
  await director.getByText('Can’t copy the form?').click();
  await shot(director, 'files-ways-all');
  await director.getByRole('button', { name: 'Save', exact: true }).click();
  await director
    .getByText(
      'Scorekeepers also use a Google Form after every game, and email and a shared folder if a result hasn’t arrived.',
    )
    .waitFor();
  await shot(director, 'files-rooms-chosen');
  await director.emulateMedia({ media: 'print' });
  await shot(director, 'files-card');
  const pages = async (name) => {
    const pdf = await director.pdf({ path: folder && `${folder}/${name}.pdf`, format: 'Letter' });
    return pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g).length;
  };
  assert.equal(await pages('files-cards'), 2, 'one page for each room');
  // The same cards with the longest message and a twelve-round day.
  await director.evaluate(() => {
    for (const card of document.querySelectorAll('.desk-card')) {
      card.querySelector('.note').textContent = 'Bring the packet back to the library. '
        .repeat(8)
        .slice(0, 300);
      const rows = card.querySelector('tbody');
      while (rows.children.length < 12) rows.append(rows.children[0].cloneNode(true));
    }
  });
  assert.equal(await pages('files-cards-long'), 2, 'a long day still fits');
  await director.emulateMedia({ media: 'screen' });
  await director.reload();
  await director.locator('.room-code svg').waitFor();
  await button(director, 'Next: Run the day').click();

  const links = await roomLinks();
  const [one, two] = await Promise.all(
    [0, 1].map(async (i) => {
      const page = await open(`Room ${i + 1}`, { width: 820, height: 1100 }, roomBrowser);
      await page
        .context()
        .route('https://docs.google.com/**', (r) =>
          r.fulfill({ body: '<h1>The form</h1>', contentType: 'text/html' }),
        );
      await page
        .context()
        .grantPermissions(['clipboard-read', 'clipboard-write'])
        .catch(() => {});
      await page.goto(links[i]);
      await page.getByText('Connected', { exact: true }).waitFor();
      return page;
    }),
  );
  await button(director, 'Start round 1').click();
  const games = await Promise.all([begin(one), begin(two)]);
  await firstTossup(one, games[0].teams[0], 20);
  await director.locator('.side b', { hasText: '35' }).waitFor();
  killHub();
  await firstTossup(two, games[1].teams[1], 10);

  // Both rooms finish without Director. One hands over half a game first.
  await button(two, 'Game menu').or(button(two, 'Game')).first().click();
  await two.getByText('Save a copy…').click();
  await shot(two, 'files-save-a-copy');
  await button(two, 'Send this game to the director').click();
  const ways = two.getByRole('dialog', { name: 'Send game' });
  await ways.getByText('Saved after tossup 1').waitFor();
  assert.match(await ways.innerText(), /Lakeside\s+25/);
  await shot(two, 'files-send-ways');
  const half = await sendFile(two, /^Email/);
  await shot(two, 'files-send-half');
  await close(two);
  await Promise.all([finish(one), finish(two)]);
  await one.getByRole('heading', { name: 'Round 1 is finished' }).waitFor();
  await one.getByText('Saved on this device. Sends').waitFor();
  await shot(one, 'files-room-offline');
  // The director wants every result in the form too, so Scorer opens it with the result in it.
  const [form] = await Promise.all([one.waitForEvent('popup'), button(one, 'Open the form').click()]);
  await form.waitForURL((u) => u.href.startsWith(`${FORM}?`));
  const answers = new URL(form.url()).searchParams;
  assert.deepEqual([answers.get('entry.11'), answers.get('entry.12')], ['Room 1', '1']);
  const pasted = answers.get('entry.13');
  assert.match(pasted, /\[\[QBSHEET1:.*\]\]$/);
  await form.close();
  await one.getByText('The result is already in the form.').waitFor();
  await shot(one, 'files-room-filled');
  await tidy(one, '.after-game');
  await one.setViewportSize({ width: 390, height: 844 });
  await shot(one, 'files-room-phone');
  await tidy(one, '.after-game');
  await one.setViewportSize({ width: 820, height: 1100 });
  await button(one, 'Go to round 2').click();
  await one.getByRole('heading', { name: 'Round 2' }).waitFor();
  await shot(one, 'files-next');
  await button(one, /^Round 1/).click();
  await shot(one, 'files-round');
  await tidy(one, '.room-dialog');
  await button(one, 'Send result').click();
  const first = await sendFile(one, 'Shared folder');
  await one.emulateMedia({ colorScheme: 'dark' });
  await shot(one, 'files-send');
  await close(one);
  await shot(one, 'files-next-dark');
  await one.getByText('You downloaded its file. The director has not confirmed it yet').waitFor();
  await button(two, /^Send it now by/).click();
  const second = await sendFile(two, /^Email/);
  await two.setViewportSize({ width: 390, height: 844 });
  await shot(two, 'files-send-phone');
  await close(two);
  assert.match(first.name, /^R01_Room-1_.*\.qbj$/);
  assert.match(half.name, /_not-finished\.qbj$/);
  assert.match(half.text, /"bonus_points":\s*10\b/, 'the ordinary QBJ is as far along as the scoresheet');
  for (const f of [first, half])
    assert(!/:\s*null/.test(f.text.replace(/"(\\.|[^"\\])*"/g, '""')), 'no nulls');
  say('two rooms finished with no connection and saved their files');

  // The devices never come back. Everything that follows is from files alone.
  await Promise.all(
    [one, two].map((p) =>
      p
        .context()
        .setOffline(true)
        .then(() => p.close()),
    ),
  );
  await startHub('Hotel Classic');
  await button(director, 'Import results').first().click();
  await director.getByText('Drop result files here').waitFor();
  await shot(director, 'files-import-empty');
  await director
    .getByLabel('Result files')
    .setInputFiles([{ name: first.name, mimeType: 'application/json', buffer: Buffer.from(first.text) }]);
  await line('Counted.').waitFor();
  if (pasted) {
    // The form's responses, in the zip Google puts them in, and the same text pasted from an email.
    const quoted = (text) => `"${text.replaceAll('"', '""')}"`;
    const rows = [quoted(pasted), 'I forgot', quoted(pasted.slice(0, 300))].map((r, k) => `10:0${k},1,${r}`);
    const zip = Buffer.from(
      zipSync({ 'Results.csv': strToU8(['Timestamp,Room,Result', ...rows].join('\r\n')) }),
    );
    await director
      .getByLabel('Result files')
      .setInputFiles([{ name: 'Results.csv.zip', mimeType: 'application/zip', buffer: zip }]);
    await total('3 results: 1 counted, 1 already here, 1 not read.');
    await director.getByLabel('Paste copied results').evaluate((box, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', `Hi, here you go:\n> ${text}\nSent from my iPad`);
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, pasted);
    await total('4 results: 1 counted, 2 already here, 1 not read.');
    await shot(director, 'files-import-form');
    say('a form’s responses and a pasted email gave the same result');
  }
  await line('Round 1, Room 1')
    .getByText(`${games[0].teams[0]} 35, ${games[0].teams[1]} 0`)
    .first()
    .waitFor();
  await shot(director, 'files-import-one');
  await director.getByRole('button', { name: 'Close' }).click();
  await director.locator('.game.final').first().waitFor();

  const app = (a, b, tens) => {
    const side = (name, number) => ({
      team: { name, players: [{ name: `${name} 1` }] },
      bonus_points: 20 * number,
      match_players: [
        {
          player: { name: `${name} 1` },
          tossups_heard: 2,
          answer_counts: [{ number, answer: { value: 10 } }],
        },
      ],
    });
    return JSON.stringify({
      tossups_read: 2,
      match_teams: [side(a, tens[0]), side(b, tens[1])],
      match_questions: [],
    });
  };
  const edited = JSON.parse(second.text);
  edited.objects.find((o) => o.type === 'Match').match_teams[0].bonus_points = 500;
  // A browser repeats this for as long as files are held over the window.
  await director.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([''], 'x'));
    window.held = setInterval(
      () => document.body.dispatchEvent(new DragEvent('dragover', { dataTransfer, bubbles: true })),
      50,
    );
  });
  await director.locator('.drop-anywhere').waitFor();
  await shot(director, 'files-drop-anywhere');
  await director.evaluate(() => clearInterval(window.held));
  await director.locator('.drop-anywhere').waitFor({ state: 'detached' });
  await drop([
    { name: `${first.name}.txt`, text: first.text },
    { name: half.name, text: half.text },
    { name: 'edited.qbj', text: JSON.stringify(edited) },
    { name: 'Round_2_a.qbj', text: app('greenwood a', 'The Visitors', [2, 0]) },
    { name: 'cut.qbj', text: second.text.slice(0, 900) },
    { name: 'notes.docx', text: 'PK' },
  ]);
  await total(/^6 results: 2 need you, 1 not finished, 1 already here, 2 not read\.$/);
  await shot(director, 'files-import-many');
  await line('A file was edited after Scorer saved it. Scorer’s score was 0–25.').waitFor();
  const choose = director.getByLabel('Which game is Round_2_a.qbj?');
  const options = await choose.locator('option').allTextContents();
  assert(options[1].includes('Greenwood A 60'), options.join('\n'));
  await choose.selectOption({ index: 1 });
  await line('A file from another app says').waitFor();
  await shot(director, 'files-import-chosen');
  assert.equal(await button(director, /^Use all/).count(), 0, 'an edited file always gets its own look');
  await director
    .locator('.import-lines li', { hasText: 'was edited after' })
    .getByRole('button', { name: /^Don’t use/ })
    .click();
  await total(/1 needs you/);
  await director.getByRole('button', { name: 'Close' }).click();
  await drop([{ name: second.name, text: second.text }]);
  await line('Counted.').waitFor();
  await director.getByRole('button', { name: 'Close' }).click();
  await director.getByText('A file from another app says 0–60.').waitFor();
  await button(director, 'Start round 2').waitFor();
  await shot(director, 'files-run');
  say('a pile of files: each one was counted, asked about or explained');

  // The Run screen asks the same question. An early result does not start the round for the other room.
  await button(director, 'Use 0–60').click();
  await director.locator('.game.final').first().waitFor();
  await button(director, 'Start round 2').click();
  await button(director, 'Start round 3 early').waitFor();
  await button(director, 'Stats').click();
  await shot(director, 'files-standings');

  // A round scored in another app: every file is asked about, and one press takes them all.
  await button(director, 'Run').first().click();
  await director
    .getByRole('button', { name: /^Round 3/ })
    .first()
    .click();
  await director.locator('.page-head h1', { hasText: 'Round 3' }).waitFor();
  const names = await director
    .locator('.game')
    .evaluateAll((l) => l.map((g) => [...g.querySelectorAll('.side')].map((s) => s.children[0].textContent)));
  await drop(names.map(([a, b], i) => ({ name: `Round_3_${i}.qbj`, text: app(b, a, [1, 3 + i]) })));
  await total('2 results: 2 need you.');
  await shot(director, 'files-other-app');
  await button(director, 'Use all 2').click();
  await total('2 results: 2 counted.');
  await director.getByRole('button', { name: 'Close' }).click();
  await director.waitForFunction(() => document.querySelectorAll('.game.final').length === 2);
  say('a round from another app was accepted with one press');

  await director.setViewportSize({ width: 390, height: 844 });
  await drop([
    { name: 'Round_2_b.qbj', text: app('Lakeside', 'Nobody', [2, 0]) },
    { name: first.name, text: first.text },
  ]);
  await total(/^2 results/);
  await shot(director, 'files-import-phone');
  assert.ok(await director.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await director.emulateMedia({ colorScheme: 'dark' });
  await shot(director, 'files-import-phone-dark');
  assert.deepEqual(problems, []);
} catch (error) {
  failed = true;
  console.error(error, problems);
  if (director) await shot(director, 'failed').catch(() => {});
}
await end(failed);
