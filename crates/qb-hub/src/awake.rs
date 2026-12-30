//! Keeps this computer from going to sleep while rooms are connected. The screen may still turn off.

use std::time::{Duration, Instant};

/// Rooms drop out and come back, so stay awake this long after the last one was here.
const AFTER: Duration = Duration::from_secs(30 * 60);

#[derive(Default)]
pub struct Awake {
    until: Option<Instant>,
    asked: bool,
    hold: Option<hold::Hold>,
    failed: bool,
}

const TROUBLE: &str = "This computer may go to sleep and cut off the rooms. Turn sleep off in its settings.";

impl Awake {
    /// What the director has to do themselves, if sleep cannot be held off.
    pub fn trouble(&self) -> Option<String> {
        self.failed.then(|| TROUBLE.into())
    }

    /// Called every second with whether a room is connected.
    pub fn tick(&mut self, connected: bool) {
        let now = Instant::now();
        if connected {
            self.until = Some(now + AFTER);
        }
        if self.until.is_some_and(|u| u > now) {
            // Asked once. A computer that cannot do this is not asked again every second.
            if !self.asked {
                self.hold = hold::Hold::start();
                self.asked = true;
            }
            // It can fail to start, or be turned down and stop a moment later.
            self.failed = !self.hold.as_mut().is_some_and(hold::Hold::running);
        } else {
            self.hold = None;
            self.asked = false;
            self.failed = false;
        }
    }
}

#[cfg(unix)]
mod hold {
    use std::process::{Child, Command, Stdio};

    /// A small system program that holds sleep off for as long as it runs. It also stops when this one does.
    pub struct Hold(pub(super) Child);

    impl Hold {
        pub fn start() -> Option<Hold> {
            let me = std::process::id();
            let mut command = if cfg!(target_os = "macos") {
                let mut c = Command::new("/usr/bin/caffeinate");
                c.args(["-i", "-w", &me.to_string()]);
                c
            } else {
                let mut c = Command::new("systemd-inhibit");
                c.args(["--what=sleep:idle", "--who=QBSheet Director", "--why=Rooms are keeping score", "--mode=block"]);
                c.args(["tail", &format!("--pid={me}"), "-f", "/dev/null"]);
                c
            };
            command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok().map(Hold)
        }

        pub fn running(&mut self) -> bool {
            matches!(self.0.try_wait(), Ok(None))
        }
    }

    impl Drop for Hold {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

#[cfg(windows)]
mod hold {
    use std::sync::mpsc::{channel, Sender};
    use windows_sys::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};

    /// Windows remembers this for each thread, so one thread waits here for as long as it is needed.
    pub struct Hold(#[allow(dead_code)] Sender<()>);

    impl Hold {
        pub fn start() -> Option<Hold> {
            let (stay, stop) = channel::<()>();
            let (answer, answered) = channel::<bool>();
            let hold = move || {
                // SAFETY: it takes flags and returns flags. Nothing back means no.
                let kept = unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) } != 0;
                let _ = answer.send(kept);
                let _ = stop.recv();
                unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
            };
            std::thread::Builder::new().name("awake".into()).spawn(hold).ok()?;
            answered.recv().ok()?.then(|| Hold(stay))
        }

        pub fn running(&mut self) -> bool {
            true
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn a_blocker_that_stops_is_reported_until_no_room_needs_it() {
        let mut stopped = std::process::Command::new("false").spawn().unwrap();
        stopped.wait().unwrap();
        let mut awake = Awake { asked: true, hold: Some(hold::Hold(stopped)), ..Awake::default() };
        awake.tick(true);
        assert!(awake.trouble().is_some());
        awake.until = None;
        awake.tick(false);
        assert_eq!(awake.trouble(), None);
    }
}
