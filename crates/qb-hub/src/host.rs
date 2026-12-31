//! Which computer runs a tournament.
//!
//! The file can be on several: a backup opened on a spare laptop, say. Only one runs it at a time, meaning
//! that rooms talk to it. Each take over gives the new one a higher number, and rooms and the mailbox
//! ignore a computer with a lower one, so an old laptop that comes back cannot quietly carry on.

use std::path::PathBuf;

use qb_link::routes::mailbox::{ask_takeover, NoAnswer, Place};
use qb_link::seal::Seal;
use serde::{Deserialize, Serialize};

use crate::{now, random};

/// The computer this is running on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Computer {
    pub id: String,
    /// What people would call it.
    pub name: String,
}

/// What a tournament's file says about who runs it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Host {
    pub computer: String,
    pub name: String,
    /// The time it took over, unless that would not be higher than the one before.
    pub term: u64,
    /// The highest number heard of. Above `term`, another computer has the tournament.
    pub seen: u64,
}
impl Host {
    pub fn claim(me: Option<&Computer>, after: u64) -> Host {
        Host {
            computer: me.map(|c| c.id.clone()).unwrap_or_default(),
            name: me.map(|c| c.name.clone()).unwrap_or_default(),
            term: (now() as u64).max(after.saturating_add(1)),
            seen: 0,
        }
    }
    pub fn is_here(&self, me: Option<&Computer>) -> bool {
        self.seen <= self.term && me.is_none_or(|c| c.id == self.computer)
    }
}

/// What the window shows about this.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct HostView {
    /// This computer runs the tournament.
    pub here: bool,
    /// The computer that last ran it, when this one does not and that is known.
    pub last: Option<String>,
    /// Another computer that is asking to take over.
    pub asking: Option<HeirView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct HeirView {
    pub name: String,
    /// The director's changes that its copy does not have.
    pub behind: u32,
}

/// What a computer says when it asks to take over.
#[derive(Debug, Serialize, Deserialize)]
pub struct Ask {
    pub name: String,
    /// When the director made the last change in its copy.
    pub changed: i64,
}

/// The answer.
#[derive(Debug, Serialize, Deserialize)]
pub struct Said {
    pub yes: bool,
    pub term: u64,
}

/// What it takes to ask.
pub struct Knock {
    pub places: Vec<Place>,
    pub token: String,
    pub seal: Seal,
    pub ask: String,
}

/// Ask the computer that runs the tournament to hand it over. Gives back its number if it says yes.
pub async fn ask(knock: Knock) -> Result<u64, &'static str> {
    let mut away = false;
    for place in &knock.places {
        match ask_takeover(place, &knock.token, &knock.seal, &knock.ask).await {
            Ok(said) => {
                return match serde_json::from_str::<Said>(&said) {
                    Ok(Said { yes: true, term }) => Ok(term),
                    _ => Err("That computer said no."),
                };
            }
            Err(NoAnswer::Silent) => return Err("Nobody answered. If that computer is lost, press Run it here."),
            Err(NoAnswer::Away) => away = true,
            Err(NoAnswer::Unreachable) => {}
        }
    }
    Err(if away {
        "That computer is not connected. If it is lost or switched off, press Run it here."
    } else {
        "The internet could not be reached. Press Run it here to take over without asking."
    })
}

/// Where this computer's name is kept. Not with the tournaments: two computers often share a Documents folder.
fn usual_file() -> Option<PathBuf> {
    let var = |name: &str| std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from);
    let folder = if cfg!(windows) {
        var("LOCALAPPDATA")?.join("QBSheet")
    } else if cfg!(target_os = "macos") {
        var("HOME")?.join("Library/Application Support/QBSheet")
    } else {
        var("XDG_DATA_HOME").or_else(|| var("HOME").map(|h| h.join(".local/share")))?.join("qbsheet")
    };
    Some(folder.join("computer.json"))
}

/// This computer, remembered from the first time. `None` if nothing can be remembered here.
pub fn this_computer(file: Option<PathBuf>) -> Option<Computer> {
    let file = file.or_else(usual_file)?;
    if let Some(known) = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()) {
        return Some(known);
    }
    let made = Computer { id: qb_link::join::hex(&random::<16>()), name: computer_name() };
    std::fs::create_dir_all(file.parent()?).ok()?;
    std::fs::write(&file, serde_json::to_vec(&made).ok()?).ok()?;
    Some(made)
}

fn computer_name() -> String {
    // Asking a program on Windows could flash a black window.
    let name = if cfg!(windows) {
        std::env::var("COMPUTERNAME").ok()
    } else {
        std::process::Command::new("hostname").output().ok().and_then(|o| String::from_utf8(o.stdout).ok())
    };
    name.map(|n| n.trim().trim_end_matches(".local").to_string()).filter(|n| !n.is_empty()).unwrap_or_else(|| "another computer".into())
}
