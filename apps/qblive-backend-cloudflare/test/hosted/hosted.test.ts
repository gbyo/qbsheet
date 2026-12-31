/** The copy QBSheet runs for everyone: open to any Director, so it has limits, and pages do not stay for ever. */
import { env, listDurableObjectIds, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

import snapshotFixture from '../../../../packages/qblive-protocol/fixtures/snapshot-default.json';
import { publicationIdFor } from '../../src/ids';
import { qbliveLimits } from '../../src/protocol/validate';
import { hostedLimits, KEEP_FINAL_MS, KEEP_MS } from '../../src/publication';

const base = 'https://live.example/qblive/v1';
let made = 0;
/** Every test has pages and an address of its own, because the limits are kept for each. */
async function director(address = `192.0.2.${(made += 1)}`) {
  const key = crypto.randomUUID().replaceAll('-', '').repeat(2);
  const id = await publicationIdFor(key);
  const headers = { 'cf-connecting-ip': address, authorization: `Bearer ${key}` };
  const manage = (method: string, action = '', body?: object) =>
    SELF.fetch(`${base}/manage/tournaments/${id}${action}`, { method, headers, body: JSON.stringify(body) });
  return {
    id,
    key,
    manage,
    claim: (body: object = {}) =>
      SELF.fetch(`${base}/manage/claim`, {
        method: 'POST',
        headers: { 'cf-connecting-ip': address },
        body: JSON.stringify({ publicationId: id, managementToken: key, ...body }),
      }),
    publish: (revision: number, more: object = {}) =>
      manage('PUT', '/snapshot', { ...snapshotFixture, publicationId: id, revision, ...more }),
    read: (what = 'snapshot') =>
      SELF.fetch(`${base}/tournaments/${id}/${what}`, { headers: { 'cf-connecting-ip': address } }),
    stub: env.QBLIVE_PUBLICATION.get(env.QBLIVE_PUBLICATION.idFromName(id)),
  };
}
const owner = (id: string, action: string, token = 'test-owner-token') =>
  SELF.fetch(`${base}/owner/tournaments/${id}/${action}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'cf-connecting-ip': '198.51.100.1' },
  });

const age = (d: Awaited<ReturnType<typeof director>>, ms: number) =>
  runInDurableObject(d.stub, (_page, state) => {
    const then = new Date(Date.now() - ms).toISOString();
    state.storage.sql.exec('UPDATE publication SET updated_at = ?', then);
  });

describe('starting a page', () => {
  it('has the address that Director works out from its key', async () => {
    // The same as in crates/qb-hub/src/live.rs.
    expect(await publicationIdFor('ab'.repeat(32))).toBe('zt76bcjmj4vvr3cyrcbn');
  });

  it('needs no setup token, and asking again changes nothing', async () => {
    const d = await director();
    expect((await d.claim()).status).toBe(200);
    expect((await d.publish(1)).status).toBe(200);
    expect((await d.claim()).status).toBe(200);
    expect(await (await d.read()).json()).toMatchObject({ revision: 1 });
  });

  it('refuses a key that the address was not made from', async () => {
    const [d, other] = [await director(), await director()];
    expect((await other.claim({ publicationId: d.id })).status).toBe(400);
    expect((await d.claim({ managementToken: undefined })).status).toBe(400);
  });

  it('gives the same page back after the server lost everything', async () => {
    const d = await director();
    await d.claim();
    await d.publish(7);
    await runInDurableObject(d.stub, (_page, state) => state.storage.deleteAll());
    expect((await d.publish(8)).status).toBe(404);
    expect((await d.claim()).status).toBe(200);
    expect((await d.publish(8)).status).toBe(200);
    expect((await d.read()).status).toBe(200);
  });

  it('keeps two tournaments apart', async () => {
    const [d, other] = [await director(), await director()];
    await d.claim();
    await other.claim();
    const response = await SELF.fetch(`${base}/manage/tournaments/${d.id}/snapshot`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${other.key}` },
      body: JSON.stringify({ ...snapshotFixture, publicationId: d.id, revision: 1 }),
    });
    expect(response.status).toBe(401);
    expect((await d.read()).status).toBe(404);
  });
});

