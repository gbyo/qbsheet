/* eslint-disable -- throwaway prototype, runs inside a page */
// Runs inside any page. Returns timings and what was acknowledged.
window.qbs = {
  async rtc(i, log) {
    const pc = new RTCPeerConnection({ iceServers: [] });
    const ch = pc.createDataChannel('log', { negotiated: true, id: 0 });
    const t0 = performance.now();
    await pc.setLocalDescription(await pc.createOffer());
    const sdp = pc.localDescription.sdp;
    const pwd = sdp.match(/a=ice-pwd:(\S+)/)[1],
      mid = sdp.match(/a=mid:(\S+)/)[1];
    const u = 'qbs+v2/' + pwd,
      fp = i.fp.toUpperCase().match(/../g).join(':');
    await pc.setRemoteDescription({
      type: 'answer',
      sdp: [
        'v=0',
        'o=- 0 0 IN IP4 ' + i.ip,
        's=-',
        't=0 0',
        'a=ice-lite',
        'a=group:BUNDLE ' + mid,
        `m=application ${i.rtc} UDP/DTLS/SCTP webrtc-datachannel`,
        'c=IN IP4 ' + i.ip,
        'a=mid:' + mid,
        'a=ice-options:ice2',
        'a=ice-ufrag:' + u,
        'a=ice-pwd:' + u,
        'a=fingerprint:sha-256 ' + fp,
        'a=setup:passive',
        'a=sctp-port:5000',
        'a=max-message-size:16384',
        `a=candidate:1 1 UDP 2130706431 ${i.ip} ${i.rtc} typ host`,
        'a=end-of-candidates',
        '',
      ].join('\r\n'),
    });
    await new Promise((ok, no) => {
      ch.onopen = ok;
      setTimeout(
        () => no(new Error('rtc timeout: ice=' + pc.iceConnectionState + ' conn=' + pc.connectionState)),
        15000,
      );
    });
    const c = {
      ms: Math.round(performance.now() - t0),
      send: (m) => ch.send(m),
      close: () => pc.close(),
      pc,
    };
    ch.onmessage = (e) => c.on(e.data);
    return c;
  },
  async wt(i, log) {
    const t0 = performance.now();
    const w = new WebTransport(`https://${i.ip}:${i.wt}/`, {
      serverCertificateHashes: [
        { algorithm: 'sha-256', value: new Uint8Array(i.wtHash.match(/../g).map((h) => parseInt(h, 16))) },
      ],
    });
    w.closed.catch(() => {});
    await Promise.race([
      w.ready,
      new Promise((_, no) => setTimeout(() => no(new Error('wt timeout')), 15000)),
    ]);
    const s = await w.createBidirectionalStream(),
      wr = s.writable.getWriter(),
      rd = s.readable.getReader();
    const c = {
      ms: Math.round(performance.now() - t0),
      send: (m) => wr.write(new TextEncoder().encode(m + '\n')),
      close: () => w.close(),
    };
    (async () => {
      let b = '';
      const d = new TextDecoder();
      for (;;) {
        const { value, done } = await rd.read();
        if (done) return;
        b += d.decode(value, { stream: true });
        let k;
        while ((k = b.indexOf('\n')) >= 0) {
          c.on(b.slice(0, k));
          b = b.slice(k + 1);
        }
      }
    })().catch(() => {});
    return c;
  },
  // Send entries 1..n, continuing from whatever Director already has.
  async run(kind, i, log, n) {
    try {
      const c = await this[kind](i, log);
      const t = performance.now();
      let resumed;
      const last = await new Promise((ok, no) => {
        setTimeout(() => no(new Error('no ack')), 15000);
        c.on = (m) => {
          if (m === 'DENIED') return no(new Error('DENIED'));
          const a = +m.split(' ')[1];
          if (resumed === undefined) {
            resumed = a;
            for (let s = a + 1; s <= n; s++) c.send(`SEQ ${s} tossup-${s}`);
          }
          if (a >= n) ok(a);
        };
        c.send(`HELLO ${i.token} ${log}`);
      });
      const r = {
        ok: true,
        connectMs: c.ms,
        resumedFrom: resumed,
        acked: last,
        sendMs: Math.round(performance.now() - t),
      };
      c.close();
      return r;
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  },
};
