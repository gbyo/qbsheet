// Generated from the Rust types. See crates/qb-hub/tests/types.rs.
type JsonValue = unknown;
export type OfferStage = { rounds: number, groups: Array<number>, };
export type Rules = { tossups: number, tossup: number, power: number | null, 
/**
 * A negative number.
 */
neg: number | null, bonuses: boolean, bouncebacks: boolean, 
/**
 * Players a team may have in at once.
 */
players: number, timed: boolean, };
export type RoomRules = { tossups: number, tossup: number, power: number | null, neg: number | null, bonuses: boolean, bouncebacks: boolean, players: number, timed: boolean, };
export type Team = { id: number, name: string, 
/**
 * "Greenwood" for both Greenwood A and Greenwood B.
 */
school: string, players: Array<string>, 
/**
 * Left the tournament. Games already played still count.
 */
dropped: boolean, };
export type Room = { id: number, name: string, };
export type Outcome = "played" | "first-forfeits" | "second-forfeits";
export type HoldReason = "conflict" | "tied" | "late-change" | "protest" | "unknown" | "altered" | "other-app";
export type Command = { "do": "rename", name: string, } | { "do": "add-teams", text: string, } | { "do": "set-team", team: number, name: string, players: Array<string>, } | { "do": "order-teams", order: Array<number>, } | { "do": "remove-team", team: number, } | { "do": "set-room-count", count: number, } | { "do": "rename-room", room: number, name: string, } | { "do": "set-rounds", count: number, } | { "do": "set-rules", rules: Rules, force: boolean, } | { "do": "choose-plan", shape: Shape, } | { "do": "set-break", after_round: number, name: string | null, } | { "do": "start-round", round: number, } | { "do": "enter-result", game: number, points: [number, number], outcome: Outcome, force: boolean, } | { "do": "clear-result", game: number, force: boolean, } | { "do": "record-final", game: number, log: string, points: [number, number], tossups: number | null, protest: boolean, qbj: JsonValue | null, } | { "do": "record-import", game: number, log: string, points: [number, number], tossups: number | null, protest: boolean, qbj: JsonValue | null, why: HoldReason, } | { "do": "record-players", team: number, players: Array<string>, } | { "do": "settle-held", game: number, accept: boolean, points: [number, number], } | { "do": "confirm-brackets", stage: number, groups: Array<Array<number>>, } | { "do": "break-tie", stage: number, group: number, order: Array<number>, } | { "do": "move-game", game: number, room: number, };
export type Refusal = { message: string, 
/**
 * Sending the same command with `force` would work.
 */
can_force: boolean, };
export type Shape = { "kind": "round-robin", legs: number, last_game: boolean, } | { "kind": "some-rounds", rounds: number, } | { "kind": "pools", pools: number, per_tier: number, };
export type Offer = { shape: Shape, title: string, detail: string, rounds: number, rooms: number, stages: Array<OfferStage>, 
/**
 * Fewest and most games any team is sure to play.
 */
games: [number, number], byes: boolean, fits: boolean, 
/**
 * "Needs 11 rounds", when it does not fit.
 */
problem: string | null, };
export type SetupView = { name: string, teams: Array<SetupTeam>, schools: number, rooms: Array<Room>, rounds: number, rules: Rules, offers: Array<Offer>, chosen: Shape | null, 
/**
 * "2 pools of 5, then playoffs"
 */
chosen_title: string | null, schedule: Array<ScheduleRound>, 
/**
 * Games exist, so the plan can no longer change.
 */
locked: boolean, };
export type SetupTeam = { id: number, name: string, school: string, players: Array<string>, dropped: boolean, };
export type ScheduleRound = { round: number, stage: string, games: Array<ScheduleGame>, byes: Array<string>, 
/**
 * "Lunch", when a break follows this round.
 */
then: string | null, };
export type ScheduleGame = { id: number, room: number | null, room_name: string, names: [string, string], };
export type RunView = { name: string, day: Array<DayItem>, 
/**
 * The round the day has reached, whichever one is on screen.
 */
current: number | null, 
/**
 * The round on screen.
 */
round: RoundView | null, 
/**
 * The one thing to do next, or `None` when that is simply to wait.
 */
next: NextStep | null, 
/**
 * Problems outside the round on screen.
 */
elsewhere: Array<Elsewhere>, 
/**
 * Devices asking to join a room that already has one.
 */
joining: Array<Joining>, notices: Array<string>, finished: boolean, };
export type DayState = "done" | "playing" | "next" | "later";
export type DayItem = { "kind": "round", round: number, state: DayState, finals: number, games: number, needs_you: number, } | { "kind": "break", name: string, after_round: number, done: boolean, };
export type RoundView = { round: number, stage: string, state: DayState, 
/**
 * How many tossups a game has, or `None` when the clock decides.
 */
tossups: number | null, games: Array<RunGame>, byes: Array<string>, };
export type GameState = "undecided" | "waiting" | "playing" | "no-contact" | "needs-you" | "final" | "off";
export type RunGame = { id: number, room: number | null, room_name: string, group: string, names: [string, string], state: GameState, points: [number, number] | null, winner: number | null, forfeit: boolean, 
/**
 * Tossups finished so far.
 */
question: number | null, 
/**
 * Well behind the other rooms, so the next round may have to wait for this one.
 */
behind: boolean, 
/**
 * Only when the device has gone quiet. Milliseconds since 1970.
 */
last_heard: number | null, 
/**
 * A device has joined this room and is connected now.
 */
device: boolean, 
/**
 * Typed by the director rather than sent by the room.
 */
typed: boolean, ask: Ask | null, };
export type Ask = { reason: HoldReason, 
/**
 * The score being asked about. Sent back with the answer.
 */
points: [number, number], question: string, accept: string, keep: string, 
/**
 * Saying yes replaces a different score.
 */
replaces: boolean, };
export type NextStep = { "kind": "start-round", round: number, after: string | null, open: Array<string>, } | { "kind": "settle-tie", stage: number, group: number, group_name: string, teams: Array<TiedTeam>, why: string, } | { "kind": "confirm-brackets", stage: number, name: string, first_round: number, groups: Array<BracketGroup>, };
export type TiedTeam = { team: number, name: string, };
export type BracketGroup = { name: string, seats: Array<BracketSeat>, };
export type BracketSeat = { team: number, name: string, 
/**
 * "1st in Pool A, 4–0"
 */
from: string, };
export type Elsewhere = { round: number, text: string, };
export type Joining = { device: string, name: string, room_name: string, };
export type StandingsView = { name: string, 
/**
 * Latest stage first.
 */
stages: Array<StageTable>, players: Array<PlayerRow>, 
/**
 * Every tossup value anyone has scored, highest first. The columns of the player table.
 */
values: Array<number>, 
/**
 * Finished games with no box score, so the player table is honest about what it leaves out.
 */
games_without_players: number, };
export type StageTable = { name: string, groups: Array<GroupTable>, carries_over: boolean, };
export type GroupTable = { name: string, rows: Array<TeamRow>, };
export type TeamRow = { team: number, name: string, rank: number, wins: number, losses: number, ties: number, points_per_game: number | null, points_against_per_game: number | null, 
/**
 * "Head to head", when that is what put this team where it is.
 */
because: string | null, dropped: boolean, };
export type PlayerRow = { name: string, team: string, games: number, tossups_heard: number, 
/**
 * In the same order as `StandingsView::values`.
 */
counts: Array<number>, points: number, points_per_game: number, };
export type RoomsView = { name: string, 
/**
 * What to type on a device without a camera, such as `192.168.7.137:4780`.
 */
address: string | null, 
/**
 * The internet mailbox. `None` if this Director was started without one.
 */
mailbox: MailboxStatus | null, 
/**
 * The director's own copy of it, if they deployed one. The hosted one stays as a spare.
 */
own_mailbox: OwnMailbox | null, live: LiveView, 
/**
 * Where rooms are told to send files.
 */
send: SendTo, 
/**
 * How rooms keep score, unless a room says otherwise.
 */
way: Way, rooms: Array<RoomCard>, };
export type OwnMailbox = { host: string, status: MailboxStatus, };
export type Way = "qbsheet" | "paper" | "app";
export type RoomCard = { id: number, name: string, 
/**
 * The QR code's contents.
 */
link: string, devices: Array<RoomDevice>, way: Way, 
/**
 * What to print on its scoresheets, for a room that uses paper.
 */
paper: RoomState | null, };
export type RoomDevice = { id: string, name: string, connected: boolean, last_heard: number | null, waiting: boolean, };
export type Screen = "setup" | "run" | "standings" | "rooms";
export type Watch = { screen: Screen, 
/**
 * For Run: look at this round instead of the current one.
 */
round: number | null, };
export type Home = { 
/**
 * The open tournament's file name, if there is one.
 */
open: string | null, tournaments: Array<Saved>, };
export type Saved = { name: string, 
/**
 * Milliseconds since 1970.
 */
changed: number, };
export type Head = { log: string, seq: number, hash: string, };
export type WireEntry = { seq: number, hash: string, body: string, };
export type Op = { "op": "add", event: JsonValue, after: string | null, } | { "op": "replace", event: JsonValue, } | { "op": "remove", id: string, } | { "op": "roster", team: number, players: Array<string>, } | { "op": "summary", points: [number, number], question: number, } | { "op": "final", points: [number, number], tossups: number | null, protest: boolean, qbj: JsonValue, } | { "op": "unknown" };
export type FromScorer = { "t": "hello", v: number, device: string, name: string, room: number, 
/**
 * From the room card, the first time.
 */
secret: string | null, 
/**
 * Given to this device when it joined.
 */
key: string | null, logs: Array<Head>, } | { "t": "push", log: string, game: number, entries: Array<WireEntry>, } | { "t": "copy", game: number, } | { "t": "ping" };
export type Refused = "not-allowed" | "version";
export type FromDirector = { "t": "welcome", key: string, logs: Array<Head>, addresses: Array<string>, certificate: string, room: RoomState, at: number, host?: string, } | { "t": "wait" } | { "t": "no", why: Refused, } | { "t": "ack", log: string, seq: number, hash: string, } | { "t": "fork", log: string, seq: number, } | { "t": "room", room: RoomState, at: number, host?: string, } | { "t": "copy", game: number, entries: Array<string>, } | { "t": "pong" };
export type RoomState = { tournament: string, room: string, rules: RoomRules, games: Array<RoomGame>, send?: SendTo, };
export type RoomGameState = "later" | "ready" | "accepted" | "checking" | "off";
export type RoomGame = { id: number, round: number, teams: [RoomTeam, RoomTeam], state: RoomGameState, 
/**
 * The score Director counted.
 */
points: [number, number] | null, 
/**
 * Some device has scored at least one tossup of it.
 */
begun: boolean, };
export type RoomTeam = { id: number, name: string, players: Array<string>, };
export type Left = { at: number, room: RoomState, };
export type MailboxStatus = "off" | "connecting" | "on" | "unreachable" | "elsewhere";
export type LiveStatus = "off" | "connecting" | "on" | "behind" | "over-limit" | "refused";
export type LiveView = { status: LiveStatus, 
/**
 * Where it is, once it has been set up.
 */
host: string | null, 
/**
 * The page to share.
 */
link: string | null, };
export type SendTo = { form: SendForm | null, email: SendWay | null, 
/**
 * A shared folder.
 */
folder: SendWay | null, 
/**
 * Shown after every game, in the director's own words.
 */
note: string | null, };
export type SendForm = { to: string, always: boolean, 
/**
 * It has a question to paste the copied result into.
 */
paste: boolean, 
/**
 * It has a question that takes the file.
 */
upload: boolean, };
export type SendWay = { 
/**
 * The address to send to.
 */
to: string, 
/**
 * After every game, rather than only when Director has not confirmed the result.
 */
always: boolean, };
export type ImportFile = { name: string, text: string, 
/**
 * The director's answer when a file did not say which game it was.
 */
pick: ImportChoice | null, };
export type ImportChoice = { game: number, 
/**
 * The file's first team is this game's second.
 */
swapped: boolean, label: string, };
export type ImportedAs = "counted" | "had" | "review" | "unfinished" | "choose" | "unread";
export type Imported = { 
/**
 * The round and room, or the file's name if it does not lead to a game.
 */
title: string, score: string | null, as: ImportedAs, text: string, game: number | null, ask: Ask | null, choices: Array<ImportChoice>, };
