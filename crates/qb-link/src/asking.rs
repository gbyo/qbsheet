//! Letting in a device that typed a room's code. Must match packages/link-client/src/join.ts.
//!
//! The code is no secret, and whoever carries these messages can read and change them. So both sides make
//! fresh keys, and both show a number made from everything that was said. If the numbers are the same,
//! nobody is in the middle. The device commits to its key before it sees Director's, and shows it after, so
//! somebody in the middle gets one guess in a million and cannot search for keys that give the same number.
//!
//! ```text
//! device     ask   what its key will hash to
//! Director   key   its key
//! device     show  its key, and its name sealed
//!            ...   the director compares the numbers and presses Allow
//! Director   card  what the room's QR code holds, sealed
//! device     me    who it is, sealed, so that it is not asked about twice
//! Director   done
//! ```

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ring::agreement::{agree_ephemeral, EphemeralPrivateKey, UnparsedPublicKey, ECDH_P256};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::join::Card;
use crate::seal::{Purpose, Seal};

/// As for [`crate::proto::VERSION`] and [`crate::proto::OLDEST`], for this exchange alone.
pub const VERSION: u32 = 1;
pub const OLDEST: u32 = 1;

/// Letters and digits that are not easily taken for one another. Must match `CODE` in
/// apps/mailbox/src/messages.ts.
const LETTERS: &[u8; 24] = b"2346789BCDFGHJKMPQRTVWXY";

/// A code for a room, such as `K7M4PX`. There are 191 million.
pub fn new_code() -> String {
    let mut code = String::new();
    while code.len() < 6 {
        let mut b = [0; 1];
        getrandom::fill(&mut b).expect("the operating system provides random numbers");
        // Above this, some letters would come up more often than others.
        if b[0] < 240 {
            code.push(LETTERS[usize::from(b[0] % 24)].into());
        }
    }
    code
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "kebab-case")]
pub enum FromAsker {
    /// `oldest` is the oldest version of this exchange the device can follow.
    Ask {
        v: u32,
        #[serde(default)]
        oldest: Option<u32>,
        commit: String,
    },
    Show { key: String, nonce: String, name: String },
    Me { me: String },
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "kebab-case")]
pub enum ToAsker {
    Key { key: String, nonce: String },
    Card { card: String },
    No { why: NotIn },
    Done,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum NotIn {
    /// The director said no.
    Declined,
    /// Nobody answered in time.
    Late,
    Busy,
    /// The code is not one of this tournament's any more.
    Gone,
    Version,
}

/// Which device it is, for a tournament it may have been in before.
#[derive(Debug, Serialize, Deserialize)]
pub struct Me {
    pub device: String,
    pub key: Option<String>,
}

enum Step {
    New,
    /// Its commitment, and our key and nonce.
    Committed(Box<(Vec<u8>, EphemeralPrivateKey, Vec<u8>, [u8; 16])>),
    Shown(Box<Shown>),
    Allowed(Seal),
    Over,
}
struct Shown {
    seal: Seal,
    name: String,
    number: String,
}

/// One device's request.
pub struct Asking {
    code: String,
    step: Step,
}

/// What to do after hearing something.
pub enum Next {
    Say(ToAsker),
    /// There is a number to compare now.
    Ask,
    LetIn(Me),
    /// It is not following the steps.
    HangUp,
}

impl Asking {
    pub fn new(code: String) -> Asking {
        Asking { code, step: Step::New }
    }

    /// The device's name and the number it shows, once there is something to ask the director.
    pub fn waiting(&self) -> Option<(&str, &str)> {
        match &self.step {
            Step::Shown(s) => Some((&s.name, &s.number)),
            _ => None,
        }
    }

