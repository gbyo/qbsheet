/**
 * Reading a QBLive snapshot from a followed team's point of view.
 *
 * Shared by Home, Schedule and the Live Activity payload builder, and written as pure functions so
 * the same answers can be tested without a DOM. The rule that runs through all of it: an absent
 * time is rendered as absent. Nothing here estimates.
 */

import type {
  QbliveAnnouncement,
  QbliveDataTable,
  QbliveDivision,
  QbliveLiveGame,
  QbliveResult,
  QbliveScheduledGame,
  QbliveSnapshot,
  QbliveTimelineEvent,
} from '@qbsheet/qblive-protocol';
import { cellText } from './format';

export interface TeamNextEvent {
  kind: 'game' | 'event';
  game?: QbliveScheduledGame;
  event?: QbliveTimelineEvent;
  /** The exact scheduled start, or null when the tournament has not stated one. */
  scheduledStart: string | null;
}

export function teamName(snapshot: QbliveSnapshot, teamId: string | null | undefined): string {
  if (!teamId) return '—';
  return snapshot.teams.find((team) => team.id === teamId)?.name ?? 'Team';
}

export function roomName(snapshot: QbliveSnapshot, roomId: string | null | undefined): string | null {
  if (!roomId) return null;
  return snapshot.rooms.find((room) => room.id === roomId)?.name ?? null;
}

export function roomDirections(snapshot: QbliveSnapshot, roomId: string | null | undefined): string | null {
  if (!roomId) return null;
  return snapshot.rooms.find((room) => room.id === roomId)?.directions ?? null;
}

const recovered = new WeakMap<QbliveSnapshot, QbliveSnapshot>();

/**
 * Put back the divisions that a service from before release 4 leaves out. It keeps the start of each table's scope
 * and label, which say the same, and the teams in it. Without this such a page has no champions.
 */
export function withDivisions(snapshot: QbliveSnapshot): QbliveSnapshot {
  if (snapshot.tournament.divisions) return snapshot;
  const had = recovered.get(snapshot);
  if (had) return had;
  const names = new Map<string, string>();
  const teams = new Map<string, string>();
  const put = (table: QbliveDataTable): QbliveDataTable => {
    const id = /^(division-[^/]+)\//.exec(table.scope)?.[1];
    if (!id) return table;
    // "JV: Overall". A name can have a colon of its own, so the whole day's label is the surest.
    const whole = /^(.+): (?:Overall|Final|Awards)$/.exec(table.scopeLabel ?? '')?.[1];
    const name = whole ?? names.get(id) ?? table.scopeLabel?.split(': ')[0] ?? id;
    names.set(id, name);
    for (const { teamId } of table.rows) if (teamId) teams.set(teamId, id);
    return { ...table, divisionId: id };
  };
  const [standings, statistics] = [snapshot.standings.map(put), snapshot.statistics.map(put)];
  const made: QbliveSnapshot =
    names.size === 0
      ? snapshot
      : {
          ...snapshot,
          tournament: { ...snapshot.tournament, divisions: [...names].map(([id, name]) => ({ id, name })) },
          teams: snapshot.teams.map((team) => ({ ...team, divisionId: teams.get(team.id) })),
          standings,
          statistics,
        };
  recovered.set(snapshot, made);
  return made;
}

const fields = new WeakMap<QbliveSnapshot, Map<string, QbliveSnapshot>>();

/**
 * One division as if it were the whole tournament: its teams and games, and its tables named as they would be then.
 * Whatever reads a tournament with one field reads this too. The tournament itself if it has no such division.
 */
