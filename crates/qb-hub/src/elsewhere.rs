//! A second place for copies of a tournament: a USB stick, or a folder that something else keeps online.
//!
//! The copy on this computer is made first, by the tournament's own thread. A thread here then copies that
//! file, because a USB stick can be slow and a network drive can hang, and scoring must not wait for either.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// This belongs to the computer, so the next tournament on it uses the same place.
const FILE: &str = "backup-place.json";
/// Everything goes in here, so that it is clear what the files are.
const FOLDER: &str = "QBSheet backups";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Place {
    pub path: PathBuf,
    /// What people call it, such as "KINGSTON".
    pub name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum PlaceKind {
    /// A USB stick, or any other disk that is not this computer's own.
    Drive,
    /// A folder that a program keeps online.
    Online,
    Folder,
}

/// Somewhere copies could go.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct FoundPlace {
    pub path: String,
    pub name: String,
    pub kind: PlaceKind,
    /// Copies go here now.
    pub chosen: bool,
}

/// The second place, as the Run screen shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct SecondPlace {
    pub name: String,
    /// When the newest copy there was made. Milliseconds since 1970.
    pub at: Option<i64>,
    /// What went wrong the last time.
    pub trouble: Option<String>,
}

/// One tournament's folder there. Two computers can each have a `Regionals.qbst` and share an online folder,
/// so the name carries something of the tournament's own, which is the same on every copy of its file.
pub fn folder(stem: &str, tournament: &[u8; 16]) -> String {
    let [a, b, c, ..] = *tournament;
    format!("{stem} {a:02x}{b:02x}{c:02x}")
}

pub fn read(dir: &Path) -> Option<Place> {
    serde_json::from_slice(&std::fs::read(dir.join(FILE)).ok()?).ok()
}

pub fn keep(dir: &Path, place: Option<&Place>) -> Result<(), String> {
    let file = dir.join(FILE);
    let done = match place {
        Some(p) => std::fs::write(&file, serde_json::to_vec(p).unwrap_or_default()),
        None => std::fs::remove_file(&file).or_else(|e| if e.kind() == std::io::ErrorKind::NotFound { Ok(()) } else { Err(e) }),
    };
    done.map_err(|e| format!("Your choice could not be saved. {e}"))
}

/// Make sure copies can really be written there, before anyone relies on it.
pub fn check(path: &str, ours: &Path) -> Result<Place, String> {
    let path = PathBuf::from(path.trim().trim_matches('"'));
    if !path.is_absolute() {
        return Err("Type the folder’s whole path.".into());
    }
    if !path.is_dir() {
        return Err("There is no folder there. If it is on a USB stick, plug it in.".into());
    }
    let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.into());
    if real(&path).starts_with(real(ours)) {
        return Err("This computer’s own copies are already in there. Choose somewhere else.".into());
    }
    let folder = path.join(FOLDER);
    let test = folder.join(".test");
    std::fs::create_dir_all(&folder)
        .and_then(|()| std::fs::write(&test, "QBSheet"))
        .and_then(|()| std::fs::remove_file(&test))
        .map_err(|e| format!("Director cannot save there. {e}"))?;
    let known = places(None).into_iter().find(|f| Path::new(&f.path) == path).map(|f| f.name);
    let last = || path.file_name().map_or_else(|| path.display().to_string(), |n| n.to_string_lossy().into());
    Ok(Place { name: known.unwrap_or_else(last), path })
}

/// Drives and online folders this computer has now, and the place in use even if it is not plugged in.
pub fn places(chosen: Option<&Place>) -> Vec<FoundPlace> {
    let mut found: Vec<(PathBuf, String, PlaceKind)> = drives();
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from) {
        found.extend(online(&home));
    }
    if let Some(c) = chosen {
        if !found.iter().any(|(path, ..)| *path == c.path) {
            found.push((c.path.clone(), c.name.clone(), PlaceKind::Folder));
        }
    }
    let is_chosen = |path: &Path| chosen.is_some_and(|c| c.path == path);
    found
        .into_iter()
        .map(|(path, name, kind)| FoundPlace { chosen: is_chosen(&path), path: path.to_string_lossy().into(), name, kind })
        .collect()
}

