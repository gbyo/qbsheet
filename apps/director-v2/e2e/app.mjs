/**
 * The installed app rather than the pages in a browser: its window opens, a room connects, and nothing
 * is lost when the hub dies, the window dies, or somebody opens Director twice. First a stand-in page
 * asks the window for what Director's own pages need from it.
 *
 *   npm run app:build --workspace=@qbsheet/director-v2 -- --debug --bundles app
 *   node apps/director-v2/e2e/app.mjs "path/to/the/program"
 *
 * Printing opens the system's own dialog, and closing asks a question in one, so both are tried by hand.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const program = path.resolve(process.argv[2]);
const PORT = Number(process.env.PORT ?? 48900);
const home = mkdtempSync(path.join(tmpdir(), 'qbs-app-'));
const dir = path.join(home, 'Tournaments');
// Windows keeps its own idea of where Downloads is. A Linux without one gets the file at home.
const downloads = process.platform === 'win32' ? path.join(process.env.USERPROFILE, 'Downloads') : home;
if (process.platform === 'darwin') mkdirSync(path.join(home, 'Downloads'));
const file = `Stats ${process.pid}.txt`;
const t0 = Date.now();
const say = (text) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${text}`);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function until(what, check) {
  for (let i = 0; i < 300; i++) {
    const found = await check();
    if (found) return found;
    await wait(100);
  }
  throw new Error(`never happened: ${what}`);
}

const card = () => {
  try {
    return JSON.parse(readFileSync(path.join(dir, '.hub.json'), 'utf8'));
  } catch {
    return null;
  }
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const api = async (route, body) => {
  const { url, token } = card();
  const answer = await fetch(`${url}api/${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  assert.equal(answer.status, 200, `${route}: ${answer.status}`);
  return answer.json();
};

const running = [];
/** What a stand-in page sends back, once something has opened it. */
const hear = () =>
  new Promise((ok) => {
    const site = createServer((request, response) => {
      let body = '';
      request.on('data', (d) => (body += d));
      request.on('end', () => {
        response.writeHead(204, { 'access-control-allow-origin': '*' }).end();
        if (body) {
          site.close();
          ok(JSON.parse(body));
        }
      });
    });
    site.listen(PORT + 9, '127.0.0.1');
  });