export function fieldOf(snapshot: QbliveSnapshot, divisionId: string | null | undefined): QbliveSnapshot {
  const division = snapshot.tournament.divisions?.find((entry) => entry.id === divisionId);
  if (!division) return snapshot;
  const made = fields.get(snapshot) ?? new Map<string, QbliveSnapshot>();
  fields.set(snapshot, made);
  const had = made.get(division.id);
  if (had) return had;
  const [named, scoped] = [`${division.name}: `, `${division.id}/`];
  const without = (text: string, start: string) => (text.startsWith(start) ? text.slice(start.length) : text);
  const tables = (all: QbliveDataTable[]) =>
    all
      .filter((table) => table.divisionId === division.id)
      .map(({ divisionId: _, ...table }) => ({
        ...table,
        scope: without(table.scope, scoped),
        ...(table.scopeLabel === undefined ? {} : { scopeLabel: without(table.scopeLabel, named) }),
      }));
  const teams = snapshot.teams.filter((team) => team.divisionId === division.id);
  const ours = new Set(teams.map((team) => team.id));
  const plays = ({ teamIds }: { teamIds: string[] }) => teamIds.some((id) => ours.has(id));
  const schedule = snapshot.schedule.filter(plays).map((game) => {
    const pool = without(game.poolName ?? '', named);
    return { ...game, poolName: pool && pool !== division.name ? pool : null };
  });
  const games = new Set(schedule.map((game) => game.id));
  const field: QbliveSnapshot = {
    ...snapshot,
    tournament: { ...snapshot.tournament, divisions: undefined },
    teams,
    schedule,
    results: snapshot.results.filter((result) => games.has(result.gameId)),
    liveGames: snapshot.liveGames.filter(plays),
    standings: tables(snapshot.standings),
    statistics: tables(snapshot.statistics),
  };
  made.set(division.id, field);
  return field;
}

export function divisionOf(
  snapshot: QbliveSnapshot,
  teamId: string | null | undefined,
): QbliveDivision | null {
  const id = snapshot.teams.find((team) => team.id === teamId)?.divisionId;
  return snapshot.tournament.divisions?.find((entry) => entry.id === id) ?? null;
}

const fieldOfTeam = (snapshot: QbliveSnapshot, teamId: string) =>
  fieldOf(snapshot, divisionOf(snapshot, teamId)?.id);

/** Every division, those of these teams first. One without a name when the tournament has none. */
export function fieldsOf(snapshot: QbliveSnapshot, teamIds: string[] = []) {
  const all = snapshot.tournament.divisions ?? [];
  if (all.length === 0) return [{ division: null, field: snapshot }];
  const first = new Set(teamIds.flatMap((id) => divisionOf(snapshot, id) ?? []));
  return [...first, ...all.filter((division) => !first.has(division))].map((division) => ({
    division,
    field: fieldOf(snapshot, division.id),
  }));
}

export function opponentOf(game: QbliveScheduledGame, teamId: string): string | null {
  return game.teamIds.find((id) => id !== teamId) ?? null;
}

export function gamesForTeam(snapshot: QbliveSnapshot, teamId: string): QbliveScheduledGame[] {
  return snapshot.schedule.filter((game) => game.teamIds.includes(teamId));
}

/**
 * Explicit day sequence first; sequenceless items keep legacy order.
 * Shared with Schedule so every surface agrees about what comes next.
 */
export function compareOptionalSequence(left: number | null, right: number | null): number {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left - right;
}

export function liveGameForTeam(snapshot: QbliveSnapshot, teamId: string): QbliveLiveGame | null {
  return snapshot.liveGames.find((game) => game.teamIds.includes(teamId)) ?? null;
}

export function resultFor(snapshot: QbliveSnapshot, gameId: string): QbliveResult | null {
  return snapshot.results.find((result) => result.gameId === gameId) ?? null;
}

/**
 * The team's next public commitment.
 *
 * Games and timeline events are considered together, because a team's next thing at 12:05 is lunch,
 * not the round after it. Ordering is by stated time; anything untimed falls back to the explicit
 * day sequence and sorts after everything timed rather than being given a guessed position.
 */