fn folders(dir: &Path) -> Vec<(PathBuf, String)> {
    let mut all: Vec<(PathBuf, String)> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        // The computer's own disk is a link here on a Mac, and not a folder.
        .filter(|f| f.file_type().is_ok_and(|t| t.is_dir()))
        .map(|f| (f.path(), f.file_name().to_string_lossy().into_owned()))
        .filter(|(_, name)| !name.starts_with('.'))
        .collect();
    all.sort();
    all
}

/// The Mac keeps volumes of its own beside the ones people plug in. Only it can write to those.
#[cfg(unix)]
fn for_people(volume: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    volume.metadata().is_ok_and(|m| m.uid() != 0 || m.mode() & 0o022 != 0)
}
#[cfg(not(unix))]
fn for_people(_: &Path) -> bool {
    true
}

fn drives() -> Vec<(PathBuf, String, PlaceKind)> {
    let drive = |(path, name): (PathBuf, String)| (path, name, PlaceKind::Drive);
    if cfg!(windows) {
        let own = std::env::var("SystemDrive").unwrap_or("C:".into()).to_uppercase();
        // A and B were for floppy disks, and some computers wait for one.
        return ('C'..='Z')
            .map(|c| format!("{c}:"))
            .filter(|d| *d != own && Path::new(&format!("{d}\\")).is_dir())
            .map(|d| drive((format!("{d}\\").into(), format!("Drive {d}"))))
            .collect();
    }
    if cfg!(target_os = "macos") {
        return folders(Path::new("/Volumes")).into_iter().filter(|(path, _)| for_people(path)).map(drive).collect();
    }
    let who = std::env::var("USER").unwrap_or_default();
    ["/media", "/run/media"].iter().flat_map(|d| folders(&Path::new(d).join(&who))).map(drive).collect()
}

fn online(home: &Path) -> Vec<(PathBuf, String, PlaceKind)> {
    let mut found: Vec<(PathBuf, String)> = vec![];
    if cfg!(target_os = "macos") {
        found.push((home.join("Library/Mobile Documents/com~apple~CloudDocs"), "iCloud Drive".into()));
        for (path, name) in folders(&home.join("Library/CloudStorage")) {
            // Such as `OneDrive-School` and `GoogleDrive-somebody@school.org`.
            let (service, account) = name.split_once('-').unwrap_or((&name, ""));
            let service = match service {
                "GoogleDrive" => "Google Drive",
                other => other,
            };
            let name = if account.is_empty() { service.to_string() } else { format!("{service} ({account})") };
            // Google's own top folder cannot be written to.
            let inner = path.join("My Drive");
            found.push((if inner.is_dir() { inner } else { path }, name));
        }
    }
    if cfg!(windows) {
        for (key, name) in [("OneDriveCommercial", "OneDrive (work or school)"), ("OneDriveConsumer", "OneDrive"), ("OneDrive", "OneDrive")] {
            if let Some(path) = std::env::var_os(key).map(PathBuf::from) {
                if !found.iter().any(|(p, _)| *p == path) {
                    found.push((path, name.into()));
                }
            }
        }
    }
    found.push((home.join("Dropbox"), "Dropbox".into()));
    found.into_iter().filter(|(path, _)| path.is_dir()).map(|(path, name)| (path, name, PlaceKind::Online)).collect()
}

/// One file to copy.
#[derive(Debug, Clone)]
pub struct Job {
    pub from: PathBuf,
    pub to: Place,
    /// The tournament's folder in that place.
    pub folder: String,
    /// When what is being copied was made.
    pub at: i64,
}

/// How one went. `at` and `to` are the job's.
#[derive(Debug, Clone)]
pub struct Copied {
    pub to: Place,
    pub at: i64,
    pub result: Result<(), String>,
}

pub struct Copier {
    jobs: Sender<Job>,
    done: Receiver<()>,
}

impl Copier {
    pub fn start(report: impl Fn(Copied) + Send + 'static) -> std::io::Result<Copier> {
        let (jobs, queue) = channel::<Job>();
        let (finished, done) = channel();
        let work = move || {
            while let Ok(first) = queue.recv() {
                let mut waiting = vec![first];
                waiting.extend(queue.try_iter());
                // Behind a slow stick, only the newest of each file matters.
                while !waiting.is_empty() {
                    let job = waiting.remove(0);
                    if waiting.iter().any(|j| j.from == job.from) {
                        continue;
                    }
                    let result = copy(&job);
                    report(Copied { to: job.to, at: job.at, result });
                }
            }
            let _ = finished.send(());
        };
        std::thread::Builder::new().name("copies".into()).spawn(work)?;
        Ok(Copier { jobs, done })
    }

