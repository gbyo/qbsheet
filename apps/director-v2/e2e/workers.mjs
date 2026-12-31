/** For tests that use the internet: the real Cloudflare services on this computer, and Scorer on its own site. */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wait } from './support.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const running = new Map();

/** Run a service from `apps`, and return a way to stop it dead. */
export async function startWorker(app, port, { config = 'wrangler.jsonc', vars = {} } = {}) {
  let said = '';
  const hear = (words) => (said = (said + words).slice(-3000));
  // Killed and then started on the same port, it has once not come up in CI. So try more than once.
  for (let attempt = 0; attempt < 3; attempt++) {
    const state = mkdtempSync(path.join(tmpdir(), 'qbs-worker-'));
    const args = ['wrangler', 'dev', '-c', config, '--port', port, '--inspector-port', port + 1000];
    args.push('--ip', '127.0.0.1', '--persist-to', state);
    for (const [name, value] of Object.entries(vars)) args.push('--var', `${name}:${value}`);
    const cwd = path.join(root, 'apps', app);
    const child = spawn('npx', args.map(String), { cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    child.stdout.on('data', hear);
    child.stderr.on('data', hear);
    running.set(port, child);
    for (let i = 0; i < 100 && child.exitCode === null; i++) {
      const up = await fetch(`http://127.0.0.1:${port}/`).then(
        (r) => r.ok,
        () => false,
      );
      if (up) return;
      await wait(200);
    }
    stopWorker(port);
    await wait(1000);
  }
  throw new Error(`${app} did not start. It said:\n${said}`);
}
export function stopWorker(port) {
  try {
    // The whole group, because npx starts wrangler and wrangler starts workerd.
    if (running.has(port)) process.kill(-running.get(port).pid, 'SIGKILL');
  } catch {
    // It had already stopped.
  }
  running.delete(port);
}
process.on('exit', () => [...running.keys()].forEach(stopWorker));

/** Scorer from somewhere that is not Director, as qbsheet.com is. */
export async function serveScorer(port) {
  const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
  const site = createServer((request, response) => {
    const name = new URL(request.url, 'http://x').pathname;
    const file = path.join(root, 'dist-internet', name.endsWith('/') ? `${name}index.html` : name);
    readFile(file).then(
      (body) =>
        response
          .writeHead(200, { 'content-type': types[file.split('.').pop()] ?? 'application/octet-stream' })
          .end(body),
      // A folder without its slash is sent to the one with it, as on qbsheet.com.
      (e) =>
        e.code === 'EISDIR'
          ? response.writeHead(301, { location: `${name}/` }).end()
          : response.writeHead(404).end(),
    );
  });
  await new Promise((ok) => site.listen(port, ok));
  return site;
}

/** The same card, with local ports that nothing answers on. */
export function cutOff(link) {
  const [page, card] = link.split('#j=');
  const bytes = Buffer.from(card, 'base64url');
  bytes.writeUInt16BE(9, 65);
  bytes.writeUInt16BE(9, 67);
  return `${page}#j=${bytes.toString('base64url')}`;
}