    pub fn hear(&mut self, text: &str) -> Next {
        let said = serde_json::from_str(text);
        match (std::mem::replace(&mut self.step, Step::Over), said) {
            (Step::New, Ok(FromAsker::Ask { v, oldest, .. })) if v < OLDEST || oldest.unwrap_or(v) > VERSION => {
                Next::Say(ToAsker::No { why: NotIn::Version })
            }
            (Step::New, Ok(FromAsker::Ask { commit, .. })) => self.answer(&commit).unwrap_or(Next::HangUp),
            (Step::Committed(c), Ok(FromAsker::Show { key, nonce, name })) => {
                let (commit, mine, public, my_nonce) = *c;
                match self.meet(&commit, mine, &public, &my_nonce, [&key, &nonce, &name]) {
                    Some(shown) => {
                        self.step = Step::Shown(Box::new(shown));
                        Next::Ask
                    }
                    None => Next::HangUp,
                }
            }
            (Step::Allowed(seal), Ok(FromAsker::Me { me })) => {
                let me = seal.open(Purpose::Me, &me).and_then(|t| serde_json::from_str(&t).ok());
                me.map_or(Next::HangUp, Next::LetIn)
            }
            _ => Next::HangUp,
        }
    }

    /// The director pressed Allow. `None` if there was nothing to allow.
    pub fn allow(&mut self, card: &Card) -> Option<ToAsker> {
        let Step::Shown(s) = std::mem::replace(&mut self.step, Step::Over) else { return None };
        let card = s.seal.close(Purpose::Card, &card.encode());
        self.step = Step::Allowed(s.seal);
        Some(ToAsker::Card { card })
    }

    fn answer(&mut self, commit: &str) -> Option<Next> {
        let commit = URL_SAFE_NO_PAD.decode(commit).ok().filter(|c| c.len() == 32)?;
        let mine = EphemeralPrivateKey::generate(&ECDH_P256, &ring::rand::SystemRandom::new()).ok()?;
        let public = mine.compute_public_key().ok()?.as_ref().to_vec();
        let mut nonce = [0; 16];
        getrandom::fill(&mut nonce).ok()?;
        let key = ToAsker::Key { key: URL_SAFE_NO_PAD.encode(&public), nonce: URL_SAFE_NO_PAD.encode(nonce) };
        self.step = Step::Committed(Box::new((commit, mine, public, nonce)));
        Some(Next::Say(key))
    }