export function nextEventForTeam(snapshot: QbliveSnapshot, teamId: string, now: Date): TeamNextEvent | null {
  const candidates: TeamNextEvent[] = [];

  for (const game of gamesForTeam(snapshot, teamId)) {
    if (game.state === 'final' || game.state === 'cancelled') continue;
    candidates.push({ kind: 'game', game, scheduledStart: game.scheduledStart });
  }
  for (const event of snapshot.timeline) {
    if (event.teamIds.length > 0 && !event.teamIds.includes(teamId)) continue;
    // A finished event is not next. An event with no end and no start cannot be ordered, so it is
    // offered only when nothing else is.
    if (event.scheduledEnd && Date.parse(event.scheduledEnd) < now.getTime()) continue;
    candidates.push({ kind: 'event', event, scheduledStart: event.scheduledStart });
  }

  if (candidates.length === 0) return null;

  const live = candidates.find((candidate) => candidate.game?.state === 'live');
  if (live) return live;

  const upcoming = candidates
    .filter((candidate) => candidate.scheduledStart !== null)
    .filter((candidate) => Date.parse(candidate.scheduledStart!) >= now.getTime() - 90 * 60_000)
    .sort((left, right) => Date.parse(left.scheduledStart!) - Date.parse(right.scheduledStart!));
  if (upcoming.length > 0) return upcoming[0];

  // Nothing has a usable time. Compare explicitly sequenced games and events together. Legacy
  // timeline events without a sequence stay out of this fallback so sequenceless games retain the
  // old round-number ordering.
  const untimed = candidates
    .filter((candidate) => candidate.kind === 'game' || typeof candidate.event?.sequence === 'number')
    .sort((left, right) => {
      const sequenceOrder = compareOptionalSequence(
        left.game?.sequence ?? left.event?.sequence ?? null,
        right.game?.sequence ?? right.event?.sequence ?? null,
      );
      if (sequenceOrder !== 0) return sequenceOrder;
      if (left.game && right.game) {
        return (
          (left.game.roundNumber ?? Number.MAX_SAFE_INTEGER) -
          (right.game.roundNumber ?? Number.MAX_SAFE_INTEGER)
        );
      }
      return 0;
    });
  return untimed[0] ?? candidates[0] ?? null;
}

export function recentResultsForTeam(snapshot: QbliveSnapshot, teamId: string, limit = 5): QbliveResult[] {
  const teamGameIds = new Set(gamesForTeam(snapshot, teamId).map((game) => game.id));
  // Director does not say when a result arrived, so the latest is the one from the latest round.
  const place = new Map(snapshot.schedule.map((game) => [game.id, game.sequence ?? game.roundNumber ?? 0]));
  return snapshot.results
    .filter((result) => teamGameIds.has(result.gameId))
    .sort(
      (left, right) =>
        (right.acceptedAt ?? '').localeCompare(left.acceptedAt ?? '') ||
        (place.get(right.gameId) ?? 0) - (place.get(left.gameId) ?? 0),
    )
    .slice(0, limit);
}

/** What a scoreboard says about a game: the score so far or at the end, and who is ahead. */
export function gameLine(snapshot: QbliveSnapshot, game: QbliveScheduledGame) {
  const result = resultFor(snapshot, game.id);
  const live =
    game.state === 'live' ? snapshot.liveGames.find((entry) => entry.gameId === game.id) : undefined;
  const scores = result?.scores ?? live?.scores;
  const best = scores ? Math.max(...scores.map((score) => score.score)) : null;
  const ahead = scores?.filter((score) => score.score === best) ?? [];
  return {
    live,
    /** Null when it is not published. */
    scoreOf: (teamId: string) => scores?.find((score) => score.teamId === teamId)?.score ?? null,
    leading: ahead.length === 1 ? ahead[0].teamId : null,
  };
}

/** Every game being played, whether or not its score is published. */
export function gamesPlaying(snapshot: QbliveSnapshot): QbliveScheduledGame[] {
  return snapshot.schedule.filter((game) => game.state === 'live');
}

/** The finished games of the latest round that has any. */
export function gamesInLastRound(snapshot: QbliveSnapshot): QbliveScheduledGame[] {
  const done = new Set(snapshot.results.map((result) => result.gameId));
  const finished = snapshot.schedule.filter((game) => done.has(game.id));
  const place = (game: QbliveScheduledGame) => game.sequence ?? game.roundNumber ?? 0;
  const last = Math.max(...finished.map(place));
  return finished.filter((game) => place(game) === last);
}

/** The games of the next round, if it is already public. */
export function gamesNext(snapshot: QbliveSnapshot): QbliveScheduledGame[] {
  const waiting = snapshot.schedule.filter((game) => game.state === 'upcoming');
  const place = (game: QbliveScheduledGame) => game.sequence ?? game.roundNumber ?? 0;
  const next = Math.min(...waiting.map(place));
  return waiting.filter((game) => place(game) === next);
}

