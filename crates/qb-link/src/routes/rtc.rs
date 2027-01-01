//! WebRTC with no introduction server.
//!
//! A browser normally needs a third machine to exchange handshakes with its peer. Here the room card holds
//! Director's half already, and the browser's half is rebuilt from its very first packet: the browser puts
//! its own ICE password inside the username it was told to use. This is the method libp2p calls WebRTC
//! Direct v2. Director is always the passive side, so it only ever answers.
//!
//! The browser checks Director's certificate against the card. Director does not check the browser's; a
//! device proves itself with its key once the encrypted channel is up.

use std::collections::VecDeque;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use str0m::channel::{ChannelConfig, ChannelId};
use str0m::config::{DtlsCert, Fingerprint};
use str0m::ice::{IceCreds, StunMessage};
use str0m::net::{Protocol, Receive};
use str0m::{Candidate, Event, Input, Output, Rtc};
use tokio::net::UdpSocket;
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

use super::{split, Conn, Incoming, Joiner};

const PREFIX: &str = "qbs+v2/";
const MAX_PEERS: usize = 300;
const MAX_NEW_PER_SECOND: u32 = 60;
/// Browsers check the connection every few seconds, so this much silence means it is gone.
const QUIET: Duration = Duration::from_secs(15);

/// Director's identity. Kept in the tournament file, so a card keeps working after a restart.
#[derive(Clone)]
pub struct Identity(DtlsCert);

impl Identity {
    pub fn create() -> Option<Identity> {
        str0m::crypto::from_feature_flags().dtls_provider.generate_certificate().map(Identity)
    }
    /// Length-prefixed certificate, then the key.
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut b = (self.0.certificate.len() as u32).to_be_bytes().to_vec();
        b.extend(&self.0.certificate);
        b.extend(&self.0.private_key);
        b
    }
    pub fn from_bytes(b: &[u8]) -> Option<Identity> {
        let n = u32::from_be_bytes(b.get(..4)?.try_into().ok()?) as usize;
        Some(Identity(DtlsCert { certificate: b.get(4..4 + n)?.to_vec(), private_key: b.get(4 + n..)?.to_vec() }))
    }
    pub fn fingerprint(&self) -> [u8; 32] {
        use sha2::{Digest, Sha256};
        Sha256::digest(&self.0.certificate).into()
    }
}

struct Peer {
    id: u64,
    rtc: Rtc,
    username: String,
    chan: ChannelId,
    open: bool,
    heard: Instant,
    inbox: Joiner,
    outbox: VecDeque<String>,
}

fn ice_text(s: &str, least: usize) -> bool {
    (least..=256).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
}

fn meet(id: u64, username: &str, from: SocketAddr, local: SocketAddr, identity: &Identity) -> Option<Peer> {
    let (server, client) = username.split_once(':')?;
    let password = server.strip_prefix(PREFIX)?;
    if !ice_text(server, 4) || !ice_text(client, 4) || !ice_text(password, 22) {
        return None;
    }
    let mut rtc = Rtc::builder()
        .clear_codecs()
        .set_ice_lite(true)
        .set_fingerprint_verification(false)
        .set_dtls_cert(identity.0.clone())
        .build(Instant::now());
    rtc.add_local_candidate(Candidate::host(local, "udp").ok()?);
    rtc.add_remote_candidate(Candidate::host(from, "udp").ok()?);
    let mut api = rtc.direct_api();
    api.set_local_ice_credentials(IceCreds { ufrag: server.into(), pass: server.into() });
    api.set_remote_ice_credentials(IceCreds { ufrag: client.into(), pass: password.into() });
    api.set_remote_fingerprint(Fingerprint { hash_func: "sha-256".into(), bytes: vec![0; 32] });
    api.set_ice_controlling(false);
    api.start_dtls(false).ok()?;
    api.start_sctp(false);
    let chan = api.create_data_channel(ChannelConfig { label: "qblink".into(), negotiated: Some(0), ..Default::default() });
    Some(Peer {
        id,
        rtc,
        username: username.into(),
        chan,
        open: false,
        heard: Instant::now(),
        inbox: Joiner::default(),
        outbox: VecDeque::new(),
    })
}

