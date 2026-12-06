# Replay analysis: unit state, match stats and battles

2026-12-05. Design for the next iteration of replay analysis, in Coilbox, the replay runner and the hub.

A replay page can play a match back on a map and chart the engine's own totals. It cannot say what a player owned at ten minutes, who won a fight, or whether a unit was cloaked. sparkezel's Zk-Web-Replay-Tool (https://github.com/sparkezel/Zk-Web-Replay-Tool) shows most of that for Zero-K. This design catches up with it for every game Coilbox analyses, adds analysis neither tool has, and stores the results so the hub can show them without doing the work again.

## What sparkezel's tool does that we do not

His tool works the way ours does. It plays the replay back in a headless engine and a Lua widget writes what it sees. It samples units every 6 frames where our recorder samples every 3, and it reads Zero-K's own rules parameters, so it only works on Zero-K. The difference is in what is recorded for each unit and what is worked out afterwards.

| Area | His tool | Coilbox today |
|---|---|---|
| Unit state in each sample | Cloak, shield charge, EMP, slow, on fire, disarmed, stockpile | Health, build progress, switched on |
| Facts about each unit type in the file | Cost, health, icon type, cloak and shield radius | Name and footprint |
| Map | Zoom and pan, health, build bars, state dots, shield and cloak circles, arrows to targets, a unit card with kills | Fixed to its box. Icons or footprints. Build progress as opacity. Health is decoded and not drawn |
| Figures at the clock's time | Value by kind, units, units lost, value lost, value killed, for each team | The engine's totals at the clock's time, and a chart of living unit value |
| Side against side | Bars sharing out value, income and value killed | None |
| What a player owned | A tile for each unit type with how many are alive, in production and lost | None |

His "battle stats" is a comparison of two sides over the whole match. Nothing in his code finds a fight.

Coilbox already has things his tool lacks: playing backward, a 3D view, projectiles, heat layers, build orders, the check that a run reproduced the match, the runner, and playback in the engine.

No code comes from his repository. It is GPL v2 and this design takes ideas only.

## The three stores

Each store has one job.

| Store | Written by | Holds | Changes here |
|---|---|---|---|
| Event log | The logger gadget | What happened: units created, finished, destroyed and given, damage, transfers | Logger version 10 adds one kind |
| Track | The recorder gadget, thinned by `coilbox-track-thin` | Where everything was and what state it was in | Recorder version 6 adds columns. The format version stays 1 |
| Match stats file | A new Rust crate, from the log and the track | Everything worked out from the other two | New |

### Why a third store

The hub cannot work this out itself. Its jobs have 80 seconds and 256 MB, and it reads only the first 96 bytes of a track. Today the living value chart is computed twice, in TypeScript in Coilbox and in PHP on the hub. Every figure in this design would have to be written a third time for the runner.

A match stats file is computed once, in Rust, by a crate with no Tauri dependency. The app runs it after an analysis. The runner runs it after a claim. The hub stores the result and both Coilbox's page and the hub's page draw from the same shape.

Two alternatives were considered and rejected.

- The browser computes everything from the track. A figure at one moment would need every window before it, and the hub could show nothing without JavaScript or across replays.
- The hub computes everything from the event log in PHP. The log has no unit state, and anything that needs positions or the economy over time is in the track.

## Event log: logger version 10

The log already has what most of the new figures need. `unit_created` names the builder. `unit_destroyed` names the attacker, its unit type, its team and the weapon.

One kind is added.

- `unit_type_damage`, written at game over. One entry for each pair of attacker team and unit type against victim team and unit type that did any damage, with the damage dealt and the number of kills. The rule for what a hit counts is the one `unit_damage` already uses.

Adding a kind does not raise `FORMAT_VERSION`. `LOGGER_VERSION` goes from 9 to 10.

The demo reader, which needs no engine, gains one message. `NETMSG_MAPDRAW` is not decoded today. Decoding it gives the points, lines and erasures players drew on the map, with the frame and the player.

## Track: recorder version 6

A reader ignores a column it does not know (`docs/reference/replay-track-format.md`), so these are new columns in format 1. A track from recorder 5 is stale and is recorded again, as happens now when the recorder version rises. Few replays have an analysis yet, so no plan is needed for the old ones.

### State of each unit

Added to the status keys, which are written only when a value changes.

- Flags: cloaked, stunned, carried by a transport. Bit 0 is already "switched on".
- Shield charge, as a fraction of the shield's full power. Written only for a unit with a shield.
- Stockpile count. Written only for a unit that stockpiles.
- The unit rules parameters an adapter names, in the way an adapter already names team and game rules parameters. No game is named in the recorder.

A Zero-K adapter is added to name `slowState`, `on_fire`, `disarmed` and `cloak_shield`. Zero-K has no adapter today.

### Who can see each unit

For each unit, the ally teams that have it in line of sight and the ally teams that have it on radar, written when either set changes.

This is the one addition that may cost too much. A match with many ally teams multiplies the reads. The work starts by timing the recorder and measuring the track on the two benchmark matches, a 45.83 minute Beyond All Reason match and a 12.83 minute Splinter Faction match, with and without it. If it is dropped, the fog of war view and the scouting list go with it and nothing else changes.

### Facts about each unit type

Added to the info chunk, one value for each unit type.

- Metal cost, energy cost, build time, maximum health.
- The flags the unit classifier reads: mobile, builder, has a build menu, armed, and the economy and sensor numbers it uses.
- Icon type name.
- Shield radius and full shield power.
- Decloak radius.
- Longest weapon range.
- Sight radius and radar radius.

With these a track can be drawn and its stats worked out with no game installed and without the log's `unit_def` lines, which are not sent to the hub.

### Wrecks

Each feature gains its metal value, so a field of wrecks can be given a worth.

## Match stats file

A new crate, `coilbox-match-stats`, reads a parsed log and a track and writes one file. It has its own `STATS_VERSION`, starting at 1. Its format is documented in `docs/reference/` beside the track format, and that document is the contract with the hub.

The file is JSON, compressed with gzip when stored or sent. Tables are written as columns to keep it small. Its size is not known. The first piece of work measures it on the two benchmark matches, and the hub's storage is decided from that figure.

It holds the following.

| Part | What it is | Worked out from |
|---|---|---|
| Unit types | Name, class, costs, icon type | The log's `unit_def` lines, or the track's info chunk when the log has none |
| Composition | A list of changes: at this frame, this team's count of this unit type started, finished, was lost or changed hands | Log |
| Value | For each team, value alive by class and value in production | Composition and costs |
| Kills | For each team, units and value killed and lost over time. Value is what had been built, so a half built unit counts for half | Log |
| Unit types in the match | For each team and unit type: built, lost, kills, value killed, damage dealt and taken | Log |
| Matchups | For each pair of unit types: damage and kills | `unit_type_damage` |
| Battles | Each fight: start and end, the area, the sides, value lost by each side, units lost by type, units present | Log and track |
| Advantage | Each side's share of army value, economy value and income over time | Value and the track's team numbers |
| Key moments | The largest swings in advantage, each tied to a battle where there was one | Advantage and battles |
| Economy health | For each team: time stalled on metal and on energy, resources lost to excess, idle factory time, idle build power | Track team numbers, builder work, and `builder` on created lines |
| First sight | When each ally team first saw each enemy unit type and each enemy start unit | Track visibility columns |

The log Coilbox stores has its `unit_def` lines, so the app can compute a file for any stored analysis. The log the hub keeps does not, so a file computed from the hub's copy needs a recorder 6 track. A part whose columns the track lacks, such as first sight on a recorder 5 track, is left out of the file and named in its header as missing.

Composition is a list of changes so that what a team owned at any moment is a running sum up to that moment. A reader searches for the moment and has the answer without reading the track.

The unit classifier moves from `src/content/unitCategory.ts` into the crate, so the class of a unit is decided once.

### Finding battles

A battle is a group of deaths and damage close together in place and time. The log gives each death its frame and position, and gives damage on a grid for each stretch of 450 frames. Cells with activity that touch in space and follow in time join into one battle. A battle ends when its area goes quiet.

How close, how much and how long are chosen by running the crate on the benchmark matches and reading the battles it finds against the matches themselves. The chosen values are written in the file's header, so a reader knows what counted as a battle and a later version can change them.

### Checking

The crate's counts of units created and destroyed for each team must equal the log's. A file that disagrees is not written. The hub repeats that check against the analysis it kept. Like a track, nothing else in the file can be verified by the hub.

## The app

After an analysis the app thins the track, computes the match stats file and stores it beside the stored analysis. A stored analysis with a track and no stats file, or with an older `STATS_VERSION`, gets one computed with no engine run.

The living value chart and the awards read the stats file in place of computing from the event log in TypeScript.

"Send extras to hub" sends the stats file after the track.

## The runner

The runner already shares the analysis code with the app, so it ships logger 10 and recorder 6 by building against them.

- After thinning the track it computes the stats file, and sends it after the track.
- It sends `stats_version` with each claim, beside `logger_version`, `recorder_version` and `track_format`.
- It takes a new kind of claim that needs no engine. The hub hands out a replay that has a kept analysis and a recorder 6 track and no current stats file. The runner fetches the log and the track, computes the file and sends it. A new `STATS_VERSION` then reaches every analysed replay without one of them being played again.

## The hub

- A route accepts the stats file for a replay, in the way the analysis route accepts the log. It needs a kept analysis and a listed track first.
- `hub.runners.logger_version` and `recorder_version` rise, and `stats_version` is added. `RunnerQueue` gains two needs, a replay with no stats file and a replay with an older one.
- A route gives a runner the kept log for a replay, for the claim that needs no engine.
- The stats file is deleted with its replay in `ReplayModeration::remove`.
- Pages read the stats file. Figures at a moment are drawn by the server from a `minutes` query parameter, as the page's other choices are, and JavaScript makes the same panels follow the playback clock.

### Icons

The hub has each unit's build picture and some renders. It has no map icons. Two changes give it them.

- The game facts Coilbox sends gain each unit's icon type, and the icon type's size.
- The icon pictures are sent with a game's other pictures.

Until a game has icons on the hub, the unit map draws a shape for each unit class. Unit cards and the army panel use the build pictures the hub already has.

## What players see

The same views are built in Coilbox and on the hub. Coilbox draws from the local track and stats file, and the hub from a mirror's track and its stored stats file.

### On the map

- Zoom with the wheel about the pointer, pan by dragging, pinch on a trackpad, and reset with a double click or a key.
- A health bar and a build progress bar on a unit, shown when either is not full.
- Marks for cloaked, stunned and carried units, and for any state an adapter names.
- A circle for each shield, coloured by its charge, and a circle for each cloak or decloak radius. Each is a switch in the rail.
- A card for the selected unit: type, owner, health, how long it has lived, kills, value killed.
- Rings for the selected unit's weapon range, sight and radar.
- Lines from a unit to what it is shooting at. The track holds the targets today and the map is not sent them.
- Drag a box to see how many units each side has inside it and what they are worth.
- View as one side. Units that side could not see are hidden or dimmed.
- Player drawings and pings, at the time they were made.
- A unit that changed team changes colour at that moment (#5038).

### Beside the map, at the clock's time

- A stats grid. One row for each team: total value, army value, economy value, other value, units, units lost, value lost, value killed, damage dealt. Cells are shaded against the other teams.
- A comparison of sides. Bars sharing out total value, army value, metal income, energy income and value killed.
- An army panel. For each player, a tile for each unit type with how many are alive, in production and lost, and a bar splitting their value by class.
- The event list follows the clock.

### New views of the whole match

- Battles. A list of the fights with when, where, who, what each side lost and the trade between them. Each is a mark on the timeline and an outline on the map, and choosing one moves the clock to it.
- Advantage. A chart of each side's share of army and economy value, with the key moments marked on the timeline.
- Unit types. A table of what each team built, lost and killed with each unit type, and a table of what killed what.
- Economy health. For each player, time stalled, resources lost to excess, idle factory time and idle build power, with a lane on the timeline showing when.
- Scouting. When each side first saw each enemy unit type.

## Order of work

1. The stats file format and the crate, computing the parts that need only the log: composition, value, kills and unit types. Measure the file.
2. The hub accepts and stores the file. The runner and the app send it.
3. The panels that read those parts: stats grid, side comparison, army panel.
4. Recorder 6: unit state and unit type facts. Map zoom and pan, and the new marks, circles, card and rings.
5. Battles, advantage and key moments.
6. Economy health, matchups, map drawings.
7. Visibility, measured first, then view as one side and scouting.
8. Icons on the hub.

Steps 1 to 3 need no change to either gadget, so they work on every analysis already stored. Map zoom and pan depends on nothing and can be done at any point.

## Testing

- `scripts/rewind-headless.sh` gains checks for the new columns on its scripted Splinter Faction match: a cloaked unit, a stunned unit, a carried unit and a shield.
- The crate is tested on small logs and tracks written by hand, one for each part of the file, and on the scripted match.
- The check that created and destroyed counts equal the log's runs on every file written.
- Recorder time and track size are measured on the two benchmark matches before and after, and written into the track format document beside the existing figures.
- The hub's tests cover the new route, the queue's new needs, and removal.

## Not in this design

- Comparing a player across replays, or one replay with another.
- Rating or a prediction of who wins.
- A player's camera or mouse. The replay does not record them.
- Territory held over time. It needs each game's metal spots, which the engine does not list.
- Changing the facts the hub already derives from the log in `AnalysisFacts`. They stay until the stats file replaces what reads them.
