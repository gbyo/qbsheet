//! QBLink.
//!
//! The rule everything here serves: **an entry leaves a device's outbox only when Director says it is on
//! disk.** Routes carry text and may fail in any order; [`sync`] decides what is new, what is a repeat and
//! what disagrees, and does not know which route an entry used.

pub mod address;
pub mod asking;
pub mod direct;
pub mod join;
pub mod proto;
pub mod result;
pub mod room_link;
pub mod routes;
pub mod seal;
pub mod staff;
pub mod sync;
