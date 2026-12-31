//! QBSheet Director, installed. A window onto qbsheet-hub, which does everything about the tournament.
//! This starts it, starts it again if it stops, and asks before leaving rooms with nobody to send to.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod hub;

use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use hub::{Card, Program};
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent};
use tauri::{App, AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

struct Director {
    program: Program,
    card: Mutex<Card>,
    child: Mutex<Option<Child>>,
    tray: TrayIcon,
    leaving: AtomicBool,
    asking: AtomicBool,
}

fn main() {
    let app = tauri::Builder::default()
        // Opening it a second time shows the window that is already there.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .setup(|app| {
            if let Err(why) = start(app) {
                let message = format!("Director could not start. {why}");
                let done = app.handle().clone();
                // Waiting for the answer here would stop the message itself from being drawn.
                app.dialog()
                    .message(message)
                    .kind(MessageDialogKind::Error)
                    .title("QBSheet Director")
                    .show(move |_| done.exit(1));
            }
            Ok(())
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show(app),
            "quit" => leave(app),
            _ => {}
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                leave(window.app_handle());
            }
        })
        .build(tauri::generate_context!())
        .expect("the window could not be made");
    app.run(|app, event| match event {
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show(app),
        RunEvent::Exit => {
            // The computer is shutting down, or somebody quit it from outside. A hub with rooms carries on.
            if let Some(d) = app.try_state::<Director>() {
                let card = d.card.lock().unwrap().clone();
                if d.leaving.load(Ordering::SeqCst) || card.home().is_none_or(|h| h.connected == 0) {
                    d.leaving.store(true, Ordering::SeqCst);
                    card.quit();
                }
            }
        }
        _ => {}
    });
}

fn start(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let dir = match std::env::var_os("QBSHEET_DIR") {
        Some(dir) => PathBuf::from(dir),
        // Some Linux systems do not say where Documents is.
        None => app.path().document_dir().or_else(|_| Ok::<_, tauri::Error>(app.path().home_dir()?.join("Documents")))?.join("QBSheet"),
    };
    let logs = app.path().app_log_dir()?;
    std::fs::create_dir_all(&logs)?;
    std::fs::create_dir_all(&dir)?;
    let exe = std::env::current_exe()?.with_file_name(format!("qbsheet-hub{}", std::env::consts::EXE_SUFFIX));
    if !exe.exists() {
        // Windows opens a program inside a zip by taking out only that one file.
        return Err("Some of its files are missing. If you downloaded a zip, choose Extract All first, then open Director from the new folder.".into());
    }
    let held = app.path().resource_dir()?;
    let program = Program { exe, ui: held.join("ui"), scorer: held.join("scorer"), dir, log: logs.join("hub.log") };
    let (card, child) = program.find_or_start()?;

    #[cfg(target_os = "macos")]
    app.set_menu(menu(app.handle())?)?;
    let choices = MenuBuilder::new(app).text("open", "Open Director").separator().text("quit", "Quit Director").build()?;
    let icon = app.default_window_icon().ok_or("The icon is missing.")?.clone();
    let tray = TrayIconBuilder::new().icon(icon).tooltip("QBSheet Director").menu(&choices).build(app)?;
    tray.set_visible(false)?;

    if tauri::webview_version().is_ok() {
        window(app.handle(), &card)?;
    } else {
        // An older Windows without WebView2, which only some people may install. The page works in any browser,
        // and the tray icon stands in for the window.
        let page: Url = card.page().parse()?;
        // With no window either, saying nothing would leave nothing to see.
        app.opener().open_url(page.as_str(), None::<&str>).map_err(|e| format!("Your browser did not open. {e}"))?;
        tray.set_visible(true)?;
        println!("The page is open in the browser.");
    }
    app.manage(Director {
        program,
        card: Mutex::new(card),
        child: Mutex::new(child),
        tray,
        leaving: AtomicBool::new(false),
        asking: AtomicBool::new(false),
    });
    let handle = app.handle().clone();
    std::thread::spawn(move || watch(&handle));
    Ok(())
}

fn window(app: &AppHandle, card: &Card) -> Result<(), Box<dyn std::error::Error>> {
    let home: Url = card.page().parse()?;
    let (go, open, save) = (app.clone(), app.clone(), app.clone());
    let saved: Mutex<PathBuf> = Mutex::default();
    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(home))
        .title("QBSheet Director")
        .inner_size(1280.0, 860.0)
        .min_inner_size(720.0, 560.0)
        // The page takes files dropped on it itself.
        .disable_drag_drop_handler()
        .on_navigation(move |to| {
            let ours = to.scheme() == "blob" || to.host_str() == Some("127.0.0.1") || to.as_str() == "about:blank";
            if !ours {
                browse(&go, to);
            }
            ours
        })
        .on_new_window(move |to, _| {
            browse(&open, &to);
            NewWindowResponse::Deny
        })
        .on_download(move |_, event| {
            match event {
                DownloadEvent::Requested { destination, .. } => {
                    let name = destination.file_name().unwrap_or_default().to_os_string();
                    if let Ok(downloads) = save.path().download_dir().or_else(|_| save.path().home_dir()) {
                        *destination = free(&downloads, Path::new(&name));
                        *saved.lock().unwrap() = destination.clone();
                    }
                }
                // Show where it went.
                DownloadEvent::Finished { success: true, .. } => {
                    let _ = save.opener().reveal_item_in_dir(saved.lock().unwrap().as_path());
                }
                _ => {}
            }
            true
        })
        .on_page_load(|_, load| {
            if matches!(load.event(), PageLoadEvent::Finished) {
                println!("The page is open.");
            }
        })
        .build()?;
    Ok(())
}

