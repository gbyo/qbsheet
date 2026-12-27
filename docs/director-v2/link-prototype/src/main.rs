// Spike: a browser reaches a LAN server with no signalling and no trusted certificate.
// Two doors (WebRTC data channel, WebTransport), one durable log behind both.
use std::{collections::HashMap, fs, io::Write, net::{SocketAddr, UdpSocket}, path::PathBuf, sync::{Arc, Mutex}, time::{Duration, Instant}};
use str0m::{channel::{ChannelConfig, ChannelId}, config::{DtlsCert, Fingerprint}, ice::{IceCreds, StunMessage}, net::{Protocol, Receive}, Candidate, Event, Input, Output, Rtc};

const PREFIX: &str = "qbs+v2/";

/// One append-only file per log id. An entry is acknowledged only after fsync.
struct Store { dir: PathBuf, logs: HashMap<String, (fs::File, u64)>, token: String }
impl Store {
    fn last(&mut self, id: &str) -> u64 { self.open(id).1 }
    fn open(&mut self, id: &str) -> &mut (fs::File, u64) {
        let p = self.dir.join(format!("{id}.log"));
        self.logs.entry(id.into()).or_insert_with(|| {
            let n = fs::read_to_string(&p).map(|s| s.lines().count() as u64).unwrap_or(0);
            (fs::OpenOptions::new().create(true).append(true).open(p).unwrap(), n)
        })
    }
    /// session = the log this connection is authorised for, set by HELLO.
    fn handle(&mut self, session: &mut Option<String>, msg: &str) -> String {
        let mut it = msg.splitn(3, ' ');
        match (it.next(), it.next(), it.next()) {
            (Some("HELLO"), Some(tok), Some(id)) if tok == self.token && id.chars().all(|c| c.is_ascii_alphanumeric()) => {
                *session = Some(id.into()); format!("ACK {}", self.last(id))
            }
            (Some("SEQ"), Some(n), Some(body)) => {
                let (Some(id), Ok(n)) = (session.clone(), n.parse::<u64>()) else { return "DENIED".into() };
                let e = self.open(&id);
                if n == e.1 + 1 { writeln!(e.0, "{n} {}", body.replace('\n', " ")).unwrap(); e.0.sync_all().unwrap(); e.1 = n; }
                format!("ACK {}", e.1)
            }
            _ => "DENIED".into(),
        }
    }
}
type Shared = Arc<Mutex<Store>>;

struct Peer { rtc: Rtc, ufrag: String, chan: ChannelId, session: Option<String>, seen: Instant }