export type DayEntry =
  { game: QbliveScheduledGame; event?: undefined } | { event: QbliveTimelineEvent; game?: undefined };

/**
 * A team's games, and what else happens that day, in order.
 *
 * They can be put in one order only if all of them have a time, or all have a place in the day. Otherwise the events
 * come first, because a guess could send a team to lunch at the wrong time.
 */
export function dayOfTeam(snapshot: QbliveSnapshot, teamId: string): DayEntry[] {
  const inOrder = <T extends QbliveScheduledGame | QbliveTimelineEvent>(items: T[]) =>
    [...items].sort((left, right) => compareOptionalSequence(left.sequence, right.sequence));
  const games: DayEntry[] = inOrder(gamesForTeam(snapshot, teamId)).map((game) => ({ game }));
  const events: DayEntry[] = inOrder(
    snapshot.timeline.filter((event) => event.teamIds.length === 0 || event.teamIds.includes(teamId)),
  ).map((event) => ({ event }));
  const all = [...events, ...games];
  const start = (entry: DayEntry) => (entry.game ?? entry.event).scheduledStart;
  const place = (entry: DayEntry) => (entry.game ?? entry.event).sequence;
  if (all.every((entry) => start(entry) !== null)) {
    return all.sort((left, right) => Date.parse(start(left)!) - Date.parse(start(right)!));
  }
  if (all.every((entry) => place(entry) !== null))
    return all.sort((left, right) => place(left)! - place(right)!);
  return all;
}

/**
 * The team's placement in the overall standings, as the Director's own table reports it.
 *
 * Read out of the table rather than recomputed. Director is authoritative for placement, and a
 * client that derived its own rank would contradict the printout at the front desk the first time a
 * tiebreaker mattered.
 */
export function placementForTeam(
  snapshot: QbliveSnapshot,
  teamId: string,
): { rank: number; of: number; table: QbliveDataTable } | null {
  const { standings } = fieldOfTeam(snapshot, teamId);
  // Without an overall table there is one for each pool, with the latest stage first.
  const has = (table: QbliveDataTable) => table.rows.some((row) => row.teamId === teamId);
  const table =
    standings.find((candidate) => candidate.scope === 'overall' && has(candidate)) ?? standings.find(has);
  if (!table) return null;
  const index = table.rows.findIndex((row) => row.teamId === teamId);
  const rankColumn = table.columns.findIndex((column) => column.kind === 'rank');
  const cell = rankColumn === -1 ? null : table.rows[index].cells[rankColumn];
  const rank = typeof cell?.value === 'number' ? cell.value : index + 1;
  return { rank, of: table.rows.length, table };
}

/** Wins and losses, as Director's table words them. */
export function recordForTeam(snapshot: QbliveSnapshot, teamId: string): string | null {
  const table = placementForTeam(snapshot, teamId)?.table;
  const column = table?.columns.findIndex((entry) => entry.kind === 'record') ?? -1;
  const cell = table?.rows.find((row) => row.teamId === teamId)?.cells[column];
  return cell ? cellText(cell) : null;
}

export function placementForPlayer(
  snapshot: QbliveSnapshot,
  playerId: string,
): { rank: number; of: number; table: QbliveDataTable } | null {
  const team = snapshot.teams.find((entry) => entry.players?.some((player) => player.id === playerId));
  const { statistics } = team ? fieldOfTeam(snapshot, team.id) : snapshot;
  for (const table of statistics) {
    if (table.scope === AWARDS) continue;
    const index = table.rows.findIndex((row) => row.playerId === playerId);
    if (index === -1) continue;
    // Players who are tied share a place, which only Director's own column says.
    const place = table.rows[index].cells[table.columns.findIndex((column) => column.kind === 'rank')]?.value;
    return { rank: typeof place === 'number' ? place : index + 1, of: table.rows.length, table };
  }
  return null;
}