    fn meet(&self, commit: &[u8], mine: EphemeralPrivateKey, public: &[u8], my_nonce: &[u8], [key, nonce, name]: [&str; 3]) -> Option<Shown> {
        let key = URL_SAFE_NO_PAD.decode(key).ok().filter(|k| k.len() == 65)?;
        let nonce = URL_SAFE_NO_PAD.decode(nonce).ok().filter(|n| n.len() == 16)?;
        if digest(&[b"qbsheet join commit v1/", &key, &nonce]) != commit {
            return None;
        }
        let said = digest(&[b"qbsheet join v1/", self.code.as_bytes(), &key, public, &nonce, my_nonce]);
        let shared = agree_ephemeral(mine, &UnparsedPublicKey::new(&ECDH_P256, &key), <[u8]>::to_vec).ok()?;
        let seal = Seal::agreed(&shared, &said);
        let name = seal.open(Purpose::Name, name)?;
        Some(Shown { seal, name, number: number(&said) })
    }
}

fn digest(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    parts.iter().for_each(|p| h.update(p));
    h.finalize().into()
}

/// Six digits from everything that was said.
fn number(said: &[u8; 32]) -> String {
    let d = digest(&[b"qbsheet join number v1/", said]);
    // As many bytes as JavaScript can count exactly.
    let n = d[..6].iter().fold(0u64, |n, b| n << 8 | u64::from(*b)) % 1_000_000;
    format!("{:03} {:03}", n / 1000, n % 1000)
}

/// The other side, as join.ts does it, for tests.
#[doc(hidden)]
pub struct Device {
    key: EphemeralPrivateKey,
    public: Vec<u8>,
    nonce: [u8; 16],
}
#[doc(hidden)]
#[allow(clippy::new_without_default, clippy::missing_panics_doc)]
impl Device {
    pub fn new() -> Device {
        let key = EphemeralPrivateKey::generate(&ECDH_P256, &ring::rand::SystemRandom::new()).unwrap();
        let public = key.compute_public_key().unwrap().as_ref().to_vec();
        Device { key, public, nonce: [7; 16] }
    }
    pub fn ask(&self) -> String {
        let commit = URL_SAFE_NO_PAD.encode(digest(&[b"qbsheet join commit v1/", &self.public, &self.nonce]));
        serde_json::to_string(&FromAsker::Ask { v: VERSION, oldest: Some(OLDEST), commit }).unwrap()
    }
    pub fn show(self, code: &str, key: ToAsker) -> (String, Seal, String) {
        self.show_as(code, key, "iPad (Safari)")
    }
    pub fn show_as(self, code: &str, key: ToAsker, name: &str) -> (String, Seal, String) {
        let ToAsker::Key { key, nonce } = key else { panic!("expected a key") };
        let (key, nonce) = (URL_SAFE_NO_PAD.decode(key).unwrap(), URL_SAFE_NO_PAD.decode(nonce).unwrap());
        let said = digest(&[b"qbsheet join v1/", code.as_bytes(), &self.public, &key, &self.nonce, &nonce]);
        let shared = agree_ephemeral(self.key, &UnparsedPublicKey::new(&ECDH_P256, &key), <[u8]>::to_vec).unwrap();
        let seal = Seal::agreed(&shared, &said);
        let show = FromAsker::Show {
            key: URL_SAFE_NO_PAD.encode(&self.public),
            nonce: URL_SAFE_NO_PAD.encode(self.nonce),
            name: seal.close(Purpose::Name, name),
        };
        (serde_json::to_string(&show).unwrap(), seal, number(&said))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(next: Next) -> ToAsker {
        let Next::Say(m) = next else { panic!("expected a key") };
        m
    }
    fn card() -> Card {
        Card {
            identity: [1; 32],
            certificate: [2; 32],
            rtc_port: 1,
            wt_port: 2,
            name: [3; 16],
            room: 4,
            secret: [5; 16],
            mailbox: [6; 16],
            host: String::new(),
            addresses: vec![],
        }
    }

    #[test]
    fn both_sides_show_the_same_number_and_the_card_waits_for_the_director() {
        let (mut asking, device) = (Asking::new("K7M4PX".into()), Device::new());
        let key = key(asking.hear(&device.ask()));
        assert!(asking.waiting().is_none());
        let (show, seal, number) = device.show("K7M4PX", key);
        assert!(matches!(asking.hear(&show), Next::Ask));
        assert_eq!(asking.waiting(), Some(("iPad (Safari)", number.as_str())));
        let Some(ToAsker::Card { card: sealed }) = asking.allow(&card()) else { panic!() };
        assert_eq!(seal.open(Purpose::Card, &sealed), Some(card().encode()));
        let me = seal.close(Purpose::Me, r#"{"device":"device-1","key":null}"#);
        let Next::LetIn(me) = asking.hear(&serde_json::to_string(&FromAsker::Me { me }).unwrap()) else { panic!() };
        assert_eq!((me.device.as_str(), me.key), ("device-1", None));
    }

    #[test]
    fn a_key_that_was_not_committed_to_is_refused() {
        let (mut asking, device, other) = (Asking::new("K7M4PX".into()), Device::new(), Device::new());
        let key = key(asking.hear(&device.ask()));
        let (show, ..) = other.show("K7M4PX", key);
        assert!(matches!(asking.hear(&show), Next::HangUp));
        assert!(asking.allow(&card()).is_none(), "there is no number to compare");
    }

    #[test]
    fn a_different_code_gives_a_different_key() {
        let (mut asking, device) = (Asking::new("K7M4PX".into()), Device::new());
        let key = key(asking.hear(&device.ask()));
        let (show, ..) = device.show("K7M4PY", key);
        assert!(matches!(asking.hear(&show), Next::HangUp));
    }

    #[test]
    fn codes_and_numbers_are_easy_to_read_out() {
        let codes: std::collections::HashSet<String> = (0..500).map(|_| new_code()).collect();
        assert!(codes.len() > 495);
        assert!(codes.iter().all(|c| c.len() == 6 && c.bytes().all(|b| LETTERS.contains(&b))));
        // Must match packages/link-client/tests/join.test.ts.
        assert_eq!(number(&[9; 32]), "482 890");
    }
}
