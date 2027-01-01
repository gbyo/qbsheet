//! The page a device without a camera types in: pick a room, and Scorer opens ready to join it.
//!
//! This page is plain HTTP, so it is weaker than a scanned code. Anyone joining this way waits until the
//! director lets them in.

use axum::extract::State;
use axum::response::{Html, Redirect};
use axum::routing::get;
use axum::Router;
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

use crate::core::Msg;
use crate::session::Options;

#[derive(Clone)]
struct Lan {
    core: UnboundedSender<Msg>,
    scorer_url: String,
    has_copy: bool,
}

pub async fn serve(options: &Options, core: UnboundedSender<Msg>) -> std::io::Result<JoinHandle<()>> {
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", options.ports.lan)).await?;
    let state = Lan { core, scorer_url: options.scorer_url.clone(), has_copy: options.scorer_dir.is_some() };
    let mut app = Router::new().route("/", get(page)).with_state(state);
    if let Some(dir) = &options.scorer_dir {
        // The address a room types has no slash at the end. `ServeDir` would add one but lose `/scorer`.
        app = app.route("/scorer/join", get(|| async { Redirect::temporary("/scorer/join/") }));
        app = app.nest_service("/scorer", tower_http::services::ServeDir::new(dir));
    }
    Ok(tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    }))
}

async fn page(State(lan): State<Lan>) -> Html<String> {
    let (reply, answer) = oneshot::channel();
    let _ = lan.core.send(Msg::TypedRooms { reply });
    let rooms = answer.await.unwrap_or_default();
    let list = |base: &str| -> String {
        rooms.iter().map(|(name, card)| format!("<a href=\"{base}#j={card}\">{}</a>", escape(name))).collect()
    };
    let copy = if lan.has_copy {
        format!("<details><summary>No internet?</summary><p>Use the copy on the director's computer.</p><nav>{}</nav></details>", list("/scorer/"))
    } else {
        String::new()
    };
    Html(format!(
        "<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content=\"width=device-width\">\
         <title>Join the tournament</title><style>{STYLE}</style><main><h1>Pick your room, or help with other jobs</h1>\
         <nav>{}</nav>{copy}</main></html>",
        list(&lan.scorer_url)
    ))
}

const STYLE: &str = "body{font:18px/1.4 system-ui,sans-serif;margin:0;color:#1c1d20;background:#fff}\
main{max-width:34rem;margin:0 auto;padding:2rem 1.25rem}h1{font-size:1.5rem;margin:0 0 1rem}\
nav a{display:block;padding:1rem 0;border-top:1px solid #d8dade;color:#1565c0;text-decoration:none;font-weight:600}\
details{margin-top:2rem;color:#5c6066}summary{cursor:pointer}\
@media(prefers-color-scheme:dark){body{background:#16171a;color:#e7e9ec}nav a{border-color:#33363c;color:#7ab8f0}}";

fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}
