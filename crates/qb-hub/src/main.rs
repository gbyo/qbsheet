//! `qbsheet-hub [--dir FOLDER] [--file NAME] [--ui FOLDER] [--scorer FOLDER] [--scorer-url URL]
//!               [--port N] [--link-port N] [--token TEXT] [--mailbox URL|none]`
//!
//! Prints one line of JSON with its address once it is ready.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use qb_hub::api::{router, Hub};
use qb_hub::session::{Options, Ports};

#[tokio::main]
async fn main() {
    if let Err(e) = start().await {
        eprintln!("{e}");
        std::process::exit(1);
    }
}

async fn start() -> Result<(), String> {
    let mut args: HashMap<String, String> = HashMap::new();
    let mut words = std::env::args().skip(1);
    while let Some(word) = words.next() {
        let name = word.strip_prefix("--").ok_or(format!("Unexpected “{word}”."))?;
        args.insert(name.into(), words.next().ok_or(format!("--{name} needs a value."))?);
    }
    let number = |name: &str, or: u16| args.get(name).map_or(Ok(or), |v| v.parse().map_err(|_| format!("--{name} needs a number.")));

    let dir = args.get("dir").map(PathBuf::from).or_else(documents).ok_or("Could not find your documents folder. Use --dir.")?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    let token = args.get("token").cloned().unwrap_or_else(|| qb_link::join::hex(&qb_hub::random::<16>()));
    let options = Options {
        ports: Ports::from(number("link-port", 4780)?),
        scorer_url: args.get("scorer-url").cloned().unwrap_or("https://qbsheet.com/".into()),
        scorer_dir: args.get("scorer").map(PathBuf::from),
        mailbox_url: match args.get("mailbox").map(String::as_str) {
            Some("none") => None,
            url => Some(url.unwrap_or(qb_link::routes::mailbox::URL).into()),
        },
    };
    let hub = Hub::new(dir.clone(), token.clone(), options);
    if let Some(name) = args.get("file") {
        hub.open(dir.join(format!("{name}.qbst"))).await?;
    }

    let listener =
        tokio::net::TcpListener::bind(("127.0.0.1", number("port", 0)?)).await.map_err(|e| format!("Could not start: {e}"))?;
    let address = listener.local_addr().map_err(|e| e.to_string())?;
    let ready = serde_json::json!({ "url": format!("http://{address}/"), "token": token, "pid": std::process::id() }).to_string();
    // Lets a window that was closed or crashed find the hub that is still running.
    let card = dir.join(".hub.json");
    write_private(&card, &ready).map_err(|e| format!("Could not write to {}: {e}", dir.display()))?;
    println!("{ready}");

    let app = router(hub.clone(), args.get("ui").map(PathBuf::from));
    let stop = {
        let hub = hub.clone();
        async move {
            tokio::select! {
                () = hub.quit.notified() => {}
                _ = tokio::signal::ctrl_c() => {}
            }
            if let Some(s) = hub.session.lock().await.take() {
                s.close().await;
            }
        }
    };
    tokio::select! {
        r = async { axum::serve(listener, app).await } => r.map_err(|e| e.to_string())?,
        () = stop => {}
    }
    let _ = std::fs::remove_file(card);
    Ok(())
}

fn documents() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
    Some(Path::new(&home).join("Documents").join("QBSheet"))
}

fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut open = std::fs::OpenOptions::new();
    open.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut open, 0o600);
    open.open(path)?.write_all(text.as_bytes())
}