fn ice_ok(s: &str, min: usize) -> bool { (min..=256).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/') }

/// Rebuild the browser's half of the handshake from its first STUN packet.
fn infer_peer(username: &str, src: SocketAddr, local: SocketAddr, cert: &DtlsCert) -> Option<Peer> {
    let (server, client) = username.split_once(':')?;
    let pwd = server.strip_prefix(PREFIX)?;
    if !ice_ok(client, 4) || !ice_ok(pwd, 22) || !ice_ok(server, 4) { return None }
    let mut rtc = Rtc::builder().clear_codecs().set_ice_lite(true).set_fingerprint_verification(false)
        .set_dtls_cert(cert.clone()).build(Instant::now());
    rtc.add_local_candidate(Candidate::host(local, "udp").ok()?);
    rtc.add_remote_candidate(Candidate::host(src, "udp").ok()?);
    let mut api = rtc.direct_api();
    api.set_local_ice_credentials(IceCreds { ufrag: server.into(), pass: server.into() });
    api.set_remote_ice_credentials(IceCreds { ufrag: client.into(), pass: pwd.into() });
    api.set_remote_fingerprint(Fingerprint { hash_func: "sha-256".into(), bytes: vec![0; 32] });
    api.set_ice_controlling(false);
    api.start_dtls(false).ok()?;
    api.start_sctp(false);
    let chan = api.create_data_channel(ChannelConfig { label: "log".into(), negotiated: Some(0), ..Default::default() });
    Some(Peer { rtc, ufrag: username.into(), chan, session: None, seen: Instant::now() })
}

fn webrtc(local: SocketAddr, cert: DtlsCert, store: Shared) {
    let sock = UdpSocket::bind(local).unwrap();
    let mut peers: Vec<Peer> = vec![];
    let mut buf = vec![0u8; 2000];
    loop {
        let mut wake = Instant::now() + Duration::from_millis(200);
        for p in peers.iter_mut() {
            loop {
                match p.rtc.poll_output() {
                    Ok(Output::Timeout(t)) => { wake = wake.min(t); break }
                    Ok(Output::Transmit(t)) => { let _ = sock.send_to(&t.contents, t.destination); }
                    Ok(Output::Event(Event::ChannelData(d))) => {
                        let reply = store.lock().unwrap().handle(&mut p.session, &String::from_utf8_lossy(&d.data));
                        if let Some(mut c) = p.rtc.channel(p.chan) { let _ = c.write(false, reply.as_bytes()); }
                    }
                    Ok(Output::Event(Event::Connected)) => println!("webrtc connected"),
                    Ok(_) => {}
                    Err(e) => { println!("peer error {e:?}"); p.rtc.disconnect(); break }
                }
            }
        }
        peers.retain(|p| p.rtc.is_alive() && p.seen.elapsed() < Duration::from_secs(30));
        sock.set_read_timeout(Some(wake.saturating_duration_since(Instant::now()).max(Duration::from_millis(1)))).unwrap();
        if let Ok((n, src)) = sock.recv_from(&mut buf) {
            let data = &buf[..n];
            if let Ok(m) = StunMessage::parse(data) {
                if let Some(u) = m.username() {
                    if !peers.iter().any(|p| p.ufrag == u) && peers.len() < 200 {
                        match infer_peer(u, src, local, &cert) { Some(p) => { println!("webrtc new peer {src}"); peers.push(p) } None => println!("rejected ufrag") }
                    }
                }
            }
            if let Ok(contents) = data.try_into() {
                let input = Input::Receive(Instant::now(), Receive { proto: Protocol::Udp, source: src, destination: local, contents });
                if let Some(p) = peers.iter_mut().find(|p| p.rtc.accepts(&input)) {
                    p.seen = Instant::now();
                    if let Err(e) = p.rtc.handle_input(input) { println!("input error {e:?}") }
                }
            }
        }
        let now = Instant::now();
        for p in peers.iter_mut() { let _ = p.rtc.handle_input(Input::Timeout(now)); }
    }
}

async fn webtransport(addr: SocketAddr, id: wtransport::Identity, store: Shared) {
    let cfg = wtransport::ServerConfig::builder().with_bind_address(addr).with_identity(id).build();
    let ep = wtransport::Endpoint::server(cfg).unwrap();
    loop {
        let inc = ep.accept().await;
        let store = store.clone();
        tokio::spawn(async move {
            let req = match inc.await { Ok(r) => r, Err(e) => return println!("webtransport refused {e:?}") };
            let Ok(conn) = req.accept().await else { return };
            println!("webtransport connected");
            let Ok((mut tx, mut rx)) = conn.accept_bi().await else { return };
            let (mut session, mut acc, mut b) = (None, Vec::new(), vec![0u8; 65536]);
            while let Ok(Some(n)) = rx.read(&mut b).await {
                acc.extend_from_slice(&b[..n]);
                while let Some(i) = acc.iter().position(|&c| c == b'\n') {
                    let line: Vec<u8> = acc.drain(..=i).collect();
                    let r = store.lock().unwrap().handle(&mut session, String::from_utf8_lossy(&line).trim_end());
                    if tx.write_all(format!("{r}\n").as_bytes()).await.is_err() { return }
                }
            }
        });
    }
}

#[tokio::main]
async fn main() {
    let ip = std::env::args().nth(1).expect("lan ip");
    let dir = PathBuf::from("state"); fs::create_dir_all(&dir).unwrap();
    // The Director identity: created once, kept, so a QR code survives restarts.
    let (cp, kp) = (dir.join("cert.der"), dir.join("key.der"));
    if !cp.exists() {
        let c = str0m::crypto::from_feature_flags().dtls_provider.generate_certificate().unwrap();
        fs::write(&cp, &c.certificate).unwrap(); fs::write(&kp, &c.private_key).unwrap();
    }
    let cert = DtlsCert { certificate: fs::read(&cp).unwrap(), private_key: fs::read(&kp).unwrap() };
    let fp = Rtc::builder().set_dtls_cert(cert.clone()).build(Instant::now()).direct_api().local_dtls_fingerprint().bytes.clone();
    let hex = |b: &[u8]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
    let wt_id = wtransport::Identity::self_signed([ip.as_str()]).unwrap();
    let wt_hash = hex(wt_id.certificate_chain().as_slice()[0].hash().as_ref());
    let store: Shared = Arc::new(Mutex::new(Store { dir, logs: HashMap::new(), token: "pairme".into() }));
    fs::write("state/info.json", format!(r#"{{"ip":"{ip}","rtc":47800,"wt":47801,"fp":"{}","wtHash":"{wt_hash}","token":"pairme"}}"#, hex(&fp))).unwrap();
    println!("ready");
    let (s, a) = (store.clone(), format!("{ip}:47800").parse().unwrap());
    std::thread::spawn(move || webrtc(a, cert, s));
    webtransport(format!("{ip}:47801").parse().unwrap(), wt_id, store).await;
}
