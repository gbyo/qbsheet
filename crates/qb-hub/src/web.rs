//! Asking a web service something: the ones a director set up in their own Cloudflare account, and Google Forms.

use std::time::Duration;

use http_body_util::{BodyExt, Full, Limited};
use hyper::body::Bytes;
use hyper::{Request, Uri};
use hyper_util::rt::TokioIo;
use tokio::net::TcpStream;

const PATIENCE: Duration = Duration::from_secs(15);
const MAX_ANSWER: usize = 64 * 1024;
/// A Google Form with a few questions is about 100 KB.
const MAX_PAGE: usize = 4 * 1024 * 1024;

/// A web page, or where it says to look instead.
pub struct Page {
    pub status: u16,
    pub location: Option<String>,
    pub text: String,
}

/// The service's address from whatever was pasted, such as `https://name.account.workers.dev`. Only this
/// computer may be asked without encryption.
pub fn origin(pasted: &str) -> Option<String> {
    let text = pasted.trim();
    let text = if text.contains("://") { text.replacen("wss://", "https://", 1) } else { format!("https://{text}") };
    let uri: Uri = text.parse().ok()?;
    let at = uri.authority()?;
    let here = matches!(at.host(), "localhost" | "127.0.0.1");
    let fine = uri.scheme_str() == Some("https") || (uri.scheme_str() == Some("http") && here);
    let known = here || at.host().contains('.');
    // It goes in a code that a camera has to read.
    (fine && known && !at.as_str().contains('@') && at.as_str().len() <= 100)
        .then(|| format!("{}://{}", uri.scheme_str().unwrap_or("https"), at.as_str().to_lowercase()))
}

/// `name.account.workers.dev`, without the `https://`.
pub fn host(origin: &str) -> &str {
    origin.split_once("://").map_or(origin, |(_, h)| h)
}

/// The answer's status and text, or `None` if there was none.
pub async fn ask(method: &str, url: &str, headers: &[(&str, &str)], body: String) -> Option<(u16, String)> {
    let answer = tokio::time::timeout(PATIENCE, asked(method, url, headers, body, MAX_ANSWER)).await.ok()??;
    Some((answer.status, answer.text))
}

/// A page as anybody would see it, or `None` if it could not be reached.
pub async fn page(url: &str) -> Option<Page> {
    tokio::time::timeout(PATIENCE, asked("GET", url, &[], String::new(), MAX_PAGE)).await.ok()?
}

async fn asked(method: &str, url: &str, headers: &[(&str, &str)], body: String, most: usize) -> Option<Page> {
    let uri: Uri = url.parse().ok()?;
    let secure = uri.scheme_str() == Some("https");
    let at = uri.authority()?.clone();
    let mut request = Request::builder()
        .method(method)
        .uri(uri.path_and_query()?.as_str())
        .header("host", at.as_str())
        .header("user-agent", "QBSheet-Director");
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let request = request.body(Full::new(Bytes::from(body))).ok()?;
    let tcp = TcpStream::connect((at.host(), at.port_u16().unwrap_or(if secure { 443 } else { 80 }))).await.ok()?;
    if !secure {
        return exchange(TokioIo::new(tcp), request, most).await;
    }
    let tls = tokio_rustls::TlsConnector::from(qb_link::routes::mailbox::tls()?);
    let name = at.host().to_string().try_into().ok()?;
    exchange(TokioIo::new(tls.connect(name, tcp).await.ok()?), request, most).await
}

async fn exchange<T>(io: T, request: Request<Full<Bytes>>, most: usize) -> Option<Page>
where
    T: hyper::rt::Read + hyper::rt::Write + Unpin + Send + 'static,
{
    let (mut send, line) = hyper::client::conn::http1::handshake(io).await.ok()?;
    let talk = async {
        let answer = send.send_request(request).await.ok()?;
        let status = answer.status().as_u16();
        let location = answer.headers().get("location").and_then(|l| l.to_str().ok()).map(String::from);
        let body = Limited::new(answer.into_body(), most).collect().await.ok()?.to_bytes();
        Some(Page { status, location, text: String::from_utf8_lossy(&body).into_owned() })
    };
    tokio::pin!(talk);
    // The connection has to be driven for the request to move. It may end before the answer has been read.
    tokio::select! {
        got = &mut talk => got,
        _ = line => talk.await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_whatever_was_pasted() {
        for good in ["https://m.green.workers.dev", " https://m.green.workers.dev/ ", "M.green.workers.dev", "wss://m.green.workers.dev/x"] {
            assert_eq!(origin(good).as_deref(), Some("https://m.green.workers.dev"), "{good}");
        }
        assert_eq!(origin("http://127.0.0.1:80/").as_deref(), Some("http://127.0.0.1:80"));
        for bad in ["", "hello", "http://m.green.workers.dev", "https://a:b@m.workers.dev", "file:///etc", "two words.dev"] {
            assert_eq!(origin(bad), None, "{bad}");
        }
    }
}
