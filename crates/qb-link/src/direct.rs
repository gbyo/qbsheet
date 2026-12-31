//! What a device that somebody directs from has of its own. See docs/director-v2/SPEC.md, section 6.18.
//!
//! It runs the pages of Director's own window, so these messages carry the window's requests and what it shows
//! without knowing anything about them. That is what lets a Scorer that updates itself work with a Director
//! that does not.

use std::io::Write;

use base64::{engine::general_purpose::STANDARD, Engine};
use flate2::{write::ZlibEncoder, Compression};

/// Each of these devices has a place of its own on the link, beside the rooms and the staff code. The first is
/// this. The engine numbers rooms from 1 and never comes near it.
pub const DIRECTING: u32 = 1 << 31;

/// Made small, because a whole screen is sent each time something on it changes. The other half is `unsqueeze` in
/// packages/link-client/src/directing.ts.
pub fn squeeze(text: &str) -> String {
    let mut z = ZlibEncoder::new(vec![], Compression::default());
    let _ = z.write_all(text.as_bytes());
    STANDARD.encode(z.finish().unwrap_or_default())
}
