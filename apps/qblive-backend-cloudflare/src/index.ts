/**
 * QBLive backend — the router.
 *
 * It runs in two places from the same code: the copy QBSheet hosts for everyone (`HOSTED`, in `deploy/live`),
 * and copies that directors deploy to their own Cloudflare accounts.
 *
 * All state lives in one `QblivePublication` Durable Object per tournament, keyed by publication id, which is
 * where the SQLite and the WebSockets are.
 */

import { Limiter } from './limiter';
import {
  HttpError,
  json,
  QblivePublication,
  sha256Hex,
  timingSafeEqual,
  tooMany,
  type Env,
} from './publication';
import { RELEASE } from './release';

export { QblivePublication };

/**
 * A publication id, validated before it becomes a Durable Object name.
 *
 * Narrow on purpose: the id arrives from a URL a stranger can construct, and
 * `idFromName(<arbitrary string>)` would let anybody create an unbounded number of Durable Objects
 * in the director's account. A fixed alphabet and a fixed length is the cheapest possible bound.
 */
const publicationIdPattern = /^[0-9bcdfghjkmnpqrstvwxyz]{20}$/;

const HOUR = 60 * 60 * 1000;
/** For each network address, on the hosted copy. A school with several tournaments shares one. */
const claims = new Limiter(30, HOUR);
/** Asking for an id that does not exist still makes an empty database for it, so guessing is limited. */
const misses = new Limiter(60, 10 * 60 * 1000);
const ownerTries = new Limiter(10, HOUR);

/** The hosted copy is only reachable through Cloudflare, which sets this. */
const caller = (request: Request) => request.headers.get('cf-connecting-ip') ?? 'unknown';

const corsHeaders: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-max-age': '86400',
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const hosted = env.HOSTED === 'yes';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      // Deliberately says nothing about which tournaments exist on this backend.
      return json({ service: 'qblive', protocolVersion: 1, release: RELEASE });
    }

    const publicMatch = /^\/qblive\/v1\/tournaments\/([^/]+)\/(manifest|snapshot|events|stream)$/.exec(
      url.pathname,
    );
    if (publicMatch) {
      const [, publicationId, action] = publicMatch;
      if (!publicationIdPattern.test(publicationId)) {
        return new HttpError(404, 'not-found', 'No such tournament.').toResponse();
      }
      // The public surface is read-only. Forwarding a PUT here as a GET would answer 200 to a write
      // attempt, which reads to a caller — and to a security reviewer — as though the write landed.
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new HttpError(405, 'not-found', 'QBLive public routes are read-only.').toResponse();
      }
      if (hosted && misses.full(caller(request))) return tooMany().toResponse();
      const answer = await stub(env, publicationId).fetch(
        new Request(`https://publication/${action}${url.search}`, {
          method: 'GET',
          headers: request.headers,
        }),
      );
      if (hosted && answer.status === 404) misses.allow(caller(request));
      return answer;
    }

    if (url.pathname === '/qblive/v1/manage/claim' && request.method === 'POST') {
      if (hosted && !claims.allow(caller(request))) return tooMany().toResponse();
      // The claim body names the publication, because a freshly deployed backend does not yet know
      // which tournament it is for. Read it here and route on it; the object re-validates.
      const body = await request.text();
      let publicationId: string | undefined;
      try {
        publicationId = (JSON.parse(body) as { publicationId?: string }).publicationId;
      } catch {
        return new HttpError(400, 'bad-request', 'That request body is not valid JSON.').toResponse();
      }
      if (!publicationId || !publicationIdPattern.test(publicationId)) {
        return new HttpError(400, 'bad-request', 'A valid publication id is required.').toResponse();
      }
      return stub(env, publicationId).fetch(
        new Request('https://publication/manage/claim', {
          method: 'POST',
          headers: request.headers,
          body,
        }),
      );
    }

    const manageMatch =
      /^\/qblive\/v1\/manage\/tournaments\/([^/]+)(?:\/(snapshot|sections|announcements|finalize|unpublish))?$/.exec(
        url.pathname,
      );
    if (manageMatch) {
      const [, publicationId, action] = manageMatch;
      if (!publicationIdPattern.test(publicationId)) {
        return new HttpError(404, 'not-found', 'No such tournament.').toResponse();
      }
      const target = action ? `manage/${action}` : 'manage';
      if (hosted && misses.full(caller(request))) return tooMany().toResponse();
      const answer = await stub(env, publicationId).fetch(
        new Request(`https://publication/${target}`, {
          method: request.method,
          headers: request.headers,
          body: request.method === 'GET' || request.method === 'DELETE' ? undefined : await request.text(),
        }),
      );
      if (hosted && answer.status === 404) misses.allow(caller(request));
      return answer;
    }

    const ownerMatch = /^\/qblive\/v1\/owner\/tournaments\/([^/]+)\/(remove|restore)$/.exec(url.pathname);
    if (ownerMatch && request.method === 'POST' && publicationIdPattern.test(ownerMatch[1])) {
      if (ownerTries.full(caller(request))) return tooMany().toResponse();
      if (!(await isOwner(request, env))) {
        ownerTries.allow(caller(request));
        return new HttpError(401, 'unauthorized', 'That is not the owner token.').toResponse();
      }
      return stub(env, ownerMatch[1]).fetch(
        new Request(`https://publication/owner/${ownerMatch[2]}`, { method: 'POST' }),
      );
    }

    return new HttpError(404, 'not-found', 'No such QBLive route.').toResponse();
  },
} satisfies ExportedHandler<Env>;

async function isOwner(request: Request, env: Env): Promise<boolean> {
  if (!env.OWNER_TOKEN) return false;
  const given = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  return timingSafeEqual(await sha256Hex(given), await sha256Hex(env.OWNER_TOKEN.trim()));
}

function stub(env: Env, publicationId: string): DurableObjectStub<QblivePublication> {
  return env.QBLIVE_PUBLICATION.get(env.QBLIVE_PUBLICATION.idFromName(publicationId));
}
