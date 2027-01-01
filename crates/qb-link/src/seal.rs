//! Messages the mailbox carries but cannot read. Must match packages/link-client/src/mailbox.ts.
//!
//! Everything comes from the secret on a room's card, so scanning the card is all a device needs.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::Aes256Gcm;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use sha2::{Digest, Sha256};

use crate::join::hex;

/// What a sealed text is for. A text sealed for one purpose does not open as another, so the mailbox
/// cannot send a room its own words back, or pass old state off as a message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Purpose {
    ToDirector,
    ToRoom,
    /// The room state Director leaves.
    State,
    /// The entries a room leaves.
    Parcel,
    /// For a device that typed a code. See [`crate::asking`].
    Name,
    Card,
    Me,
}
impl Purpose {
    fn name(self) -> &'static str {
        match self {
            Purpose::ToDirector => "to-director",
            Purpose::ToRoom => "to-room",
            Purpose::State => "state",
            Purpose::Parcel => "parcel",
            Purpose::Name => "name",
            Purpose::Card => "card",
            Purpose::Me => "me",
        }
    }
}

fn half(text: &[&[u8]]) -> [u8; 16] {
    let mut h = Sha256::new();
    text.iter().for_each(|t| h.update(t));
    h.finalize()[..16].try_into().expect("a digest is longer than 16 bytes")
}

/// The mailbox a Director with this token owns. Must match `mailboxId` in apps/mailbox/src/index.ts.
pub fn mailbox_id(token: &str) -> [u8; 16] {
    half(&[b"qbsheet mailbox v1/", token.as_bytes()])
}

/// One room card's place in the mailbox.
#[derive(Clone)]
pub struct Seal {
    /// What the mailbox calls this place.
    pub slot: String,
    key: Aes256Gcm,
}

impl Seal {
    pub fn new(secret: &[u8; 16]) -> Seal {
        let mut key = [0; 32];
        hkdf::Hkdf::<Sha256>::new(None, secret).expand(b"qbsheet mailbox key v1", &mut key).expect("32 bytes is a valid length");
        Seal { slot: hex(&half(&[b"qbsheet mailbox slot v1/", secret])), key: Aes256Gcm::new(&key.into()) }
    }

    /// For two sides that have just agreed on a key. It has no place in the mailbox.
    pub fn agreed(shared: &[u8], said: &[u8]) -> Seal {
        let mut key = [0; 32];
        hkdf::Hkdf::<Sha256>::new(Some(said), shared).expand(b"qbsheet join key v1", &mut key).expect("32 bytes is a valid length");
        Seal { slot: String::new(), key: Aes256Gcm::new(&key.into()) }
    }

    pub fn close(&self, purpose: Purpose, text: &str) -> String {
        let mut nonce = [0; 12];
        getrandom::fill(&mut nonce).expect("the operating system provides random numbers");
        self.close_with(purpose, text, nonce)
    }

    fn close_with(&self, purpose: Purpose, text: &str, nonce: [u8; 12]) -> String {
        let payload = Payload { msg: text.as_bytes(), aad: purpose.name().as_bytes() };
        let mut out = nonce.to_vec();
        out.extend(self.key.encrypt(&nonce.into(), payload).expect("the text is far below the size limit"));
        URL_SAFE_NO_PAD.encode(out)
    }

    /// `None` if it was not sealed with this card's secret for this purpose.
    pub fn open(&self, purpose: Purpose, sealed: &str) -> Option<String> {
        let b = URL_SAFE_NO_PAD.decode(sealed).ok()?;
        let (nonce, msg) = b.split_at_checked(12)?;
        let payload = Payload { msg, aad: purpose.name().as_bytes() };
        String::from_utf8(self.key.decrypt(nonce.try_into().ok()?, payload).ok()?).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_only_with_the_same_card_and_purpose() {
        let seal = Seal::new(&[5; 16]);
        let text = "Lakeside É 😀";
        let sealed = seal.close(Purpose::ToRoom, text);
        assert_ne!(sealed, seal.close(Purpose::ToRoom, text));
        assert_eq!(seal.open(Purpose::ToRoom, &sealed).as_deref(), Some(text));
        assert_eq!(seal.open(Purpose::ToDirector, &sealed), None);
        assert_eq!(Seal::new(&[6; 16]).open(Purpose::ToRoom, &sealed), None);
        assert_eq!(seal.open(Purpose::ToRoom, "short"), None);
    }

    /// The same values are in packages/link-client/tests/mailbox.test.ts and apps/mailbox/test.
    #[test]
    fn matches_the_other_side() {
        assert_eq!(hex(&mailbox_id(&"ab".repeat(32))), "0865aab8d604f2ee89490f0967582c8f");
        let seal = Seal::new(&[5; 16]);
        assert_eq!(seal.slot, "9b0cc8079f969dbdab7efd9f895644fa");
        assert_eq!(seal.close_with(Purpose::State, "Round 6 é", [7; 12]), "BwcHBwcHBwcHBwcH9Bg1Qgzr-ko7WllxE-vHahjkA4OuQZD2sSI");
    }
}
