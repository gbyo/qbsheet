/**
 * Goes up by one when this service changes in a way that a director's own copy should pick up. Director compares
 * it with `LIVE_RELEASE` in crates/qb-hub/src/live.rs, and says when a copy is older.
 */
export const RELEASE = 3;