    pub fn copy(&self, job: Job) {
        let _ = self.jobs.send(job);
    }

    /// Let it finish what it has, but not for ever.
    pub fn finish(self, longest: Duration) {
        drop(self.jobs);
        if self.done.recv_timeout(longest) == Err(RecvTimeoutError::Timeout) {
            eprintln!("The last copy to the second place did not finish.");
        }
    }
}

fn copy(job: &Job) -> Result<(), String> {
    let name = &job.to.name;
    // Never make the place itself: without its stick, a folder of the same name would be on this computer.
    if !job.to.path.is_dir() {
        return Err(format!("{name} is not connected, so new backups are only on this computer."));
    }
    let save = || -> std::io::Result<()> {
        let bytes = std::fs::read(&job.from)?;
        let dir = job.to.path.join(FOLDER).join(&job.folder);
        std::fs::create_dir_all(&dir)?;
        let to = dir.join(job.from.file_name().unwrap_or_default());
        // It gets its real name only once it is whole, so pulling the stick out never spoils the one before.
        let part = to.with_extension("part");
        let mut file = std::fs::File::create(&part)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&part, &to)
    };
    save().map_err(|e| format!("The last backup could not be saved to {name}. {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place(path: &Path) -> Place {
        Place { path: path.into(), name: "KINGSTON".into() }
    }

    #[test]
    fn copies_arrive_whole_and_a_missing_stick_is_never_made_up() {
        let dir = tempfile::tempdir().unwrap();
        let (from, stick) = (dir.path().join("Latest.qbst"), dir.path().join("stick"));
        std::fs::write(&from, "one").unwrap();
        let job = Job { from: from.clone(), to: place(&stick), folder: "Day".into(), at: 1 };
        assert!(copy(&job).unwrap_err().contains("KINGSTON is not connected"));
        assert!(!stick.exists());
        std::fs::create_dir(&stick).unwrap();
        copy(&job).unwrap();
        std::fs::write(&from, "two").unwrap();
        copy(&job).unwrap();
        let there = stick.join(FOLDER).join("Day");
        assert_eq!(std::fs::read_to_string(there.join("Latest.qbst")).unwrap(), "two");
        assert_eq!(std::fs::read_dir(there).unwrap().count(), 1, "nothing half made is left");
    }

    #[test]
    fn two_tournaments_with_one_name_keep_their_copies_apart() {
        assert_eq!(folder("Regionals", &[0x0a; 16]), "Regionals 0a0a0a");
        assert_ne!(folder("Regionals", &[1; 16]), folder("Regionals", &[2; 16]));
    }

    #[test]
    fn a_place_is_tried_before_it_is_used() {
        let dir = tempfile::tempdir().unwrap();
        let ours = dir.path().join("QBSheet");
        let stick = dir.path().join("stick");
        std::fs::create_dir_all(ours.join("Backups")).unwrap();
        std::fs::create_dir(&stick).unwrap();
        let try_it = |p: &Path| check(p.to_str().unwrap(), &ours);
        assert_eq!(try_it(&stick).unwrap().name, "stick");
        assert!(try_it(&ours.join("Backups")).is_err(), "that is where they already are");
        assert!(try_it(&dir.path().join("gone")).is_err());
        assert!(check("stick", &ours).is_err());
    }

    #[test]
    fn the_choice_belongs_to_this_computer() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read(dir.path()), None);
        let p = place(Path::new("/somewhere"));
        keep(dir.path(), Some(&p)).unwrap();
        assert_eq!(read(dir.path()), Some(p.clone()));
        // It is offered even while it is unplugged, so that it can be seen and changed.
        assert!(places(Some(&p)).iter().any(|f| f.chosen && f.name == "KINGSTON"));
        keep(dir.path(), None).unwrap();
        keep(dir.path(), None).unwrap();
        assert_eq!(read(dir.path()), None);
    }
}
