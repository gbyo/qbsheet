/**
 * The mailbox: how Director and its rooms reach each other when the local network will not let them.
 *
 *   GET /v1/<mailbox>/director     WebSocket, `Authorization: Bearer <token>`
 *   GET /v1/<mailbox>/<slot>       WebSocket, for a device in a room
 *   GET /v1/join/<code>            WebSocket, for somebody who typed the code on a desk card
 *
 * The mailbox id is a hash of Director's token, so there is nothing to register or look up. The slot is
 * a hash of the secret on the room's card. See docs/director-v2/SPEC.md, section 6.11.
 *
 * A copy that a director deployed also asks for its setup secret, so that strangers cannot use it:
 *
 *   GET /check                     `x-setup-secret: <secret>`, so Director can try it before relying on it
 */
import { Code } from './code';
import { Mailbox } from './mailbox';
import { CODE, NO_SUCH_CODE, TOO_MUCH } from './messages';

export { Code, Mailbox };

const ID = /^[0-9a-f]{32}$/;

/** Must match `mailbox_id` in crates/qb-link/src/seal.rs. */
export async function mailboxId(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(`qbsheet mailbox v1/${token}`);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Whether this Director may use this copy. Only the one that QBSheet hosts is open to everyone. */
async function welcome(request: Request, env: Cloudflare.Env): Promise<boolean> {
  if (env.HOSTED === 'yes') return true;
  // Without a secret it belongs to nobody yet, so it stays shut.
  if (!env.SETUP_SECRET) return false;
  const digest = (text: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const given = await digest(request.headers.get('x-setup-secret') ?? '');
  return crypto.subtle.timingSafeEqual(given, await digest(env.SETUP_SECRET.trim()));
}

const no = (status: number, text: string) => new Response(text, { status });
const caller = (request: Request) => ({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });

/** A browser cannot read why a WebSocket was refused, so open it and hang up with the reason. */
function hangUp(code: number) {
  const [client, server] = Object.values(new WebSocketPair());
  server.accept();
  server.close(code);
  return new Response(null, { status: 101, webSocket: client });
}

/** Take a request to join to the Director whose code was typed. */
async function join(request: Request, env: Cloudflare.Env, code: string): Promise<Response> {
  if (!env.CODES) return no(404, 'Not found');
  if (env.JOINS && !(await env.JOINS.limit(caller(request))).success) return hangUp(TOO_MUCH);
  const owner = CODE.test(code) ? await env.CODES.get(env.CODES.idFromName(code)).owner() : null;
  if (!owner) return hangUp(NO_SUCH_CODE);
  return enter(env, owner, code);
}

const enter = (env: Cloudflare.Env, id: string, who: string) =>
  env.MAILBOX.get(env.MAILBOX.idFromName(id)).fetch(
    new Request(`https://mailbox/${who}?of=${id}`, { headers: { upgrade: 'websocket' } }),
  );

export default {
  async fetch(request: Request, env: Cloudflare.Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/') return new Response('QBSheet mailbox\n');
    if (pathname === '/check')
      return (await welcome(request, env)) ? new Response('QBSheet mailbox\n') : no(403, 'Wrong secret');
    const [, version, id, who, ...rest] = pathname.split('/');
    if (version !== 'v1' || !(id === 'join' || ID.test(id ?? '')) || rest.length) return no(404, 'Not found');
    if (request.headers.get('upgrade') !== 'websocket') return no(426, 'This address is for WebSockets');
    if (id === 'join') return join(request, env, who ?? '');

    if (who === 'director') {
      if (env.DIRECTORS && !(await env.DIRECTORS.limit(caller(request))).success)
        return no(429, 'Too many connections');
      if (!(await welcome(request, env))) return no(403, 'Wrong secret');
      const token = /^Bearer (\S{32,128})$/.exec(request.headers.get('authorization') ?? '')?.[1];
      if (!token || (await mailboxId(token)) !== id) return no(403, 'Not your mailbox');
    } else if (!ID.test(who ?? '')) {
      return no(404, 'Not found');
    }
    // The token has done its work, so it goes no further.
    return enter(env, id, who);
  },
} satisfies ExportedHandler<Cloudflare.Env>;