/** Starts the app, and waits for `opened` unless another one is already open. */
async function launch(more = '', opened = 'The page is open.', env = {}) {
  const app = spawn(program, [], {
    env: {
      ...process.env,
      HOME: home,
      QBSHEET_DIR: dir,
      QBSHEET_HUB_ARGS: `--mailbox none --link-port ${PORT + 1} ${more}`,
      ...env,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  running.push(app);
  let said = '';
  app.stdout.on('data', (d) => (said += d));
  if (opened) await until(opened, () => said.includes(opened));
  return app;
}
const kill = async (app) => {
  app.kill('SIGKILL');
  await until('the window is gone', () => app.exitCode !== null || app.signalCode !== null);
};

let browser;
let failed = false;
try {
  // What a page can do in this window.
  const heard = hear();
  const stand = path.join(home, 'page');
  mkdirSync(stand);
  writeFileSync(
    path.join(stand, 'index.html'),
    `<!doctype html><title>stand-in</title><script type="module">
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob(['saved']));
      link.download = '${file}';
      link.click();
      const invoke = (name) => window.__TAURI_INTERNALS__?.invoke(name).then(() => 'allowed', (e) => String(e));
      fetch('http://127.0.0.1:${PORT + 9}/', { method: 'POST', mode: 'no-cors', body: JSON.stringify({
        token: location.hash.startsWith('#token='),
        secure: isSecureContext,
        camera: typeof navigator.mediaDevices?.getUserMedia,
        clipboard: typeof navigator.clipboard?.writeText,
        // The page may print, and nothing else.
        close: await invoke('plugin:window|close'),
        open: await invoke('plugin:opener|open_url'),
      }) });
    </script>`,
  );
  const first = await launch(`--ui ${stand}`);
  const can = await Promise.race([heard, wait(20_000)]);
  assert.ok(can, 'the page never answered');
  assert.deepEqual([can.token, can.secure, can.camera, can.clipboard], [true, true, 'function', 'function']);
  assert.match(can.close, /not allowed/);
  assert.match(can.open, /not allowed/);
  const places = [path.join(downloads, file), path.join(home, 'Downloads', file)];
  const saved = await until('the download', () =>
    places.find((p) => existsSync(p) && readFileSync(p, 'utf8') === 'saved'),
  );
  rmSync(saved);
  say('the window has a camera, a clipboard and downloads, and the page can control nothing else');
  await kill(first);
  await api('quit', {});
  await until('the hub is gone', () => !card());

  // A tournament with one room connected.
  let app = await launch();
  await api('create', { name: 'Installed' });
  const command = (c) => api('commands', { id: crypto.randomUUID(), command: c });
  await command({ do: 'add-teams', text: 'A\nB\nC\nD', force: false });
  const { url, token, pid } = card();
  assert.equal(card().file, 'Installed');
  const watch = new WebSocket(`${url.replace('http', 'ws')}api/watch?token=${token}`);
  const link = await new Promise((ok) => {
    watch.onopen = () => watch.send(JSON.stringify({ screen: 'rooms', round: null }));
    watch.onmessage = (e) => ok(JSON.parse(e.data).view.rooms[0].link);
  });
  watch.close();
  browser = await chromium.launch({
    executablePath: process.env.BROWSER_PATH,
    args: ['--disable-features=LocalNetworkAccessChecks'],
  });
  const room = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
  const scorer = createServer((request, response) => {
    const file = path.join('dist', new URL(request.url, 'http://x').pathname);
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)];
    if (path.extname(file) && existsSync(file)) {
      response.writeHead(200, type ? { 'content-type': type } : {}).end(readFileSync(file));
    } else response.writeHead(200, { 'content-type': 'text/html' }).end(readFileSync('dist/index.html'));
  });
  await new Promise((ok) => scorer.listen(PORT + 8, 'localhost', ok));
  await room.goto(`http://localhost:${PORT + 8}/${link.slice(link.indexOf('#'))}`);
  const connected = async () => (await api('home').catch(() => ({ connected: 0 }))).connected === 1;
  await until('the room connects', connected);
  if (process.platform === 'darwin')
    await until('the computer is kept awake', () => {
      const { stdout } = spawnSync('pgrep', ['-f', `caffeinate -i -w ${pid}`], { encoding: 'utf8' });
      return stdout.trim();
    });
  say('a room connected to the installed app');

  // With no internet at the venue, rooms open Scorer from this computer.
  const held = `http://127.0.0.1:${PORT + 1}/scorer/`;
  const page = await (await fetch(held)).text();
  const [, script] = /<script[^>]+src="([^"]+)"/.exec(page) ?? [];
  assert.ok(script, 'the installed app has no copy of Scorer');
  assert.equal((await fetch(new URL(script, held))).status, 200);
  say('the installed app holds a copy of Scorer');

  // The hub dies. The app starts it again with the same tournament at the same address.
  process.kill(pid, 'SIGKILL');
  await until('another hub', () => card() && card().pid !== pid);
  assert.deepEqual([card().url, card().token, card().file], [url, token, 'Installed']);
  say('another hub is up');
  await until('the room is back', connected);
  say('the hub was killed, and it and the room came back');

  // The window dies. The hub and the room do not notice, and the next window finds them.
  const kept = card().pid;
  await kill(app);
  await wait(1500);
  assert.ok(alive(kept) && (await connected()), 'the room lost its hub with the window');
  app = await launch();
  assert.equal(card().pid, kept);
  say('the window was killed, and a new one found the hub still running');

  // Opened twice.
  const twice = await launch('', null);
  await until('the second one leaves', () => twice.exitCode !== null);
  assert.ok(alive(app.pid) && card().pid === kept);
  say('opening it twice kept one window');

  if (process.platform === 'win32') {
    await browser.close();
    browser = undefined;
    await kill(app);
    await api('quit', {});
    await until('the hub is gone', () => !card());
    // Where there is no WebView2, Director opens in the browser. A stand-in page says whether one really did.
    const none = path.join(home, 'no-webview');
    mkdirSync(none);
    const other = path.join(home, 'browser-page');
    mkdirSync(other);
    writeFileSync(
      path.join(other, 'index.html'),
      `<!doctype html><title>stand-in</title><script type="module">
        fetch('http://127.0.0.1:${PORT + 9}/', { method: 'POST', mode: 'no-cors', body: JSON.stringify({
          token: location.hash.startsWith('#token='),
        }) });
      </script>`,
    );
    const reached = hear();
    app = await launch(`--ui ${other}`, 'The page is open in the browser.', {
      WEBVIEW2_BROWSER_EXECUTABLE_FOLDER: none,
    });
    const got = await Promise.race([reached, wait(60_000)]);
    assert.ok(got?.token, 'no browser reached the page');
    assert.ok(app.exitCode === null);
    say('without WebView2 it opened in the browser');
  }
} catch (e) {
  console.error(e);
  failed = true;
}
await browser?.close();
for (const app of running) app.kill('SIGKILL');
if (card() && alive(card().pid)) process.kill(card().pid, 'SIGKILL');
await wait(300);
rmSync(home, { recursive: true, force: true });
console.log(failed ? 'FAILED' : 'passed');
process.exit(failed ? 1 : 0);
