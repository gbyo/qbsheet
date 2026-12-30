//! Hosting-neutral QBLive v1 rules: validation, bounds and replay.
//!
//! Director's local mode builds on these so that it answers the way every other
//! QBLive backend does. See `docs/QBLIVE_SERVER_CONTRACT.md`.

pub mod protocol;
pub mod replay;

pub use protocol::{
    is_publication_id, is_valid_timestamp, sections_of, validate_section, validate_snapshot,
    CapabilityProfile, ValidationError, FULL_CAPABILITIES_JSON, LOCAL_CAPABILITIES_JSON,
    MAX_ANNOUNCEMENTS, MAX_BODY_BYTES, MAX_EVENTS_PER_PAGE, MAX_LIVE_GAMES, MAX_PLAYERS_PER_TEAM,
    MAX_RESULTS, MAX_ROOMS, MAX_SCHEDULE_ENTRIES, MAX_STRING_LENGTH, MAX_TABLES, MAX_TABLE_COLUMNS,
    MAX_TABLE_ROWS, MAX_TEAMS, MAX_TIMELINE_EVENTS, PROTOCOL_VERSION, REPLAY_WINDOW_FULL,
    REPLAY_WINDOW_LOCAL, SECTION_NAMES,
};
pub use replay::{clamp_limit, parse_after, resync_required};