describe('limits', () => {
  it('stops one address from starting pages without end', async () => {
    const codes = [];
    for (let i = 0; i < 32; i++) codes.push((await (await director('203.0.113.1')).claim()).status);
    expect(codes.filter((c) => c === 200)).toHaveLength(30);
    expect(codes.at(-1)).toBe(429);
    expect((await (await director()).claim()).status).toBe(200);
  });

  it('does not wake anything for an address nobody uses, or shut anybody out for guessing', async () => {
    for (let i = 0; i < 100; i++) expect((await (await director('203.0.113.2')).read()).status).toBe(404);
    const d = await director('203.0.113.2');
    await d.claim();
    await d.publish(1);
    expect((await d.read()).status).toBe(200);
    const ids = await listDurableObjectIds(env.QBLIVE_PUBLICATION);
    expect(ids.length).toBeLessThan(50);
  });

  it('refuses updates that come too fast or are too large', async () => {
    const d = await director();
    await d.claim();
    const large = 'x'.repeat(hostedLimits.maxBodyBytes);
    expect((await d.manage('PUT', '/snapshot', { large })).status).toBe(413);
    const codes = [];
    for (let i = 1; i <= hostedLimits.maxUpdatesPerMinute; i++) codes.push((await d.publish(i)).status);
    expect(codes[0]).toBe(200);
    expect(codes.at(-1)).toBe(429);
  });

  it('keeps only as much of the update history as fits', async () => {
    const d = await director();
    await d.claim();
    await d.publish(1);
    const big = 'x'.repeat(1024 * 1024);
    const fit = hostedLimits.maxEventBytes / big.length;
    await runInDurableObject(d.stub, (_page, state) => {
      for (let i = 2; i <= fit + 4; i++)
        state.storage.sql.exec(
          'INSERT INTO event (revision, generated_at, body) VALUES (?, ?, ?)',
          i,
          '',
          big,
        );
    });
    expect((await d.publish(fit + 5)).status).toBe(200);
    await runInDurableObject(d.stub, (_page, state) => {
      const [kept] = state.storage.sql
        .exec<{ bytes: number; newest: number }>(
          'SELECT SUM(length(body)) AS bytes, MAX(revision) AS newest FROM event',
        )
        .toArray();
      expect(kept?.newest).toBe(fit + 5);
      expect(kept?.bytes).toBeLessThanOrEqual(hostedLimits.maxEventBytes);
    });
  });
});

describe('old pages', () => {
  it('are deleted once nobody has updated them for long enough', async () => {
    const d = await director();
    await d.claim();
    await d.publish(1);
    await age(d, KEEP_MS - 60_000);
    expect(await runDurableObjectAlarm(d.stub)).toBe(true);
    expect((await d.read()).status).toBe(200);
    await age(d, KEEP_MS + 60_000);
    expect(await runDurableObjectAlarm(d.stub)).toBe(true);
    expect((await d.read()).status).toBe(404);
  });
});

describe('a tournament that is over', () => {
  it('is kept for a year', async () => {
    const d = await director();
    await d.claim();
    await d.publish(1, { final: true });
    await age(d, KEEP_MS + 60_000);
    expect(await runDurableObjectAlarm(d.stub)).toBe(true);
    expect(await (await d.read()).json()).toMatchObject({ final: true });
    await age(d, KEEP_FINAL_MS + 60_000);
    expect(await runDurableObjectAlarm(d.stub)).toBe(true);
    expect((await d.read()).status).toBe(404);
  });

  it('can go on after all, and says so to anyone watching', async () => {
    const d = await director();
    await d.claim();
    await d.publish(1, { final: true });
    expect((await d.publish(2)).status).toBe(200);
    expect(await (await d.read()).json()).toMatchObject({ final: false });
    const { events } = (await (await d.read('events?after=1')).json()) as { events: object[] };
    expect(events).toMatchObject([{ revision: 2, final: false }]);
  });
});