/// Web and email links belong in the browser and mail program.
fn browse(app: &AppHandle, to: &Url) {
    if matches!(to.scheme(), "https" | "http" | "mailto") {
        let _ = app.opener().open_url(to.as_str(), None::<&str>);
    }
}

/// A name in this folder that is not taken: `Stats.zip`, then `Stats 2.zip`.
fn free(dir: &Path, name: &Path) -> PathBuf {
    let stem = name.file_stem().unwrap_or_default().to_string_lossy();
    let end = name.extension().map_or(String::new(), |e| format!(".{}", e.to_string_lossy()));
    (1..)
        .map(|n| dir.join(if n == 1 { format!("{stem}{end}") } else { format!("{stem} {n}{end}") }))
        .find(|p| !p.exists())
        .expect("some number is free")
}

fn show(app: &AppHandle) {
    let d = app.try_state::<Director>();
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        if let Some(d) = d {
            let _ = d.tray.set_visible(false);
        }
    } else if let Some(Ok(page)) = d.map(|d| d.card.lock().unwrap().page().parse()) {
        browse(app, &page);
    }
}

/// Closing the window and quitting mean the same: stop, unless rooms still need Director.
fn leave(app: &AppHandle) {
    let app = app.clone();
    // The hub may take a moment to answer, and the window must not freeze for it.
    std::thread::spawn(move || {
        let d = app.state::<Director>();
        if d.asking.swap(true, Ordering::SeqCst) {
            return;
        }
        let card = d.card.lock().unwrap().clone();
        let (devices, live) = card.home().map_or((0, false), |h| (h.connected, h.live));
        let mut why = vec![];
        if devices > 0 {
            let who = if devices == 1 { "A scorekeeper is" } else { "Scorekeepers are" };
            why.push(format!("{who} still connected. Their scores cannot arrive while Director is off."));
        }
        if live {
            why.push("QBSheet Live stops updating while Director is off.".into());
        }
        let stay = !why.is_empty() && {
            app.dialog()
                .message(why.join(" "))
                .title("Keep Director running?")
                .buttons(MessageDialogButtons::OkCancelCustom("Keep running".into(), "Quit".into()))
                .blocking_show()
        };
        d.asking.store(false, Ordering::SeqCst);
        if stay {
            let _ = d.tray.set_visible(true);
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.hide();
            }
        } else {
            d.leaving.store(true, Ordering::SeqCst);
            app.exit(0);
        }
    });
}

/// Start the hub again if it stops. Rooms and the open page carry on where they were.
fn watch(app: &AppHandle) {
    let d = app.state::<Director>();
    loop {
        std::thread::sleep(Duration::from_secs(1));
        // Lets the system forget a hub that has ended.
        if let Some(child) = d.child.lock().unwrap().as_mut() {
            let _ = child.try_wait();
        }
        let last = d.card.lock().unwrap().clone();
        if last.answers() || d.leaving.load(Ordering::SeqCst) {
            continue;
        }
        let last = Card::read(&d.program.dir).unwrap_or(last);
        match d.program.start(Some(&last)) {
            Ok((card, child)) => {
                if card.url != last.url {
                    match (app.get_webview_window("main"), card.page().parse()) {
                        (Some(w), Ok(page)) => drop(w.navigate(page)),
                        (None, Ok(page)) => browse(app, &page),
                        _ => {}
                    }
                }
                *d.card.lock().unwrap() = card;
                *d.child.lock().unwrap() = Some(child);
            }
            Err(why) => {
                let again = app
                    .dialog()
                    .message(format!("Director stopped and could not start again. {why}"))
                    .title("QBSheet Director")
                    .kind(MessageDialogKind::Error)
                    .buttons(MessageDialogButtons::OkCancelCustom("Try again".into(), "Quit".into()))
                    .blocking_show();
                if !again {
                    d.leaving.store(true, Ordering::SeqCst);
                    app.exit(1);
                    return;
                }
            }
        }
    }
}

/// macOS copies, pastes and closes windows through this menu.
#[cfg(target_os = "macos")]
fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let quit = MenuItemBuilder::with_id("quit", "Quit QBSheet Director").accelerator("Cmd+Q").build(app)?;
    let director =
        SubmenuBuilder::new(app, "QBSheet Director").about(None).separator().hide().hide_others().separator().item(&quit).build()?;
    let edit = SubmenuBuilder::new(app, "Edit").undo().redo().separator().cut().copy().paste().select_all().build()?;
    let window = SubmenuBuilder::new(app, "Window").minimize().fullscreen().separator().close_window().build()?;
    MenuBuilder::new(app).items(&[&director, &edit, &window]).build()
}
