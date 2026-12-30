//! Keeps this computer from going to sleep while rooms are connected. The screen may still turn off.

use std::time::{Duration, Instant};

/// Rooms drop out and come back, so stay awake this long after the last one was here.
const AFTER: Duration = Duration::from_secs(30 * 60);

#[derive(Default)]
pub struct Awake {
    until: Option<Instant>,
    asked: bool,
    hold: Option<hold::Hold>,
}

impl Awake {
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
        } else {
            self.hold = None;
            self.asked = false;
        }
    }
}

#[cfg(unix)]
mod hold {
    use std::process::{Child, Command, Stdio};

    /// A small system program that holds sleep off for as long as it runs. It also stops when this one does.
    pub struct Hold(Child);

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
            let hold = move || {
                // SAFETY: it takes flags and returns flags.
                unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
                let _ = stop.recv();
                unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
            };
            std::thread::Builder::new().name("awake".into()).spawn(hold).ok().map(|_| Hold(stay))
        }
    }
}
