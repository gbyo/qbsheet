/**
 * The mailbox: how Director and its rooms reach each other when the local network will not let them.
 *
 *   GET /v1/<mailbox>/director     WebSocket, `Authorization: Bearer <token>`
 *   GET /v1/<mailbox>/<slot>       WebSocket, for a device in a room
 *
 * The mailbox id is a hash of Director's token, so there is nothing to register or look up. The slot is
 * a hash of the secret on the room's card. See docs/director-v2/SPEC.md, section 6.11.
 *
 * A copy that a director deployed also asks for its setup secret, so that strangers cannot use it:
 *
 *   GET /check                     `x-setup-secret: <secret>`, so Director can try it before relying on it
 */
import { Mailbox } from './mailbox';

export { Mailbox };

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

export default {
  async fetch(request: Request, env: Cloudflare.Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/') return new Response('QBSheet mailbox\n');
    if (pathname === '/check')
      return (await welcome(request, env)) ? new Response('QBSheet mailbox\n') : no(403, 'Wrong secret');
    const [, version, id, who, ...rest] = pathname.split('/');
    if (version !== 'v1' || !ID.test(id ?? '') || rest.length) return no(404, 'Not found');
    if (request.headers.get('upgrade') !== 'websocket') return no(426, 'This address is for WebSockets');

    if (who === 'director') {
      const from = request.headers.get('cf-connecting-ip') ?? 'unknown';
      if (env.DIRECTORS && !(await env.DIRECTORS.limit({ key: from })).success)
        return no(429, 'Too many connections');
      if (!(await welcome(request, env))) return no(403, 'Wrong secret');
      const token = /^Bearer (\S{32,128})$/.exec(request.headers.get('authorization') ?? '')?.[1];
      if (!token || (await mailboxId(token)) !== id) return no(403, 'Not your mailbox');
    } else if (!ID.test(who ?? '')) {
      return no(404, 'Not found');
    }
    // The token has done its work, so it goes no further.
    const inside = new Request(`https://mailbox/${who}`, { headers: { upgrade: 'websocket' } });
    return env.MAILBOX.get(env.MAILBOX.idFromName(id)).fetch(inside);
  },
} satisfies ExportedHandler<Cloudflare.Env>;
