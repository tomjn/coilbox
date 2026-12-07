# Match stats format

A match stats file holds figures worked out once from an analysed replay, so a reader can draw them without the event log or the track. It says what each team owned at every moment of the match and what that was worth. Coilbox, the replay runner and the hub read the same file.

This page is the contract with the hub. It describes version 9. The Rust crate `crates/coilbox-match-stats` (issue #5632) writes it, from the event log and the [track](replay-track-format.md) of one analysis. The design it follows is `docs/superpowers/specs/2026-12-05-replay-unit-state-and-match-stats-design.md`.

## The file

The file is one JSON object, compressed with gzip. Nothing else is in the gzip stream. Keys are in camel case. A reader ignores a key it does not know.

Tables are written as columns. A table with columns `a` and `b` is an object holding two arrays of the same length, and row `i` is `a[i]` and `b[i]`. This keeps a key name from being repeated on every row.

Frames are simulation frames, counted from the start of the match. `framesPerSecond` turns one into a time. Metal and energy are the game's own units.

## Versions

`statsVersion` is 9 in this version. It goes up when a part is added to the file or a part changes what it means. A file with an older `statsVersion` than the reader's is out of date, and the app and the runner make it again from the same log and track with no engine run.

Version 1 has [unit types](#unit-types), [composition](#composition) and [value](#value). Version 2 adds [kills](#kills) and [team unit types](#team-unit-types), and changes nothing in the version 1 parts. Version 3 adds the `mobile` column to [unit types](#unit-types), and changes no other column. Version 4 adds [battles](#battles) and the `battleRules` header key, and changes nothing in the earlier parts. Version 5 adds [advantage](#advantage), [key moments](#key-moments) and the `advantageRules` header key, and changes nothing in the earlier parts. Version 6 adds [economy](#economy) and the `economyRules` header key, and changes nothing in the earlier parts. Version 7 adds [matchups](#matchups). It also makes economy's `excess` the sum of its stretches' `amount`, which moves a team's total by at most 1 from a version 6 file of the same match, and changes nothing else in the earlier parts. Version 8 adds [awards](#awards), and changes nothing in the earlier parts. Version 9 adds [scouting](#scouting), and changes nothing in the earlier parts.

The file is made in parts. A part the writer could not make is left out of the file and named in `missing`. A column the writer could not fill is named there as the part's key, a dot and the column's key, such as `battles.wreckMetal`, and the part is still in the file.

## In the app

Coilbox keeps one file per analysed match at `content/replay-stats/<game id>.stats.json.gz` in its data folder, beside the stored analysis and track. It makes the file after each analysis that reproduced the match. When a replay's page asks for a file that is missing or has an older `statsVersion`, Coilbox makes it from the stored analysis, the engine's unit list and the track, with no engine run. If the track has gone by then, the older file is used as it is.

A match whose analysis diverged has no file, and neither has one whose counts fail the [checks](#checks). The file is deleted with its analysis. It stays when the track is removed to save space, and the track budget does not count it.

The frontend asks for it with `contentReplayMatchStats` in `src/content/bindings.ts`, which answers the decoded file as `stats`, or `unavailable` with a reason.

## Header

| Key | Type | What it is |
|---|---|---|
| `statsVersion` | integer | The format version, 9 |
| `gameId` | string | The replay's game id, 32 lowercase hex digits, from the track's header |
| `loggerVersion` | integer | The version of the logger that wrote the event log, as stamped on the stored analysis |
| `recorderVersion` | integer | The version of the recorder that wrote the track, from the track's header |
| `framesPerSecond` | integer | Simulation frames a second, from the track's header. 30 in every engine so far |
| `firstFrame` | integer | The frame of the log's `game_start` line, or 0 when the log has none |
| `lastFrame` | integer | The frame of the log's `game_over` line |
| `missing` | array of strings | The keys of the parts this version has that this file does not hold. Empty when every part is there |
| `unitTypes` | object | [Unit types](#unit-types). Absent when named in `missing` |
| `composition` | object | [Composition](#composition). Absent when named in `missing` |
| `value` | object | [Value](#value). Absent when named in `missing` |
| `kills` | object | [Kills](#kills). Absent when named in `missing`, and in a version 1 file |
| `teamUnitTypes` | object | [Team unit types](#team-unit-types). Absent when named in `missing`, and in a version 1 file |
| `battleRules` | object | The rules [battles](#battles) were found with. Present whenever `battles` is |
| `battles` | object | [Battles](#battles). Absent when named in `missing`, and in a file before version 4 |
| `advantageRules` | object | The [rules](#advantage-rules) advantage and key moments were worked out with. Present whenever `advantage` is |
| `advantage` | object | [Advantage](#advantage). Absent in a file before version 5 |
| `keyMoments` | object | [Key moments](#key-moments). Absent in a file before version 5 |
| `economyRules` | object | The [rules](#economy-rules) economy was worked out with. Present whenever `economy` is |
| `economy` | object | [Economy](#economy). Absent in a file before version 6 |
| `matchups` | object | [Matchups](#matchups). Absent in a file before version 7 |
| `awards` | object | [Awards](#awards). Absent when named in `missing`, and in a file before version 8 |
| `scouting` | object | [Scouting](#scouting). Absent when named in `missing`, and in a file before version 9 |

## Unit types

A table of every unit type that any unit of the match was made from, in the order the match first made one. Every other part names a unit type by its row in this table, counting from 0.

| Column | Type | What it is |
|---|---|---|
| `name` | string | The unit definition's key, which is what the game's files call the unit, such as `armpw` |
| `class` | string | What the unit is for. One of `economy`, `defence`, `offence`, `factory`, `builder`, `intelligence`, `transport` and `unclassified`. The rule is the one in `crates/coilbox-unit-class` |
| `metal` | number or `null` | Metal cost. `null` when the definition gave none |
| `energy` | number or `null` | Energy cost. `null` when the definition gave none |
| `icon` | string or `null` | The map icon type the engine drew the unit with. `null` when the definition named none |
| `mobile` | boolean | Whether the unit can move: true for a unit that moves, false for a building. From the definition's `mobile`. Absent in a file before version 3 |

These come from the unit definitions the analysis run's engine had, which the log's `unit_def` lines hold.

## Composition

A table of every change to a team's count of one unit type, in frame order. Changes on one frame are in the order the log wrote them, with one exception. A unit destroyed on the frame it was created can have its `unit_destroyed` line written before its `unit_created` line, and its `started` row still comes first.

| Column | Type | What it is |
|---|---|---|
| `frame` | integer | The frame of the change |
| `team` | integer | The team whose count changed |
| `type` | integer | A row of [unit types](#unit-types) |
| `why` | integer | Why the count changed. See the table below |
| `built` | integer | The change to the team's count of finished units of the type: -1, 0 or 1 |
| `building` | integer | The change to the team's count of units of the type still being built: -1, 0 or 1 |

What a team owned at frame `f` is the sum of `built`, and of `building`, over its rows of that type with a `frame` of `f` or less. A reader finds the last row at or before a frame with a binary search on `frame`.

| `why` | Name | `built` | `building` |
|---|---|---|---|
| 0 | started: a unit was created, and is being built | 0 | 1 |
| 1 | finished: a unit was finished | 1 | -1 |
| 2 | lost: a unit was destroyed. Killed, cancelled, reclaimed and self destructed are all this | -1 or 0 | 0 or -1 |
| 3 | given: a unit went to another team, as a gift or a capture. `team` is the team that lost it | -1 or 0 | 0 or -1 |
| 4 | received: a unit came from another team. It is always the row after its `given` row | 1 or 0 | 0 or 1 |
| 5 | replaced: the game's own script swapped a start unit for another unit. It is no death. The new unit has its own `started` row | -1 or 0 | 0 or -1 |

A lost, given or replaced unit leaves the count it was in. A finished unit leaves `built`, and one still being built leaves `building`. A unit started and finished on the same frame, such as a start unit, has a `started` row and then a `finished` row.

## Value

What each team's units were worth, sampled at a fixed step.

| Key | Type | What it is |
|---|---|---|
| `step` | integer | Frames between two samples. 30 in version 1, so one sample a second |
| `classes` | array of strings | The class of each entry of `alive`'s second level. In version 1 it is the eight classes in the order `unitTypes.class` lists them above |
| `teams` | array of integers | The team of each entry of `alive` and of `production`'s first level, in rising order. A team is here if it had any row in `composition` or any unit being built in the track |
| `alive` | object | `metal` and `energy`, each an array with one entry per team, each of those an array with one entry per class, each of those an array of samples |
| `production` | object | `metal` and `energy`, each an array with one entry per team, each of those an array of samples |

Sample `i` is at frame `firstFrame + i * step`. There are `floor((lastFrame - firstFrame) / step) + 1` samples, so the last sample is at `lastFrame` or up to `step - 1` frames before it. A sample holds the state at the end of its frame, after every composition row on that frame.

Every value is an integer, rounded to the nearest whole unit of metal or energy. Metal and energy are kept apart, because no exchange rate between them is agreed across games.

- `alive[resource][team][class][i]` is the cost of the team's finished units of that class that were alive at sample `i`. It is the running sum of `built` times the unit type's cost, over the composition. A unit type whose cost is `null` adds nothing.
- `production[resource][team][i]` is the cost of the team's units still being built at sample `i`, each counted as its build progress times its cost. A unit half built counts for half its cost. Build progress comes from the track's status keys, in a straight line between keys, and a unit's team from the track's team keys.

## Kills

A table of every unit lost, in the order of the composition's `lost` rows, so in frame order. There is one row for each `lost` row and for nothing else. A unit given to another team is not lost, and nor is a start unit the game's script replaced.

| Column | Type | What it is |
|---|---|---|
| `frame` | integer | The frame the unit died on |
| `unit` | integer | The engine's id of the unit that died |
| `type` | integer | A row of [unit types](#unit-types) |
| `team` | integer | The team that lost it, which is the team that held it when it died |
| `killer` | integer or `null` | The engine's id of the unit that killed it. `null` where the engine named none, which is how it reports a cancelled build, a self destruct and most reclaims |
| `killerType` | integer or `null` | The killer's row of [unit types](#unit-types). `null` where the engine named none |
| `killerTeam` | integer or `null` | The killer's team. `null` where the engine named none. It can be `team` itself |
| `metal` | integer | The metal value lost: what had been built of the unit, which is its cost times its build progress when it died |
| `energy` | integer | The energy value lost, worked out the same way |

A finished unit counts for its whole cost, and a unit half built counts for half. Build progress comes from the track's status keys at the frame the unit died, or at its last frame in the track if that is the frame before. A unit the track does not hold counts for nothing. A unit type whose cost is `null` counts for nothing too. Values are rounded to the nearest whole unit.

The engine gives a dead unit's id to a later unit, so `unit` and `killer` are not unique over a match. A unit is its id together with the frames it was alive, and the track has both. To sum one unit's kills, take the rows whose `killer` is its id and whose `frame` is from its first frame to its last. This is how the unit card matches a unit.

A reader sums the rows up to any frame for a team's units lost and value lost, using `team`, and for its units killed and value killed, using `killerTeam`. [Team unit types](#team-unit-types) counts a kill only when it was of another team's unit, and a reader that wants the same figures leaves out rows where `killerTeam` is `team`.

## Team unit types

What each team did with each unit type over the whole match. There is one row for each team and unit type that had a [composition](#composition) row, a kill or any damage, in order of team and then type.

| Column | Type | What it is |
|---|---|---|
| `team` | integer | The team |
| `type` | integer | A row of [unit types](#unit-types) |
| `built` | integer | Units of the type the team finished: its `finished` rows in the composition |
| `lost` | integer | Units of the type the team lost: its rows in [kills](#kills), which are its `lost` rows in the composition |
| `kills` | integer | Rows in kills with this `killerTeam` and `killerType`, where the unit killed was another team's |
| `killedMetal` | integer | The sum of `metal` over those kills |
| `killedEnergy` | integer | The sum of `energy` over those kills |
| `damageDealt` | integer | Damage the team's units of the type dealt, from the log's `unit_damage` lines, rounded |
| `damageTaken` | integer | Damage the team's units of the type took, worked out the same way |

Damage follows the rule the logger's `unit_damage` line uses. Each hit counts for at most the target's maximum health. Damage taken includes every hit. Damage dealt leaves out hits on the unit itself, on an ally, and hits with no attacker.

## Matchups

What each team's units of one type did to each other team's units of one type over the whole match. There is one row for each pair of attacker team and type against victim team and type that made a kill, or that the log's `unit_type_damage` line holds. Rows are in order of `team`, `type`, `targetTeam` and then `targetType`.

| Column | Type | What it is |
|---|---|---|
| `team` | integer | The attacker's team |
| `type` | integer | The attacker's row of [unit types](#unit-types) |
| `targetTeam` | integer | The victim's team. Never `team` |
| `targetType` | integer | The victim's row of [unit types](#unit-types) |
| `damage` | integer | Damage the attacker's units of `type` dealt to the victim's units of `targetType`, rounded to a whole number. Absent when the log has no `unit_type_damage` line, and then `missing` names `matchups.damage` |
| `kills` | integer | Rows in [kills](#kills) with this `killerTeam`, `killerType`, `team` and `type` |
| `killedMetal` | integer | The sum of `metal` over those kills |
| `killedEnergy` | integer | The sum of `energy` over those kills |

Kills and value killed come from [kills](#kills), counted as [team unit types](#team-unit-types) counts them: a kill where the engine named the killer's team and type, of another team's unit. So the rows of one `team` and `type` add up to its `kills`, `killedMetal` and `killedEnergy` in team unit types. The logger's `unit_type_damage` line also counts kills, and the part does not use those. It leaves out a kill of an allied team's unit, which kills counts, and only kills has the value of what was killed. In the Splinter Faction match under [sizes](#sizes) the two agree on all 71 pairs.

Damage comes from the `unit_type_damage` line, which the logger writes once, at game over, from version 10. It follows the rule of [team unit types](#team-unit-types)' `damageDealt`, so the rows of one `team` and `type` add up to its `damageDealt` there, give or take rounding: each pair is rounded on its own, and the line rounds each pair to a tenth first. A log from before logger version 10 has no such line, so its file has kills and value killed and no `damage`.

A pair that only did damage has 0 kills. A pair with less than half a point of damage and no kill has a row with 0 in both.

## Awards

Which teams destroyed, produced, took and waited the most. There is one row for each place in each award, in the order of the table below and then best first. An award nobody earned has no row. These are the awards the replay page showed before version 8, when it worked them out from the analysis itself. A replay whose game recorded its own awards shows those, and they are not in this file.

| Column | Type | What it is |
|---|---|---|
| `award` | string | The award, one of the ids below |
| `place` | integer | 1 is first. Teams with the same score share a place, and the next place after two firsts is 3 |
| `team` | integer | The team that holds the place |
| `score` | number or `null` | What the team scored, in the award's unit below. Not rounded. `null` for `everything` |

The part also has `unpriced`, an integer: the finished units of another side that were destroyed and whose type has no metal cost. They count nothing towards the three kill awards.

| Award | Places | Score | What wins it |
|---|---|---|---|
| `economyKilled` | 3 | metal | The metal cost of the other sides' finished economy buildings it destroyed. A unit of the economy class that can move is not a building |
| `fightingKilled` | 3 | metal | The metal cost of the other sides' finished offence and defence units it destroyed |
| `efficiency` | 3 | metal per metal | The metal cost of every finished unit of another side it destroyed, divided by the `metalUsed` the `game_over` line gives it. A team that spent nothing has no score |
| `produced` | 1 | metal | `metalProduced` on the `game_over` line |
| `damageTaken` | 1 | damage | `damageReceived` on the `game_over` line |
| `noKill` | 1 | seconds | Its longest time without destroying a unit of another side, from `firstFrame` |
| `everything` | 1 | `null` | Being alone in first place in all six of the others |

A score of 0 wins nothing. A unit counts as a kill for the team the log's `unit_destroyed` line names as `attackerTeam`, when that team is on a different side from the unit's team. A unit still being built when it was destroyed counts towards no kill award, as it had not cost its price yet, and it still ends the killer's wait for a kill. Kills by Gaia, and of Gaia's units, count for nothing.

The time without a kill runs from `firstFrame`, or from the team's last kill, to `lastFrame`. A team stops waiting on the frame it has no units left, so the first team knocked out of a match does not win it by sitting out the rest. A kill made after that, by a shot already in the air, ends no wait. A team that never had a unit has no score. Seconds are frames divided by `framesPerSecond`.

The part needs the track's teams, which say which side each team is on, and the costs and classes of the unit definitions, which a file made from the track alone takes from the track's unit types. The engine's totals come from the log's `game_over` line. A track that lists no teams leaves the part out and names `awards` in `missing`.

## Scouting

When each side first saw what its enemies had (issue #5747). A side is an ally team, and Gaia is no side. The part has two tables, `types` and `teams`. A frame in either is `null` where the side never saw the thing.

`types` has one row for each side and each unit type that a team of another side had a [composition](#composition) row for, in order of side and then type. A type no enemy unit of which was ever seen still has a row, with `null` in both frames.

| Column | Type | What it is |
|---|---|---|
| `side` | integer | The ally team that saw it |
| `type` | integer | A row of [unit types](#unit-types) |
| `seen` | integer or `null` | The first frame the side had a unit of the type in line of sight while a team of another side held it |
| `radar` | integer or `null` | The first frame the side had one on radar. The engine puts a unit on radar whenever it is in line of sight, so this is never later than `seen`. It is earlier only when a radar found the unit before anything saw it |

`teams` has one row for each side and each team of another side, in order of side and then team.

| Column | Type | What it is |
|---|---|---|
| `side` | integer | The ally team that saw it |
| `team` | integer | The enemy team |
| `startUnit` | integer or `null` | The first frame the side had the team's start unit in line of sight |
| `building` | integer or `null` | The first frame the side had any of the team's buildings in line of sight. A unit still being built counts |

The first frame a side saw any enemy building is the least `building` over its rows.

Sight comes from the track's [sight](replay-track-format.md#sight) columns. The recorder samples sight on the frames it samples units, so a frame here can be a little after the engine's own first sight. A unit counts for the team that held it on the frame it was seen.

A start unit is one the log's `unit_created` line marks `startUnit`, or one a `start_unit_replaced` line names as `by`. So a start unit a game upgrades by replacing it is still the start unit. A building is a unit whose type has `mobile` false in [unit types](#unit-types).

A track from before recorder version 11 may hold no sight. The part is then left out and `missing` names `scouting`.

## Battles

The fights of the match. A battle is a group of kills and damage close together in place and time. A single unit picked off far from anything else is not one.

### How a battle is found

The event log's `damage` lines give the damage each team did to another's, added up on a grid over the map for each stretch of `damageFrames` frames. The grid's size is in the log's header, and a cell is one 256th of the map's longer side. The log's `unit_destroyed` lines give each death's frame, place and killer.

1. The map is cut into squares `cell` elmos across, counted from the map's north west corner, and time into the log's stretches.
2. A square in one stretch is active when the damage one team did to another in it comes to `minCellDamage` or more, or when a unit was killed in it by another team's unit. Damage a team did to itself, and damage with no attacker, count for nothing. The damage is placed at the middle of the log's grid cell it fell in, and a kill at the place the unit died.
3. Two active squares join when they touch, at a side or a corner, and the first frames of their stretches are at most `quietFrames` apart. Joining carries on through every square joined, so a fight that moves stays one battle. A battle ends once its area has had nothing active for `quietFrames` frames.
4. A group of joined squares is a battle when it holds at least `minDeaths` kills.

Only units killed by another team's unit are a battle's losses. A cancelled build, a self destruct, a reclaim and a kill by the unit's own team are in [kills](#kills) but in no battle.

### Rules

`battleRules` holds the values the file's battles were found with, so a reader knows what counted as a battle. They were chosen by reading the battles found in the two matches under [sizes](#sizes), and a later version may change them. Distances are in elmos, the engine's unit of length on the map.

| Key | Type | Value in version 4 | What it is |
|---|---|---|---|
| `damageFrames` | integer | 450 | Frames in one of the log's damage stretches, from the log's header |
| `cell` | integer | 384 | The side of the squares the map is cut into |
| `quietFrames` | integer | 900 | How long a battle's area has to have nothing active for the battle to end. With stretches of 450 frames, one quiet stretch between two keeps them one battle and two end it |
| `minCellDamage` | number | 2000 | The damage in one square in one stretch that makes it active |
| `minDeaths` | integer | 2 | The kills a battle needs |
| `margin` | integer | 256 | How far outside a battle's box a unit or a wreck still counts as in its area |
| `presenceFrames` | integer | 150 | How long a unit has to be in the area to count as one its team had there |
| `sampleStep` | integer | 30 | Frames between two looks at where the units are |

### Columns

A table with one row for each battle, in order of `start`. Every other table in the part names a battle by its row here, counting from 0.

| Column | Type | What it is |
|---|---|---|
| `start` | integer | The first frame of the battle: the earliest kill in it, or the first frame of the earliest damage stretch in it |
| `end` | integer | The last frame of the battle: the latest kill in it, or the last frame of the latest damage stretch in it, and never after `lastFrame` |
| `minX`, `minZ`, `maxX`, `maxZ` | integer | The battle's area, as a box on the map in elmos. `x` runs west to east and `z` north to south, both from the map's north west corner, as the engine's own positions do. The box holds every log grid cell its damage fell in and every place a unit was killed in it |
| `wreckMetal` | integer or `null` | The metal of the wrecks left in the area: features that appeared from `start` to `end`, lay within `margin` of the box and were still there at `end`. Each counts for the metal it held when it appeared. `null` when the track holds no feature metal, which is a track from before recorder version 8, and then `missing` names `battles.wreckMetal` |
| `teams` | object | [Battle teams](#battle-teams) |
| `types` | object | [Battle unit types](#battle-unit-types) |

Boxes of two battles can overlap. Two fights in one place at different times are two battles, and two fights at once can join where they come within a square of each other.

### Battle teams

One row for each team in each battle, in order of battle and then team. A team is in a battle when it lost a unit there, did or took damage there, or had a unit there.

| Column | Type | What it is |
|---|---|---|
| `battle` | integer | A row of the battles table |
| `team` | integer | The team |
| `lost` | integer | The team's units killed by another team in the battle |
| `lostMetal` | integer | The sum of `metal` over those units' rows in [kills](#kills) |
| `lostEnergy` | integer | The sum of `energy` over the same rows |
| `damageDealt` | integer | Damage the team did to other teams in the battle's active squares, from the log's `damage` lines, rounded |
| `damageTaken` | integer | Damage the team's units took from other teams there, worked out the same way |
| `present` | integer | The team's units in the battle: each unit lost in it, and each unit the track has within `margin` of the box for at least `presenceFrames` frames between `start` and `end` |
| `presentMetal` | integer | The metal those units were worth, each its cost times its build progress at its last look in the area, rounded |
| `presentEnergy` | integer | The energy they were worth, worked out the same way |

A unit's place is looked at every `sampleStep` frames from `start`, and it counts as in the area for `sampleStep` frames at each look that finds it there. A unit that drives through the area in a few seconds is not counted, and a unit that fights from further than `margin` outside the box, such as artillery or aircraft, is not counted either. So a team can have dealt damage in a battle and have `present` 0. A unit lost in the battle always counts, with the team that lost it.

### Battle unit types

One row for each team and unit type in each battle that lost or had a unit of the type, in order of battle, team and type.

| Column | Type | What it is |
|---|---|---|
| `battle` | integer | A row of the battles table |
| `team` | integer | The team |
| `type` | integer | A row of [unit types](#unit-types) |
| `lost` | integer | The team's units of the type lost in the battle |
| `present` | integer | The team's units of the type in the battle, counted as `present` is |

The rows of one battle and team add up to its `lost` and `present` in battle teams.

## Advantage

Which side was ahead over the match: each side's share of what all sides had, sampled at a fixed step.

A side is an ally team: the teams that fought together. The track's info chunk says which ally team each team is on, and Gaia's team, which the log's header names, is no side. A match can have more than two sides.

| Key | Type | What it is |
|---|---|---|
| `sides` | array of integers | Each side's ally team, in rising order. Every other array in the part has one entry for each side, in this order |
| `teams` | array of arrays of integers | The teams on each side, in rising order |
| `army` | array of arrays of integers | Each side's share of all sides' army value: side, then sample |
| `economy` | array of arrays of integers | Each side's share of all sides' economy value: side, then sample |
| `metalIncome` | array of arrays of integers | Each side's share of all sides' metal income: side, then sample. Absent when the track has no team numbers, and then `missing` names `advantage.metalIncome` |
| `energyIncome` | array of arrays of integers | Each side's share of all sides' energy income, the same way. Absent with `metalIncome`, and then `missing` names `advantage.energyIncome` |

Sample `i` is at frame `firstFrame + i * advantageRules.step`, and there are `floor((lastFrame - firstFrame) / advantageRules.step) + 1` samples. The step is a whole number of [value](#value) steps, so sample `i` is value sample `i * advantageRules.step / value.step`.

A share is an integer in ten thousandths: 10,000 is the whole and 5,000 is half. At every sample the sides' shares add up to exactly 10,000. Each side gets the whole ten thousandths of its exact share, rounded down, and the ten thousandths left over go one each to the sides that lost most by rounding down, the earlier side first on a tie. When every side's amount is 0, as at the start of a match, the sides share the whole equally, because no side is ahead.

What each share is of:

- Army value is the metal of the side's finished, living units of the `offence` and `defence` classes, from `value.alive.metal`. It is the grids' army column, so a chart of shares agrees with the grids.
- Economy value is the metal of the side's finished, living units of the `economy` class, the same way. Every other class is in neither.
- Metal income and energy income are the side's teams' income numbers in the track's [team numbers](replay-track-format.md#team-numbers), codes 3 and 19, at the sample's frame. A team with no track for the code in a window had 0. A track from before recorder version 4 holds no team numbers.

## Key moments

The moments the lead in army value changed most. A table with one row for each moment, largest swing first.

| Column | Type | What it is |
|---|---|---|
| `frame` | integer | The sample in the stretch at which the side's army share rose most since the sample before it. This is where to mark the moment on a timeline |
| `start` | integer | The frame of the sample the swing was measured from |
| `end` | integer | The frame of the sample the swing was measured to, `advantageRules.stretch` frames after `start` |
| `side` | integer | The ally team of the side that gained, one of `advantage.sides` |
| `swing` | integer | How much the side's `army` share rose from `start` to `end`, in ten thousandths |
| `battle` | integer or `null` | The row of [battles](#battles) being fought between `frame - advantageRules.step` and `frame`. When several were, the one in which the most metal was lost, the earlier on a tie. `null` when none was, as when a side built its army up faster than the other |

How the moments are chosen:

1. Every stretch of `stretch` frames between two samples is a candidate for each side whose army share rose by at least `minSwing` over it.
2. A stretch counts only when all sides' army value together, at both its ends, is at least `minArmy` ten thousandths of the most it was at any sample of the match. A few units early in a match move the shares a long way, and this leaves those out.
3. Candidates are taken largest swing first, then earliest `end`, then earliest side, and one is kept unless its stretch overlaps the stretch of a moment already kept. Stretches that only touch at one end do not overlap.
4. At most `moments` are kept. A quiet match can have fewer, or none.

Two moments can be in the same battle. A long battle can turn more than once, and in a long match one battle can last most of the late game.

### Advantage rules

`advantageRules` holds the values the file's advantage and key moments were worked out with. They were chosen by reading the moments found in the two matches under [sizes](#sizes) against their kills, value and battles, and a later version may change them.

| Key | Type | Value in version 5 | What it is |
|---|---|---|---|
| `step` | integer | 150 | Frames between two samples of advantage, so one every 5 seconds |
| `stretch` | integer | 1800 | Frames a swing is measured over, so 60 seconds |
| `moments` | integer | 5 | The most key moments kept |
| `minSwing` | integer | 500 | The least rise in army share, in ten thousandths, that is a key moment |
| `minArmy` | integer | 2000 | The least army value of all sides together at both ends of a stretch, in ten thousandths of the most they had at any sample |

## Economy

Where each team's economy let it down: when it stalled on metal or energy, what it lost because its storage was full, when its factories stood idle and how many of its builders had no work. Every team but Gaia's is in it.

All times in this part are in frames. Divide by `framesPerSecond` for seconds.

| Key | Type | What it is |
|---|---|---|
| `teams` | array of integers | Every team but Gaia's, in rising order. Every total below has one entry for each team, in this order |
| `stallFrames` | object | `metal` and `energy`, each an array of integers: the frames the team was [stalled](#stalls) on that resource. Absent when the track has no team numbers, and then `missing` names `economy.stallFrames` |
| `excess` | object | `metal` and `energy`, each an array of integers: the whole metal or energy the team [lost to full storage](#lost-to-full-storage). Absent with `stallFrames`, and then `missing` names `economy.excess` |
| `excessFrames` | object | `metal` and `energy`, each an array of integers: the frames in which the team lost any. Absent with `stallFrames`, and then `missing` names `economy.excessFrames` |
| `factoryFrames` | array of integers | The frames of the team's finished factories, added up over its factories. Two factories for 100 frames are 200 |
| `idleFactoryFrames` | array of integers | The frames of those in which a factory was [idle](#idle-factories), added up the same way. It is the sum of the team's idle factory stretches |
| `builderFrames` | array of integers | The frames of the team's finished [builders](#idle-builders), added up over its builders, as the samples of `idleBuilders` count them |
| `idleBuilderFrames` | array of integers | The frames of those in which a builder had no work, counted the same way |
| `idleBuilders` | array of arrays | The share of the team's finished builders with no work, in ten thousandths: team, then sample. 10,000 is all of them. `null` at a sample where the team had no finished builder |
| `stretches` | object | The [stretches](#stretches): a table with a row for each stall, loss to full storage and idle factory |

Sample `i` of `idleBuilders` is at frame `firstFrame + i * economyRules.builderStep`, and there are `floor((lastFrame - firstFrame) / economyRules.builderStep) + 1` samples.

A team with no factory has 0 in `factoryFrames` and `idleFactoryFrames`. A team with no builder has 0 in `builderFrames` and `null` at every sample of `idleBuilders`.

### Stretches

A table with one row for each stretch, in order of `start`, then `team`, then `kind`.

| Column | Type | What it is |
|---|---|---|
| `team` | integer | The team, one of `teams` |
| `kind` | integer | What happened: 0 stalled on metal, 1 stalled on energy, 2 metal lost to full storage, 3 energy lost to full storage, 4 a factory idle |
| `start` | integer | The stretch's first frame |
| `end` | integer | The first frame after it, so the stretch is `end - start` frames long |
| `unit` | integer or `null` | For an idle factory, the engine's unit id of the factory. The engine hands ids out again, so the id names the factory only while it lives. `null` for every other kind |
| `amount` | integer or `null` | For a loss to full storage, the whole metal or energy lost in the stretch. `null` for every other kind |

The stretches of one team and kind add up to its total: kinds 0 and 1 to `stallFrames`, 2 and 3 to `excessFrames` and `excess`, and 4 to `idleFactoryFrames`. A team with no team numbers has no stretch of kinds 0 to 3.

### Stalls

A team stalls on a resource when its units ask for more than it has, so they build slower or stop. The track's [team numbers](replay-track-format.md#team-numbers) give what the team held (code 0 for metal, 16 for energy), its pull (2 and 18), which is what its units asked for, and its income (3 and 19).

Time is cut into steps of `economyRules.step` frames from `firstFrame`. A team stalled on a resource for a whole step when, on any frame of the step, its pull was above its income and it held less than its units ask for in `economyRules.stallPullFrames` frames. The engine adds pull and income up over 30 frames, so that is `pull / 30 * stallPullFrames`. Consecutive stalled steps are one stretch.

### Lost to full storage

The team numbers' excess (codes 8 and 24) is what the engine threw away because the team's storage was full, added up over 30 frames. A step's loss is the excess of each of its frames divided by 30, added up. A step counts when its loss is at least `economyRules.minExcess`, and consecutive steps that count are one stretch. `excess` adds up the steps that count.

The engine reports pull, income and excess once a second for the second before, so a stretch can start up to a second after what caused it.

### Idle factories

A factory is a unit type that does not move and has a build menu: the `factory` class. A finished factory is busy from the frame the event log's `unit_created` line names it as a unit's `builder` until that unit is finished or destroyed, and idle at every other frame until it is destroyed or the match ends. A factory waiting for metal or energy is busy. An idle stretch counts only when it is at least `economyRules.minFactoryIdle` frames long, as a factory is idle for a few frames between one unit and the next.

A unit destroyed on the frame it was created can have its `unit_destroyed` line before its `unit_created` line. Such a unit does not make its factory busy. A factory given to another team ends its stretch on the old team and starts one on the new.

### Idle builders

A builder is a unit type of the `builder` class, which is anything that builds and is not a factory, nano turrets included. At each sample, a team's finished builders are its units of those types that exist at the frame and have their build progress at full. A builder has no work when the track's builder work for it, its target track with weapon number 0, has no key at or before the frame or its last key is of kind 0. Reclaiming, repairing, resurrecting, capturing and terraforming are all work.

`builderFrames` is the count of finished builders at each sample times `builderStep`, added up, and `idleBuilderFrames` the same for those with no work.

### Economy rules

`economyRules` holds the values the file's economy was worked out with. They were chosen by reading the two matches under [sizes](#sizes), and a later version may change them.

| Key | Type | Value in version 7 | What it is |
|---|---|---|---|
| `step` | integer | 30 | Frames in one step of stalls and losses to full storage, so one second. The engine adds a team's economy up once a second, so a shorter step would not show more |
| `stallPullFrames` | integer | 1 | How near to nothing counts as a stall: the team held less than its units ask for in this many frames |
| `minExcess` | integer | 1 | The least metal or energy lost in a step for the step to count. The team numbers may be up to half a unit off, so less is not a loss |
| `minFactoryIdle` | integer | 90 | The shortest idle stretch of a factory that counts, so 3 seconds |
| `builderStep` | integer | 150 | Frames between two samples of `idleBuilders`, so one every 5 seconds |

Why these values:

- In the Splinter Faction match below, energy held swings by 100 or more within a second as units take it and income arrives, so a team can hold 50 and still pay for everything. In its first stall, from 5:54 to 6:08, the team held under 8 energy on at least one frame of every second. Held below one frame's pull catches those, and every one of the 140 stalled seconds it found was followed by an economy update in which the engine paid the team's units less than they asked for, which is the engine's own sign of a stall. The engine paid short in 6 other seconds.
- A fixed amount would not fit both games and every stage of a match, as a late game asks for hundreds a frame and an early one for a few.
- Neither AI in the Beyond All Reason match below held less than 200 metal or 20 energy while its pull was above its income, and the rule finds one second of energy stall in 45 minutes. The engine paid that match's energy short in 1,075 seconds without a stall, while the team held energy, so pull above expense alone is not a stall there.
- In the Beyond All Reason match, the factories stood idle between two units for 1 to 3 seconds 249 times, and for longer 20 times, up to 592 seconds. The short gaps are the AI giving the next order.

Zero-K pays income through its own Lua. These figures have not been checked on a Zero-K match, so a stall or loss there rests on the engine's numbers matching what the game pays.

## Checks

The writer checks its own work before it writes anything. For each team on the log's `game_over` line, the number of `started` rows must equal the engine's `unitsProduced`, and the number of `lost` and `replaced` rows must equal the engine's `unitsDied`. A unit the `game_over` line lists in `dying` had a `unit_destroyed` line and was not yet counted by the engine, so its row is left out of the second count. A file that fails either count is not written.

Gaia and any other team not on the `game_over` line has no engine count, so its rows are not checked.

The writer also refuses a log with no `game_over` line, a log that names a unit definition the list does not hold, and a track that names a unit definition the log's list does not hold. The last means the track is not from the same run as the log.

The number of rows in [kills](#kills) for each team equals the log's `unit_destroyed` lines for that team less its `start_unit_replaced` lines. The measure example below checks this on each match it measures.

A reader that keeps the analysis log can repeat the count check. Nothing else in the file can be checked without the track.

## Sizes

Measured on 6 December 2026 with `cargo run --release -p coilbox-match-stats --example measure`, in version 8. The Beyond All Reason row is from copies of the stored analysis, unit definition set and track. The Splinter Faction row is from a log and track recorded again with logger version 10 and recorder version 8, kept by `a_recorded_track_gives_the_unit_types_the_log_gives` with `COILBOX_UNIT_TYPES_KEEP_LOG` and `COILBOX_UNIT_TYPES_KEEP_TRACK`. "JSON" is the file before gzip and "gzip" is the file as stored and sent.

| Match | Length | Frames | Teams | Unit types | Composition rows | Value samples | Kills rows | Team unit types rows | Battles | Key moments | Economy stretches | Matchups rows | JSON bytes | gzip bytes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Beyond All Reason, the track format page's benchmark, `6e52cd6a04243a12ff259e18e463ffda` | 45.83 minutes | 82,496 | 2 | 101 | 3,516 | 2,750 | 856 | 129 | 21 | 5 | 90 | 312 | 561,538 | 79,208 |
| Splinter Faction, `2081096badb8e5a0a4634e7c370c9bb4` | 9.5 minutes | 17,117 | 2 | 27 | 870 | 571 | 218 | 41 | 4 | 4 | 33 | 71 | 109,999 | 18,586 |

Each has 9 award rows. In version 7, before awards, they were 561,199 and 109,673 bytes of JSON, and 79,014 and 18,418 bytes of gzip. In version 6, before matchups, they were 554,686 and 108,006 bytes of JSON, and 77,373 and 17,929 bytes of gzip, the Splinter Faction one from its logger version 8 log and recorder version 5 track. In version 5, before economy, the same matches were 546,510 and 105,624 bytes of JSON, and 75,100 and 17,194 bytes of gzip. In version 4, before advantage and key moments, the same matches were 524,114 and 100,729 bytes of JSON, and 67,421 and 15,349 bytes of gzip. In version 3, before battles, the same matches were 517,204 and 98,900 bytes of JSON, and 65,440 and 14,722 bytes of gzip. In version 1, before kills and team unit types, they were 482,556 and 90,355 bytes of JSON, and 54,310 and 11,853 bytes of gzip.

The Beyond All Reason track was recorded before recorder version 8 and holds no feature metal, so its file names `battles.wreckMetal` in `missing`. Its log is from before logger version 10, so the file names `matchups.damage` too, and its matchups have kills and value killed only. The Splinter Faction track is from recorder version 8, and its four battles left wrecks worth 12, 40, 2 and 24 metal. Its log is from logger version 10, so its file has every part and `missing` is empty. `cargo run --release -p coilbox-match-stats --example battles` prints a match's battles, and checks them against the units killed by another team in the log. `--example moments` prints its key moments, with each side's army value, share and metal lost over each moment's stretch. `--example economy` prints each team's economy totals and stretches, checks each stall against the engine paying a team short, and counts the builders that have builder work in the track.

Both tracks hold team numbers, from recorder versions 4 and 8, so both files have the income shares, the stalls and the losses to full storage. Of the builders in each track, 138 of 158 in the Beyond All Reason match and 36 of 39 in the Splinter Faction one's recorder version 5 track have any builder work, and the rest never had any.

The Splinter Faction row is not the 12.83 minute benchmark the track format page measures. That replay's stored analysis is from logger version 1 and diverged, its track is no longer stored, and the game build it was recorded on, `SplinterFaction $VERSION`, is not installed, so it could not be recorded again. The row is instead the longest Splinter Faction match that had a stored analysis and a track in the profile measured, and its analysis reproduced the match. Version 7 records the same replay again, on the same engine and game.

The hub takes the file in one request with a limit of 5 MB. The larger file is 79,014 bytes compressed, under 2% of that.

Each file took under half a second to compute on an Apple silicon Mac: 427 ms for the Beyond All Reason match and 75 ms for the Splinter Faction one, in a release build, measured with a load average of 3 from other work. Version 6 took 431 ms and 75 ms. Finding battles reads the track a second time for the units in each battle's area, the income shares read it a third time for the team numbers, and economy reads it twice more, for the team numbers of every frame and for the builders. Version 5 took 278 ms and 48 ms. Version 4 took 196 ms and 34 ms. Version 3 took 110 ms and 23 ms, and version 1 took 77 ms and 14 ms.
