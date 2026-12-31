//! An open tournament: its file, its thread, and the ports rooms use.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64};
use std::sync::Arc;
use std::time::Duration;

use qb_link::address::{local, Named};
use qb_link::join::{hex, uuid, Card};
use qb_link::routes::{mailbox, rtc, wt};
use qb_link::seal::mailbox_id;
use qb_store::Store;
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use tokio::sync::{oneshot, watch};
use tokio::task::JoinHandle;

use crate::core::{Core, Crashed, Msg, Reach};
use crate::elsewhere::{self, Copier};
use crate::host::Computer;
use crate::live::{self, Feed};
use crate::{lan, now, random};

#[derive(Clone)]
pub struct Ports {
    pub lan: u16,
    pub rtc: u16,
    pub wt: u16,
}
impl Ports {
    pub fn from(first: u16) -> Ports {
        Ports { lan: first, rtc: first + 1, wt: first + 2 }
    }
}

/// Tasks that stop when dropped, so that a start that fails part way lets go of its ports.
struct Tasks(Vec<JoinHandle<()>>);
impl Drop for Tasks {
    fn drop(&mut self) {
        self.0.iter().for_each(JoinHandle::abort);
    }
}

#[derive(Clone)]
pub struct Options {
    pub ports: Ports,
    pub scorer_url: String,
    /// A built copy of Scorer, for venues with no internet.
    pub scorer_dir: Option<PathBuf>,
    /// The window's pages, which a device that somebody directs from runs too.
    pub ui_dir: Option<PathBuf>,
    /// The internet mailbox service. `None` never uses the internet, whatever the tournament says.
    pub mailbox_url: Option<String>,
    /// The copy of QBSheet Live that QBSheet runs. `None` leaves only a director's own.
    pub live_url: Option<String>,
    /// This computer. `None` runs every tournament it opens.
    pub computer: Option<Computer>,
}

