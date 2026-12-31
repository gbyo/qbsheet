//! Looking at a director's Google Form as a scorekeeper would see it: whether anybody can open it, and which
//! number each question has, so that Scorer can open it already filled in.
//!
//! Google does not document what is on the page. When something there is not as expected, the result is pasted
//! into the form instead, which needs none of this.

use hyper::Uri;
use qb_link::proto::FormFill;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::web::{page, Page};

/// What came of looking at a form.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct FormCheck {
    /// The link for people who fill it in, whichever of its links was pasted.
    pub to: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub fill: Option<FormFill>,
    /// What scorekeepers would run into, and how to fix it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "types", ts(optional))]
    pub trouble: Option<String>,
}

const SIGN_IN: &str = "Google asks people to sign in to this form. In Google Forms, let anyone with the link respond, turn off Limit to 1 response, and remove any file upload question.";
const NOT_OPEN: &str = "People cannot open this form yet. In Google Forms, publish it and let anyone with the link respond.";
const CLOSED: &str = "This form is not accepting responses.";
const GONE: &str = "There is no form at that link.";
const NO_QUESTION: &str = "This form has nowhere to put the result. Add a paragraph question called Result.";
const NO_ANSWER: &str = "Director could not open this form to check it. Scorekeepers will paste the result into it.";
/// A short link leads to the form, which may lead on once or twice.
const MOST_STEPS: usize = 6;

pub async fn check(link: &str) -> FormCheck {
    let to = link.trim().to_string();
    let Some(first) = start(&to) else {
        // Another kind of form, which a result can still be pasted into.
        return FormCheck { to, ..FormCheck::default() };
    };
    let mut at = first.clone();
    for _ in 0..MOST_STEPS {
        let Some(got) = page(&at).await else { break };
        match read(&at, &got) {
            Step::Go(next) => at = next,
            Step::Done(found) => return settle(found, first),
        }
    }
    settle(FormCheck { trouble: Some(NO_ANSWER.into()), ..FormCheck::default() }, first)
}

/// When the page gave no link of its own, the one for filling in stands. A link for editing the form is never
/// handed back, so it can still be saved and pasted into.
fn settle(found: FormCheck, first: String) -> FormCheck {
    let to = if found.to.is_empty() { first } else { found.to };
    FormCheck { to, ..found }
}

/// Whether these can go in a link.
pub fn is_usable(fill: &FormFill) -> bool {
    let number = |n: &String| (1..=20).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_digit());
    number(&fill.result) && fill.room.iter().chain(&fill.round).all(number)
}

/// Where to look first, if this is a Google Form. The page for editing one has the form's own id, which also
/// opens it for filling in.
fn start(link: &str) -> Option<String> {
    let uri: Uri = link.parse().ok()?;
    if uri.scheme_str() != Some("https") {
        return None;
    }
    match uri.host()? {
        "forms.gle" => Some(link.into()),
        "docs.google.com" if uri.path().starts_with("/forms/") => {
            let (_, rest) = uri.path().split_once("/d/")?;
            let id: Vec<&str> = rest.split('/').take(if rest.starts_with("e/") { 2 } else { 1 }).collect();
            Some(format!("https://docs.google.com/forms/d/{}/viewform", id.join("/")))
        }
        _ => None,
    }
}

enum Step {
    Go(String),
    Done(FormCheck),
}

fn read(at: &str, got: &Page) -> Step {
    let trouble = |why: &str| Step::Done(FormCheck { trouble: Some(why.into()), ..FormCheck::default() });
    match got.status {
        300..=399 => {
            let Some(next) = got.location.as_deref().and_then(|l| l.parse::<Uri>().ok()) else { return trouble(NO_ANSWER) };
            match next.host() {
                Some("accounts.google.com") => trouble(SIGN_IN),
                _ if next.path().ends_with("/closedform") => trouble(CLOSED),
                // Nothing but Google is ever asked, wherever a link leads.
                Some("docs.google.com" | "forms.gle") if next.scheme_str() == Some("https") => Step::Go(next.to_string()),
                None if next.path().starts_with('/') => {
                    let host = at.parse::<Uri>().ok().and_then(|u| u.host().map(String::from)).unwrap_or_default();
                    Step::Go(format!("https://{host}{next}"))
                }
                _ => trouble(NO_ANSWER),
            }
        }
        401 | 403 => trouble(NOT_OPEN),
        404 | 410 => trouble(GONE),
        200 => match form(&got.text) {
            Some((to, Some(fill))) => Step::Done(FormCheck { to, fill: Some(fill), trouble: None }),
            Some((to, None)) => Step::Done(FormCheck { to, fill: None, trouble: Some(NO_QUESTION.into()) }),
            None => trouble(NO_ANSWER),
        },
        _ => trouble(NO_ANSWER),
    }
}