/// Serve until the receiver of `events` goes away.
pub async fn serve(socket: UdpSocket, identity: Identity, ids: Arc<AtomicU64>, events: UnboundedSender<Incoming>) {
    let port = socket.local_addr().map_or(0, |a| a.port());
    // The socket listens on every address; this one only labels our side inside the library.
    let nominal: SocketAddr = (crate::address::local().first().copied().unwrap_or(std::net::Ipv4Addr::LOCALHOST), port).into();
    let (tx, mut orders) = unbounded_channel::<(u64, Option<String>)>();
    let mut peers: Vec<Peer> = vec![];
    let mut buf = vec![0u8; 2_048];
    let (mut second, mut met) = (Instant::now(), 0u32);

    while !events.is_closed() {
        let mut wake = Instant::now() + Duration::from_millis(500);
        for p in peers.iter_mut() {
            wake = wake.min(turn(p, &socket, &tx, &events).await);
        }
        peers.retain(|p| {
            let alive = p.rtc.is_alive() && p.heard.elapsed() < QUIET;
            if !alive && p.open {
                let _ = events.send(Incoming::Closed(p.id));
            }
            alive
        });

        tokio::select! {
            got = socket.recv_from(&mut buf) => {
                let Ok((n, from)) = got else { continue };
                let data = &buf[..n];
                if let Some(name) = StunMessage::parse(data).ok().and_then(|m| m.username().map(str::to_string)) {
                    if second.elapsed() > Duration::from_secs(1) {
                        (second, met) = (Instant::now(), 0);
                    }
                    let known = peers.iter().any(|p| p.username == name);
                    if !known && peers.len() < MAX_PEERS && met < MAX_NEW_PER_SECOND {
                        met += 1;
                        peers.extend(meet(ids.fetch_add(1, Ordering::Relaxed), &name, from, nominal, &identity));
                    }
                }
                if let Ok(contents) = data.try_into() {
                    let input = Input::Receive(Instant::now(), Receive { proto: Protocol::Udp, source: from, destination: nominal, contents });
                    if let Some(p) = peers.iter_mut().find(|p| p.rtc.accepts(&input)) {
                        p.heard = Instant::now();
                        if p.rtc.handle_input(input).is_err() {
                            p.rtc.disconnect();
                        }
                    }
                }
            }
            Some((id, text)) = orders.recv() => {
                if let Some(p) = peers.iter_mut().find(|p| p.id == id) {
                    match text {
                        Some(text) => p.outbox.extend(split(&text)),
                        None => p.rtc.disconnect(),
                    }
                }
            }
            _ = tokio::time::sleep_until(wake.into()) => {}
        }
        let now = Instant::now();
        for p in peers.iter_mut() {
            let _ = p.rtc.handle_input(Input::Timeout(now));
        }
    }
}

/// Send what is waiting and handle what arrived. Returns when this peer next needs attention.
async fn turn(p: &mut Peer, socket: &UdpSocket, tx: &UnboundedSender<(u64, Option<String>)>, events: &UnboundedSender<Incoming>) -> Instant {
    if p.open {
        while let Some(part) = p.outbox.front() {
            let sent = p.rtc.channel(p.chan).is_some_and(|mut c| c.write(false, part.as_bytes()).unwrap_or(false));
            if !sent {
                break;
            }
            p.outbox.pop_front();
        }
    }
    loop {
        match p.rtc.poll_output() {
            Ok(Output::Timeout(t)) => return t,
            Ok(Output::Transmit(t)) => {
                let _ = socket.send_to(&t.contents, t.destination).await;
            }
            Ok(Output::Event(Event::ChannelOpen(..))) => {
                if !p.open {
                    p.open = true;
                    let _ = events.send(Incoming::Open(Conn { id: p.id, quiet: super::LOCAL_QUIET, out: tx.clone() }));
                }
            }
            Ok(Output::Event(Event::ChannelData(d))) => {
                if !p.open {
                    p.open = true;
                    let _ = events.send(Incoming::Open(Conn { id: p.id, quiet: super::LOCAL_QUIET, out: tx.clone() }));
                }
                let whole = std::str::from_utf8(&d.data).map_err(|_| ()).and_then(|t| p.inbox.add(t));
                match whole {
                    Ok(Some(text)) => {
                        let _ = events.send(Incoming::Text(p.id, text));
                    }
                    Ok(None) => {}
                    Err(()) => p.rtc.disconnect(),
                }
            }
            Ok(Output::Event(Event::ChannelClose(_))) => p.rtc.disconnect(),
            Ok(_) => {}
            Err(_) => {
                p.rtc.disconnect();
                return Instant::now();
            }
        }
        if !p.rtc.is_alive() {
            return Instant::now();
        }
    }
}
