// Generated from the Rust types. See crates/qb-hub/tests/types.rs.
type JsonValue = unknown;
export type Part = { "kind": "tossups", count: number, bonuses: boolean, 
/**
 * The break after it, such as "Halftime". Empty to go straight on.
 */
then: string, } | { "kind": "turns", name: string, 
/**
 * How many turns each team gets.
 */
each: number, 
/**
 * Answers in one turn.
 */
answers: number, 
/**
 * Points for each answer.
 */
points: number, 
/**
 * The other team may answer what the first one missed.
 */
rebound: boolean, 
/**
 * Extra points for getting a whole turn right.
 */
sweep: number, 
/**
 * Time for one turn.
 */
seconds: number | null, then: string, };
export type RoomPart = { "kind": "tossups", count: number, bonuses: boolean, 
/**
 * The break after it. Empty to go straight on.
 */
then: string, } | { "kind": "turns", name: string, 
/**
 * Turns for each team.
 */
each: number, 
/**
 * Answers in one turn.
 */
answers: number, 
/**
 * Points for each answer.
 */
points: number, 
/**
 * The other team may answer what the first one missed.
 */
rebound: boolean, 
/**
 * Extra points for a whole turn right.
 */
sweep: number, seconds: number | null, then: string, };
export type RoomCalling = { reason: string, at: number, 
/**
 * Somebody is on the way.
 */
coming: boolean, 
/**
 * Who, if it is not the director.
 */
who?: string, };
export type TieStep = "head-to-head" | "play-off" | "points-per-game" | "points-per-bonus" | "points-among-tied" | "correct-tossups" | "points-allowed";
export type Times = { 
/**
 * `None` when nobody planned any times.
 */
start: number | null, 
/**
 * From the start of one round to the start of the next.
 */
each: number, 
/**
 * Rounds that start at a time of their own. Later rounds follow on from it.
 */
fixed: { [key in number]?: number }, };
export type Reading = { 
/**
 * Read instead of the round's packet.
 */
packet: string | null, 
/**
 * Also read from, by mistake.
 */
also: Array<string>, 
/**
 * The director knows that a team has heard it before.
 */
agreed: boolean, };
export type StandIn = { round: number, old: number, new: number, 
/**
 * Games from that round on that had already been played or begun. They stay `old`'s.
 */
kept: Array<number>, };
export type LatePlace = { "into": "team", team: number, round: number, } | { "into": "group", stage: number, group: number, round: number, };
export type LateSpot = { title: string, place: LatePlace, 
/**
 * Rounds it could start in, soonest first. The place names the one to suggest.
 */
rounds: Array<number>, 
/**
 * The rounds it would play in, if it starts in the first of those.
 */
plays: Array<number>, 
/**
 * The next stage has no room for one more, so the director adds those games.
 */
by_hand: boolean, };
export type PlayerGames = { name: string, games: number, };
export type PacketAsk = { game: number, round: number, room_name: string, ask: Ask, };
export type RoomCall = { room: number, room_name: string, reason: string, 
/**
 * The game to change the packet of, when that is what it is about.
 */
packet: number | null, at: number, coming: boolean, 
/**
 * Who is on the way, if it is not the director.
 */
who: string | null, 
/**
 * Who to phone about it.
 */
phone: Array<string>, 
/**
 * What the director can send, with the command that says it was sent.
 */
send: Array<Choice>, };
export type ReportSection = { 
/**
 * "Prelims"
 */
name: string, 
/**
 * The stages it covers, by name. A final belongs with the playoffs before it.
 */
stages: Array<string>, 
/**
 * The part that ends the day is in finishing order. An earlier one has the best record first, then most
 * points per game.
 */
teams: Array<TeamReport>, players: Array<PlayerReport>, 
/**
 * From the games of this part only, whichever round each packet was meant for.
 */
packets: Array<PacketReport>, overall: RoundReport | null, bests: Array<BestList>, typed: number, };
export type Template = { name: string, rules: Rules, 
/**
 * How ties are settled, if the director saved that too.
 */
ties: Array<TieStep> | null, };
export type Person = { id: number, name: string, phone: string, 
/**
 * They should not read for its teams, and it may pay less for bringing them.
 */
school: string, can: Can, 
/**
 * What they do, when that is not in a game room.
 */
job: string, state: Presence, };
export type Can = "moderate" | "score" | "both" | "other";
export type Presence = "coming" | "here" | "gone";
export type Thing = { id: number, kind: Kind, 
/**
 * Different for each, so that it can go on a label.
 */
name: string, 
/**
 * The school or person it goes back to. Empty for the host's own.
 */
from: string, room: number | null, state: Condition, };
export type Kind = "buzzers" | "device" | "timer" | "other";
export type Condition = "coming" | "works" | "broken" | "returned";
export type School = { contact: string, phone: string, 
/**
 * In cents.
 */
paid: number, 
/**
 * Added to what it owes, or taken off if it is below zero. In cents.
 */
change: number, why: string, };
export type Fees = { team: number, 
/**
 * For a school's second team and any after it, if that differs.
 */
more: number | null, 
/**
 * Off for each buzzer set that works.
 */
buzzers: number, 
/**
 * Off for each person on the staff.
 */
staff: number, };
export type Task = { when: When, text: string, done: boolean, };
export type When = "before" | "morning" | "lunch" | "end";
export type DeskChange = { "set": "add-staff", text: string, } | { "set": "person", person: number, name: string, phone: string, school: string, can: Can, job: string, } | { "set": "presence", person: number, state: Presence, } | { "set": "remove-person", person: number, } | { "set": "post", person: number | null, room: number, job: Job, round: number, only: boolean, } | { "set": "trade-posts", rooms: [number, number], job: Job, round: number, only: boolean, } | { "set": "keep-apart" } | { "set": "fill-posts", round: number, } | { "set": "add-things", kind: Kind, count: number, name: string, from: string, } | { "set": "thing", thing: number, name: string, from: string, } | { "set": "condition", things: Array<number>, state: Condition, } | { "set": "place", thing: number, room: number | null, } | { "set": "replace", thing: number | null, room: number, with: number, } | { "set": "place-buzzers" } | { "set": "remove-thing", thing: number, } | { "set": "arrived", teams: Array<number>, here: boolean, } | { "set": "school", school: string, about: School, } | { "set": "paid", school: string, paid: number, } | { "set": "fees", fees: Fees, } | { "set": "add-task", when: When, text: string, } | { "set": "tick-task", text: string, done: boolean, } | { "set": "remove-task", text: string, };
export type Job = "moderator" | "scorekeeper";
export type DeskView = { name: string, details: Details, 
/**
 * The first round that is not over, which changes to rooms start from.
 */
open: number, in_play: boolean, rooms: Array<Room>, staff: Array<Person>, 
/**
 * Who works where, for each round of the schedule.
 */
rounds: Array<DutyRound>, 
/**
 * Moderators who would read for their own school.
 */
clashes: Array<Clash>, things: Array<Thing>, 
/**
 * Rooms with games to come and no buzzer set. Empty when no buzzers are listed.
 */
no_buzzers: Array<number>, schools: Array<SchoolLine>, fees: Fees, tasks: Array<Task>, };
export type DeskPage = { sign_in: SignIn, name: string, details: Details, 
/**
 * The first round that is not over, which changes to rooms start from.
 */
open: number, in_play: boolean, rooms: Array<Room>, staff: Array<Person>, 
/**
 * Who works where, for each round of the schedule.
 */
rounds: Array<DutyRound>, 
/**
 * Moderators who would read for their own school.
 */
clashes: Array<Clash>, things: Array<Thing>, 
/**
 * Rooms with games to come and no buzzer set. Empty when no buzzers are listed.
 */
no_buzzers: Array<number>, schools: Array<SchoolLine>, fees: Fees, tasks: Array<Task>, };
export type SignIn = { 
/**
 * The staff QR code's contents.
 */
link: string, 
/**
 * What to type at qbsheet.com/join. `None` while that cannot work.
 */
code: string | null, jobs: StaffJobs, devices: Array<StaffDevice>, 
/**
 * Asking to sign in as staff.
 */
joining: Array<Joining>, 
/**
 * Who can direct from another device.
 */
directors: Array<Director>, };
export type Director = { place: number, name: string, 
/**
 * What they use, once they have scanned the code.
 */
device: string | null, connected: boolean, 
/**
 * The code's contents, until it is used.
 */
link: string | null, };
export type StaffDevice = { id: string, name: string, person: number | null, 
/**
 * The room it is scoring in.
 */
room: string | null, connected: boolean, lead: boolean, };
export type StaffChange = { "set": "jobs", jobs: StaffJobs, } | { "set": "lead", device: string, on: boolean, } | { "set": "direct", name: string, } | { "set": "end-direct", place: number, } | { "set": "new-code" };
export type StaffJobs = { check_in: boolean, 
/**
 * Answer rooms' calls and move buzzers.
 */
help: boolean, 
/**
 * Type final scores from paper.
 */
scores: boolean, 
/**
 * Show who to phone about each school.
 */
phones: boolean, 
/**
 * Show what each school owes, and mark it paid.
 */
fees: boolean, 
/**
 * People on the director's network can ask to join without the code.
 */
near: boolean, };
export type StaffAct = { "do": "me", person: number, } | { "do": "new", name: string, } | { "do": "team", team: number, here: boolean, } | { "do": "person", person: number, here: boolean, } | { "do": "paid", school: string, owed: number, } | { "do": "call", room: number, at: number, coming: boolean, } | { "do": "buzzers", thing: number, room: number | null, } | { "do": "score", game: number, points: [number, number], } | { "do": "join", device: string, allow: boolean, };
export type StaffState = { tournament: string, jobs: StaffJobs, 
/**
 * Who holds this device, once they have said.
 */
me: number | null, 
/**
 * It may let others in.
 */
lead: boolean, people: Array<StaffPerson>, 
/**
 * Where this person works.
 */
duties: Array<StaffDuty>, rooms: Array<StaffRoom>, schools: Array<StaffSchool>, 
/**
 * The round being played.
 */
round: StaffRound | null, calls: Array<StaffCall>, buzzers: Array<StaffBuzzers>, paper: Array<StaffGame>, joining: Array<StaffAsk>, };
export type StaffPerson = { id: number, name: string, here: boolean, };
export type StaffDuty = { round: number, room: number, room_name: string, 
/**
 * "Moderator" or "Scorekeeper".
 */
job: string, teams: [string, string], 
/**
 * Minutes after midnight.
 */
planned: number | null, done: boolean, };
export type StaffRoom = { id: number, name: string, 
/**
 * It keeps score with QBSheet.
 */
scores: boolean, 
/**
 * A device is in it.
 */
taken: boolean, 
/**
 * It has a game to come and no working buzzers. Only when the director lists buzzers.
 */
no_buzzers: boolean, };
export type StaffSchool = { name: string, teams: Array<StaffTeam>, contact?: string, 
/**
 * In cents.
 */
owes?: number, };
export type StaffTeam = { id: number, name: string, here: boolean, };
export type StaffRound = { round: number, done: number, games: number, };
export type StaffCall = { room: number, room_name: string, reason: string, at: number, coming: boolean, 
/**
 * Who is on the way, if they have said who they are.
 */
who: string | null, 
/**
 * Only somebody directing can say that it is done with, or the room itself.
 */
ruling?: boolean, };
export type StaffBuzzers = { id: number, name: string, room: number | null, };
export type StaffGame = { id: number, round: number, room_name: string, teams: [string, string], };
export type StaffAsk = { device: string, name: string, room_name: string, number: string | null, };
export type DutyRound = { round: number, stage: string, done: boolean, rooms: Array<DutyRoom>, };
export type DutyRoom = { room: number, division: DivisionName | null, names: [string, string], moderator: number | null, scorekeeper: number | null, };
export type Clash = { round: number, room: number, room_name: string, text: string, 
/**
 * Trade rooms with somebody for that round.
 */
fix: Choice | null, };
export type SchoolLine = { name: string, about: School, teams: Array<ArrivalTeam>, 
/**
 * Each line of what it owes, in cents. Empty when there are no fees.
 */
bill: Array<BillLine>, total: number, };
export type BillLine = { what: string, cents: number, };
export type ArrivalTeam = { team: number, name: string, here: boolean, left: boolean, };
export type Missing = { what: MissingKind, 
/**
 * Where or who, each with what helps, such as "Dixie (Pat Lee, 555-0101)".
 */
who: Array<string>, };
export type MissingKind = "teams" | "moderators" | "staff" | "clashes" | "buzzers";
export type BeforeRound = { round: number, missing: Array<Missing>, };
export type NewDay = { stages: Array<NewStage>, games: Array<NewGame>, 
/**
 * One for each round, or empty.
 */
packets: Array<string>, 
/**
 * Each team's final place, if the file has them. Teams can share one.
 */
places: Array<number>, 
/**
 * Teams that left during the day.
 */
left: Array<number>, };
export type NewStage = { name: string, rounds: [number, number], groups: Array<NewGroup>, 
/**
 * How many wild cards go to each tier of the next stage.
 */
wild: Array<[number, number]>, };
export type NewGroup = { name: string, tier: number, 
/**
 * Empty when nobody has got there yet.
 */
teams: Array<number>, size: number, 
/**
 * How many times everyone plays everyone. 0 when the file does not say.
 */
legs: number, carry: boolean, 
/**
 * Which places go on to each tier of the next stage.
 */
advance: Array<[number, Array<number>]>, };
export type NewGame = { stage: number, round: number, teams: [number, number], tiebreaker: boolean, 
/**
 * Empty when the file does not say.
 */
room: string, 
/**
 * `None` before it is played.
 */
points: [number, number] | null, outcome: Outcome, qbj: JsonValue | null, };
export type PlaceSwap = { teams: [number, number], 
/**
 * Printed in the reports.
 */
reason: string, };
export type Scoresheet = { 
/**
 * Tossups read, with overtime.
 */
tossups: number, overtime: number, teams: [SheetTeam, SheetTeam], moderator: string, scorekeeper: string, notes: string, };
export type SheetTeam = { players: Array<SheetPlayer>, bonus_points: number, bounceback_points: number, lightning: number, 
/**
 * Points in each part of the game that is not tossups, in order. They make up `lightning`.
 */
parts: Array<number>, 
/**
 * Bonuses heard, where counting correct tossups does not say.
 */
bonuses: number | null, 
/**
 * Which of the answers above came in overtime.
 */
overtime: Array<[number, number]>, };
export type SheetPlayer = { name: string, 
/**
 * Tossups heard. 0 for someone who did not play.
 */
heard: number, counts: Array<[number, number]>, };
export type SheetView = { names: [string, string], rules: Rules, 
/**
 * Every tossup value, highest first.
 */
values: Array<number>, sheet: Scoresheet, 
/**
 * It has player statistics already.
 */
filled: boolean, 
/**
 * It has a record of every question, which is lost if the answers change.
 */
questions: boolean, };
export type OfferStage = { rounds: number, groups: Array<number>, };
export type Rules = { 
/**
 * In all of its parts together, when it is played in parts.
 */
tossups: number, tossup: number, power: number | null, 
/**
 * Worth more than a power, for sets that mark two early points.
 */
super_power: number | null, 
/**
 * Any other values a tossup answer can have.
 */
more: Array<number>, 
/**
 * A negative number.
 */
neg: number | null, bonuses: boolean, bouncebacks: boolean, bonus_parts: number, 
/**
 * Points for each part of a bonus.
 */
bonus_part: number, 
/**
 * The most a bonus is worth, when its parts are not all worth the same. Its points then go up in steps
 * of `bonus_part`.
 */
bonus_total: number | null, 
/**
 * Tossups in the first overtime. 1 is sudden death.
 */
overtime: number, overtime_bonuses: boolean, lightning: boolean, 
/**
 * Players a team may have in at once.
 */
players: number, timed: boolean, 
/**
 * Stop for halftime halfway through the tossups. A game in parts says where it stops itself.
 */
halves: boolean, 
/**
 * The length of a half on the clock.
 */
half_minutes: number | null, 
/**
 * How many each team may call in a game.
 */
timeouts: number, timeout_seconds: number | null, 
/**
 * Players may only change at a break, in a timeout or before overtime.
 */
subs_at_breaks: boolean, 
/**
 * The parts of a game, in order. Empty for an ordinary game of tossups.
 */
parts: Array<Part>, 
/**
 * Overtime goes to the first team with this many correct answers.
 */
overtime_first_to: number | null, 
/**
 * The game ends once a team has more than this many points.
 */
ends_above: number | null, 
/**
 * The game ends once this many bonuses have been read.
 */
bonus_limit: number | null, };
export type RoomRules = { tossups: number, tossup: number, power: number | null, super_power: number | null, neg: number | null, 
/**
 * Any other values a tossup answer can have.
 */
more?: Array<number>, bonuses: boolean, bouncebacks: boolean, bonus_parts: number, bonus_part: number, 
/**
 * The most a bonus is worth, when its parts are worth different amounts.
 */
bonus_total?: number, overtime: number, overtime_bonuses: boolean, lightning: boolean, players: number, timed: boolean, 
/**
 * Stop for halftime halfway through the tossups.
 */
halves?: boolean, half_minutes?: number, 
/**
 * How many each team may call in a game.
 */
timeouts?: number, timeout_seconds?: number, 
/**
 * Players may only change at a break, in a timeout or before overtime.
 */
subs_at_breaks?: boolean, 
/**
 * The parts of a game, in order. Empty for an ordinary game of tossups.
 */
parts?: Array<RoomPart>, overtime_first_to?: number, ends_above?: number, bonus_limit?: number, };
export type Team = { id: number, name: string, 
/**
 * "Greenwood" for both Greenwood A and Greenwood B.
 */
school: string, players: Array<Player>, 
/**
 * Left the tournament. Games already played still count.
 */
dropped: boolean, tags: Array<Tag>, 
/**
 * `None` in a tournament without divisions.
 */
division: number | null, };
export type Room = { id: number, name: string, 
/**
 * It gets no more games. What was played there stays.
 */
closed: boolean, };
export type Outcome = "played" | "first-forfeits" | "second-forfeits" | "both-forfeit";
export type HoldReason = "conflict" | "tied" | "late-change" | "protest" | "unknown" | "altered" | "other-app" | "other-room";
export type Command = { "do": "rename", name: string, } | { "do": "add-teams", text: string, division: number | null, force: boolean, } | { "do": "set-divisions", divisions: Array<WantedDivision>, force: boolean, } | { "do": "assign-teams", teams: Array<number>, division: number, order: Array<number> | null, force: boolean, } | { "do": "set-team", team: number, name: string, players: Array<Player>, tags: Array<Tag>, 
/**
 * Names that were wrong, each with the right one. Finished games change too, and two names that
 * were one player become one.
 */
fixed: Array<[string, string]>, } | { "do": "join-late", name: string, players: Array<Player>, place: LatePlace, } | { "do": "import-teams", teams: Array<NewTeam>, rules: Rules | null, details: Details | null, 
/**
 * The file's schedule and results too. Only a tournament with nothing in it can take them.
 */
day: NewDay | null, force: boolean, } | { "do": "set-details", details: Details, } | { "do": "set-packets", division: number | null, names: Array<string>, spare: Array<string> | null, } | { "do": "order-teams", order: Array<number>, force: boolean, } | { "do": "remove-team", team: number, force: boolean, } | { "do": "set-room-count", count: number, } | { "do": "rename-room", room: number, name: string, } | { "do": "close-room", room: number, closed: boolean, force: boolean, } | { "do": "set-rounds", division: number | null, count: number, } | { "do": "set-rules", rules: Rules, force: boolean, } | { "do": "choose-plan", division: number | null, shape: Shape, force: boolean, } | { "do": "set-break", after_round: number, name: string | null, minutes: number, } | { "do": "set-times", times: Times, } | { "do": "set-tie-order", order: Array<TieStep>, } | { "do": "set-reading", game: number, reading: Reading | null, force: boolean, } | { "do": "start-round", round: number, } | { "do": "enter-result", game: number, points: [number, number], outcome: Outcome, 
/**
 * The players and bonuses too, if the director typed them.
 */
sheet: Scoresheet | null, 
/**
 * This score is how the game's open protests came out.
 */
settles: boolean, force: boolean, } | { "do": "clear-result", game: number, force: boolean, } | { "do": "record-begun", game: number, teams: [number, number], rules: Rules, } | { "do": "record-final", game: number, log: string, teams: [number, number] | null, points: [number, number], tossups: number | null, protest: boolean, protests: Array<Protest>, qbj: JsonValue | null, } | { "do": "record-import", game: number, log: string, points: [number, number], tossups: number | null, protest: boolean, protests: Array<Protest>, qbj: JsonValue | null, why: HoldReason, } | { "do": "record-players", team: number, players: Array<string>, } | { "do": "settle-held", game: number, take: string | null, settled: boolean, } | { "do": "settle-protest", game: number, } | { "do": "refuse-held", game: number, log: string, } | { "do": "place-stray", log: string, game: number | null, } | { "do": "skip-numbers" } | { "do": "confirm-brackets", stage: number, groups: Array<Array<number>>, } | { "do": "break-tie", stage: number, group: number, order: Array<number>, } | { "do": "move-game", game: number, room: number, } | { "do": "add-game", round: number, teams: [number, number], room: number | null, tiebreaker: boolean, force: boolean, } | { "do": "remove-game", game: number, force: boolean, } | { "do": "move-round", game: number, round: number, force: boolean, } | { "do": "trade-teams", round: number, teams: [number, number], force: boolean, } | { "do": "change-game", game: number, teams: [number, number] | null, round: number, room: number | null, force: boolean, } | { "do": "set-swaps", swaps: Array<PlaceSwap>, } | { "do": "set-awards", awards: Awards, } | { "do": "desk", change: DeskChange, };
export type Refusal = { message: string, 
/**
 * Sending the same command with `force` would work.
 */
can_force: boolean, 
/**
 * The tournament has changed since the screen this came from. Sending the same command again as one that
 * has seen up to here would work.
 */
newer: number | null, };
export type Style = "round-robin" | "elimination" | "double-elimination" | "swiss" | "advantage-final" | "done";
export type Shape = { "kind": "round-robin", legs: number, last_game: boolean, } | { "kind": "some-rounds", rounds: number, } | { "kind": "pools", pools: number, per_tier: number, } | { "kind": "stages", first: Tier, cards: number, then: Array<Array<Tier>>, last_game: boolean, advantage: boolean, } | { "kind": "file" };
export type Offer = { shape: Shape, 
/**
 * The same format as separate parts, to start from when building another.
 */
parts: Shape, title: string, detail: string, rounds: number, rooms: number, stages: Array<OfferStage>, 
/**
 * Fewest and most games any team is sure to play.
 */
games: [number, number], byes: boolean, fits: boolean, 
/**
 * "Needs 11 rounds", when it does not fit.
 */
problem: string | null, 
/**
 * One of the few to show first.
 */
best: boolean, };
export type SetupView = { name: string, teams: Array<SetupTeam>, schools: number, rooms: Array<Room>, rounds: number, rules: Rules, offers: Array<Offer>, chosen: Shape | null, 
/**
 * "2 pools of 5, rebracketed playoffs"
 */
chosen_title: string | null, schedule: Array<ScheduleRound>, 
/**
 * The director changed the schedule by hand, or it came from a file.
 */
arranged: boolean, details: Details, 
/**
 * Games exist, so the plan can no longer change.
 */
locked: boolean, 
/**
 * Rounds have started, so a new team is late.
 */
in_play: boolean, 
/**
 * Where a late team could go.
 */
late: Array<LateSpot>, spare_packets: Array<string>, times: Times, tie_order: Array<TieStep>, 
/**
 * Each has rounds and a format of its own, and what is above about those is then empty. None when there is one field.
 */
divisions: Array<SetupDivision>, };
export type SetupTeam = { id: number, name: string, school: string, players: Array<Player>, dropped: boolean, tags: Array<Tag>, division: number | null, 
/**
 * Players with statistics, and how many finished games they are in.
 */
played: Array<PlayerGames>, };
export type ScheduleRound = { round: number, 
/**
 * Empty when the divisions are at different ones.
 */
stage: string, 
/**
 * Empty when nobody has said which packet this round uses, or the divisions use different ones.
 */
packet: string, 
/**
 * Minutes after midnight.
 */
planned: number | null, games: Array<ScheduleGame>, byes: Array<string>, 
/**
 * "Lunch", when a break follows this round.
 */
then: string | null, then_minutes: number, 
/**
 * Each division that plays this round. None when there is one field.
 */
parts: Array<RoundPart>, };
export type ScheduleGame = { id: number, division: DivisionName | null, stage: number, room: number | null, room_name: string, names: [string, string], 
/**
 * `None` until earlier results decide them.
 */
teams: [number, number] | null, 
/**
 * "Pool A", when more than one group plays at once.
 */
group: string, tiebreaker: boolean, 
/**
 * A second final, played only if the first does not settle it.
 */
if_needed: boolean, 
/**
 * It has a score, or results decide who plays it, so it stays as it is.
 */
fixed: boolean, 
/**
 * What it reads, when that is not its round's packet.
 */
reading: Reading | null, };
export type RunView = { name: string, day: Array<DayItem>, 
/**
 * How long a round is planned to take, in minutes, from one start to the next.
 */
each: number, 
/**
 * The round the day has reached, whichever one is on screen.
 */
current: number | null, 
/**
 * The round on screen.
 */
round: RoundView | null, 
/**
 * The one thing to do next, or `None` when that is simply to wait. A decision is only here when a round waits for it.
 */
next: NextStep | null, 
/**
 * Every tie and bracket to settle now, the first division's first.
 */
decisions: Array<Decision>, 
/**
 * Problems outside the round on screen.
 */
elsewhere: Array<Elsewhere>, 
/**
 * Devices asking to join a room that already has one.
 */
joining: Array<Joining>, 
/**
 * Finished games that are not on the schedule.
 */
strays: Array<Ask>, 
/**
 * Games whose packet a team has already heard.
 */
packets: Array<PacketAsk>, 
/**
 * Rooms that asked for the director, oldest first.
 */
calls: Array<RoomCall>, 
/**
 * Games that are counted while a protest in them is still open.
 */
protests: Array<OpenProtest>, 
/**
 * What the director told rooms lately, newest first.
 */
messages: Array<RunMessage>, notices: Array<string>, 
/**
 * What the round on screen still lacks, or the next one once that is over.
 */
before: BeforeRound | null, finished: boolean, };
export type OpenProtest = { game: number, round: number, room_name: string, 
/**
 * The score as it counts now, with the teams' names.
 */
score: string, 
/**
 * What each protest is about.
 */
details: Array<string>, };
export type Protest = { question: number, 
/**
 * Which of the game's two teams protested.
 */
team: number | null, 
/**
 * The kind of thing, such as "Tossup answer".
 */
about: string, text: string, };
export type RunMessage = { at: number, text: string, 
/**
 * The one room it went to, or `None` for every room.
 */
to: string | null, 
/**
 * Rooms that have read it.
 */
seen: number, 
/**
 * Rooms with a device that have not.
 */
waiting: Array<string>, 
/**
 * Rooms it cannot reach, because no device has joined them.
 */
without: Array<string>, };
export type DayState = "done" | "playing" | "next" | "later";
export type DayItem = { "kind": "round", round: number, state: DayState, finals: number, games: number, needs_you: number, 
/**
 * Minutes after midnight.
 */
planned: number | null, 
/**
 * When it was started, in milliseconds since 1970.
 */
began: number | null, } | { "kind": "break", name: string, after_round: number, done: boolean, minutes: number, };
export type RoundView = { round: number, stage: string, packet: string | null, state: DayState, games: Array<RunGame>, 
/**
 * Rooms with no game this round, so one can be moved there.
 */
free_rooms: Array<Room>, byes: Array<string>, 
/**
 * Each division that plays this round. None when there is one field.
 */
parts: Array<RoundPart>, };
export type GameState = "undecided" | "waiting" | "playing" | "no-contact" | "needs-you" | "again" | "final" | "off";
export type RunGame = { id: number, division: DivisionName | null, room: number | null, room_name: string, group: string, names: [string, string], state: GameState, points: [number, number] | null, winner: number | null, forfeit: boolean, 
/**
 * Tossups finished so far.
 */
question: number | null, 
/**
 * How many tossups this game has, or `None` when the clock decides.
 */
tossups: number | null, 
/**
 * Tossups behind the other rooms, when that is enough for the next round to have to wait for this one.
 */
behind: number | null, 
/**
 * What it reads, when that is not its round's packet.
 */
packet: string | null, 
/**
 * Only when the device has gone quiet. Milliseconds since 1970.
 */
last_heard: number | null, 
/**
 * A device has joined this room and is connected now.
 */
device: boolean, 
/**
 * Who the director put in this room.
 */
moderator: string | null, 
/**
 * Typed by the director rather than sent by the room.
 */
typed: boolean, 
/**
 * It counts, but a protest in it is still open.
 */
protested: boolean, ask: Ask | null, };
export type Ask = { question: string, 
/**
 * What the person needs to know to answer it, a line each.
 */
details: Array<string>, choices: Array<Choice>, };
export type Choice = { label: string, command: Command, };
export type NextStep = { "kind": "start-round", round: number, after: string | null, open: Array<string>, } | { "kind": "settle-tie", stage: number, group: number, group_name: string, 
/**
 * In the order the numbers put them.
 */
teams: Array<TiedTeam>, why: string, last_round: number, 
/**
 * The director's order says to play this one off.
 */
play: boolean, } | { "kind": "confirm-brackets", stage: number, name: string, first_round: number, groups: Array<BracketGroup>, protested: Array<number>, now: Array<Array<number>> | null, };
export type TiedTeam = { team: number, name: string, };
export type BracketGroup = { name: string, seats: Array<BracketSeat>, };
export type BracketSeat = { team: number, name: string, 
/**
 * "1st in Pool A, 4–0"
 */
from: string, };
export type Elsewhere = { round: number, text: string, };
export type Joining = { device: string, name: string, 
/**
 * Empty for the staff code, which is not about a room.
 */
room_name: string, 
/**
 * Who is holding it, as they typed it.
 */
who: string | null, 
/**
 * What the staff list says about them, such as "Scorekeeper, Room 4". `None` if they are not on it.
 */
known: string | null, 
/**
 * See [`super::LiveDevice::number`].
 */
number: string | null, };
export type RoomsView = { name: string, 
/**
 * What to type on a device without a camera when there is no internet, such as `192.168.7.137:4780`.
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
way: Way, connect: Connect, 
/**
 * The director has been through the choices on this screen.
 */
settled: boolean, joining: Array<Joining>, rooms: Array<RoomCard>, };
export type OwnMailbox = { host: string, status: MailboxStatus, };
export type Way = "qbsheet" | "paper" | "app";
export type Connect = "automatic" | "wifi" | "links";
export type RoomCard = { id: number, name: string, closed: boolean, 
/**
 * The QR code's contents.
 */
link: string, 
/**
 * What to type at qbsheet.com/join. `None` while that cannot work.
 */
code: string | null, devices: Array<RoomDevice>, way: Way, 
/**
 * Its games in a link, for a room that cannot connect at all.
 */
copy: RoomCopyLink | null, 
/**
 * What to print on its scoresheets, for a room that uses paper.
 */
paper: RoomState | null, };
export type RoomCopyLink = { link: string, version: number, 
/**
 * When that version was made. Milliseconds since 1970.
 */
at: number, 
/**
 * The version the director last copied. An older one than `version` is out of date.
 */
given: number | null, };
export type RoomDevice = { id: string, name: string, connected: boolean, last_heard: number | null, waiting: boolean, 
/**
 * See [`qb_engine::view::LiveDevice::number`].
 */
number: string | null, };
export type RoomCopy = { v: number, 
/**
 * Director's identity, which is what a tournament is called on the wire.
 */
tournament: string, room_id: number, 
/**
 * Counts up each time what the link says has changed. People compare these, so it is short.
 */
version: number, 
/**
 * When it last changed, as for [`crate::proto::Left`].
 */
at: number, room: RoomState, };
export type Screen = "setup" | "run" | "reports" | "rooms" | "desk";
export type Watch = { screen: Screen, 
/**
 * For Run: look at this round instead of the current one.
 */
round: number | null, };
export type UndoView = { seq: number, label: string, 
/**
 * Whoever is looking made it, on this device.
 */
mine: boolean, 
/**
 * Who made it, if it was not made at the computer that runs the tournament.
 */
by: string | null, };
export type Home = { 
/**
 * The open tournament's file name, if there is one.
 */
open: string | null, 
/**
 * How many devices are connected to it.
 */
connected: number, 
/**
 * Whether it is updating QBSheet Live.
 */
live: boolean, tournaments: Array<Saved>, };
export type Saved = { name: string, 
/**
 * Milliseconds since 1970.
 */
changed: number, };
export type Head = { log: string, seq: number, hash: string, };
export type WireEntry = { seq: number, hash: string, body: string, };
export type Op = { "op": "add", event: JsonValue, after: string | null, } | { "op": "replace", event: JsonValue, } | { "op": "remove", id: string, } | { "op": "begin", teams: [number, number], rules: RoomRules, at: number, } | { "op": "format", format: JsonValue, } | { "op": "roster", team: number, players: Array<string>, } | { "op": "summary", points: [number, number], question: number, } | { "op": "final", points: [number, number], tossups: number | null, protest: boolean, protests?: Array<RoomProtest>, qbj: JsonValue, } | { "op": "unknown" };
export type RoomProtest = { question: number, 
/**
 * Which of the game's two teams protested.
 */
team: number | null, 
/**
 * The kind of thing, such as "Tossup answer".
 */
about: string, text: string, };
export type FromScorer = { "t": "hello", v: number, 
/**
 * The oldest Director this Scorer can work with. See [`fits`].
 */
oldest?: number, device: string, name: string, room: number, 
/**
 * From the room card, the first time.
 */
secret: string | null, 
/**
 * Given to this device when it joined.
 */
key: string | null, logs: Array<Head>, 
/**
 * Who is holding it, as they typed it, for the director to see.
 */
who?: string, 
/**
 * The newest host this device has heard from. See [`FromDirector::Welcome`].
 */
term?: number, } | { "t": "push", log: string, game: number, entries: Array<WireEntry>, } | { "t": "copy", game: number, } | { "t": "hand", text: string, } | { "t": "call", reason: string, packet: boolean, ruling?: boolean, game: number | null, at: number, } | { "t": "call-off" } | { "t": "act", id: string, at: number, act: StaffAct, } | { "t": "go", room: number, } | { "t": "seen", at: number, } | { "t": "ask", id: string, route: string, body: JsonValue, } | { "t": "was-done", id: string, } | { "t": "look", view: number, what: JsonValue | null, } | { "t": "send-pages" } | { "t": "ping" } | { "t": "unknown" };
export type Refused = "not-allowed" | "version" | "moved";
export type FromDirector = { "t": "welcome", key: string, logs: Array<Head>, addresses: Array<string>, certificate: string, room: RoomState, at: number, host?: string, term?: number, } | { "t": "wait" } | { "t": "no", why: Refused, v?: number, } | { "t": "ack", log: string, seq: number, hash: string, } | { "t": "fork", log: string, seq: number, } | { "t": "room", room: RoomState, at: number, host?: string, term?: number, } | { "t": "copy", game: number, entries: Array<string>, } | { "t": "handed", title: string, score: string | null, text: string, kept: boolean, } | { "t": "staff", staff: StaffState, at: number, } | { "t": "did", id: string, problem: string | null, } | { "t": "card", card: string, } | { "t": "directing", name: string, tournament: string, pages: string | null, addresses: Array<string>, certificate: string, host?: string, term?: number, } | { "t": "answer", id: string, ok: boolean, body: JsonValue, } | { "t": "done", id: string, done: boolean, } | { "t": "shown", view: number, z: string, } | { "t": "pages", name: string, part: number, parts: number, z: string, } | { "t": "pong" };
export type RoomMessage = { 
/**
 * When it was sent, in milliseconds since 1970. No two have the same.
 */
at: number, text: string, 
/**
 * Somebody in this room has read it.
 */
seen: boolean, };
export type RoomState = { tournament: string, room: string, rules: RoomRules, games: Array<RoomGame>, send?: SendTo, 
/**
 * This Director shows calls from rooms, so the button can be offered.
 */
calls?: boolean, call?: RoomCalling, 
/**
 * What the director has told this room lately, oldest first.
 */
messages?: Array<RoomMessage>, };
export type RoomGameState = "later" | "ready" | "accepted" | "checking" | "again" | "off";
export type RoomGame = { id: number, round: number, 
/**
 * "JV", when there are divisions. One room can have another next round.
 */
division?: string, 
/**
 * Which questions to read, if the director has said.
 */
packet: string | null, 
/**
 * Played only to separate two teams that are level, so it has no packet of its own.
 */
tiebreaker?: boolean, teams: [RoomTeam, RoomTeam], state: RoomGameState, 
/**
 * The score Director counted.
 */
points: [number, number] | null, 
/**
 * Some device has scored at least one tossup of it.
 */
begun: boolean, 
/**
 * When its round is planned to start, in minutes after midnight.
 */
planned?: number, 
/**
 * Who the director put in the room for it.
 */
moderator?: string, scorekeeper?: string, 
/**
 * The rules it began with, when the tournament's have changed since.
 */
rules: RoomRules | null, };
export type RoomTeam = { id: number, name: string, players: Array<string>, };
export type Left = { at: number, room: RoomState, 
/**
 * For staff devices. It names nobody in particular.
 */
staff?: StaffState, 
/**
 * As in [`FromDirector::Welcome`].
 */
term?: number, };
export type MailboxStatus = "off" | "connecting" | "on" | "unreachable" | "elsewhere";
export type LiveStatus = "off" | "connecting" | "on" | "behind" | "over-limit" | "refused" | "removed";
export type LiveNote = { 
/**
 * When, in milliseconds since 1970. It is also what the note is called.
 */
at: number, text: string, };
export type LiveChange = { "set": "ahead", on: boolean, } | { "set": "players", on: boolean, } | { "set": "over", on: boolean, } | { "set": "say", text: string, } | { "set": "take-back", at: number, };
export type LiveView = { status: LiveStatus, 
/**
 * Where it is, once it has been set up.
 */
host: string | null, 
/**
 * The page to share.
 */
link: string | null, 
/**
 * On the copy that QBSheet runs, and not the director's own.
 */
hosted: boolean, 
/**
 * Rounds show before they start.
 */
ahead: boolean, 
/**
 * Players' names and stats show.
 */
players: boolean, 
/**
 * The director said the tournament is over, and no round has started since.
 */
over: boolean, 
/**
 * Newest first.
 */
notes: Array<LiveNote>, 
/**
 * The director's own copy is older than this Director.
 */
old: boolean, };
export type PlaceKind = "drive" | "online" | "folder";
export type FoundPlace = { path: string, name: string, kind: PlaceKind, 
/**
 * Copies go here now.
 */
chosen: boolean, };
export type SecondPlace = { name: string, 
/**
 * When the newest copy there was made. Milliseconds since 1970.
 */
at: number | null, 
/**
 * What went wrong the last time.
 */
trouble: string | null, };
export type HostView = { 
/**
 * This computer runs the tournament.
 */
here: boolean, 
/**
 * The computer that last ran it, when this one does not and that is known.
 */
last: string | null, 
/**
 * Another computer that is asking to take over.
 */
asking: HeirView | null, };
export type HeirView = { name: string, 
/**
 * The director's changes that its copy does not have.
 */
behind: number, };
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
 * Where the answers go in a link that opens the form already filled in. Without it, the result is pasted.
 */
