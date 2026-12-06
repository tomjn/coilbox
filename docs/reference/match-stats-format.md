# Match stats format

A match stats file holds figures worked out once from an analysed replay, so a reader can draw them without the event log or the track. It says what each team owned at every moment of the match and what that was worth. Coilbox, the replay runner and the hub read the same file.

This page is the contract with the hub. It describes version 3. The Rust crate `crates/coilbox-match-stats` (issue #5632) writes it, from the event log and the [track](replay-track-format.md) of one analysis. The design it follows is `docs/superpowers/specs/2026-12-05-replay-unit-state-and-match-stats-design.md`.

## The file

The file is one JSON object, compressed with gzip. Nothing else is in the gzip stream. Keys are in camel case. A reader ignores a key it does not know.

Tables are written as columns. A table with columns `a` and `b` is an object holding two arrays of the same length, and row `i` is `a[i]` and `b[i]`. This keeps a key name from being repeated on every row.

Frames are simulation frames, counted from the start of the match. `framesPerSecond` turns one into a time. Metal and energy are the game's own units.

## Versions

`statsVersion` is 3 in this version. It goes up when a part is added to the file or a part changes what it means. A file with an older `statsVersion` than the reader's is out of date, and the app and the runner make it again from the same log and track with no engine run.

Version 1 has [unit types](#unit-types), [composition](#composition) and [value](#value). Version 2 adds [kills](#kills) and [team unit types](#team-unit-types), and changes nothing in the version 1 parts. Version 3 adds the `mobile` column to [unit types](#unit-types), and changes no other column.

The file is made in parts. Later versions add matchups, battles, advantage, key moments, economy health and first sight, each raising `statsVersion`. A part the writer could not make is left out of the file and named in `missing`.

## In the app

Coilbox keeps one file per analysed match at `content/replay-stats/<game id>.stats.json.gz` in its data folder, beside the stored analysis and track. It makes the file after each analysis that reproduced the match. When a replay's page asks for a file that is missing or has an older `statsVersion`, Coilbox makes it from the stored analysis, the engine's unit list and the track, with no engine run. If the track has gone by then, the older file is used as it is.

A match whose analysis diverged has no file, and neither has one whose counts fail the [checks](#checks). The file is deleted with its analysis. It stays when the track is removed to save space, and the track budget does not count it.

The frontend asks for it with `contentReplayMatchStats` in `src/content/bindings.ts`, which answers the decoded file as `stats`, or `unavailable` with a reason.

## Header

| Key | Type | What it is |
|---|---|---|
| `statsVersion` | integer | The format version, 3 |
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

## Checks

The writer checks its own work before it writes anything. For each team on the log's `game_over` line, the number of `started` rows must equal the engine's `unitsProduced`, and the number of `lost` and `replaced` rows must equal the engine's `unitsDied`. A unit the `game_over` line lists in `dying` had a `unit_destroyed` line and was not yet counted by the engine, so its row is left out of the second count. A file that fails either count is not written.

Gaia and any other team not on the `game_over` line has no engine count, so its rows are not checked.

The writer also refuses a log with no `game_over` line, a log that names a unit definition the list does not hold, and a track that names a unit definition the log's list does not hold. The last means the track is not from the same run as the log.

The number of rows in [kills](#kills) for each team equals the log's `unit_destroyed` lines for that team less its `start_unit_replaced` lines. The measure example below checks this on each match it measures.

A reader that keeps the analysis log can repeat the count check. Nothing else in the file can be checked without the track.

## Sizes

Measured on 6 December 2026 with `cargo run --release -p coilbox-match-stats --example measure`, on copies of the stored analysis, unit definition set and track. "JSON" is the file before gzip and "gzip" is the file as stored and sent.

| Match | Length | Frames | Teams | Unit types | Composition rows | Value samples | Kills rows | Team unit types rows | JSON bytes | gzip bytes |
|---|---|---|---|---|---|---|---|---|---|---|
| Beyond All Reason, the track format page's benchmark, `6e52cd6a04243a12ff259e18e463ffda` | 45.83 minutes | 82,496 | 2 | 101 | 3,516 | 2,750 | 856 | 129 | 517,204 | 65,440 |
| Splinter Faction, `2081096badb8e5a0a4634e7c370c9bb4` | 9.5 minutes | 17,117 | 2 | 27 | 870 | 571 | 218 | 41 | 98,900 | 14,722 |

In version 1, before kills and team unit types, the same matches were 482,556 and 90,355 bytes of JSON, and 54,310 and 11,853 bytes of gzip.

The Splinter Faction row is not the 12.83 minute benchmark the track format page measures. That replay's stored analysis is from logger version 1 and diverged, its track is no longer stored, and the game build it was recorded on, `SplinterFaction $VERSION`, is not installed, so it could not be recorded again. The row is instead the longest Splinter Faction match that had a stored analysis and a track in the profile measured, and its analysis reproduced the match.

The hub takes the file in one request with a limit of 5 MB. The larger file is 65,440 bytes compressed, under 2% of that.

Each file took under 0.1 seconds to compute on an Apple silicon Mac: 110 ms for the Beyond All Reason match and 23 ms for the Splinter Faction one, in a release build. Version 1 took 77 ms and 14 ms.
