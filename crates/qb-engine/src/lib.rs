//! The rules of a quiz bowl tournament.
//!
//! Three functions are the whole idea. [`decide`] turns a command into events or a refusal, [`apply`]
//! folds one event into the tournament, and the functions in [`view`] turn a tournament into exactly
//! what one screen needs. Nothing here reads a clock, a disk or a network, so the same events always
//! produce the same tournament.

mod apply;
mod command;
pub mod boxes;
pub mod day;
mod decide;
pub mod desk;
mod fix;
pub mod formats;
pub mod history;
mod model;
pub mod late;
pub mod names;
mod packets;
pub mod plan;
pub mod schedule;
mod seen;
pub mod sheet;
pub mod standings;
pub mod swaps;
pub mod view;

pub use apply::apply;
pub use command::{Command, Event, NewTeam, Refusal, WantedDivision};
pub use decide::decide;
pub use desk::Job;
pub use history::{History, Recorded};
pub use model::*;
