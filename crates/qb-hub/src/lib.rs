//! The hub: one tournament, the rooms scoring it, and an API for whoever is directing.
//!
//! [`core`] is a single thread that owns the tournament. Everything else sends it messages, so there are no
//! locks and no two changes can happen at once.

pub mod api;
pub mod asks;
mod awake;
pub mod core;
pub mod directing;
pub mod elsewhere;
pub mod form;
pub mod host;
pub mod import;
pub mod lan;
mod links;
pub mod live;
mod messages;
pub mod rooms;
pub mod session;
pub mod staff;
pub mod templates;
pub mod web;

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

pub fn random<const N: usize>() -> [u8; N] {
    let mut b = [0; N];
    getrandom::fill(&mut b).expect("the operating system provides random numbers");
    b
}