describe('taking something back', () => {
  const player = { id: 'player-1', name: 'Dana Cruz', teamId: snapshotFixture.teams[0].id };
  const named = [{ ...snapshotFixture.teams[0], players: [player] }, ...snapshotFixture.teams.slice(1)];
  const note = (id: string, title: string) => ({
    id,
    title,
    body: '',
    severity: 'important',
    publishedAt: '2026-09-05T18:00:00Z',
    updatedAt: null,
    expiresAt: null,
    audienceTeamIds: [],
  });
  const kept = (d: Awaited<ReturnType<typeof director>>) =>
    runInDurableObject(d.stub, (_page, state) =>
      JSON.stringify([
        state.storage.sql.exec('SELECT body FROM section').toArray(),
        state.storage.sql.exec('SELECT body FROM event').toArray(),
      ]),
    );
  const update = (d: Awaited<ReturnType<typeof director>>, revision: number, sections: object) =>
    d.manage('POST', '/sections', {
      baseRevision: revision - 1,
      revision,
      generatedAt: '2026-09-05T18:00:00Z',
      sections,
    });

  it('keeps no copy of a player’s name', async () => {
    const d = await director();
    await d.claim();
    await d.publish(1, { teams: named });
    expect(await kept(d)).toContain('Dana Cruz');
    expect((await update(d, 2, { teams: snapshotFixture.teams })).status).toBe(200);
    expect(await kept(d)).not.toContain('Dana Cruz');
  });

  it('keeps no copy of an announcement, but does keep the history when one is added', async () => {
    const d = await director();
    await d.claim();
    await d.publish(1, { announcements: [note('a', 'Wrong room')] });
    await update(d, 2, { announcements: [note('b', 'Lunch'), note('a', 'Wrong room')] });
    const events = async () =>
      ((await (await d.read('events?after=1')).json()) as { events: object[] }).events;
    expect(await events()).toHaveLength(1);
    await update(d, 3, { announcements: [note('b', 'Lunch')] });
    expect(await kept(d)).not.toContain('Wrong room');
    expect(await kept(d)).toContain('Lunch');
  });
});

describe('box scores', () => {
  const box = (gameId: string, player = 'Dana Cruz') => ({
    gameId,
    tossups: 20,
    overtime: false,
    tables: [
      {
        id: 'players-0',
        title: 'Ninety Six A',
        scope: 'overall',
        columns: [{ id: 'player', label: 'Player', kind: 'player' }],
        rows: [{ id: 'p', cells: [{ value: player }] }],
      },
    ],
  });
  const started = async () => {
    const d = await director();
    await d.claim();
    await d.publish(1);
    return d;
  };

  it('are read one at a time, and changed or taken off by the publisher', async () => {
    const d = await started();
    const games = { 'game-1': box('game-1'), 'game-2': box('game-2') };
    expect((await d.manage('POST', '/games', { replace: true, games })).status).toBe(200);
    expect(await (await d.read('games/game-2')).json()).toEqual(box('game-2'));
    expect((await d.read('games/game-3')).status).toBe(404);
    expect(await (await d.read()).text()).not.toContain('Dana Cruz');

    await d.manage('POST', '/games', { games: { 'game-1': box('game-1', 'Lee Park'), 'game-2': null } });
    expect(await (await d.read('games/game-1')).text()).toContain('Lee Park');
    expect((await d.read('games/game-2')).status).toBe(404);

    await d.manage('POST', '/games', { replace: true, games: {} });
    expect((await d.read('games/game-1')).status).toBe(404);
  });

  it('need the publisher, and are all right or not kept at all', async () => {
    const d = await started();
    const url = `${base}/manage/tournaments/${d.id}/games`;
    const body = JSON.stringify({ games: { 'game-1': box('game-1') } });
    expect((await SELF.fetch(url, { method: 'POST', body })).status).toBe(401);
    for (const games of [
      undefined,
      [],
      { 'game-1': box('game-1'), 'game-2': { gameId: 'game-2' } },
      { 'game-1': box('game-2') },
    ]) {
      expect((await d.manage('POST', '/games', { games })).status).toBe(400);
    }
    expect((await d.read('games/game-1')).status).toBe(404);
    expect((await d.read('games/a%2Fb')).status).toBe(404);
  });

  it('are all kept when an update would leave too many', async () => {
    const d = await started();
    await d.manage('POST', '/games', { games: { 'game-1': box('game-1') } });
    // Filled up directly, because sending this many would be more than one request may carry.
    await runInDurableObject(d.stub, (_page, state) => {
      for (let i = 2; i <= qbliveLimits.maxResults; i++)
        state.storage.sql.exec('INSERT INTO game (id, body) VALUES (?, ?)', `game-${i}`, '{}');
    });
    const more = { games: { 'one-more': box('one-more'), 'game-1': box('game-1', 'Lee Park') } };
    expect((await d.manage('POST', '/games', more)).status).toBe(413);
    expect(await (await d.read('games/game-1')).text()).toContain('Dana Cruz');
    expect((await d.read('games/one-more')).status).toBe(404);
  });

  it('are refused past what one page may store', async () => {
    const d = await started();
    const big = 'x'.repeat(1024 * 1024);
    await runInDurableObject(d.stub, (_page, state) => {
      for (let i = 0; i < hostedLimits.maxGameBytes / big.length; i++)
        state.storage.sql.exec('INSERT INTO game (id, body) VALUES (?, ?)', `big-${i}`, big);
    });
    expect((await d.manage('POST', '/games', { games: { 'game-1': box('game-1') } })).status).toBe(413);
    expect((await d.read('games/game-1')).status).toBe(404);
    // Sending them all afresh takes off what was there first.
    const afresh = { replace: true, games: { 'game-1': box('game-1') } };
    expect((await d.manage('POST', '/games', afresh)).status).toBe(200);
  });

  it('go when Live is turned off', async () => {
    const d = await started();
    await d.manage('POST', '/games', { games: { 'game-1': box('game-1') } });
    await d.manage('POST', '/unpublish');
    expect((await d.read('games/game-1')).status).toBe(410);
    await d.publish(2);
    expect((await d.read('games/game-1')).status).toBe(404);
  });

  it('work on a page that a release without them started', async () => {
    const d = await started();
    await runInDurableObject(d.stub, (_page, state) => void state.storage.sql.exec('DROP TABLE game'));
    expect((await d.read('games/game-1')).status).toBe(404);
    expect((await d.manage('POST', '/games', { games: { 'game-1': box('game-1') } })).status).toBe(200);
    expect((await d.read('games/game-1')).status).toBe(200);
  });
});

