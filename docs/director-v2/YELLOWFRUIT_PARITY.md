# YellowFruit parity plan for Director V2

The goal: any tournament someone can run in YellowFruit, they can run in Director V2, and its reports say
the same things. This lists what works now, what is missing, and the order to build the rest.

YellowFruit is a reference for behavior only. It is licensed under the AGPL, so none of its code, text or
design goes into QBSheet. The formulas are defined in
[YELLOWFRUIT_STATS_PARITY.md](../YELLOWFRUIT_STATS_PARITY.md). The older
[YELLOWFRUIT_PARITY.md](../YELLOWFRUIT_PARITY.md) describes the first Director, not this one.

## What works now

| Part of the job             | In Director V2                                                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Teams and players           | Typing, pasting from a spreadsheet, or importing. Grade or year for each player. Small school, JV, undergraduate and Division II marks                                      |
| Import                      | Teams, players, scoring, date, place and question set from `.yft` and QBJ files; teams and players from SQBS files                                                          |
| Ready-made schedules        | Every pool layout YellowFruit offers, 139 in all (see below)                                                                                                                |
| Stages                      | Pools, playoffs, a second regrouping, wild cards, results that carry over or do not, and a one-game final                                                                   |
| Scoring                     | Tossup, power, superpower and neg values, bonuses of any even size, bouncebacks, overtime with or without bonuses, lightning, timed rounds. NAQT, ACF and PACE presets      |
| Packets                     | A name for each round, shown on the schedule, the desk cards and door signs, the Run screen, Scorer and the reports                                                         |
| Forfeits, ties, dropouts    | Forfeits, ties the director settles, and teams that leave during the day                                                                                                    |
| The six YellowFruit reports | Standings, Individuals, Scoreboard, Team detail, Player detail, Round report                                                                                                |
| Reports it does not have    | Head to head, a report on every tossup and bonus in each packet, and Highlights. Strength of opponents and each player's share of the team's points are added to the others |
| Export                      | Linked web pages, SQBS and QBJ                                                                                                                                              |

**The schedule comparison.** The pool sizes and round counts of YellowFruit's 139 ready-made schedules were
compared with what Director offers for the same number of teams. None were missing. One, for 29 teams,
differs only in whether the final counts as a round.

## NAQT registration

NAQT gives hosts a statistics file with the registered teams and players already in it, made for
YellowFruit, SQBS or TJ Sheets. YellowFruit has no separate NAQT feature: it opens that file. Director
reads the YellowFruit and SQBS versions through **Import from a file**.

This has been tested with sample files in both formats, not with a file downloaded from NAQT. Before
calling it done, open a real one.

## What is missing

In the order to build it. The first three can stop someone from switching.

| #   | Missing                               | Why it matters                                                                                             | Done when                                                                                                             |
| --- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1   | Typing a whole box score in Director  | A room that kept score on paper only gets a final score. Its players are missing from Individuals          | A paper scoresheet can be typed in under two minutes, totals that do not add up are pointed out, and it can be edited |
| 2   | Opening a tournament with its games   | Import brings teams across, not schedules or results. A day started in YellowFruit cannot be finished here | A finished `.yft` file opens with every game, and the reports match YellowFruit's own                                 |
| 3   | Building a format by hand             | YellowFruit lets a director set pools, rounds and who advances for anything it does not have ready-made    | Stages, pools and advancement can be edited from any ready-made format, and an impossible one is explained, not saved |
| 4   | Tiebreaker games                      | The director can settle a tie by hand, but the game that settled it is not recorded                        | A tiebreaker can be added, scored in a room, and left out of the averages as YellowFruit does                         |
| 5   | Changing the final order              | Some places are settled off the schedule, by a rule or a disqualification                                  | Any two teams can be swapped with a reason, and the reports show it                                                   |
| 6   | Moving games between rounds           | Rooms can be changed, but not who plays whom or when                                                       | A game can be moved, swapped or added, with a warning when a team would play twice                                    |
| 7   | More kinds of answer                  | YellowFruit allows six tossup values and bonuses with uneven parts. Director has four and even parts       | Every scoring rule YellowFruit accepts can be entered, scored in Scorer and reported                                  |
| 8   | Moderator, scorekeeper and game notes | YellowFruit keeps them with each game                                                                      | Scorer sends them, Director can edit them, and QBJ files carry them                                                   |
| 9   | Saving a `.yft` file                  | Lets a director move back to YellowFruit                                                                   | YellowFruit opens the file with the same standings                                                                    |

A file with rules from row 7 still imports its teams. Its scoring is left out.

## How to prove it

1. **Same formats.** Keep the list of pool sizes and round counts as a test, so a format cannot disappear.
2. **Same numbers.** Open finished `.yft` files, once row 2 exists, and compare every column of the six
   reports with YellowFruit's.
3. **Same files.** Read every exported SQBS and QBJ file back in and compare teams, games and scores. The
   SQBS and QBJ exports have been read back this way with QBSheet's own reader, not yet with SQBS itself.
4. **A real day.** Run one tournament with both programs side by side before telling anyone to switch.