/** The whole day's stats for one team: its own line, and its players if they are published. */
export function statsOfTeam(snapshot: QbliveSnapshot, teamId: string): QbliveDataTable[] {
  const day = fieldOfTeam(snapshot, teamId).statistics.filter((table) => table.scope === 'overall');
  const only = (table: QbliveDataTable | undefined, id: string, title: string): QbliveDataTable[] => {
    const rows = table?.rows.filter((row) => row.teamId === teamId) ?? [];
    if (!table || rows.length === 0) return [];
    // The page already says which team this is, and what its record is.
    const keep = table.columns.map((column) => column.kind !== 'team' && column.kind !== 'record');
    return [
      {
        id,
        title,
        scope: table.scope,
        columns: table.columns.filter((_, index) => keep[index]),
        rows: rows.map((row) => ({ ...row, cells: row.cells.filter((_, index) => keep[index]) })),
      },
    ];
  };
  const about = (player: boolean) =>
    day.find((table) => table.rows.some((row) => row.teamId && (row.playerId !== undefined) === player));
  return [...only(about(true), 'players', 'Players'), ...only(about(false), 'team', 'Team stats')];
}

/** Announcements for everybody or for any of these teams, newest first, expired ones removed. */
export function announcementsForTeams(
  snapshot: QbliveSnapshot,
  teamIds: string[],
  now: Date,
): QbliveAnnouncement[] {
  return snapshot.announcements.filter((announcement) => {
    if (announcement.expiresAt && Date.parse(announcement.expiresAt) <= now.getTime()) return false;
    if (announcement.audienceTeamIds.length === 0) return true;
    return announcement.audienceTeamIds.some((id) => teamIds.includes(id));
  });
}

export function playersOf(snapshot: QbliveSnapshot, teamId: string): { id: string; name: string }[] {
  return snapshot.teams.find((team) => team.id === teamId)?.players ?? [];
}

/** Whether the tournament publishes any player-level information at all. */
export function publishesPlayers(snapshot: QbliveSnapshot): boolean {
  return snapshot.teams.some((team) => (team.players?.length ?? 0) > 0);
}

/** A table with only some of its columns. */
export function pick(
  table: QbliveDataTable,
  keep: (column: QbliveDataTable['columns'][number], index: number) => boolean,
): QbliveDataTable {
  const kept = table.columns.map(keep);
  return {
    ...table,
    columns: table.columns.filter((_, index) => kept[index]),
    rows: table.rows.map((row) => ({ ...row, cells: row.cells.filter((_, index) => kept[index]) })),
  };
}

/** The table that one division's places are in: the one for the whole day, or the only one there is. */
export function finalTable(snapshot: QbliveSnapshot): QbliveDataTable | null {
  const overall = snapshot.standings.find((table) => table.scope === 'overall');
  return overall ?? (snapshot.standings.length === 1 ? snapshot.standings[0] : null);
}

/** The scope of the tables that say who gets an award. Only a tournament with final results has any. */
export const AWARDS = 'awards';

export interface Winner {
  teamId: string;
  /** What it won, when groups that never played each other each have a winner. */
  group: string | null;
}

/** One division's teams in first place, read from Director's table. None until that table exists. */
export function champions(snapshot: QbliveSnapshot): Winner[] {
  const table = finalTable(snapshot);
  if (!table) return [];
  const rank = table.columns.findIndex((column) => column.kind === 'rank');
  const first = table.rows
    .filter((row, index) => (rank === -1 ? index === 0 : row.cells[rank]?.value === 1))
    .flatMap((row) => (row.teamId ? [row.teamId] : []));
  // The latest stage comes first, so this is the group each of them finished in.
  const last = first.map((teamId) =>
    snapshot.standings.find(
      (entry) => entry.scope.startsWith('pool:') && entry.rows.some((row) => row.teamId === teamId),
    ),
  );
  // Teams of one group that share first place did play for it. Winners of different groups never met.
  const apart = new Set(last.map((entry) => entry?.id)).size > 1;
  return first.map((teamId, index) => ({ teamId, group: (apart && groupName(last[index])) || null }));
}

/** "Pool A", from "Prelims: Pool A". */
function groupName(table: QbliveDataTable | undefined): string | undefined {
  return (table?.scopeLabel ?? table?.title)?.split(': ').pop();
}
