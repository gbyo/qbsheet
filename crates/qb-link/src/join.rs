//! The room card: everything a browser needs to connect, in one link.
//!
//! It goes after the `#`, which browsers never send to a web server.

use std::net::Ipv4Addr;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};

const VERSION: u8 = 2;
/// Everything before the mailbox's own address.
const FIXED: usize = 122;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Card {
    /// SHA-256 of Director's WebRTC certificate. This is Director's identity and never changes.
    pub identity: [u8; 32],
    /// SHA-256 of the WebTransport certificate, which must be renewed every two weeks.
    pub certificate: [u8; 32],
    pub rtc_port: u16,
    pub wt_port: u16,
    /// The label of a `.local` name, as the 16 bytes of a UUID.
    pub name: [u8; 16],
    pub room: u32,
    pub secret: [u8; 16],
    /// Where to find Director over the internet. It is here even when the mailbox is off, so turning it on
    /// in the middle of an outage needs no new cards.
    pub mailbox: [u8; 16],
    /// The director's own copy of the mailbox, such as `mail.example.com`, to try before the one QBSheet
    /// hosts. Usually empty.
    pub host: String,
    pub addresses: Vec<Ipv4Addr>,
}

impl Card {
    pub fn encode(&self) -> String {
        let mut b = vec![VERSION];
        b.extend(self.identity);
        b.extend(self.certificate);
        b.extend(self.rtc_port.to_be_bytes());
        b.extend(self.wt_port.to_be_bytes());
        b.extend(self.name);
        b.extend(self.room.to_be_bytes());
        b.extend(self.secret);
        b.extend(self.mailbox);
        b.push(self.host.len() as u8);
        b.extend(self.host.as_bytes());
        for ip in self.addresses.iter().take(4) {
            b.extend(ip.octets());
        }
        URL_SAFE_NO_PAD.encode(b)
    }

    pub fn decode(text: &str) -> Option<Card> {
        let b = URL_SAFE_NO_PAD.decode(text).ok()?;
        if b.first() != Some(&VERSION) || b.len() < FIXED {
            return None;
        }
        let (host, addresses) = b[FIXED..].split_at_checked(b[FIXED - 1] as usize)?;
        if addresses.len() % 4 != 0 {
            return None;
        }
        Some(Card {
            identity: b[1..33].try_into().ok()?,
            certificate: b[33..65].try_into().ok()?,
            rtc_port: u16::from_be_bytes(b[65..67].try_into().ok()?),
            wt_port: u16::from_be_bytes(b[67..69].try_into().ok()?),
            name: b[69..85].try_into().ok()?,
            room: u32::from_be_bytes(b[85..89].try_into().ok()?),
            secret: b[89..105].try_into().ok()?,
            mailbox: b[105..121].try_into().ok()?,
            host: String::from_utf8(host.to_vec()).ok()?,
            addresses: addresses.chunks(4).map(|c| Ipv4Addr::new(c[0], c[1], c[2], c[3])).collect(),
        })
    }
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Sixteen bytes written the way browsers expect a generated `.local` name.
pub fn uuid(b: &[u8; 16]) -> String {
    let h = hex(b);
    format!("{}-{}-{}-{}-{}", &h[..8], &h[8..12], &h[12..16], &h[16..20], &h[20..])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_card_reads_back_and_fits_a_small_code() {
        let mut card = Card {
            identity: [7; 32],
            certificate: [9; 32],
            rtc_port: 4781,
            wt_port: 4782,
            name: [3; 16],
            room: 12,
            secret: [5; 16],
            mailbox: [6; 16],
            host: String::new(),
            addresses: vec![Ipv4Addr::new(192, 168, 7, 137), Ipv4Addr::new(10, 0, 0, 4)],
        };
        let text = card.encode();
        assert!(text.len() < 175, "{}", text.len());
        assert_eq!(Card::decode(&text), Some(card.clone()));
        card.host = "qbsheet-mailbox.greenwood.workers.dev".into();
        assert_eq!(Card::decode(&card.encode()), Some(card));
        assert_eq!(Card::decode("nonsense"), None);
    }
}