pub struct Session {
    pub path: PathBuf,
    pub core: UnboundedSender<Msg>,
    /// How many devices are connected now.
    pub connected: Arc<AtomicU32>,
    /// Whether QBSheet Live is being updated.
    pub on_live: Arc<AtomicBool>,
    /// Hears if the tournament's thread stops on a fault. Taken by whoever will open it again.
    pub crashed: Option<oneshot::Receiver<Crashed>>,
    tasks: Tasks,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Session {
    pub async fn open(path: &Path, options: &Options) -> Result<Session, String> {
        Session::open_without(path, options, HashSet::new()).await
    }

    /// Open it, and do not read the messages in `set_aside`, which crashed it before.
    pub async fn open_without(path: &Path, options: &Options, set_aside: HashSet<String>) -> Result<Session, String> {
        let mut store = Store::open(path).map_err(|e| e.to_string())?;
        let mut fact = |name: &str, make: &dyn Fn() -> Option<Vec<u8>>| -> Result<Vec<u8>, String> {
            if let Some(b) = store.fact(name).map_err(|e| e.to_string())? {
                return Ok(b);
            }
            let b = make().ok_or("This computer could not create a secure identity.")?;
            store.set_fact(name, &b).map_err(|e| e.to_string())?;
            Ok(b)
        };
        // Identity lives in the file. Opening a backup on another laptop keeps every room's link working.
        let identity = rtc::Identity::from_bytes(&fact("identity", &|| rtc::Identity::create().map(|i| i.to_bytes()))?)
            .ok_or("The tournament's saved identity is damaged.")?;
        let name: [u8; 16] = fact("name", &|| Some(version4(random())))?.try_into().map_err(|_| "The saved name is damaged.")?;
        let token = String::from_utf8(fact("mailbox-token", &|| Some(hex(&random::<32>()).into_bytes()))?)
            .map_err(|_| "The tournament's saved mailbox is damaged.")?;
        let saved = wt::Pinned::from_bytes(&fact("certificate", &|| wt::Pinned::create(now()).map(|c| c.to_bytes()))?);
        let pinned = match saved.filter(|c| c.is_fresh(now())) {
            Some(c) => c,
            None => {
                let c = wt::Pinned::create(now()).ok_or("This computer could not create a certificate.")?;
                store.set_fact("certificate", &c.to_bytes()).map_err(|e| e.to_string())?;
                c
            }
        };

        let ports = &options.ports;
        let taken = |port: u16| format!("Another program is using port {port}. Close it, or restart this computer.");
        let socket = tokio::net::UdpSocket::bind(("0.0.0.0", ports.rtc)).await.map_err(|_| taken(ports.rtc))?;
        let (core, inbox) = unbounded_channel();
        let (events, mut arriving) = unbounded_channel();
        let ids = Arc::new(AtomicU64::new(1));
        let mut tasks = Tasks(vec![wt::serve(ports.wt, &pinned, ids.clone(), events.clone()).map_err(|_| taken(ports.wt))?]);
        tasks.0.push(tokio::spawn(rtc::serve(socket, identity.clone(), ids.clone(), events.clone())));
        tasks.0.push(lan::serve(options, core.clone()).await.map_err(|_| taken(ports.lan))?);
        let to_core = core.clone();
        tasks.0.push(tokio::spawn(async move {
            while let Some(event) = arriving.recv().await {
                if to_core.send(Msg::Link(event)).is_err() {
                    return;
                }
            }
        }));
        let to_core = core.clone();
        tasks.0.push(tokio::spawn(async move {
            let mut clock = tokio::time::interval(Duration::from_secs(1));
            loop {
                clock.tick().await;
                if to_core.send(Msg::Tick).is_err() {
                    return;
                }
            }
        }));

        let reach = Reach {
            card: Card {
                identity: identity.fingerprint(),
                certificate: pinned.hash(),
                rtc_port: ports.rtc,
                wt_port: ports.wt,
                name,
                room: 0,
                secret: [0; 16],
                mailbox: mailbox_id(&token),
                host: String::new(),
                addresses: local(),
            },
            lan_port: ports.lan,
            scorer_url: options.scorer_url.clone(),
        };
        let stem = path.file_stem().unwrap_or_default().to_string_lossy();
        let backups = path.parent().map(|p| p.join("Backups").join(stem.as_ref()));
        let mut owner = Core::new(store, reach, backups).map_err(|e| e.to_string())?.with_ui(options.ui_dir.clone());
        owner = owner.with_set_aside(set_aside);
        if let Some(computer) = options.computer.clone() {
            owner = owner.with_computer(computer);
        }
        let (dns_name, dns_port) = (uuid(&name), ports.rtc);
        owner = owner.with_announce(Box::new(move || Named::announce(&dns_name, dns_port)));
        let to_core = core.clone();
        // A tournament opens whether or not this works.
        if let Ok(copier) = Copier::start(move |c| drop(to_core.send(Msg::Copied(c)))) {
            let place = path.parent().and_then(elsewhere::read);
            owner = owner.with_second(copier, elsewhere::folder(&stem, &name), place);
        }
        if let Some(url) = options.mailbox_url.clone() {
            let hosted = mailbox::Slots { place: mailbox::Place { url, secret: None }, ..Default::default() };
            let ((leave, slots), (leave_own, own_slots)) = (watch::channel(hosted), watch::channel(Default::default()));
            owner = owner.with_mailbox([leave, leave_own]).map_err(|e| e.to_string())?;
            for (own, slots) in [(false, slots), (true, own_slots)] {
                let to_core = core.clone();
                let takeover = owner.takeover_seal();
                let post = mailbox::Mailbox { token: token.clone(), ids: ids.clone(), events: events.clone(), slots, takeover };
                tasks.0.push(tokio::spawn(post.serve(move |status| {
                    let _ = to_core.send(Msg::Mailbox { own, status });
                })));
            }
        }
        let (feed, newest) = watch::channel(Feed::default());
        let to_core = core.clone();
        // A tournament opens whether or not this works.
        let started = live::start(newest, move |s| {
            let _ = to_core.send(Msg::Live(s));
        });
        if started.is_ok() {
            owner = owner.with_live(feed, options.live_url.clone()).map_err(|e| e.to_string())?;
        }
        let (connected, on_live) = (owner.connected.clone(), owner.on_live.clone());
        let (say, crashed) = oneshot::channel();
        let work = move || {
            if let Err(crash) = owner.run(inbox) {
                let _ = say.send(crash);
            }
        };
        let thread = std::thread::Builder::new().name("tournament".into()).spawn(work).map_err(|e| e.to_string())?;
        Ok(Session { path: path.into(), core, connected, on_live, crashed: Some(crashed), tasks, thread: Some(thread) })
    }

    /// Finish what is being saved, then let go of the file and the ports.
    pub async fn close(mut self) {
        let _ = self.core.send(Msg::Stop);
        for t in self.tasks.0.drain(..) {
            t.abort();
            let _ = t.await;
        }
        if let Some(t) = self.thread.take() {
            let _ = tokio::task::spawn_blocking(move || t.join()).await;
        }
    }
}

/// Browsers expect generated `.local` names to look like random UUIDs.
fn version4(mut b: [u8; 16]) -> Vec<u8> {
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    b.to_vec()
}
