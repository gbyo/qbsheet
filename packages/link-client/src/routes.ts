/** Ways to reach Director from a browser with nothing installed. Each carries text both ways. */
import type { Card } from './card';

export interface Pipe {
  route: RouteName;
  send(text: string): void;
  close(): void;
  /** Set by the owner. */
  onText: (text: string) => void;
  onClose: () => void;
}
export type RouteName = 'webrtc' | 'webtransport';

/** At most 16 KB once encoded, which every browser accepts. Must match PART in routes/mod.rs. */
const PART = 4000;

function split(text: string): string[] {
  const parts: string[] = [];
  let at = 0;
  do {
    let end = Math.min(at + PART, text.length);
    // Do not cut a character that takes two code units.
    const code = text.charCodeAt(end - 1);
    if (end < text.length && code >= 0xd800 && code < 0xdc00) end -= 1;
    parts.push((end < text.length ? '1' : '0') + text.slice(at, end));
    at = end;
  } while (at < text.length);
  return parts;
}

/** Bracketed so IPv6 can be added later without another format. */
const isAddress = (host: string) => /^\d+(\.\d+){3}$/.test(host);

/**
 * WebRTC normally needs a server to swap handshakes. The card holds Director's half, so this writes
 * Director's answer itself, and Director works out ours from the first packet. See routes/rtc.rs.
 */
export async function openWebRtc(card: Card, signal: AbortSignal): Promise<Pipe> {
  if (typeof RTCPeerConnection === 'undefined') throw new Error('This browser has no WebRTC.');
  const pc = new RTCPeerConnection({ iceServers: [] });
  try {
    const channel = pc.createDataChannel('qblink', { negotiated: true, id: 0 });
    channel.binaryType = 'arraybuffer';
    await pc.setLocalDescription(await pc.createOffer());
    const offer = pc.localDescription?.sdp ?? '';
    const password = /a=ice-pwd:(\S+)/.exec(offer)?.[1];
    const mid = /a=mid:(\S+)/.exec(offer)?.[1];
    if (!password || !mid) throw new Error('This browser described itself in a way we do not understand.');
    const user = `qbs+v2/${password}`;
    const hosts = [...card.addresses, card.name];
    const nominal = card.addresses[0] ?? '0.0.0.0';
    await pc.setRemoteDescription({
      type: 'answer',
      sdp: [
        'v=0',
        `o=- 0 0 IN IP4 ${nominal}`,
        's=-',
        't=0 0',
        'a=ice-lite',
        `a=group:BUNDLE ${mid}`,
        `m=application ${card.rtcPort} UDP/DTLS/SCTP webrtc-datachannel`,
        `c=IN IP4 ${nominal}`,
        `a=mid:${mid}`,
        'a=ice-options:ice2',
        `a=ice-ufrag:${user}`,
        `a=ice-pwd:${user}`,
        `a=fingerprint:sha-256 ${card.identity.toUpperCase().match(/../g)?.join(':')}`,
        'a=setup:passive',
        'a=sctp-port:5000',
        'a=max-message-size:16384',
        ...hosts.map((h, i) => `a=candidate:${i + 1} 1 UDP ${2130706431 - i} ${h} ${card.rtcPort} typ host`),
        'a=end-of-candidates',
        '',
      ].join('\r\n'),
    });
    await new Promise<void>((ok, no) => {
      channel.onopen = () => ok();
      channel.onerror = () => no(new Error('WebRTC did not open.'));
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') no(new Error('WebRTC could not reach Director.'));
      };
      signal.addEventListener('abort', () => no(new Error('Stopped.')), { once: true });
    });
    let held = '';
    const text = new TextDecoder();
    const pipe: Pipe = {
      route: 'webrtc',
      send: (t) => split(t).forEach((p) => channel.send(p)),
      close: () => pc.close(),
      onText: () => {},
      onClose: () => {},
    };
    channel.onmessage = (e) => {
      const part = typeof e.data === 'string' ? e.data : text.decode(e.data as ArrayBuffer);
      held += part.slice(1);
      if (part[0] === '1') return;
      const whole = held;
      held = '';
      pipe.onText(whole);
    };
    channel.onclose = () => pipe.onClose();
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) pipe.onClose();
    };
    return pipe;
  } catch (e) {
    pc.close();
    throw e;
  }
}

export async function openWebTransport(card: Card, host: string, signal: AbortSignal): Promise<Pipe> {
  if (typeof WebTransport === 'undefined') throw new Error('This browser has no WebTransport.');
  const value = Uint8Array.from(card.certificate.match(/../g) ?? [], (h) => parseInt(h, 16));
  const wt = new WebTransport(`https://${host}:${card.wtPort}/`, {
    serverCertificateHashes: [{ algorithm: 'sha-256', value }],
  });
  wt.closed.catch(() => {});
  const stop = new Promise<never>((_, no) => {
    signal.addEventListener('abort', () => no(new Error('Stopped.')), { once: true });
  });
  stop.catch(() => {});
  try {
    await Promise.race([wt.ready, stop]);
    const stream = await Promise.race([wt.createBidirectionalStream(), stop]);
    const writer = stream.writable.getWriter();
    const reader = stream.readable.getReader();
    const encoder = new TextEncoder();
    const pipe: Pipe = {
      route: 'webtransport',
      send: (t) => void writer.write(encoder.encode(`${t}\n`)).catch(() => pipe.onClose()),
      close: () => wt.close(),
      onText: () => {},
      onClose: () => {},
    };
    void (async () => {
      const decoder = new TextDecoder();
      let held = '';
      try {
        for (;;) {
          const { value: bytes, done } = await reader.read();
          if (done) break;
          const lines = (held + decoder.decode(bytes, { stream: true })).split('\n');
          held = lines.pop() ?? '';
          lines.forEach((l) => pipe.onText(l));
        }
      } catch {
        // The connection dropped. The caller reconnects.
      }
      pipe.onClose();
    })();
    return pipe;
  } catch (e) {
    try {
      wt.close();
    } catch {
      // It never opened.
    }
    throw e;
  }
}

/**
 * Try the likeliest route first and add the others if it is slow. WebTransport makes some browsers ask
 * the person for permission, so it is left until WebRTC has had a fair chance.
 */
export async function openAny(card: Card, first: RouteName, ms = 12_000): Promise<Pipe> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  const wait = (t: number) => new Promise((ok) => setTimeout(ok, t));
  const hosts = [...card.addresses.filter(isAddress), card.name];
  let failed: Promise<unknown> = Promise.resolve();
  const viaRtc = async (delay: number) => {
    await Promise.race([wait(delay), failed]);
    if (stop.signal.aborted) throw new Error('Stopped.');
    return openWebRtc(card, stop.signal);
  };
  const viaWt = async (delay: number) => {
    await Promise.race([wait(delay), failed]);
    if (stop.signal.aborted) throw new Error('Stopped.');
    return Promise.any(hosts.map((h) => openWebTransport(card, h, stop.signal)));
  };
  // The second route starts early if the first gives up.
  const lead = first === 'webrtc' ? openWebRtc(card, stop.signal) : viaWt(0);
  failed = lead.then(
    () => new Promise(() => {}),
    () => undefined,
  );
  const tries = [lead, first === 'webrtc' ? viaWt(3000) : viaRtc(3000)];
  try {
    const pipe = await Promise.any(tries);
    for (const t of tries) t.then((p) => p !== pipe && p.close()).catch(() => {});
    return pipe;
  } finally {
    clearTimeout(timer);
    // Ends the slower attempts. The one that opened no longer listens.
    stop.abort();
  }
}
