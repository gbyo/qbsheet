//! Finding, starting and asking qbsheet-hub. It is a program of its own, so rooms keep scoring if this
//! window closes or crashes.

use std::fs::{File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::channel;
use std::time::Duration;

use serde::Deserialize;

/// Past this, the log is kept under another name and a new one begun.
const LOG_FULL: u64 = 1_000_000;

/// What has been written to a file after its first `from` bytes.
fn since(path: &Path, from: u64) -> String {
    let mut text = Vec::new();
    if let Ok(mut file) = File::open(path) {
        if file.seek(SeekFrom::Start(from)).is_ok() {
            let _ = file.read_to_end(&mut text);
        }
    }
    String::from_utf8_lossy(&text).into_owned()
}

/// The hub leaves this in the tournament folder for as long as it runs.
#[derive(Debug, Clone, Deserialize)]
pub struct Card {
    pub url: String,
    pub token: String,
    /// The tournament that was open.
    #[serde(default)]
    pub file: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct Home {
    /// How many devices are connected.
    pub connected: u32,
    /// Whether it is updating QBSheet Live. One from before it said so may still be running.
    #[serde(default)]
    pub live: bool,
}

impl Card {
    pub fn read(dir: &Path) -> Option<Card> {
        serde_json::from_slice(&std::fs::read(dir.join(".hub.json")).ok()?).ok()
    }

    fn address(&self) -> Option<SocketAddr> {
        let address: SocketAddr = self.url.strip_prefix("http://")?.trim_end_matches('/').parse().ok()?;
        address.ip().is_loopback().then_some(address)
    }

    /// The page, with the token where only the page sees it.
    pub fn page(&self) -> String {
        format!("{}#token={}", self.url, self.token)
    }

    /// Whether anything answers there. A busy hub still does.
    pub fn answers(&self) -> bool {
        self.address().is_some_and(|a| TcpStream::connect_timeout(&a, Duration::from_secs(2)).is_ok())
    }

    fn request(&self, method: &str, path: &str) -> Option<String> {
        let address = self.address()?;
        let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(2)).ok()?;
        stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
        let token = &self.token;
        write!(
            stream,
            "{method} /api/{path} HTTP/1.0\r\nHost: {address}\r\nAuthorization: Bearer {token}\r\nContent-Length: 0\r\n\r\n"
        )
        .ok()?;
        let mut answer = String::new();
        stream.read_to_string(&mut answer).ok()?;
        let (head, body) = answer.split_once("\r\n\r\n")?;
        head.split(' ').nth(1).is_some_and(|code| code == "200").then(|| body.into())
    }

    /// `None` also when some other program has taken this address since.
    pub fn home(&self) -> Option<Home> {
        serde_json::from_str(&self.request("GET", "home")?).ok()
    }

    pub fn quit(&self) {
        let _ = self.request("POST", "quit");
    }
}

/// How to start the hub.
pub struct Program {
    pub exe: PathBuf,
    pub ui: PathBuf,
    /// The copy of Scorer that rooms can open from this computer.
    pub scorer: PathBuf,
    pub dir: PathBuf,
    /// What went wrong, for the message if it cannot start.
    pub log: PathBuf,
}

impl Program {
    /// The hub that is already running, or a new one with the same tournament open.
    pub fn find_or_start(&self) -> Result<(Card, Option<Child>), String> {
        let last = Card::read(&self.dir);
        if let Some(card) = last.as_ref().filter(|c| c.home().is_some()) {
            return Ok((card.clone(), None));
        }
        self.start(last.as_ref()).map(|(card, child)| (card, Some(child)))
    }

    /// At the same address as before if there was one, so an open page carries on by itself.
    pub fn start(&self, last: Option<&Card>) -> Result<(Card, Child), String> {
        let Some(last) = last else { return self.run(&[]) };
        let port = last.address().map_or(0, |a| a.port()).to_string();
        let same = ["--port", &port, "--token", &last.token];
        let file: Vec<&str> = last.file.as_deref().map_or(vec![], |f| vec!["--file", f]);
        let all = [&same[..], &file].concat();
        // The port may be taken by now, or the tournament moved or damaged. Director still opens.
        self.run(&all).or_else(|_| self.run(&file)).or_else(|_| self.run(&[]))
    }

    fn run(&self, more: &[&str]) -> Result<(Card, Child), String> {
        // Added to, so that starting again does not erase why it stopped.
        if std::fs::metadata(&self.log).is_ok_and(|m| m.len() > LOG_FULL) {
            let _ = std::fs::rename(&self.log, self.log.with_extension("old.log"));
        }
        let before = std::fs::metadata(&self.log).map_or(0, |m| m.len());
        let log = OpenOptions::new().create(true).append(true).open(&self.log).map_or_else(|_| Stdio::null(), Stdio::from);
        let mut command = Command::new(&self.exe);
        command.arg("--dir").arg(&self.dir).arg("--ui").arg(&self.ui).arg("--scorer").arg(&self.scorer);
        command.arg("--log").arg(&self.log).args(more);
        // For tests, which need ports of their own.
        if let Ok(extra) = std::env::var("QBSHEET_HUB_ARGS") {
            command.args(extra.split_whitespace());
        }
        command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(log);
        // It has to outlive this program.
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut command, 0);
        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            std::os::windows::process::CommandExt::creation_flags(&mut command, CREATE_NO_WINDOW);
        }
        let mut child = command.spawn().map_err(|e| e.to_string())?;
        let out = child.stdout.take().ok_or("no output")?;
        let (tell, told) = channel();
        std::thread::spawn(move || {
            let mut line = String::new();
            let _ = BufReader::new(out).read_line(&mut line);
            let _ = tell.send(line);
        });
        let line = told.recv_timeout(Duration::from_secs(30)).unwrap_or_default();
        match serde_json::from_str(&line) {
            Ok(card) => Ok((card, child)),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                Err(since(&self.log, before).trim().to_string())
            }
        }
    }
}
