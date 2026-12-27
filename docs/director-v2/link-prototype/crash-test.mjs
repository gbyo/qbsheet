/* eslint-disable -- throwaway prototype */
import { chromium } from '@playwright/test';
import fs from 'fs';
import { spawn, execSync } from 'child_process';
// Kills Director twice while 60 rooms score, then checks every log. Usage: node crash-test.mjs <lan-ip>
const ip = process.argv[2],
  ROOMS = 60,
  N = 60;
const b = await chromium.launch({ channel: 'chrome' });
const js = fs.readFileSync('client.js', 'utf8');
const info = JSON.parse(fs.readFileSync('state/info.json'));
const p = await (await b.newContext()).newPage();
await p.goto('https://qbsheet.com/', { waitUntil: 'domcontentloaded' });
await p.evaluate(js);
await p.evaluate(
  ([i, R, N]) => {
    window.st = Array.from({ length: R }, (_, r) => ({ r, made: 0, acked: 0, conns: 0, maxGap: 0 }));
    for (const s of st)
      (async () => {
        const log = 'drop' + s.r;
        const make = setInterval(() => {
          if (s.made < N) s.made++;
          else clearInterval(make);
          if (s.c) s.c.pump();
        }, 500);
        while (s.acked < N) {
          try {
            const c = await qbs.rtc(i);
            s.conns++;
            let last = performance.now(),
              sent = -1;
            c.on = (m) => {
              last = performance.now();
              s.acked = +m.split(' ')[1];
              if (sent < 0) sent = s.acked;
              c.pump();
            };
            c.pump = () => {
              if (sent >= 0)
                while (sent < s.made) {
                  sent++;
                  try {
                    c.send(`SEQ ${sent} r${s.r}e${sent}`);
                  } catch {}
                }
            };
            s.c = c;
            c.send(`HELLO ${i.token} ${log}`);
            while (s.acked < N && performance.now() - last < 2500)
              await new Promise((r) => setTimeout(r, 200));
            s.c = null;
            c.close();
          } catch (e) {
            s.err = String(e);
          }
          await new Promise((r) => setTimeout(r, 200 + Math.random() * 400));
        }
        s.done = true;
      })();
  },
  [info, ROOMS, N],
);
const t0 = Date.now(),
  kills = [];
let srv;
for (const at of [8000, 20000]) {
  await new Promise((r) => setTimeout(r, at - (Date.now() - t0)));
  execSync('pkill -9 -f target/release/qbsheet-link-prototype || true');
  await new Promise((r) => setTimeout(r, 2000));
  srv = spawn('./target/release/qbsheet-link-prototype', [ip], { detached: true, stdio: 'ignore' });
  srv.unref();
  kills.push(at);
}
let s;
while (Date.now() - t0 < 75000) {
  s = await p.evaluate(() => st.map(({ c, ...x }) => x));
  if (s.every((x) => x.done)) break;
  await new Promise((r) => setTimeout(r, 500));
}
let bad = 0;
for (let r = 0; r < ROOMS; r++) {
  const L = fs.readFileSync(`state/drop${r}.log`, 'utf8').trimEnd().split('\n');
  const want = Array.from({ length: N }, (_, k) => `${k + 1} r${r}e${k + 1}`);
  if (L.join() !== want.join()) bad++;
}
console.log({
  rooms: ROOMS,
  eventsEach: N,
  crashes: kills.length,
  finished: s.filter((x) => x.done).length,
  badLogs: bad,
  seconds: (Date.now() - t0) / 1000,
  connsPerRoom: [Math.min(...s.map((x) => x.conns)), Math.max(...s.map((x) => x.conns))],
  errs: [...new Set(s.map((x) => x.err).filter(Boolean))],
});
await b.close();
