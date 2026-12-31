//! Keeps `packages/hub-types` the same as the Rust types. To update it:
//! `UPDATE_TYPES=1 cargo test -p qb-hub --features types --test types`
#![cfg(feature = "types")]

use qb_engine::{formats::Tier, plan::*, view::*, *};
use qb_hub::{api::*, core::*, form::FormCheck, import::*, live::{LiveChange, LiveNote, LiveStatus, LiveView}, rooms::*};
use qb_engine::late::{LatePlace, LateSpot};
use qb_hub::elsewhere::{FoundPlace, PlaceKind, SecondPlace};
use qb_hub::directing::Director;
use qb_hub::staff::{DeskPage, SignIn, StaffChange, StaffDevice};
use qb_hub::host::{HeirView, HostView};
use qb_hub::templates::Template;
use qb_link::staff::*;
use qb_engine::desk::*;
use qb_engine::day::{NewDay, NewGame, NewGroup, NewStage};
use qb_engine::swaps::Style;
use qb_engine::sheet::{Scoresheet, SheetPlayer, SheetTeam, SheetView};
use qb_link::proto::*;
use qb_link::room_link::RoomCopy;
use qb_link::routes::mailbox::MailboxStatus;
use ts_rs::TS;

macro_rules! all {
    ($($t:ty),* $(,)?) => {{ let config = ts_rs::Config::default(); vec![$(<$t as TS>::decl(&config)),*] }};
}

#[test]
fn typescript_types_are_up_to_date() {
    let decls = all![
        Part, RoomPart, RoomCalling, TieStep, Times, Reading, StandIn, LatePlace, LateSpot, PlayerGames, PacketAsk, RoomCall, ReportSection, Template,
        Person, Can, Presence, Thing, Kind, Condition, School, Fees, Task, When, DeskChange, Job, DeskView, DeskPage, SignIn, Director, StaffDevice, StaffChange, StaffJobs, StaffAct, StaffState, StaffPerson, StaffDuty, StaffRoom, StaffSchool, StaffTeam, StaffRound, StaffCall, StaffBuzzers, StaffGame, StaffAsk, DutyRound, DutyRoom, Clash, SchoolLine, BillLine, ArrivalTeam, Missing, MissingKind, BeforeRound,
        NewDay, NewStage, NewGroup, NewGame, PlaceSwap, Scoresheet, SheetTeam, SheetPlayer, SheetView, OfferStage, Rules, RoomRules, Team, Room, Outcome, HoldReason, Command, Refusal, Style, Shape, Offer, SetupView, SetupTeam, ScheduleRound, ScheduleGame,
        RunView, OpenProtest, Protest, RunMessage, DayState, DayItem, RoundView, GameState, RunGame, Ask, Choice, NextStep, TiedTeam, BracketGroup, BracketSeat,
        Elsewhere, Joining, RoomsView, OwnMailbox, Way, Connect, RoomCard, RoomCopyLink, RoomDevice, RoomCopy,
        Screen, Watch, UndoView, Home, Saved, Head, WireEntry, Op, RoomProtest, FromScorer, Refused, FromDirector, RoomMessage, RoomState, RoomGameState,
        RoomGame, RoomTeam, Left, MailboxStatus, LiveStatus, LiveNote, LiveChange, LiveView, PlaceKind, FoundPlace, SecondPlace, HostView, HeirView,
        SendTo, SendForm, FormFill, FormCheck, SendWay, ImportFile, ImportChoice, ImportedAs, Imported,
        Player, Tag, Details, NewTeam, Tier, ReportView, TeamLine, ReportStage, ReportGroup, StandingRow,
        TeamReport, PlayerReport, GameReport, SideReport, PlayerGame, RoundReport, PacketReport, QuestionReport, BestList, BestRow,
        DivisionName, WantedDivision, SetupDivision, RoundPart, Decision, DivisionReport, Awards, AwardReport, TeamAward, TeamWinner, PlayerAward, PlayerWinner,
    ];
    let mut text = String::from("// Generated from the Rust types. See crates/qb-hub/tests/types.rs.\n");
    text += "type JsonValue = unknown;\n";
    for d in decls {
        text += &format!("export {}\n", d.replace("bigint", "number"));
    }
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../packages/hub-types/src/index.ts");
    if std::env::var_os("UPDATE_TYPES").is_some() {
        std::fs::write(path, &text).unwrap();
    }
    assert_eq!(std::fs::read_to_string(path).unwrap_or_default(), text, "run the command at the top of this file");
}
