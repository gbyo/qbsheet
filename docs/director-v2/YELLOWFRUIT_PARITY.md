# YellowFruit parity plan for Director V2

The goal: any tournament someone can run in YellowFruit, they can run in Director V2, and its reports say
the same things. This lists what works now and what still has to be proved.

YellowFruit is a reference for behavior only. It is licensed under the AGPL, so none of its code, text or
design goes into QBSheet. The formulas are defined in
[YELLOWFRUIT_STATS_PARITY.md](../YELLOWFRUIT_STATS_PARITY.md).

## What works now

| Part of the job                           | In Director V2                                                                                                                                                              |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Teams and players                         | Typing, pasting from a spreadsheet, or importing. Grade or year for each player. Small school, JV, undergraduate and Division II marks                                      |
| Import                                    | Teams, players, scoring, date, place and question set from `.yft` and QBJ files; teams and players from SQBS files                                                          |
| Opening a whole tournament                | A `.yft` or QBJ file with its schedule, results and box scores, and a tournament from the first Director. Unplayed games can then be played                                 |
| Formats by hand                           | Pools, regroupings, who advances and how each bracket plays, from any ready-made format or from nothing. One that cannot work is explained and not saved                    |
| Ready-made schedules                      | Every pool layout YellowFruit offers, 139 in all (see below)                                                                                                                |
| Stages                                    | Pools, playoffs, a second regrouping, wild cards, results that carry over or do not, and a one-game final                                                                   |
| Scoring                                   | Any number of tossup values, bonuses with even or uneven parts, bouncebacks, overtime with or without bonuses, lightning, timed rounds. NAQT, ACF and PACE presets          |
| Paper scoresheets                         | A whole box score can be typed and edited, and totals that do not add up are pointed out                                                                                    |
| Tiebreakers, moved games and final places | A tiebreaker is scored in a room and left out of the averages. Games can be moved, swapped or added. Two final places can be traded with a reason                           |
| Moderator, scorekeeper, notes             | Sent by Scorer, edited in Director, and carried in QBJ files                                                                                                                |
| Packets                                   | A name for each round, shown on the schedule, the desk cards and door signs, the Run screen, Scorer and the reports                                                         |
| Forfeits, ties, dropouts                  | Forfeits, ties the director settles, and teams that leave during the day                                                                                                    |
| The six YellowFruit reports               | Standings, Individuals, Scoreboard, Team detail, Player detail, Round report                                                                                                |
| Reports it does not have                  | Head to head, a report on every tossup and bonus in each packet, and Highlights. Strength of opponents and each player's share of the team's points are added to the others |
| Divisions                                 | Separate fields in one tournament, each with its own format, packets, champion, awards and reports. YellowFruit needs a file for each                                       |
| Awards                                    | Top teams and top scorers, with the least share of tossups a scorer must have heard, and the best of each mark                                                              |
| Export                                    | Linked web pages, `.yft`, SQBS and QBJ                                                                                                                                      |

**The schedule comparison.** The pool sizes and round counts of YellowFruit's 139 ready-made schedules were
compared with what Director offers for the same number of teams. None were missing. One, for 29 teams,
differs only in whether the final counts as a round.

## NAQT registration

NAQT gives hosts a statistics file with the registered teams and players already in it, made for
YellowFruit, SQBS or TJ Sheets. YellowFruit has no separate NAQT feature: it opens that file. Director
reads the YellowFruit and SQBS versions through **Import from a file**.

This has been tested with sample files in both formats, not with a file downloaded from NAQT. Before
calling it done, open a real one.

## Known limits

- A game that both teams forfeited is left out of an SQBS file, which has no such result.
- `.yft`, SQBS and QBJ files hold one field, so a tournament with divisions is saved as one file for each.
- A saved `.yft` file holds finished games only. A team with no players gets one called "Unknown player",
  because YellowFruit needs a player for each result.

## What has been proved, and what has not

1. **Same formats: done.** The list of pool sizes and round counts is a test, so a format cannot disappear.
2. **Same files: mostly.** 229 made-up tournaments with 18,264 games were saved as `.yft` and read by the file
   reader of an old copy of YellowFruit, with no difference in wins, losses or ties. That is not the YellowFruit
   program itself. SQBS and QBJ exports have been read back with QBSheet's own reader, not yet with SQBS.
3. **Same numbers: one sample.** A sample `.yft` file opens with every game. Real finished files still have to be
   opened here and every column of the six reports compared with YellowFruit's.
4. **A real day: not yet.** Run one tournament with both programs side by side before telling anyone to switch.