fill?: FormFill, };
export type FormFill = { result: string, room?: string, round?: string, };
export type FormCheck = { 
/**
 * The link for people who fill it in, whichever of its links was pasted.
 */
to: string, fill?: FormFill, 
/**
 * What scorekeepers would run into, and how to fix it.
 */
trouble?: string, };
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
title: string, score: string | null, as: ImportedAs, text: string, game: number | null, ask: Ask | null, 
/**
 * Saying yes to `ask` changes no score and trusts no edited file, so many can be accepted at once.
 */
easy: boolean, choices: Array<ImportChoice>, };
export type Player = { name: string, 
/**
 * "11", "Sophomore" or whatever the director's list says. Empty when nobody said.
 */
grade: string, tags: Array<Tag>, };
export type Tag = "small-school" | "junior-varsity" | "undergraduate" | "division-two";
export type Details = { date: string, place: string, question_set: string, };
export type NewTeam = { name: string, 
/**
 * Empty to work it out from the name.
 */
school: string, players: Array<Player>, tags: Array<Tag>, 
/**
 * By name. A division that is not there yet is added, if the list has more than one.
 */
division: string | null, };
export type Tier = { groups: Array<number>, 
/**
 * How many times everyone in a group plays everyone else in it. For Swiss pairing, how many rounds.
 */
legs: number, 
/**
 * Teams that have already met keep that result and do not play again.
 */
carry: boolean, style: Style, };
export type ReportView = { name: string, details: Details, rules: Rules, 
/**
 * Every tossup value in use, highest first. The answer columns of every table.
 */
values: Array<number>, 
/**
 * The parts of a game that are not tossups, by name. A column in every table.
 */
parts: Array<string>, 
/**
 * How teams with the same record are separated.
 */
tie_order: Array<TieStep>, 
/**
 * The same figures for one part of the day, such as the prelims. Empty when the day has only one.
 */
sections: Array<ReportSection>, 
/**
 * Latest stage first.
 */
stages: Array<ReportStage>, 
/**
 * In finishing order.
 */
teams: Array<TeamReport>, 
/**
 * Teams the director traded in that order, and why.
 */
swaps: Array<PlaceSwap>, 
/**
 * Best scoring rate first.
 */
players: Array<PlayerReport>, games: Array<GameReport>, rounds: Array<RoundReport>, 
/**
 * The same figures over the whole tournament.
 */
overall: RoundReport | null, packets: Array<PacketReport>, bests: Array<BestList>, awards: AwardReport, 
/**
 * Finished games with a score but no box score.
 */
typed: number, finished: boolean, };
export type TeamLine = { team: number, name: string, tags: Array<Tag>, wins: number, losses: number, ties: number, 
/**
 * Between 0 and 1.
 */
win_rate: number | null, points_for: number, points_against: number, points_per_game: number | null, against_per_game: number | null, 
/**
 * Points for each full game's worth of tossups, leaving out overtime.
 */
per_regulation: number | null, 
/**
 * In the order of `ReportView::values`.
 */
counts: Array<number>, heard: number, bonuses_heard: number, bonus_points: number, per_bonus: number | null, 
/**
 * Share of the opponents' missed bonus parts that this team picked up, between 0 and 1.
 */
bounceback_rate: number | null, lightning_per_game: number | null, 
/**
 * Points a game in each of `ReportView::parts`.
 */
parts: Array<number | null>, };
export type ReportStage = { stage: number, name: string, carries_over: boolean, groups: Array<ReportGroup>, };
export type ReportGroup = { name: string, rows: Array<StandingRow>, };
export type StandingRow = { rank: number, shared: boolean, line: TeamLine, because: string | null, 
/**
 * The bracket this team went on to.
 */
to: string | null, };
export type TeamReport = { rank: number, shared: boolean, line: TeamLine, school: string, dropped: boolean, 
/**
 * The combined winning rate of everyone this team played, leaving out the games against this team.
 */
opponents_win_rate: number | null, 
/**
 * How this team did in each stage, such as "Prelims: 1st in Pool A".
 */
path: Array<string>, };
export type PlayerReport = { rank: number, shared: boolean, name: string, team: number, team_name: string, grade: string, tags: Array<Tag>, 
/**
 * Half a game counts as half.
 */
games: number, heard: number, counts: Array<number>, points: number, points_per_game: number | null, per_regulation: number | null, 
/**
 * This player's share of the team's tossup points, between 0 and 1.
 */
share: number | null, };
export type GameReport = { id: number, round: number, tiebreaker: boolean, stage: string, group: string, room: string, packet: string, sides: [SideReport, SideReport], 
/**
 * 0 or 1, or `None` for a tie.
 */
winner: number | null, forfeit: boolean, tossups: number | null, overtime: boolean, notes: string, moderator: string, scorekeeper: string, 
/**
 * Whether the room sent a box score.
 */
detailed: boolean, };
export type SideReport = { team: number, name: string, points: number, counts: Array<number>, bonuses_heard: number, bonus_points: number, per_bonus: number | null, bounceback_points: number, bouncebacks_heard: number, lightning: number, 
/**
 * Points in each of `ReportView::parts`.
 */
parts: Array<number>, players: Array<PlayerGame>, };
export type PlayerGame = { name: string, heard: number, counts: Array<number>, points: number, };
export type RoundReport = { round: number, stage: string, packet: string, games: number, points_per_team: number | null, 
/**
 * Shares of tossups read, between 0 and 1.
 */
power_rate: number | null, conversion: number | null, negs_per_regulation: number | null, per_bonus: number | null, bonus_rate: number | null, bounceback_rate: number | null, lightning_per_team: number | null, };
export type PacketReport = { round: number, name: string, questions: Array<QuestionReport>, };
export type QuestionReport = { number: number, 
/**
 * Rooms that heard this tossup.
 */
rooms: number, 
/**
 * Buzzes of each value, in the order of `ReportView::values`.
 */
counts: Array<number>, 
/**
 * Rooms where nobody answered correctly.
 */
dead: number, bonuses: number, per_bonus: number | null, };
export type BestList = { title: string, 
/**
 * It has players' names in it, which not everyone may see.
 */
names_players: boolean, rows: Array<BestRow>, };
export type BestRow = { value: string, who: string, detail: string, game: number, };
export type DivisionName = { id: number, name: string, };
export type WantedDivision = { 
/**
 * `None` for a new one.
 */
id: number | null, name: string, 
/**
 * Teams to move into it, besides any it has.
 */
teams: Array<number>, };
export type SetupDivision = { id: number, name: string, 
/**
 * Rooms the other divisions leave it in every round.
 */
rooms: number, rounds: number, offers: Array<Offer>, chosen: Shape | null, chosen_title: string | null, };
export type RoundPart = { division: DivisionName, stage: string, 
/**
 * Empty when nobody has said which packet it uses.
 */
packet: string, byes: Array<string>, };
export type Decision = { division: DivisionName | null, step: NextStep, };
export type DivisionReport = { division: DivisionName | null, view: ReportView, };
export type Awards = { 
/**
 * How many places get one.
 */
teams: number, 
/**
 * How many of the top scorers get one.
 */
players: number, 
/**
 * The least a player must have heard of their team's tossups, out of 100.
 */
least_heard: number, 
/**
 * Only the first part of the day counts for players, such as the prelims.
 */
first_part: boolean, };
export type AwardReport = { settings: Awards, 
/**
 * The first part of the day, when there is more than one. Player awards can be for that part alone.
 */
part: string | null, teams: Array<TeamAward>, players: Array<PlayerAward>, };
export type TeamAward = { title: string, rows: Array<TeamWinner>, };
export type TeamWinner = { 
/**
 * Its place among everyone, whichever list this is.
 */
rank: number, shared: boolean, team: number, name: string, wins: number, losses: number, ties: number, };
export type PlayerAward = { title: string, rows: Array<PlayerWinner>, 
/**
 * Would be on the list, but heard too few of their team's tossups.
 */
left_out: Array<PlayerWinner>, };
export type PlayerWinner = { 
/**
 * Among everyone who can be on this list. 0 for somebody who was left out.
 */
rank: number, shared: boolean, name: string, team: number, team_name: string, 
/**
 * Points for each full game's worth of tossups, which puts them in order.
 */
per_regulation: number | null, 
/**
 * The share of the team's tossups that this player heard, between 0 and 1.
 */
heard: number | null, };
