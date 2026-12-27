//! WebTransport with a certificate the browser accepts because its hash is on the room card.
//!
//! Browsers only allow this for certificates that last two weeks or less, so this one is renewed. One
//! stream per connection carries one JSON message per line.

use std::net::Ipv4Addr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use tokio::sync::Semaphore;
use wtransport::tls::{Certificate, CertificateChain, PrivateKey};
use wtransport::{Endpoint, Identity, ServerConfig};

use super::{Conn, Incoming, MAX_MESSAGE};

/// A certificate and the moment it was made, in milliseconds since 1970.
pub struct Pinned {
    identity: Identity,
    made: i64,
}

/// Renew with four days to spare, so a card printed the day before still works.
const KEEP: i64 = 10 * 24 * 60 * 60 * 1000;

impl Pinned {
    pub fn create(now: i64) -> Option<Pinned> {
        Some(Pinned { identity: Identity::self_signed(["qbsheet.local"]).ok()?, made: now })
    }
    pub fn is_fresh(&self, now: i64) -> bool {
        (0..KEEP).contains(&(now - self.made))
    }
    pub fn hash(&self) -> [u8; 32] {
        *self.identity.certificate_chain().as_slice()[0].hash().as_ref()
    }
    pub fn to_bytes(&self) -> Vec<u8> {
        let cert = self.identity.certificate_chain().as_slice()[0].der();
        let mut b = self.made.to_be_bytes().to_vec();
        b.extend((cert.len() as u32).to_be_bytes());
        b.extend(cert);
        b.extend(self.identity.private_key().secret_der());
        b
    }
    pub fn from_bytes(b: &[u8]) -> Option<Pinned> {
        let made = i64::from_be_bytes(b.get(..8)?.try_into().ok()?);
        let n = u32::from_be_bytes(b.get(8..12)?.try_into().ok()?) as usize;
        let cert = Certificate::from_der(b.get(12..12 + n)?.to_vec()).ok()?;
        let key = PrivateKey::from_der_pkcs8(b.get(12 + n..)?.to_vec());
        Some(Pinned { identity: Identity::new(CertificateChain::single(cert), key), made })
    }
}

/// Start listening. `Err` if the port is taken. Abort the handle to stop.
pub fn serve(
    port: u16,
    pinned: &Pinned,
    ids: Arc<AtomicU64>,
    events: UnboundedSender<Incoming>,
) -> std::io::Result<tokio::task::JoinHandle<()>> {
    let config = ServerConfig::builder()
        .with_bind_address((Ipv4Addr::UNSPECIFIED, port).into())
        .with_identity(pinned.identity.clone_identity())
        .keep_alive_interval(Some(Duration::from_secs(4)))
        .max_idle_timeout(Some(Duration::from_secs(15)))
        .map_err(|e| std::io::Error::other(e.to_string()))?
        .build();
    let endpoint = Endpoint::server(config)?;
    let seats = Arc::new(Semaphore::new(300));
    Ok(tokio::spawn(async move {
        loop {
            let incoming = endpoint.accept().await;
            let Ok(seat) = seats.clone().try_acquire_owned() else { continue };
            let (ids, events) = (ids.clone(), events.clone());
            tokio::spawn(async move {
                let _seat = seat;
                let ready = tokio::time::timeout(Duration::from_secs(10), async {
                    let conn = incoming.await.ok()?.accept().await.ok()?;
                    let stream = conn.accept_bi().await.ok()?;
                    Some((conn, stream))
                });
                if let Ok(Some((conn, stream))) = ready.await {
                    let id = ids.fetch_add(1, Ordering::Relaxed);
                    talk(id, stream, &events).await;
                    let _ = events.send(Incoming::Closed(id));
                    drop(conn);
                }
            });
        }
    }))
}

async fn talk(id: u64, (mut tx, mut rx): (wtransport::SendStream, wtransport::RecvStream), events: &UnboundedSender<Incoming>) {
    let (out, mut orders) = unbounded_channel();
    let _ = events.send(Incoming::Open(Conn { id, quiet: super::LOCAL_QUIET, out }));
    let (mut held, mut buf) = (Vec::new(), vec![0u8; 32 * 1024]);
    loop {
        tokio::select! {
            got = rx.read(&mut buf) => {
                let Ok(Some(n)) = got else { return };
                held.extend_from_slice(&buf[..n]);
                while let Some(end) = held.iter().position(|b| *b == b'\n') {
                    let line: Vec<u8> = held.drain(..=end).collect();
                    let Ok(text) = String::from_utf8(line) else { return };
                    let _ = events.send(Incoming::Text(id, text.trim_end().to_string()));
                }
                if held.len() > MAX_MESSAGE {
                    return;
                }
            }
            order = orders.recv() => {
                let Some((_, Some(text))) = order else { return };
                if tx.write_all(format!("{text}\n").as_bytes()).await.is_err() {
                    return;
                }
            }
        }
    }
}