const SHORT: u64 = 0;
const PARAGRAPH: u64 = 1;

/// The form's public link, and the numbers of the questions we know what to do with.
fn form(html: &str) -> Option<(String, Option<FormFill>)> {
    let (_, data) = html.split_once("FB_PUBLIC_LOAD_DATA_ = ")?;
    let all: Value = serde_json::Deserializer::from_str(data).into_iter().next()?.ok()?;
    let id = all.get(14)?.as_str().filter(|id| id.starts_with("e/"))?;
    let questions: Vec<(String, u64, String)> = all
        .get(1)?
        .get(1)?
        .as_array()?
        .iter()
        .filter_map(|q| {
            let number = q.get(4)?.get(0)?.get(0)?.as_u64()?;
            Some((q.get(1)?.as_str().unwrap_or_default().to_lowercase(), q.get(3)?.as_u64()?, number.to_string()))
        })
        .collect();
    let named = |word: &str, kinds: &[u64]| {
        questions.iter().find(|(title, kind, _)| kinds.contains(kind) && title.contains(word)).map(|(.., number)| number.clone())
    };
    let mut paragraphs = questions.iter().filter(|(_, kind, _)| *kind == PARAGRAPH);
    // Whatever it is called, the only place for something long is where the result goes.
    let only = paragraphs.next().filter(|_| paragraphs.next().is_none()).map(|(.., number)| number.clone());
    let fill = named("result", &[PARAGRAPH, SHORT]).or(only).map(|result| {
        let short = |word| named(word, &[SHORT]).filter(|n| *n != result);
        FormFill { room: short("room"), round: short("round"), result }
    });
    Some((format!("https://docs.google.com/forms/d/{id}/viewform"), fill))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Laid out like a real form's page, as read on 2026-12-30.
    fn html(questions: &str) -> String {
        format!(
            r#"<html><script nonce="x">var FB_PUBLIC_LOAD_DATA_ = [null,["About; </b>",{questions},["Thanks",1]],"/forms","Results",null,null,null,"",null,0,0,null,"",1,"e/1FAIpQL_x-1",0,"[]",0,0,1];</script></html>"#
        )
    }
    const FULL: &str = r#"[[1,"Welcome",null,6,null],[2,"Room",null,0,[[11,null,1]]],[3,"Round number",null,0,[[12,null,1]]],[4,"Paste the RESULT here",null,1,[[13,null,1]]],[5,"Anything else?",null,1,[[14,null,0]]]]"#;
    const TO: &str = "https://docs.google.com/forms/d/e/1FAIpQL_x-1/viewform";

    fn said(status: u16, location: Option<&str>, text: &str) -> Page {
        Page { status, location: location.map(String::from), text: text.into() }
    }
    fn done(got: Page) -> FormCheck {
        match read("https://docs.google.com/forms/d/1/viewform", &got) {
            Step::Done(found) => found,
            Step::Go(next) => panic!("went on to {next}"),
        }
    }

    #[test]
    fn finds_where_each_answer_goes() {
        let fill = FormFill { result: "13".into(), room: Some("11".into()), round: Some("12".into()) };
        assert_eq!(done(said(200, None, &html(FULL))), FormCheck { to: TO.into(), fill: Some(fill), trouble: None });
        // One place for something long, whatever it is called.
        let found = done(said(200, None, &html(r#"[[4,"Paste here",null,1,[[13,null,1]]]]"#)));
        assert_eq!(found.fill, Some(FormFill { result: "13".into(), room: None, round: None }));
        // Two, and nothing to say which.
        let two = html(r#"[[4,"One",null,1,[[13,null,1]]],[5,"Two",null,1,[[14,null,1]]]]"#);
        assert_eq!(done(said(200, None, &two)).trouble.as_deref(), Some(NO_QUESTION));
        for empty in ["[]", "null"] {
            assert!(done(said(200, None, &html(empty))).trouble.is_some(), "{empty}");
        }
    }

    #[test]
    fn says_what_scorekeepers_would_run_into() {
        let sign_in = said(302, Some("https://accounts.google.com/v3/signin?continue=x"), "");
        assert_eq!(done(sign_in).trouble.as_deref(), Some(SIGN_IN));
        assert_eq!(done(said(302, Some("https://docs.google.com/forms/d/e/1/closedform"), "")).trouble.as_deref(), Some(CLOSED));
        assert_eq!(done(said(403, None, "")).trouble.as_deref(), Some(NOT_OPEN));
        assert_eq!(done(said(404, None, "")).trouble.as_deref(), Some(GONE));
        for odd in ["", "FB_PUBLIC_LOAD_DATA_ = ", "FB_PUBLIC_LOAD_DATA_ = [1,2];", "FB_PUBLIC_LOAD_DATA_ = {"] {
            assert_eq!(done(said(200, None, odd)).trouble.as_deref(), Some(NO_ANSWER), "{odd}");
        }
    }

    #[test]
    fn only_ever_asks_google() {
        for elsewhere in ["https://example.com/forms/d/1", "http://docs.google.com/forms/d/1", "http://127.0.0.1/", "file:///etc"] {
            assert_eq!(done(said(302, Some(elsewhere), "")).trouble.as_deref(), Some(NO_ANSWER), "{elsewhere}");
        }
        for (location, next) in [
            ("https://docs.google.com/forms/d/e/9/viewform", "https://docs.google.com/forms/d/e/9/viewform"),
            ("/forms/d/e/9/viewform", "https://docs.google.com/forms/d/e/9/viewform"),
        ] {
            let Step::Go(to) = read("https://docs.google.com/x", &said(302, Some(location), "")) else { panic!() };
            assert_eq!(to, next);
        }
        for other in ["https://forms.office.com/r/x", "https://docs.google.com.example.com/forms/d/1/edit", "nonsense"] {
            assert_eq!(start(other), None, "{other}");
        }
    }

    #[test]
    fn takes_any_of_a_forms_links() {
        for link in ["https://docs.google.com/forms/d/1a_-2/edit#responses", "https://docs.google.com/forms/u/0/d/1a_-2/edit?pli=1"] {
            assert_eq!(start(link).as_deref(), Some("https://docs.google.com/forms/d/1a_-2/viewform"));
        }
        let filled = "https://docs.google.com/forms/d/e/1a_-2/viewform?usp=pp_url&entry.1=x";
        assert_eq!(start(filled).as_deref(), Some("https://docs.google.com/forms/d/e/1a_-2/viewform"));
        assert!(start("https://forms.gle/abc").is_some());
    }

    #[test]
    fn never_hands_back_an_editing_link() {
        let first = start("https://docs.google.com/forms/d/1a_-2/edit").unwrap();
        for page in [said(200, None, ""), said(302, Some("https://accounts.google.com/signin"), ""), said(500, None, "")] {
            assert_eq!(settle(done(page), first.clone()).to, "https://docs.google.com/forms/d/1a_-2/viewform");
        }
        assert_eq!(settle(done(said(200, None, &html(FULL))), first).to, TO);
    }

    #[test]
    fn only_numbers_go_in_a_link() {
        let fill = |result: &str| FormFill { result: result.into(), room: None, round: Some("7".into()) };
        assert!(is_usable(&fill("2057691868")));
        for bad in ["", "1&x=2", "123456789012345678901"] {
            assert!(!is_usable(&fill(bad)), "{bad}");
        }
    }

    /// Asks Google for a public form, so it only runs when asked to: `QBS_FORM=<link> cargo test -- --ignored`.
    #[tokio::test]
    #[ignore = "needs the internet"]
    async fn reads_a_real_form() {
        println!("{:#?}", check(&std::env::var("QBS_FORM").unwrap()).await);
    }
}