describe('turning Live off', () => {
  it('deletes what was on the page, and it can come back', async () => {
    const d = await director();
    await d.claim();
    await d.publish(1);
    expect((await d.manage('POST', '/unpublish')).status).toBe(200);
    expect((await d.read()).status).toBe(410);
    await runInDurableObject(d.stub, (_page, state) => {
      expect(state.storage.sql.exec('SELECT 1 FROM section UNION SELECT 1 FROM event').toArray()).toEqual([]);
    });
    expect((await d.publish(2)).status).toBe(200);
    expect((await d.read()).status).toBe(200);
  });
});

describe('taking a page down', () => {
  it('needs the owner, and its publisher cannot undo it', async () => {
    const d = await director();
    await d.claim();
    await d.publish(1);
    expect((await owner(d.id, 'remove', 'wrong')).status).toBe(401);
    expect((await d.read()).status).toBe(200);
    const pages = await SELF.fetch(`${base}/owner/tournaments`, {
      headers: { authorization: 'Bearer test-owner-token' },
    });
    expect(((await pages.json()) as { id: string }[]).map((p) => p.id)).toContain(d.id);

    expect((await owner(d.id, 'remove')).status).toBe(200);
    expect((await d.read()).status).toBe(410);
    for (const answer of [await d.publish(2), await d.claim(), await d.manage('DELETE')]) {
      expect(answer.status).toBe(403);
      expect(await answer.json()).toMatchObject({ error: 'removed' });
    }

    expect((await owner(d.id, 'restore')).status).toBe(200);
    expect((await d.publish(2)).status).toBe(200);
    expect((await d.read()).status).toBe(200);
  });
});

describe('a takedown while a publish is on its way', () => {
  it('is not undone by the publish', async () => {
    const d = await director();
    await d.claim();
    await d.publish(1);
    // Asked of the page itself, because the router in front of it sends a body only once it has all of it.
    const status = await runInDurableObject(d.stub, async (page) => {
      const body = new TransformStream<Uint8Array, Uint8Array>();
      const sending = page.fetch(
        new Request('https://publication/manage/snapshot', {
          method: 'PUT',
          headers: { authorization: `Bearer ${d.key}` },
          body: body.readable,
        }),
      );
      const text = JSON.stringify({ ...snapshotFixture, publicationId: d.id, revision: 2 });
      const writer = body.writable.getWriter();
      const written = writer.write(new TextEncoder().encode(text));
      // Long enough for the publisher to be let in, and to be waiting for the end of what it sends.
      await new Promise((done) => setTimeout(done, 100));
      await page.fetch(new Request('https://publication/owner/remove', { method: 'POST' }));
      await written;
      await writer.close();
      return (await sending).status;
    });
    expect(status).toBe(403);
    expect((await d.read()).status).toBe(410);
  });
});
