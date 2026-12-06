# Replay data sources

Coilbox shows numbers about a match from up to four places, and they do not all mean the same kind of thing. Some are the engine's own record, some are what players asked for, and some come from playing the match again. This page says which is which, what each costs to read, and why two numbers on screen can disagree.

Three of the four sources exist today. The fourth, a game's own service, is planned and not built.

The first half is for players who want to know which number to trust. The second half, from [For people extending this](#extending-the-replay-readers), is for developers.

## The four sources

| Source | What it is | What it can tell you | Present when |
| --- | --- | --- | --- |
| The trailer | The engine's own record, written at the end of the replay file | Economy, damage and unit counts over time for each team, per player command counts, the winners | The match reached a game over and the engine wrote statistics |
| The demo stream | The network packets recorded during the match | What players asked for. Orders, selections, chat, start positions, pauses, players leaving | Always, unless the file is damaged |
| The event log | What the simulation did when coilbox played the replay back with its own recorder | Where units were made and lost | Only for a replay you chose to analyse, and only if the playback reproduced the recorded match |
| A game's own service | Data a game's own website or server keeps | Not built | Not present. See the section on a game's own service below |

Two more inputs are not sources of match results but appear beside them. The start script, which is the text setup the match was launched with, gives names, teams, sides, colours and ratings. The installed copy of the game, read through unitsync, gives unit names, costs and categories for the stream's unit numbers.

## What is in a replay file

A replay is one file, gzip compressed when it ends in `.sdfz` and raw when it ends in `.sdf`. Coilbox checks the first two bytes and does not trust the extension. The parts come in this order.

| Part | Holds |
| --- | --- |
| Header | 352 bytes at format version 5. The engine version, a game id, the start time, the match length in whole seconds, and the size of every part that follows |
| Start script | The setup as text. Map, game name, players, teams, ally teams, sides, colours, mod options, and a rating for each player when the lobby wrote one |
| Demo stream | Every network packet the game sent, each framed as a time, a length and a payload. The first byte of the payload says what kind of message it is |
| Trailer | One byte per winning ally team, then five counters per player, then a run of statistics samples per team |

A replay names its game in two places. One is the start script after the header. The other is the first packet of the stream, which holds the same script again, compressed. The engine loads the game from the packet, so a copy of a replay with only the header changed still plays the original game.

A replay binds to its game by name and version text. The header holds no checksum of the game. The first stream packet holds the game archive's checksum as the recording host saw it. When the installed archive differs, the engine warns and plays on.

## The trailer

### What it is and what coilbox reads

The engine writes the trailer when a game ends. It holds three things.

- The winning ally teams.
- Five counters per player, in this order on disk: commands given, units that received a command, mouse pixels, mouse clicks and key presses.
- A run of samples for each team. A sample is a frame number and 19 running totals, taken every few seconds. The header states the period. It was 15 seconds in all 18 non-empty replays on the development machine.

The 19 totals are metal and energy used, produced, in excess, received and sent, damage dealt and received, and seven unit counts. Four of the unit counts are decoded and shown nowhere. They are units received, given away, captured, and lost to capture.

Every total is a running total. A per minute view is worked out from consecutive samples.

### What it costs

Coilbox reads the whole file to reach the trailer, because a gzip file cannot be read from the end. The header's sizes tell it where the trailer starts, and the trailer is then a fixed layout with no search.

Nobody measured the trailer read on its own. It happens once for each new or changed replay when the library is indexed, and once each time a replay page opens. What the library keeps is a handful of end of match totals per team and never the samples, so the library file does not grow with the length of a match.

### When it is missing

- The recording has no game over. The header's team count and match length are both zero. 10 of the 18 non-empty replays on the development machine were like this.
- The match ended and the engine wrote no samples. Every team has a sample count of zero and the player counters beside it are not measurements, so coilbox withholds them. Three replays used in development named a winner and had no samples.
- The layout is one coilbox refuses. It checks that the header is version 5 and 352 bytes, and that the sample and player records are no smaller than the sizes it knows. A wrong offset in a packed file returns plausible numbers instead of an error, so coilbox refuses rather than guesses. The map and the players still decode. The winner then comes from `demotool` if one ships beside the engine. Without one there is no winner and no statistics.

A match with no result is not a match where everyone lost. The header decides whether there is a result at all, and the trailer only says what it is.

### How far to trust it

It is the engine's own count, so it is the most reliable source here. Its limits are the sampling period and the match length in the header, which is in whole seconds. The last sample places the end of the match to within one period, and the header's seconds are the frame divided by 30, so the exact final frame is not in the file.

The player counters are the engine's. It adds one to a player's command count each time its selected units handler is given a command flagged as coming from the user, and it adds the size of the selection to the unit command count. Read in the engine source, the count is raised by `CSelectedUnitsHandler::GiveCommand` when the command is flagged as from the user. That covers a click through the engine's interface and a widget that calls `Spring.GiveOrder`, which orders the current selection. It does not cover a widget that calls `Spring.GiveOrderToUnit` or its array and pairwise forms, because those are sent as orders to named units and never reach that function. So the count includes some widget orders and leaves out others, and it counts one command at a time, not one per unit in the selection.

## The demo stream

### What it is and what coilbox reads

The stream is intent, not outcome. It records what each player asked for. A build order that was later cancelled is in it. A building that finished is not.

Coilbox walks the packets and decodes these messages. Any other message is skipped by its declared length.

| Message | Decoded as |
| --- | --- |
| Chat and system message | Chat lines, each with its frame and who it was for |
| Player name, new player | Names for players who joined mid game |
| Command, tracked and untracked unit command, unit commands | Orders, each marked as coming from a selection, a Lua widget or a skirmish AI |
| Select | Which units a player had selected, used to count builders on a selection order |
| Game over | A game over event with the winning ally teams |
| Start position | Where each team started |
| Pause, player left, team action | Pauses, resignations, departures, give aways and team deaths |

Frames come from the stream's own key frame and new frame messages. An event before the match starts has frame -1, which is the engine's own value.

From these, the interface builds:

- the chat log and the chat timeline
- the timeline's typed marks, which are pauses, resignations, players leaving, give aways, eliminated teams and late joiners
- each player's build orders, the folded opening, the cost of what was ordered, and the split of that cost by kind of unit
- each team's start position, drawn as a dot on the replay's map
- where buildings were ordered, drawn on the replay's map as a mark for each order and as a density
- where every order with a place was aimed, drawn on the replay's map as a density
- how many orders each team gave in each statistics period, charted as commands per minute under the match chart

### What it costs

One pass over the decompressed stream. These timings were measured on one Mac, mostly in a debug build, on the largest replay on that machine (3,083,826 bytes). A reader's machine will differ.

| Read | Debug | Release |
| --- | --- | --- |
| Replay info including start positions, median of 7 runs | 60.7 ms | 15.2 ms |
| A full read followed by a walk that stops at the first frame | 113 ms | 28 ms |
| The chat and event walk when a replay page opens | about 125 ms | not measured |

Start positions only need the pregame, so that read stops at the first frame and decompresses only as much of the file as it needs.

The replay page reads chat and events once, when the page opens. It reads build orders only when you press "Show build orders". Naming units needs the installed game's unit list from unitsync, read with the match's setup. A setup that changes the list costs one more run of the game's definitions, once. On the development machine four such reads of Beyond All Reason test-30922 took between 0.83 and 1.25 seconds each once unitsync's archive cache was warm, in an unoptimised build.

### When it is missing or partial

- Coilbox refuses to read a stream when the header is not version 5 or not 352 bytes. The map and players still decode.
- A stream that breaks part way stops the walk and keeps what it had. The page says the replay could not be read to the end.
- A packet that does not fit its layout is counted and skipped.
- Some layouts are from the engine source and have never been seen in a real replay on the development machine. These are the pause message, the tracked AI command, an AI command sent by a real skirmish AI, the team action for giving everything away, and a build wrapped in an insert command that carries a command tag and not a queue position.

### How far to trust it

It says what was asked for. A builder drops a build it cannot reach, and a second order on the same spot cancels the first. None of that is in the stream. The build order list says so, and so do the opening and its cost.

Rules coilbox applies to build orders, each checked against the engine source.

- A command with a negative id is a build order. The unit definition id is the absolute value.
- Three or more parameters are a position. A fourth alone is a facing. Fewer than three is a factory queue order, which carries a count of 1, 5, 20 or 100 from the shift and control keys.
- A build wrapped in an insert command counts. In one local replay with 13 players that was 95 of 3,605 build orders, which is 2.6%.
- A factory queue order with the right mouse key takes units off a queue. It is counted and left out of the list.
- A widget that sends one building to several builders sends one packet per builder in the same frame. That is one order, with the builders counted.

Unit numbers in the stream are definition ids. The engine numbers a game's definitions from 1 in sorted key order, and unitsync reads the same table sorted the same way, so id n is entry n minus 1 of the unit list. On the seven replays checked against the installed Splinter Faction checkout, all 110 orders were consistent with that offset. With no offset, 10 were inconsistent and 7 were out of range.

### Which unit list names the ids

A unit list comes from one of five places. Coilbox takes the first that applies.

1. The engine's own list, when the replay has been analysed, or when you have asked for the list alone. The replay logger writes the engine's unit definitions at the start of a run, so this is the numbering the match really used, with its mod options, its AIs and its map applied. It always names an analysis's events. It names the replay's build orders when the run used the game the replay records, and not when it had to use another version.

   Asking for the list alone ("Get the engine's unit list" on the replay's page) starts the same engine and logger and stops the engine once every definition the logger's header counts has been written. That is before the first frame, so the match is not played. It needs no recorded game over, so it is offered for a replay an analysis refuses. A list the engine had not finished writing is thrown away. The run is allowed the same time as an analysis of that replay. Coilbox does not run it unasked.

   Measured on 31 October 2026 with the headless engine 2026.09.01, at a machine load of 4 to 7, two runs each:

   | Game and map | Engine run | Whole call | Definitions |
   | --- | --- | --- | --- |
   | Splinter Faction 0.1.93, Death Valley | 20.9 s and 19.2 s | 24.8 s and 21.2 s | 137 |
   | Splinter Faction 0.1.95, Tumult, a replay with no recorded game over | 15.9 s and 16.6 s | 18.0 s and 18.5 s | 137 |

   The whole call also includes reading the game's short name and writing the scratch game before the engine starts. Beyond All Reason has not been measured through this run, because no replay of an installed build was available. A scripted match of test-30922 on All That Glitters v2.2.3 that stops itself at frame 30, which is not this run's own stop, took 18.8 s and 15.2 s of engine time and wrote 600 definitions.
2. A packaged archive (`.sdz`, `.sd7`, or a rapid package) installed under the exact name and version the replay records, read through unitsync with the match's own setup. The section says the names were matched by name and version.
3. A list coilbox kept for this replay. The section says when it was recorded and from which game. A kept list also stands in for an exact match that is a loose folder (`.sdd`), and then the section says so, because a folder can change under the same name and the list is what it held the day the replay was read.
4. For build orders only, the names a Beyond All Reason replay carries. The game's widget `luaui/Widgets/log_unitdefids.lua` sends `unitdefs:` and a zlib compressed JSON array of unit keys in id order, once from each player's game, before the first frame. Coilbox takes the first copy, so id n is entry n minus 1. The list holds keys only. Another installed version of the game, if there is one, gives each unit of the same key its full name, costs, kind and picture, with a warning that the costs may be wrong. With none, the page shows keys with no costs and no kinds. The list is read with the build orders and is not kept in the unit list store, so the dossier and the map pages do not use it.
5. Another installed version of the same game, with a warning that names come from a different build and may be wrong. One unit added or removed moves every id after it.

With none of these, each order shows its id and the section says the game is not installed.

### The kept unit lists

Coilbox keeps the unit list a replay was read against, so the replay still names its units after the game is updated or removed.

- What a list holds. For each definition id in order: the unit's key, its name, its metal and energy cost, whether it moves, whether it builds, whether it has a build menu, whether it has a weapon, and the numbers that say what it makes, stores, senses and carries. That is what the replay page reads. It holds no picture, model or footprint. A build picture is asked of an installed game of the same family by the unit's key, and a unit with none gets the neutral placeholder.
- Where lists are. `content/replay-unit-def-sets/` under coilbox's data folder, beside the analyses. Each distinct list is one gzipped file named after the sha256 of its content, so replays that share a list share a file. `links.json` records, for each replay's game id, which lists were recorded for it, from where and when. Splinter Faction's 154 definitions take 3,404 bytes. Metal Factions' 716, with a link file for one replay, take 13,212.
- When one is kept. When a replay is analysed and the run reproduced the match. And when a replay's build orders are read against a game installed under its exact name, the replay has build orders, and every one of them fits the list. A replay with no build orders gets none from unitsync.
- Which wins. The engine's list, then a packaged archive's, then a loose folder's. A list already recorded is never replaced by a different one from the same kind of read, except that a new analysis replaces the last one's, and an archive's list is replaced by one from the same archive that a newer version of the match read made (#4930). Each unitsync list records the version of the read that made it, and a record without one counts as the oldest. A loose folder's list is never replaced, because a folder can change under its name.
- A remix carries its original's game id and its original's unit ids, so it reads its original's list.
- When one goes. With the last replay of its match, by the rule an analysis goes by. Deleting an analysis removes the engine's list for that replay. The Storage screen says how many lists are kept and what they cost.

### Reading the list the engine built for the match

A unit id is a place in the list the engine built when the match loaded. The engine built it by running the game's definition scripts with the match's mod options, teams and AIs to hand, and then refused some definitions. Unitsync on its own runs the same scripts with no match and refuses nothing. For most games that makes no difference. For some it does, and then the game's own list numbers the units differently from the match, for the right build of the right game.

So a replay's list is read with the replay's own setup, taken from its start script:

- The mod options and map options, as the strings the start script holds.
- The players, teams and ally teams, renumbered from zero the way the engine renumbers them, with the Gaia team added last.
- The AIs. An AI counts as a Lua AI when the game's own `LuaAI.lua` lists its short name, which is the engine's rule.

Coilbox answers 15 of the 16 functions the engine gives its definitions parser from these: `GetModOptions`, `GetModOption`, `GetMapOptions`, `GetMapOption`, `GetTeamList`, `GetAllyTeamList`, `GetGaiaTeamID`, `GetPlayerList`, `GetTeamInfo`, `GetAllyTeamInfo`, `GetTeamAllyTeamID`, `GetTeamLuaAI`, `GetAIInfo`, `AreTeamsAllied` and `ArePlayersAllied`. Each is a copy of the engine's own, in `lua/match-unit-list/match_unit_list.lua`. `GetSideData` is not answered from a match, because it reads the game's sides and not the start script, and it gives no value as before.

`math.random` gets a fixed answer too, from `lua/defs-env/math_random.lua`, which is appended to the environment every definitions read runs (`DEFS_ENV_SHIM`), because unitsync's parser compiles the engine's version out and its stand-in returns no value. `random()` gives 0, `random(m)` gives 1 and `random(m, n)` gives `m`. Each is inside the range the call asked for, and a call the engine refuses (`random(0)`, `random(3, 2)`, text or three arguments) is refused the same way. The game's own unit list, which the unit pages read, runs the same environment, so it has the definitions that need a draw and a match read as the empty setup can be kept as a pointer to it (#4929).

Then the definitions the engine refuses are left out before the rest are numbered. The engine gives no id to a definition with health at or below zero, a negative metal or energy cost, a build time at or below zero, a negative speed, reverse speed, acceleration or brake rate, or a movement class the game does not define when the unit moves over ground or water. The next definition takes the id.

What it costs:

- A match played with every mod option at the default the game declares, and with none of the game's Lua AIs, is read as a match with no setup. Every such replay of a game shares one read, and when the engine refuses none of the game's definitions that read is the game's own unit list, kept once. An option the game does not declare counts as changed.
- Any other setup runs the game's definitions once more and is kept on disk under the game's archive and the setup together. Two replays with the same setup share it.
- The game's own unit list keeps its place on disk, so the unit pages read nothing again.

What it was checked against, on 11 October 2026, with engine 2026.07.01-102-g6e5c5a0. Each row is a match started headless from a start script in scratch folders and ended after a second. The engine's list is the replay logger's `unit_def` lines from that run, and the setup is read back out of the replay the run recorded.

| Game | Setup | Engine's list | Read with the setup, equal by id and name | The game's own list, equal by id and name |
| --- | --- | --- | --- | --- |
| Splinter Faction 0.1.89 | Two options at their defaults | 155 | 155 of 155 | 155 of 155 |
| Splinter Faction 0.1.89 | `startmetal` changed, one of the game's Lua AIs | 155 | 155 of 155 | 155 of 155 |
| Metal Factions v2.58 | One option at its default | 716 | 716 of 716 | 716 of 716 |
| Metal Factions v2.58 | `maxunits` changed, one of the game's Lua AIs | 716 | 716 of 716 | 716 of 716 |
| Zero-K v1.14.8.0 | No options | 614 | 614 of 614 | 614 of 614 |
| Zero-K v1.14.8.0 | `campaign_chassis` on | 615 | 615 of 615 | 394 of 615 |

XTA 9.65 does not load far enough on that engine to run the logger: it stops on a model it cannot read. Its log still names the definitions it refused, all 15 for the movement class `smallboat`. The read leaves out 15 of the game's 439, the same 15, with no options, with `newunits` on and with `xtaidunits` on.

Two copies of the Lua with one rule broken were run through the same comparison, and both failed it. With `GetModOptions` answering an empty table, the Zero-K match with `campaign_chassis` read 614 definitions against the engine's 615, with 221 ids naming another unit. With the movement class rule taken out, the XTA read left out none of the 15.

Beyond All Reason was checked on 31 October 2026 the same way, on engine 2026.09.01 and the installed build test-30922-8064a43, on the map All That Glitters v2.2.3. The engine runs this build headless. The start scripts carried no mod options except where the row says so, with one team for the first and fourth rows and a second team holding the AI in the others.

| Game | Setup | Engine's list | Read with the setup, equal by id and name | The game's own list, equal by id and name |
| --- | --- | --- | --- | --- |
| Beyond All Reason test-30922 | No options, no AI | 600 | 600 of 600 | 540 of 600 (the game's own list has 564) |
| Beyond All Reason test-30922 | A `RaptorsAI` on a team | 727 | 727 of 727 | 540 of 727 (564) |
| Beyond All Reason test-30922 | A `ScavengersAI` on a team | 1,900 | 1,900 of 1,900 | 1 of 1,900 (564) |
| Beyond All Reason test-30922 | `experimentallegionfaction` on | 845 | 845 of 845 | 253 of 845 (564) |

All four reads equal the engine's list by id and name, with the read as long as the engine's list in each. The worker's error list was empty on every read.

An earlier run of the same four matches on this build failed, because the read held 564, 691, 1,828 and 809 definitions and lacked the 36 `lootboxnano_t1_var1` to `lootboxnano_t4_var9` definitions (72 in the Scavengers match, with their `_scav` copies). They come from `units/other/lootboxes/lootboxnano.lua`, which calls `math.random`, and unitsync's parser gave `math.random` no result (#4926). Giving it the fixed answer described above fixed all four. The ids after `lootboxnano_t1_var1` had been wrong in that earlier read.

The game's own list, which the unit pages read, was 564 definitions at that run because it lacked the lootbox definitions, so it differed from the engine's list for every match here. That column is the figure before #4929, which gives the game's own list the same `math.random`. The empty setup's read differed from it, so it was kept as a list of its own and not as a pointer to the game's.

The comparison was rerun on 31 October 2026 on the head of #4931, with the engine's lists made again from four new headless matches on engine 2026.09.01. Each read was made in the test's own process, built from that head, with no cache carried over.

The start scripts carried no mod options, so the first row is not what a lobby match looks like. A lobby match writes every option, including the current date.

On the replays on the development machine, 2 of 19 are Beyond All Reason. One records test-30018 and is a lobby match with 243 mod options, including `date_year`, `date_month`, `date_day` and `date_hour`. The installed build declares those four with a default of 0, so a lobby match is always read with a setup of its own, one run of the game's definitions for each replay. Removing the four date options still leaves a setup that is not the empty one, so other options also differ from the declared defaults. That replay's game is not installed, so this was read against test-30922's declared options and the reading is not the replay's own. The other records test-30922 and is two `SimpleAI` teams with no mod options. `SimpleAI` is listed in the game's `LuaAI.lua`, so it is read with a setup of its own too. So 2 of 2 are read with a setup of their own and none share the game's one read. Two replays, one of them a lobby match, is too few to say what share of real matches need their own read. Both gave a list equal to the game's own before the fix for #4926. That was not measured again. The game's own list lacked the lootbox definitions that the read held until #4929, so the two were not equal in between.

`a_librarys_build_orders_fit_before_and_after_reading_with_the_setup` over the whole `~/.spring/demos` folder counted 19 replays, 10 naming a game that is not installed, 2 with no build orders and 7 checked. Neither Beyond All Reason replay was among the 7 checked, because test-30018 is not installed and the test-30922 replay has a spectator and two AIs and no human player on a team, so I expect it holds no orders (not confirmed on its own). All 7 checked fit before and after.

What it does not cover:

- A unit a map ships. The engine loads the map before the definitions, and this read mounts the game alone.
- A definition script whose names, costs or movement depend on a random number. The engine seeds `math.random` from the match, and the read gives it a fixed answer, the bottom of the range asked for.
- A definition script that reads a map field off `Game`, such as `Game.mapSizeX`.
- A replay whose exact build of the game is not installed. Another version is read as it always was, with the warning.
- A player being active. The definitions load before the engine marks any player active, so asking for active players gives none. That is from reading the engine's source and is not measured.
- Whether anything the engine calls while it builds a definition refuses it, beyond the nine checks in the definition's own constructor.

What protects a replay from a wrong list:

- An analysed replay uses the engine's own list, which needs none of this.
- For any other replay the page checks the list against the replay's own build orders. A placed order should name a unit that does not move, a factory order one that does, and no id should be past the end of the list. When some orders do not fit, the build order section says how many and that names and costs may be wrong, and no list is kept from that read. On a 10 player Beyond All Reason replay read against a later build, 1,413 of 3,605 orders did not fit.
- The check can pass on a wrong list, when the ids that moved are not ones the players ordered. A replay with no build orders cannot be checked at all.

## The event log

### What it is and what coilbox reads

A replay holds orders and totals. It does not hold where a unit died, because that is a result of the simulation, and the simulation is reproduced and not recorded. So coilbox plays the match again, headless, with something watching.

For each run coilbox does the following.

1. Refuses a replay with no recorded outcome to check against.
2. Writes a game of its own into a scratch folder. It is named "Coilbox replay analysis 1", depends on the game the replay was recorded on, and carries one gadget and nothing else.
3. Writes a scratch copy of the replay with the game name changed in both places, the header and the first stream packet.
4. Runs the engine headless on the copy, asking the server to play fast.
5. Reads the file the gadget wrote.
6. Compares what the run saw with the replay's trailer, and keeps the events only if they agree.
7. Deletes the scratch folder, whatever happened.

The replay itself is never written. The gadget records these kinds of line.

| Kind | What it holds |
| --- | --- |
| `header` | The game, map and engine as the run saw them, the map's size, the Gaia team, how many frames lie between two positions of a starting unit, how many frames one `damage` line adds up, and the grid its cells are numbered on |
| `game_start` | The frame the game started on |
| `unit_created`, `unit_finished`, `unit_destroyed` | The frame, the unit, its definition id, its team and where it was. A created unit names its builder. A destroyed unit names the attacker's unit, definition and team and the weapon, when the engine names them |
| `unit_given` | A unit that changed team, written once it has: the team it went to, the team it left, and whether the engine counted it as a capture or a gift |
| `start_unit_position` | Where a living starting unit was, every 60 frames, left out when it has not moved since the last one |
| `start_unit_replaced` | A starting unit the game's own script swapped for another unit: the old unit, the new one, the team, and where the new one was. Written since logger version 4 |
| `damage` | The damage one team's units did to another's in one stretch of 450 frames, added up in each cell of the map's heat grid: where the units hit stood, and where the attackers stood. Written since logger version 4 |
| `unit_damage` | What one unit dealt and took while one team held it: the frame, the unit, its definition id, the team, and the two totals, each left out when nothing. Written since logger version 5 |
| `unit_def` | One of the engine's unit definitions, one line for each in id order, straight after the header: its key, name, costs, whether it moves, builds, has a build menu or a weapon, and what it makes, stores, senses and carries. Kept in the unit list store and not in the replay's analysis file. Written since logger version 3. The map icon type the engine drew the unit with in that match has been written since logger version 7, and the unit map uses it in place of the game's own type for the unit |
| `game_over` | The winners and every team's final totals |

A unit line also says when the unit is a starting unit. The engine has no idea of a commander: its unit definitions' `isCommander` always answers false, the engine spawns nothing itself, and the start unit a side declares is a name the game is free to ignore. Splinter Faction declares `fedcommander` and spawns `fedcommander_up1`, some hundreds of frames into the match. So the gadget flags the one thing the engine can say for any game: a unit created for a team other than Gaia, by no builder, on the frame that team's first unit was created. In most games that is the commander, and the interface says "starting unit". A team whose first unit was given to it has none.

Some games upgrade a unit by replacing it: their Lua creates a new unit and destroys the old one. The engine reports one unit created and another destroyed and ties the two together nowhere, so the gadget does, by a rule that names no game and no unit. A starting unit is replaced when a Lua script destroyed it with no attacker, which the engine reports as weapon id -21, and a unit was created for the same team, by no builder, in the old unit's place as the new one was created, on the same frame or the one before. The gadget then writes `start_unit_replaced`, and the new unit is a starting unit from that line on. Logger version 6 follows the two cases below that version 5 left out: a replacement that is a building, and a second unit made on the spot.

Both games checked run a fork of the same `unit_morph.lua`. It creates the new unit at the old unit's base position with `Spring.CreateUnit` and removes the old one with `Spring.DestroyUnit(unitID, false, true)`, naming no builder and no attacker. Metal Factions destroys the old unit in the same call. Splinter Faction destroys it from `GameFrame` on the next frame, which is where the one frame comes from. Measured on three matches, the distance between the two units at the moment the new one was created was 0.000000 elmos in all five replacements: two in a 769 second Splinter Faction match, one in a 332 second Metal Factions match and two in an 1,800 second one. So for a unit that is not a building, in its place means the same x and z and not a distance. Standing on the same spot is not enough by itself: in the 1,800 second match 29 other units were created by no builder at exactly a starting unit's position, all for one team, none of them a replacement, and none was joined because no script destroyed the starting unit then.

When the new unit is a building (`UnitDefs[id].isBuilding`), which is what the same code tests before it snaps the unit to the build grid, in its place allows a distance. On each axis the new building may stand no further from the old unit than half its own footprint or one build square, whichever is less. Half its footprint is `xsize` or `zsize`, turned by the unit's build facing, times `Game.squareSize` over 2. One build square is `Game.buildSquareSize`, 16 elmos. The snap moves a footprint an even number of build squares across by less than 16 elmos, and one an odd number across by no more than 8, so this takes in every position that code can make. The check is on the new unit because the snap is. A mobile starting unit that a game replaces with a building is followed too.

When two units could each be the successor, it is the one created by the gadget that destroyed the old unit, as long as that gadget created only one of them. The engine runs `UnitCreated` and `UnitDestroyed` on the Lua stack of the script that called `Spring.CreateUnit` or `Spring.DestroyUnit` (`CUnit::PostInit` and `CUnit::ForcedKillUnit`). Synced Lua keeps `getfenv`, and a gadget handler gives each gadget an environment of its own, so the logger can read which gadget is on the stack without changing anything. This works across Splinter Faction's two frames as well as within Metal Factions' one call.

What the rule does not follow: an upgrade with two units that could be the successor where the gadget that destroyed the old unit created both or neither of them, or where a unit script's own thread did the work. That is recorded as the unit being taken away. A starting unit destroyed before its new unit is created still goes to the first unit made in its place on that frame, because the logger writes the line as that unit is created.

What it gets wrong: a game whose script destroys a starting unit, with no attacker, and on that frame or the one before spawns exactly one unrelated unit for the same team on that spot, or for a building within the distance above. That would be drawn as an upgrade and the path would carry on as the unrelated unit. The 29 units above show a game does spawn units on that spot, so this needs only the removal to fall on the same frame or the next. A starting unit killed by an attacker is always a death, whatever is spawned in its place.

Positions are every 60 frames because a path is drawn at the grain of the map's heat field, 256 cells on the longer side. The fastest starting unit of three games moves 2 elmos a frame, so 60 frames is 120 elmos, which is 3.75 cells on a map 8192 elmos long. On a 248 second Metal Factions match of three AIs the positions were 163 lines of 344, and 14,227 bytes of 36,256. As arithmetic and not a measurement, 16 starting units that never stood still for 40 minutes would be 19,200 lines.

Damage is added up in the gadget and never written a hit at a time, because one unit under fire is hit many times a second. `UnitDamaged` fires for every hit on a unit, with the attacker when there is one, and needs no registration, so it changes nothing about which callins the game's own gadgets receive. That is why it was chosen over watching projectiles, which does. A hit counts for the damage the engine handed over, less whatever went past the health the unit had left. Paralysis and healing are not counted. The grid is the heat field's, 256 cells on the map's longer side. A stretch is 450 frames, the 15 seconds the engine spaces a replay's own statistics at, and four of them are the minute a map's picture is binned by. A line is one stretch and one pair of teams, so a team that hit its own units has a line of its own and damage with no attacker has a line with no team.

On an 1,800 second Metal Factions match of four AIs, 15,883 calls of `UnitDamaged` became 600 lines holding 10,506 cells, 158,129 bytes of JSON, and the stored file went from 101,789 bytes to 181,358. Some of that growth is the 1,317 more position lines that following two upgraded units wrote. The 769 second Splinter Faction match wrote 8 damage lines in 1,395 bytes.

Damage is also added up for each unit, which the cells cannot do because they do not say which unit stood where. The rule differs from the map's in one way. Each hit counts for at most the target's maximum health, where the map counts what the target had left, so a unit can be credited with more than the health it took away. Without the cap a weapon that overkills gets its whole damage and ranks first for no reason. `taken` holds every hit. `dealt` leaves out a hit on the unit itself or on an ally, and a hit the engine gives no attacker. The engine gives none for damage nothing dealt, such as water, and for a shot or a blast that lands after the unit that fired it has been removed, because a projectile finds its owner by id when it hits (`CProjectile::owner`). A unit's own death explosion does name it, and is the reason its line is not written straight away: `CUnit::ForcedKillUnit` calls `UnitDestroyed` first and sets off the explosion after, and the blast can land frames later (`waitingDamages` in `CGameHelper`). So a dead unit's line waits for the next frame, a hit after that writes another, and a reader adds them up. A line is also written when a unit changes team, for the team it leaves, and at game over for every unit still alive. A unit that neither dealt nor took damage writes nothing.

These lines change nothing a run is checked on. `demo/analysis/divergence.rs` reads the game over line and the unit counts, and the gadget still only reads: `Spring.AreTeamsAllied` is the one new call in its synced half, and `UnitDamaged` was already registered. A match gains at most one line a unit, plus one for each change of team. On the one analysis stored on this Mac, a Beyond All Reason match of 5,014 lines in 98,071 bytes, adding the most that could be written, 1,369 lines with both totals and invented figures, came to 119,842 bytes. That is 21,771 bytes, or 22%. It was worked out from the stored file, not from a run of this logger.

The replay's map draws five layers from these lines: deaths, damage dealt, buildings finished, starting unit deaths and starting unit paths. Only the kinds a layer needs are read, and only when that layer is switched on. The value of living units by kind, under the match chart, comes from the match stats file, which adds it up from the created, finished, destroyed and given lines. The gadget samples nothing for it.

A run starts only when you press the button on the replay page, and a distribution can hide the button with `analytics.run`. The same run records the match as a track for rewind, so the engine plays a replay once for both. Runs go through a queue the app owns, so leaving the page changes nothing. A game you start always wins. A running analysis is stopped and put back at the front of the queue.

While a run goes on, the section says how long it has been running. "What the engine is saying" shows the last 40 lines of the engine's output, read again each second while it is open. Every line the engine logs carries its own frame number, so this is where to look when the frame on the page has stopped moving.

### What it costs

An engine run. These were measured on one Mac with engine 2026.07.01.

| Match | Game length | Time at the server's own speed | Time under the analysis game |
| --- | --- | --- | --- |
| Splinter Faction | 769 s | 803 s | 28.5 s |
| Metal Factions, two of its own AIs | 232 s | 259 s | 19.4 s |

Pointing the Metal Factions run at the real content folder took 24.4 s, so scanning every archive cold cost about 5 s.

The run's time limit is the match length plus 300 seconds for the engine to start. The 300 is an allowance and was not measured. The only start up figures taken were 9 to 11 seconds to load and 23.4 seconds for a cold archive scan, on one Mac.

A stored analysis is small. Under logger version 4 the 769 second Splinter Faction match stores 161 lines in 3,332 bytes, from 18,815 bytes of JSON, and an 1,800 second Metal Factions match of four AIs stores 9,413 lines in 181,358 bytes, from 1,103,140. The engine's unit definitions are not in those figures, because they are kept once in the unit list store.

### When it is missing

- Nobody analysed the replay. This is the usual case.
- The replay recorded no game over, so there is nothing to check a run against, and coilbox refuses it. This rules out 10 of the 18 non-empty replays on the development machine.
- A remix has no analysis of its own. It keeps its original's game id and trailer.
- The engine the replay was recorded on, its game or its map are not installed.
- The run crashed, ran out of time or was cancelled. That is kept in the queue for the session and not stored.
- The run finished and did not reproduce the match. Coilbox remembers that, with the figures that disagreed, and stores no events.
- The analysis is outdated. An earlier coilbox recorded less. The section offers "Analyse and record again".

### How far to trust it

The events are stored only when the run reproduced the recorded match. Reproducing means all of these agree exactly, with no tolerance.

- The winners, and the match length to the second.
- Every team's sample count and 19 totals.
- A created line for every unit the trailer says a team produced, and a destroyed line for every unit it says a team lost.
- No desync warnings from the engine, which compares its simulation with the checksums the replay carries. That checksum covers where objects are and which way they face, their waypoints and the random number generator. It does not cover health or resources.

Two matches from two games reproduced exactly. The check was tried by changing the Splinter Faction match once at frame 3000 in three ways.

- Giving a team 500 metal was caught by the totals.
- Drawing one random number was caught by 270 desync warnings, a game one second longer and 12 different totals.
- Taking 50 health off a unit was not caught. The unit regenerated it, and the log was identical to a clean run's, byte for byte.

So the check answers for what coilbox records. It does not answer for every value the simulation holds.

What was not verified when the run was built: unit definition ids were not asserted against the base game directly, positions were checked against a stub and not known positions in a real engine, and nothing ran on Linux, Windows or Beyond All Reason.

On Windows 11 one run has been reported stuck at frame 0 with the engine still running (#3937). The cause was not found from a Mac.

## A game's own service

A distribution narrowed to one game may in future point at that game's own service for more data. That would be somebody else's data and could disagree with coilbox's. It is not built. Issue [#1171](https://github.com/tomjn/coilbox/issues/1171) tracks it. This page documents no interface for it. When it exists, a figure from a service is meant to be marked as coming from one.

## What the interface shows

This table lists each part of the interface, the source it shows, and what makes it wrong or missing.

### On a replay page

| Part | Source | Wrong or missing when |
| --- | --- | --- |
| Details block (game, engine, played, duration, file size) | Header and start script | The header holds a zero length for a match with no game over |
| Details block, result | Trailer winners | No game over, so no result |
| Players table, names, sides, colours | Start script | A seat the script does not describe |
| Players table, faction picked in the match | Stream. The Lua message a player sends LuaRules: `changeStartUnit` and a unit def id (Beyond All Reason), byte `0x8A` and a unit def id (Splinter Faction, TA Recoil, TAP), or `PICKFACTION\|` and a name (Metal Factions). The last pick sent before the first frame counts. Splinter Faction and TA Recoil also take picks before frame 900, and before frame n + 91 once every team has picked, where n is the frame of the last team's first pick. A unit id is named from the list the replay carries (Beyond All Reason), else from a kept list or the installed build of the game, and the side from the installed game's side data | A player who sent no pick, such as an AI, keeps the start script's side. So does a pick that cannot be named. Where the replay carries no list, the stats views read the installed game's own list and not the list with the match's mod options, and do not name a remix's unit ids |
| Players table, result | Trailer winners | No game over, so no result. Not the same as a loss |
| Players table, rating | Start script. The first number in the player's `skill` text, with `skilluncertainty` in the tooltip as written | The lobby wrote no rating. Coilbox computes nothing from the uncertainty |
| Players table, APM | Trailer player counters, commands over match minutes using the header's length | No trailer samples, or a header length of zero |
| Players table, metric columns and sorting | Trailer, the last sample for each team. One row per team, not per seat | No samples. Players sharing a team show one total |
| Headline tiles | Duration from the header, result from the trailer, players from the start script, two totals from the trailer summed across teams | As the rows above |
| Match chart, value table, CSV export | Trailer samples | No samples. The engine sampled every 15 seconds on the replays checked, so nothing finer exists |
| Build orders | Stream | An order that was cancelled or refused is listed. A damaged stream may be missing later orders |
| Folded opening and cost of what was ordered | Stream, priced through unitsync against an installed game | Game not installed, or another build installed. Orders are not purchases |
| Cost by kind of unit | The same, with each unit classified by coilbox from its definition | Units the classifier cannot place are shown as unclassified |
| Map time window | Stream, for when each order was given, the event log, for when each event happened, and the match's length from the header, stretched if an order falls after it. A box on the timeline dock's Heat window lane limits the building layers and the order density layer to orders given inside it and the event layers to events inside it. Dragging an end changes that end, dragging the middle slides the box, and the first and last five minutes are presets behind the lane's label. When the match has statistics, the chart's lead metric per minute across all teams is drawn behind the box | It filters orders by when each was given, not when anything was built, and events by when each happened in the playback. With order layers and event layers both on, the readout counts each in its own words, such as orders and deaths, and never adds them. Orders given before the game belong to a window that starts at 0:00. Start boxes and start positions are not filtered. A replay with no statistics has a plain track |
| Map layer, start positions | Stream. A dot for each team where its start was set before the game, in the colour of that player's line on the match chart | A team that never readied has no dot. The engine can move a start into its start box, so the commander may have appeared a short way off |
| Map layer, buildings ordered | Stream. A mark for each order to place a building, in its player's colour. The shape is the kind of building, classified by coilbox through unitsync against an installed game | An order that was cancelled or refused is a mark like any other. Factory queue orders have no position and are not drawn. With the game not installed every mark is one shape. With another build installed a shape may be wrong |
| Map layer, order density | Stream, walked again when the layer is switched on. Every order that has a place, from the player's own selection, widgets acting for them and AIs, added into one heatmap with the same colours and legend as building density. Filtered by the time window | Orders aimed at a unit have a unit id in the stream and no place, so they are not on it, and the count is stated. Commands the engine does not define, which a game or a widget made up, are left out and counted, because their parameters could mean anything. Widget orders are most of what it holds in the replays checked, because a widget sends one order for each unit. Where an order was aimed is not where anything happened |
| Commands per minute | Stream, walked when the reader asks for the chart. One order is one command, counted for the player's own selection, for widgets and for AIs as three separate series, each added across the players on a team. A bucket is the replay's own statistics period from the header, 15 seconds in every replay checked, and 15 when the header names none (`TeamStatistics::statsPeriod`). The count is shown as a rate per minute at the end of its bucket, which is where the trailer's samples sit | Not the same count as the trailer's APM, so neither checks the other. The default series is the player's own, because that is the sender the engine's counter covers. A widget's rate can be thousands a minute, and an AI's rate is an AI's. The stretch after the last whole period is left out |
| Map layer, building density | Stream. The same orders added up into a heatmap, drawn on the minimap and on the 3D preview. Colours are relative to the busiest spot on that map, and the legend states how many orders that spot holds | It shows where buildings were ordered. Where every order was aimed is the order density layer |
| Map layer, bases | Stream, for the orders, and the replay's start positions. A square crop of the minimap round each player's start, all the same size in elmos, with that player's orders to place a building drawn on it as in the buildings layer. Only the orders inside the map's time window are drawn. Allies sit together | The crop is a quarter of the map's shorter side, a display choice and not a measurement, and the page states its size. An order outside it is counted and not drawn. A start near the map's edge is not centred, because the crop stays on the map. Orders are not buildings, and a cancelled order is drawn. Factory queue orders have no position and are not drawn. A team with no start position has no crop. With the game not installed every mark is one shape and there is no opening |
| Chat log and chat timeline | Stream | A damaged stream, with a note |
| Timeline typed marks | Stream | The pause layout has not been checked against a real replay |
| Analysis section and recorded events | Event log | Not analysed, or the playback did not reproduce the match |
| Map layer, deaths | Event log. Every unit the playback destroyed, added up into a heatmap on the minimap and on the 3D preview, for all players together. Colours are relative to the busiest spot, and the legend states how many deaths that spot holds. With the game installed a second mode counts each death as its unit's metal cost, which shows where value was lost and not where units died | The layer cannot be switched on until the replay is analysed, and a replay whose playback did not reproduce the match, or a remix, has no events. A death with no attacker, such as a cancelled build, counts like the rest. The cost mode reads costs through unitsync against an installed game, so another build installed can give wrong costs, and a unit with no stated cost counts nothing |
| Map layer, buildings finished | Event log. An outline for each unit the playback finished that is a building, in its player's colour and in the shape of its kind. Beside the buildings ordered layer, which is filled, a fill with an outline round it is an order that was carried out | Needs the game installed, because the log holds a unit definition id and only the game says which is a building. Finished units that move are left out, since their position is where they left a factory. An order with no outline may have been cancelled or never carried out, and an outline with no order is a building no order in the window placed. The window filters each layer by its own time, when an order was given and when a building finished |
| Map layer, damage dealt | Event log. Damage added up into a heatmap on the minimap and on the 3D preview, for all players together, in one of two modes: where it landed, which is where the units hit stood, and where it came from, which is where their attackers stood. The legend states how much damage the busiest spot holds | Needs an analysis from logger version 4 or later. It is drawn in the deaths layer's colours, so switching one on switches the other off. The time window keeps or drops whole stretches of 15 seconds. Damage with no attacker has nowhere to come from and is only in the first mode. The sums are not the trailer's damage figures: see "Why two numbers may not match" |
| Map layer, starting unit deaths | Event log. A mark where each starting unit ended, in its player's colour, and a list of them with the time and who destroyed it. A cross is a unit destroyed. A ring is a unit the game's own script took away with no attacker and with nothing recorded in its place. An upgrade that replaced the unit is not an end and is not listed | Needs an analysis from logger version 2 or later. An older one holds no starting units and says so. A starting unit is not always a commander. An analysis from before logger version 4 lists an upgrade by replacement as a unit taken away |
| Map layer, starting unit paths | Event log. One line for each starting unit through the positions recorded for it and for each unit that replaced it, in the colour of the player who started with it, with a dot where the line begins, a small diamond where the game swapped the unit for another, and the player's name where the line ends. The time window keeps the part of the line inside it | The same. A position is recorded every 60 frames and only when the unit has moved, so a line cuts a corner of up to 2 seconds of travel. A unit that changed hands keeps its first player's colour. An analysis from before logger version 4 stops a line at its first upgrade, and the page says so |
| Value of living units by kind | The `value` part of the [match stats file](match-stats-format.md#value), which takes which units were alive and whose from the event log, and what each costs and what it is for from the run's own unit list. One small chart for each line on the match chart, all on one scale, sampled on the trailer's own period, with metal and energy as two views. An upgrade that replaces a unit moves the line by the difference in cost, since the new unit is finished as the old one is destroyed | Needs an analysis and its track, or a stats file made while the track was kept. A unit counts from when it is finished, so one being built counts nothing. An analysis from before logger version 2 did not record a unit changing hands |
| Recorded awards (Beyond All Reason) | The message the game writes into the replay when the match ends. Its figures are the game's own, and the page does not give them a unit apart from damage and time. Shown in place of the worked out awards | A match that never ended, and every other game, has none |
| Awards | The `awards` part of the [match stats file](match-stats-format.md#awards). It takes who destroyed what, who was given what and the totals on the game over line from the event log, which match the trailer, costs and kinds from the run's own unit list, and sides from the track. All amounts are metal. Awards go to engine teams. The three kill awards count finished enemy units, with economy meaning a building coilbox classes as economy and fighting meaning a unit or turret it classes as offence or defence | Needs an analysis and its track, or a stats file made while the track was kept. A builder with a weapon is classed as a builder. A unit whose income comes from a game's own `customParams` is not in the engine's list as economy. A team's wait for a kill ends when it holds no units |
| Map preview and the start boxes layer | The installed map, with start boxes from the start script | No engine or map is installed. A match with fixed or random starts has no boxes |

### Across the library

| Part | Source | Wrong or missing when |
| --- | --- | --- |
| Replays page figure cells and sorts | The library store's copy of trailer totals. Seven metrics, rounded to whole numbers | The replay has no samples, or with "My figures" the player was not in the match or the record has no team id. It has no figure and sorts last in both directions |
| Dossier rates, ratio and trend | The same store | Games with no totals, no team id or no usable length are left out and counted on the page |
| Dossier units ordered | Each of the player's games walked once for its build orders and kept as totals by player and unit number. Units, the metal they cost and the kind of unit come from the unit list of the build each game was played on. Finished, died and damage per metal come from the event log | Orders are not units built. A game with no unit list for its build is left out and counted, and so is one whose own orders do not fit its list. Finished and died are only from analysed games, and the section says how many. Damage per metal needs an analysis from logger version 5 or later, and says how many games it is drawn from for each unit |
| Matchup view | The store, using start script teams and sides, trailer winners and header length | A game where you were not on opposing teams is not counted |
| Stats page and achievements | The store, using start script players, sides and AIs, and trailer winners | A remix or refight rerun is left out. A game with no result is not a win |
| A map's page, how this map is played | Every match on the map by its name with a trailing version taken off (`Talus v1.0` and `Talus v1.1` are one map), counted once however many files hold it. Each version is listed with a count and can be left out, and so can each game version. Each replay's stream is walked once and kept as counts on the map's grid by minute. Start positions are a dot a team a match. Building density, order density and the two kinds of building are stream orders. Deaths and damage dealt are from the event log. Damage is added up in whole points of damage in each cell and minute, from four 450 frame stretches, with a `u32` for each entry that saturates and does not wrap. Each match is scaled before the matches are averaged, and the legend says what the brightest spot holds under that scaling | Orders are not buildings. A layer is drawn from the matches that have it, and the number beside the layer says how many: every match with a stream for orders, only an analysed match for deaths, only an analysed match with damage recorded on the map's grid for damage. A match analysed before logger version 4 has no damage, and a match whose damage is on another grid is left out and counted. Damage is drawn in the deaths layer's colours, so only one of the two is drawn. Defences and economy name each match's buildings from that match's own unit list, and leave out a match whose exact game build is not installed and a match whose own build orders do not fit its list. A replay records the map's name and nothing else, so the grouping is by name and not by archive, and a version's layout may differ from the page's map. A version known to be another size is left out until asked for, and one that is not installed has no size to compare. A remix is left out, and so is a match under a minute unless asked for |
| A map's page, records for the map | The same matches as the picture, under the same filters. Start positions come from the stream and results from the trailer, joined by engine team id and then side, so a position is counted as won when the side that held it won. Length is the header's length. Factions are the start script's sides for every player | A record saved before team ids were kept has none and is left out of the position counts, and the page says how many. A match with no result is a start taken and in no win or loss. A position's record in a team game is confounded by the team it was on and who was beside it, and so is a faction's. The other maps' lengths are counted under the same filters. With more than one version in, every start is placed on the page's map. Positions can be named: the names are the player's own, kept on this computer under the map's exact name, and positions given one name are one row |

The store is one JSON file written whole, and it never holds a series.

### Which units a player orders

A player's dossier has a section called "Units ordered". It adds up the build orders that player gave over every game the dossier counts, which is every game they played in that is not a remix or a refight. It is the same set of games the rest of the dossier uses, and a win is counted the same way.

The table has a row for each unit:

- Games is the number of games the player ordered the unit in.
- Units is how many those orders asked for. A placed building is one. A factory order is 1, 5, 20 or 100, by the modifier keys held.
- Metal is the units times the unit's metal cost, priced game by game from that game's own unit list.
- Won is the games the player won out of those with a recorded result, such as "3 of 7". It describes the games the unit was ordered in. It does not say the unit won them, because what a player orders depends on how the game is already going.
- Finished and Died are filled only for a unit the player ordered in an analysed game.

Above the table one bar splits the metal ordered by kind of unit, using the classifier described under "What is not game specific".

These are orders and not units built. A replay does not say whether an order was carried out. An order that was cancelled still counts, and a unit taken off a factory queue is not subtracted. A skirmish AI's orders reach the stream through the player hosting it, and they are kept apart and not counted as that player's.

A unit number means a unit in one build of one game, so each game is named against its own list or not at all, and two builds are never read against one list. The order of trust is the replay page's:

1. The engine's own list, kept when the game was analysed on the build it was played on.
2. A packaged archive installed under the exact name and version the replay records.
3. A list kept from when the replay was read against such a game, which also stands in for a loose game folder.

A game with none of these is left out whole. The replay page falls back to another installed version with a warning. A sum over many games has nowhere to put that warning for each game, so it does not fall back.

A game is also left out whole when any build order in it, from any player, does not fit its list: a placed order that names a unit that moves, a factory order that names one that does not, or a number past the end of the list. A list the game's own orders contradict is not the one it was played on, so the orders that do fit could be named wrong as well. The engine's own list is not checked this way, and a number past its end is one order left out. The section says how many games are left out, and its help says how many for each reason and how many of the player's orders were in them.

Rows from different builds of one game are joined on the unit's key, which is what the game's files call it. Two games that use the same key are kept apart, and the game is named beside the unit when the rows come from more than one.

Finished and died come from the event log, so only an analysed game has them, and the section says how many analysed games they are drawn from. Finished is the `unit_finished` lines for the player's team. Died is the `unit_destroyed` lines for a unit that had been finished, so a build that was cancelled or shot down before it finished is neither. Both are counted for a unit only in games where the player ordered it, with the units ordered in those same games beside them. The figures are the team's: two players who share control of a team both get them, and a unit given away counts for the team that had it when the line was written. The numbers in an analysis are those of the game the analysis ran on, so they are named by the engine's list from that run. An analysis from before the recorder kept that list cannot be named, and the help says how many games that leaves out.

Damage per metal is the `dealt` of a kind of unit divided by what the units of that kind finished by the team cost, with the number of games beside it. Metal is finished and not ordered, since an order that was never built dealt nothing. Damage counts only from units the team itself finished, and only for as long as it held them, so a captured unit is on neither side of the division. Both sides come from one game's analysis and the engine's list from that run, so the id that names a unit and the price it had are the match's own. A kind is priced game by game, so a build that changed its cost weighs what it cost then. The cell is empty where no analysed game covers the unit, a dash where those games finished none of it, and an analysis from before logger version 5 counts for nothing here, because no line for a unit means no record and not no damage. The help says how many games that leaves out, and analysing them again adds them.

Reading a replay costs a walk of its whole stream, the first time. The totals are then kept in the app's cache folder, one small file a replay, and the next visit reads those. The dossier asks for every game in one call. On one Mac, in an unoptimised build, 18 replays took 519 ms to walk between them, the slowest 132 ms, and each read back from its kept file in under a millisecond. The kept files were between 314 and 1,874 bytes and came to 11,903 bytes. Nothing here measures a large library. A kept file is thrown away when the replay file changes size or modified time, the finished and died figures are read again when the game's analysis changes, and the folder can be cleared from the storage settings at any time.

### The picture of every match on a map

A map's page in the library has a section called "How this map is played". It adds every match on that map into one picture: where teams started, where buildings were ordered, where orders were aimed and, for analysed matches, where units died and where damage landed or came from.

One match is an anecdote, so the section always says how many matches it is drawn from, and the number differs by layer. Every match with a readable stream has orders. Only a match you analysed, whose playback reproduced it, has deaths. Damage needs that analysis to be from logger version 4 or later and to have recorded its damage on the map's grid. The number beside each layer's name is the count of matches with something on that layer in the window of match time you chose.

Each match is scaled before the matches are averaged, so one long game does not become the whole picture. There are three ways to scale, and they answer different questions.

| Scaling | What each match is scaled to | What the brightest spot means |
| --- | --- | --- |
| Share of each match, the default | Its events add up to one | The average share of a match's events that fell near that spot. "On average 12% of a match's orders to place a building within 320 elmos of one spot" |
| Each match's busiest spot | Its own brightest point is one | The place that was busiest in the most matches. It is not a count |
| Per minute of match | Divided by its minutes in the window | Events a minute near that spot, averaged over the matches |

The share is the default because it answers the mapper's question, which is where the building in a typical match goes. Under it a short quiet match weighs as much as a long busy one. That is why matches under a minute are left out unless you ask for them: a ten second test with four orders would otherwise count as much as a full game.

The window of match time runs on each match's own clock. The first five minutes is the first five of every match. The last five is each match's own last five. A stretch between two minutes misses a match that ended before it, and the section says how many matches have anything in the window. The window is in whole minutes.

The filters narrow which matches are in the picture: the number of players, the games and versions, which can each be switched off with a count beside them, how the sides were arranged, whether the match was analysed, a range of days, and a set of replays.

What counts as one match and one map:

- A match is counted once however many files hold it. A remix is a copy of a match pointed at another game, and is left out. Two plain files with the same game id are one match.
- The map is matched by its name with a trailing version taken off. A version is only a last word that is plainly one: an optional `v` and dotted numbers (`v2.4.1`, `5.17`), or `v` and one number (`v3`), after a space, underscore or hyphen. A bare number (`DSD 2`, `Throne 8`) and a word with anything else in it (`1.0b`) are not. When in doubt the name is left whole, because a wrong merge puts two different maps in one picture.
- Every version found is listed with its count and a box. All are in by default, the page's own is marked, and a line above the picture and the records says "Across 3 versions of this map" when they span more than one. A replay records the map's name and nothing that says which archive or size it used, so the grouping is by name and not by archive. A version that is installed with a size other than the page's map is left out by default, because its coordinates would land in the wrong place. A version that is not installed has no size to compare.
- The start positions of every included version are placed on the page's map, using the positions that map declares.
- Defences and economy need to know what each building is for. A unit definition id means a unit in the list the engine built for one match, so each match is classified against the list its own page would use: the engine's own list when the match was analysed, then the installed game with exactly the name and version the replay records, read with the match's setup (see "Which unit list names the ids"). Matches of one game with one setup share one read. A match on any other build is left out of those two layers and counted in the note under them.
- A match whose build orders contradict its list is left out of those two layers too, by the check the dossier uses, and the page shows how many under the layer. The section's help says why. A match whose orders could not be read for that check is counted with them. The engine's own list is not checked.
- The kept counts hold unit definition ids and are not classified in Rust, so reading a match with another setup changes no kept file.
- Every kept entry carries the engine team it belongs to, so the picture can be limited to the team that held a named start position (#3882). A building or an order belongs to the team that gave it. A death belongs to the team that lost the unit, whoever destroyed it. A `damage` line is for a pair of teams, so each end goes to one of them: where damage landed to the team whose units were hit, and where it came from to the team that dealt it. Damage with no attacker has a landing team and no origin. An entry with no known team has -1.
- The limit keeps the matches in which a start was taken at a position with the chosen name, and within them the entries of the teams that took it. Positions are the rows of the start table, found by key and then by the nearest group, so the limit and the table agree. Where two teams of one match both took a position with the name, both are kept. A match whose starts could not be joined to a team took no position and is left out. The start table and its file keep counting every match.

Reading a replay costs a walk of its whole stream, the first time. The counts are then kept in the app's cache folder, one small file a replay, and the next visit reads those. On one Mac, in an unoptimised build, the largest replay in a library of 18 (3.1 MB on disk, 105,824 orders with a place) took 364 ms to walk and 7 ms to read back from its kept file, which was 177 KB. All 18 took 1.3 seconds to walk between them and their kept files came to 651 KB. The cost grows with the number of replays, and nothing here measures a large library. A kept file is thrown away when the replay file changes size or modified time, and the folder can be cleared from the storage settings at any time.

The team column is an `i16` on every entry, which is 2 bytes more than before: 10 for an order or a death, 14 for a building and 12 for damage, before compression. An entry is also split in two when two teams count in one cell in one minute, so a layer has at most as many entries as before times the number of teams in the match. The sizes in the paragraph above were measured before the column existed and have not been measured again. The ignored test `real_replays_by_map` in `map_grids.rs` prints them. Files kept under the earlier format are not read, and each replay is walked once more.

### Exporting the picture's numbers

The section has two CSV exports, for anyone who wants to do their own analysis. Neither computes anything the screen does not. Each is disabled, with the reason as its tooltip, when there is nothing to write. Both are plain RFC 4180 files with CRLF line ends, a dot decimal and every digit of each number. Text a spreadsheet would run as a formula (a leading `=`, `+`, `-`, `@`, tab or carriage return) gets a single quote in front. The provenance is repeated as columns on every row, so there is no header block to skip and two files can be joined.

Coordinates in both files are in elmos from the map's north west corner. `x` grows east and `z` grows south, as a replay records them. Column 0 is the grid's west edge and row 0 its north edge. A cell's `x` and `z` are those of its middle.

Export layer CSV writes the layer on screen, one row for each grid cell that has an event in it. A cell that is not in the file is zero. The grid is the one the replays are counted on, 256 cells along the map's longer side, and nothing in the file is smoothed.

| Column | Holds |
| --- | --- |
| `cell_column`, `cell_row` | The cell, from 0 |
| `x_elmos_from_west`, `z_elmos_from_north` | The middle of the cell |
| `mean_scaled_per_match` | Each contributing match's events in the cell, scaled by the mode in `scaling`, then averaged over the contributing matches. This is the array the picture is smoothed from. Its unit is the mode's: a fraction of a match's events for share, a fraction of a match's busiest spot for peak, events a minute for rate |
| `events_unscaled` | The plain number of events in the cell over the contributing matches, for anyone who wants another scaling |
| `map`, `map_versions`, `game_versions` | The page's map, and the map names and game versions of the matches in the picture, joined with `; ` |
| `matches_in_picture`, `matches_in_layer` | Matches after every filter, and those with something on this layer in the window |
| `layer`, `scaling`, `window` | The layer, the scaling mode and the window of match time |
| `filter_players`, `filter_sides`, `filter_analysed`, `filter_played_from`, `filter_played_until`, `filter_replay_set`, `filter_start_position`, `includes_matches_under_a_minute` | The other filters in force. An empty date, set or position is no bound |
| `map_width_elmos`, `map_height_elmos`, `grid_width_cells`, `grid_height_cells` | The map's size and the grid's |
| `exported_utc` | When the file was made |

Export start positions CSV writes the positions in the records under the picture, one row for each position. The table on screen joins positions the player gave one name into a row. This file lists the positions, so the counts of the rows that share a `row_number` add up to the table's row. `name` is the player's own text.

| Column | Holds |
| --- | --- |
| `row_number`, `position_key`, `position_kind` | The number on the minimap, the key (`d3` for the map's third declared position, `c3:7` for a group of starts), and `declared` or `cluster` |
| `name` | The name the player gave the position, or empty |
| `x_elmos_from_west`, `z_elmos_from_north`, `radius_elmos` | The position's centre, and the distance from it to the farthest start in a group (0 for a declared position) |
| `taken`, `taken_by_ai`, `with_result`, `won` | Starts at the position, those held by an AI, those in a match with a recorded result, and those among them whose side won |
| `team_1_*`, `team_2_*` | Taken, with result and won for each team, only when the matches in the picture are all 1v1 or all two sides, as the table splits them |
| the provenance columns above, `declared_tolerance_elmos`, `grouping_distance_elmos` | How a start was placed at a position. Empty when the map has no such figure |

Export picture saves a PNG of what is on screen with its provenance written under the map. The map is at the top, with the layer over it and the start marks if they are on. A white panel under it, which does not change with the app's theme, holds the colour bar, the legend's sentence, and in words the map, the number of replays and how many have something on the layer, the time window, the scaling, the map and game versions, the filters, and "Made with coilbox" with the app's version and the day of the export. The day is there because the picture is made from a library that grows, so the same filters give another picture later. Text is wrapped to the panel and never drawn over the map. Only the start marks are, and a position's name sits on its own dark label.

The map is as wide as the minimap along its longer side, up to 2048 pixels, and never enlarged, so a 1024 pixel minimap gives a map 1024 pixels across. The shorter side follows the map's shape. The image is at least 720 pixels wide, with a thin map centred on the panel.

The minimap is read with `fetch` and drawn from a bitmap made from the bytes. An `<img>` of the page's `coilbox://` address draws fine, but a canvas it was drawn on refuses to be saved. The PNG is written with the unit builder's save command, which writes bytes to an absolute path and does not care what the file is.

### The records under a map's picture

Under the picture the section counts what the library knows about the map, over the same matches and the same filters, so a filter changes both together. A refight is left out here as it is left out of the stats page.

Every figure is a count with the number it is out of, such as "won 3 of 5". The page shows no percentage and hides no figure for a small sample, because the codebase has no rule for when a sample is big enough.

- Results: how many matches have a recorded result, and which team won among the matches of two teams. Team 1 is the team with the lower number in the match.
- Length: the median and the range of match lengths on this map, beside the same for every other map in the library under the same filters, each with its count. Nothing tests whether the difference is more than chance.
- Factions: the games and wins of each faction for every player on the map. Skirmish AIs are not counted. In a team game a faction's record is not separated from its team or the factions beside it.
- Start positions: how often each position was taken, how many of those have a result, and how many were won.

A start position is joined to a result through the engine team id. The start belongs to a team, the team belongs to a side, and the side won or lost. A record saved before team ids were kept cannot be joined, and an absent id is never read as team 0. Those matches are counted on the page as left out.

Which starts are the same position depends on the map.

- On a map that declares start positions, a start within half the smallest distance between two declared positions of one is at it. That is the largest radius at which a start cannot be near two, so a start exactly between two is at neither. The tolerance comes from the map and not from a number of elmos.
- Every other start is grouped by distance. Two starts within 1/32 of the map's shorter side of each other, directly or through others, are one position. That is the grain of the density layers. It is a display choice and nothing measured says it suits every map. On a map where players spread their starts evenly through a box it can chain them into one wide group, and the table gives each group's radius so that shows.
- A position can be given a name. The names are the player's own, kept on this computer under the map's exact name, so a name given on one version is not shown on another. A name is stored with the position's key and its centre. It is found again by key, then by the nearest group within the grouping distance, and a name that finds nothing is listed under the table until the player deletes it. Positions given one name, ignoring case, are one row with their counts added.
- A group's key is the cell its centre falls in, on a grid of squares one grain across, such as `c3:7`. A declared position's key is `d` and its number in the map's own list. The same starts in any order give the same groups. Adding a start never splits a group, and a key changes only when a group's centre moves into another cell.

A position in a free for all or a duel has no pair of sides to split by, and the table says so. In a team game the table splits each position by team, and says that nothing else is controlled for. When the matches in view are a mix of arrangements the table is not split by team.

## Why two numbers may not match

These are the reasons the code and the pull requests established.

- Orders are not buildings. A cost of what was ordered is not what was spent, because cancelled orders count and queue removals are not subtracted. The trailer's "metal used" is the engine's own count.
- A unit's name and cost come from a unit list: the engine's own for an analysed replay, and otherwise the installed build of the game matched by name, or a list kept from when it was. A different installed build can name the wrong unit. The right build is read with the match's own mod options, teams and AIs, and can still differ from the match where a map ships a unit or a definition script draws a random number. 518 million metal once appeared under Defence on a Splinter Faction 0.1.77 replay, because that game's definitions give its lootboxes, drop pods and scanner probe a cost of 518,181,504 and the replay's ids landed on them in the installed build. The page showed its "different build" warning.
- A figure for a player in the library is their own army's. The store keys totals by engine team, which is the army one player controls. The replay page uses "Team 1" and "Team 2" for a side. Allies on one side each have their own army and their own figure.
- A library row for a whole match uses the best single army for metal and energy, and the sum of all armies for damage and unit counts. The "My figures" switch uses the player's own army for every metric.
- The trailer is sampled every 15 seconds on the replays checked, and the header holds the match length in whole seconds. The last point on the chart is the last sample, not the last frame.
- The library keeps totals rounded to whole numbers. The chart and the CSV file use the samples as the engine wrote them.
- A rate in the dossier is the mean of each game's own rate, with the median beside it. It is not total over total minutes, which would let one long game outweigh several short ones. The ratio of units lost per unit killed is built the same way, and a game with no kills has no ratio and is counted in its own cell.
- Player statistics and the stream count different things. The trailer's APM comes from the engine's counter of commands a player gave from the interface. The stream lists every order packet, including ones widgets send, and one packet can carry many orders. Commands per minute counts orders and not packets.
- A rating is the text the lobby wrote, for the lobby's declared game mode. The uncertainty is shown as written.
- Damage on the map's damage layer is not the trailer's damage dealt or received. The engine adds to those, for each hit, the health the unit was already missing before the hit, capped at the hit's size (`CUnit::ApplyDamage`). So the first hit on an undamaged unit adds nothing, and a hit that kills counts for what was missing and not for what was left. The layer counts what the hit took off. On the Splinter Faction match checked the trailer has 15,440 dealt by the winner and the layer 15,549, and on an 1,800 second Metal Factions match the four teams' eight figures are between 7.0% and 21.8% under the layer's. A scratch copy of the gadget that applied the engine's own rule to every `UnitDamaged` call came to the trailer's figure for every team of three matches, to the three decimals it printed, so the two disagree by that rule and not by a hit either one missed. The layer also holds damage the trailer gives to nobody, where a hit had no attacker.
- The analysis is stored only when it reproduced the trailer exactly. The check covers what coilbox records and not every value in the simulation. A game that reads `Game.gameName` will see the analysis game's name, not its own.
- Reading a result as a loss for everyone is wrong. A replay with no game over has no result.

## What is not game specific

Nothing in the interface names a game or a unit. Where unitsync cannot answer, the feature shows unit ids and says so.

The unit classifier is `classify` in the `coilbox-unit-class` crate, so the app, the replay runner and the hub sort units the same way. Rust adds each unit's class as `class` on every unit dataset and stored unit list it sends, and the app reads it with `classifyUnit` in `src/content/unitCategory.ts`. The classifier reads only fields in the unit list and applies these rules from the top, stopping at the first match.

1. Builder or factory. This needs the `builder` flag. A static unit with a build menu is a factory and any other builder is a builder.
2. Transport, from a transport capacity above zero.
3. Armed. A moving unit with a weapon is offence and a fixed one is defence.
4. Economy, from income or storage. A negative upkeep counts as income, as it does in the engine.
5. Intelligence, from a radar, sonar, jammer or seismic range.
6. Otherwise unclassified.

On the page, factory, builder, intelligence and transport share an "Other" column.

The share of buildable units left unclassified was measured on two games.

| Game | Buildable units | Unclassified |
| --- | --- | --- |
| Splinter Faction | 89 | 4 (4.5%) |
| Beyond All Reason test-30922 | 407 | 21 (5.2%) |

Over all units and not only buildable ones, the unclassified share is 4.5% (7 of 154) for Splinter Faction and 10.8% (61 of 564) for that Beyond All Reason build, mostly cosmetic and test units.

What it cannot see lands in unclassified. That includes Beyond All Reason's energy converters and Splinter Faction's supply depots and research centre, which are set through `customParams` or gadgets, and walls and decoys, which declare nothing.

Two calls are known to be wrong. A static unit with a weapon is defence, so nuke silos and static artillery read as defence. Splinter Faction's lootboxes read as economy. A player does not order either in an opening.

## Extending the replay readers

### Where each decoder lives

All paths are under `crates/tauri-plugin-coilbox-content/src/`.

| Part | File |
| --- | --- |
| Header, start script, trailer, the replay info | `demo.rs` |
| The stream walk and its message decoders | `demo/stream.rs` |
| Build orders | `demo/build_orders.rs` |
| Build orders totalled by player and unit, for the dossier | `demo/unit_orders.rs` |
| The analysis run, its game, the retargeted copy, the launch, the divergence check | `demo/analysis.rs` and `demo/analysis/` |
| The event store and the queue | `demo/analysis/store.rs` and `demo/analysis/queue.rs` |
| The metric registry and the ratios | `metrics.rs` |
| What the library store keeps | `stats.rs` |
| The recording gadget | `lua/replay-logger/luarules/gadgets/coilbox_replay_logger.lua` |

The unit classifier is in `crates/coilbox-unit-class/src/lib.rs`.

### Adding a stream message

Add a decoder function and an arm for its message id in `decoder` in `stream.rs`. It must refuse bytes that do not fit its layout exactly, including a size field that disagrees with the packet's length. A refusal then costs one packet, because the framing already says where the next one starts. Layouts come from the engine's packet writers and not from the comments in the message type header, which leave out a command's timeout and parameter count. Build test replays byte by byte, because an offset error fails by returning plausible numbers.

### The metric registry

A metric is an entry in `metrics.rs`. The chart's dropdown, the sparkline grid, the roster columns and the headline tiles are all built from the registry, so adding a metric is one line. Frontend code must not name a metric key. `src/content/metricRegistry.test.ts` scans `src/` and fails if any file other than the bindings spells one out. A ratio is an entry in the registry's ratio list and is not a field on a metric.

### Adding an event kind

A reader must skip a kind it does not know and ignore a field it does not know. The Rust reader counts an unknown kind as unknown and stops nothing, and nothing is lost: the store keeps each line as the logger wrote it, byte for byte, and a reader gives it a meaning when it reads. So a stored analysis from a newer logger holds every kind and field that logger wrote, and the replay page's events table shows them under their own names. A variant in `LogLine` is needed only for a kind the Rust side reads, such as one the divergence check compares. `a_kind_and_a_field_the_reader_does_not_know_survive_the_store` is the test that holds this.

Keeping the logger's text costs nothing in size, since the store wrote the same fields back before. What it gives up is that the store no longer tidies a line: a field the logger wrote wrongly is kept wrongly. A line that is not a JSON object with a known shape for its kind is still counted as malformed and left out.

When a new line has a count the replay's trailer also holds, compare the two in `demo/analysis/divergence.rs`. Units given, sent, captured and lost to capture are checked that way, so a log missing one of those lines is not kept. When the gadget starts recording a new kind or a new field, raise `LOGGER_VERSION` in `demo/analysis/log.rs`. Stored analyses carry the version, and an older one shows as outdated. The test `the_logger_writes_the_kinds_this_version_stands_for` fails when the gadget's set of kinds changes and the version did not.

The logger's line format number is separate. Raise it only when a line loses or changes a field a reader depends on, never for an addition.

### The gadget must stay read only

A replay is a stream of orders, so the match is simulated again. Anything that changes the simulation produces a record of a game nobody played. The synced half of the gadget calls only functions that read, draws no random numbers, and hands each line to the unsynced half, which is the only half that opens a file. Synced code has no `io`.

To check a change, run the ignored test `a_real_replay_reproduces_under_the_analysis_game` in `demo/analysis.rs` against a real engine, game and replay. Set `COILBOX_ANALYSIS_LOGGER` to the path of a deliberately perturbed copy of the gadget to prove the divergence check still catches it. The run is then expected to diverge.

The analysis game must hold only a `modinfo.lua` and the gadget. A unit, weapon or feature definition in it would join the base game's and move the definition ids every event is keyed by. A test pins the file list.

### Things earlier notes got wrong

The design notes and tickets assumed these points wrongly, and the code follows what was found.

- The trailer order is the winners, then player statistics, then every team's sample count, then the samples. The sample counts come as one run before any samples.
- A player statistics record is read in the order commands, unit commands, mouse pixels, mouse clicks, key presses. That is not the order the engine's header declares.
- A single unit command message is sent by Lua widgets as well as AIs. Every one in the largest local replay came from a player's own widgets, so counting by message id would hand a person's orders to a bot.
- An insert command's first parameter is a queue position only when the alt bit is set, and a command tag otherwise.
- Rewriting the game name in the header script does not change the game the engine loads.
- A jammer's range is `radarDistanceJam` in the engine. There is no `jammerRadius`.
- The trailer is not read with a seek. A gzip file is read whole.

### Profile keys

`analytics.matchStats` hides the statistics sections and `analytics.run` hides the button and everything that steers a run. See [Distribution profile](../developers/distribution-profile.md) and [Routes](routes.md) for all of them.

## Reading list

The work was built from these. Reading them first saves time.

- The engine's own sources, at [RecoilEngine](https://github.com/beyond-all-reason/RecoilEngine). `rts/System/LoadSave/demofile.h` for the header, `rts/Sim/Misc/TeamStatistics.h` for the sample fields, and `rts/Net/Protocol/NetMessageTypes.h` for the message ids. For the packet layouts read the writers in `BaseNetProtocol.cpp`, because the comments in `NetMessageTypes.h` leave out fields.
- knorke's demonaut, from 2010. It plays a replay with a logger attached and draws a minimap with events on it. It contributed the spatial half, including heatmaps by frame range and the same picture built from many replays of one map. Its unbuilt to do list is a good backlog. This page has no link for it because neither the design notes nor any pull request give one.
- Arkounay's bar-stats, a local app that reads your own replay folder. It contributed the shape of the match page, the decision to refuse a trailer whose sizes it does not recognise, indexing in two phases, treating an empty replay as a match in progress, and building test replays byte by byte. No link, for the same reason.
- bar-replay-analyzer, which answers where things died today by running the engine. The design notes name it and give no link.
- Gex, at [varunda/gex](https://github.com/varunda/gex), under the MIT licence. It is the most complete example of the event log. Its parser walks the same stream messages and a 909 line Lua widget under a headless engine records unit creation, deaths with attacker and weapon, damage, transports, projectiles, commander positions every 5 seconds, all unit positions every 30 seconds, and an army, defence, utility and economy value split every 15 seconds. It contributed the value split, the speed technique of setting the maximum and minimum speed to 9999 to turn a 6 minute duel into a 22 second analysis, and storing a unit definition set once per distinct set so a replay of a game version that is no longer installed can still be read. Coilbox keeps the definition set too, and takes it from the engine during an analysis where Gex does.
