# Mission runtime

The Lua that plays a coilbox scenario inside the engine. It is coilbox-authored and game-agnostic: a game vendors a copy, and coilbox installs and updates it (see the [scenario editor design](../../docs/superpowers/specs/2026-07-31-scenario-editor-design.md)).

## Layout

- `luarules/gadgets/coilbox_mission_runtime.lua`, the gadget. It gates on the modoption, loads the compiled mission, and hands it to the rest of the runtime.
- `luarules/mission_runtime/`, the runtime's own modules. `coilbox_start.lua` turns a compiled mission into the team setup and the list of units to place. `coilbox_triggers.lua` is the trigger engine. `coilbox_difficulty.lua` is the difficulty ladder and the one comparison every other module gates on. `coilbox_unit_conditions.lua` registers the conditions that read units and hear them being hit, `coilbox_player_actions.lua` the three that read what a player did, `coilbox_doors.lua` what moves the doors of an indoor map and asks for one, `coilbox_zones.lua` the conditions that read zones, `coilbox_vars.lua` the mission's variables, `coilbox_groups.lua` its groups and what it orders them to do, `coilbox_economy.lua` its teams' banks, income and storage, `coilbox_objectives.lua` its objectives, `coilbox_dialogue.lua` what it says, `coilbox_view.lua` where it points the player, `coilbox_pause.lua` the two actions that pause the game, `coilbox_reveal.lua` what it shows them, `coilbox_restrictions.lua` what its teams may build and do, `coilbox_bases.lua` a base's ground and `spawn_base`, `coilbox_terraform.lua` the ground model it uses, `coilbox_gameover.lua` how it ends, `coilbox_call.lua` the one action that reaches the game's own Lua, and `coilbox_extensions.lua` the condition and action types a game declares for itself. The first two are pure, with no engine calls and no state, so the gadget reads the engine, asks them what the mission wants, and carries the answer out. `coilbox_dialogue.lua` and `coilbox_view.lua` are pure as well, because saying a line, moving a camera and dropping a marker are all deciding that the mission asked and nothing more.
- `luaui/widgets/coilbox_mission_ui.lua`, the widget: the objectives panel, the dialogue panel, the debrief and the name over a named actor. `luaui/mission_ui/coilbox_panel_model.lua` is everything it decides before it draws, pure and tested outside the engine.
- `missions/runtime.lua`, the version marker and capability table. Coilbox reads it out of an installed game to decide what the editor may offer.
- `missions/extensions.lua` is *not* here, and never installed. It is the game's own file, declaring the game's own trigger types, and both the runtime and the editor read it out of whatever game has one. See [Game extensions](#game-extensions).
- `tests/`, checks that run outside the engine with `luajit`, and `tests/headless/`, the probe and scratch game that run inside one. Not part of what a game vendors.

A game vendoring the runtime takes `luarules/`, `luaui/` and `missions/`, and nothing else.

## How a mission starts

Coilbox writes `coilbox_mission = <scenario id>` into the start script and the compiled scenario to `missions/<id>/mission.lua` in the game. Without that modoption the gadget chunk returns `false`, so the gadget handler drops it before it reads a file or defines a callin: a normal game is unaffected.

With it, the gadget loads `missions/runtime.lua` and the compiled mission, refuses a mission that needs a newer runtime than this one, and publishes both on `GG.CoilboxMission`:

```lua
GG.CoilboxMission = {
  id      = <scenario id>,
  mission = <compiled scenario>,
  runtime = <runtime.lua>,
  difficulty = <"easy", "normal" or "hard">,
  difficultyGate = <function(range): does a { atLeast, atMost } range apply?>,
  teams   = <per-participant setup, with the engine team number resolved>,
  suppressesStart = <function(teamID): does the mission place this team's start?>,
  suppressesEveryStart = <function(): does it place every team's?>,
  actors  = <actor records by scenario id>,
  buildings = <prefab building records by id, for the buildings the scenario named>,
  units   = <actor or building id -> unitID, for the ones currently alive>,
  triggers = <the trigger engine, synced half only>,
  zones   = <the scenario's zones, corners the right way round, synced half only>,
  vars    = <the mission's variables, synced half only>,
  groups  = <the scenario's groups, synced half only>,
  objectives = <the mission's objectives, synced half only>,
  dialogue = <what it says, synced half only>,
  view    = <where it points the player, synced half only>,
  reveal  = <what it shows them, synced half only>,
  restrictions = <what its teams may build and do, synced half only>,
  gameOver = <what ends the mission, synced half only>,
}
```

`mission` is the compiled scenario exactly as coilbox emitted it, so a misbehaving mission can be diagnosed by reading `missions/<id>/mission.lua` beside the scenario JSON.

## Difficulty

A second modoption, `coilbox_difficulty`, says how hard to play it. Absent, or a word this runtime cannot rank, means `normal`, and an unrankable one is logged as a warning rather than guessed at: reading an unknown word as the nearest end of the ladder is how somebody who asked for easy gets hard.

It is not in the compiled mission on purpose. One scenario is meant to be played at every difficulty, and a mission a game ships in a packaged archive cannot be rewritten per launch, so a level compiled in would be a level that mission could never change.

An actor, a group, a prefab base and a trigger may each carry `difficulty = { atLeast = , atMost = }`. Both bounds are optional and inclusive, and a table with neither is the same as no table, which is what every mission written before this says. `coilbox_difficulty.lua` owns the ladder and the comparison. Everything else takes the closure `M.gate(level)` returns and asks it.

Where each range is read:

- An actor's and a base's in `coilbox_start.lua`, which leaves the placement out of the list it hands back.
- A group's in `coilbox_groups.lua`, settled once at registration. An excluded group is not placed at the start and is not placed by `spawn_group` or `wake_group` either.
- A trigger's in `coilbox_triggers.lua`, also settled once. An excluded trigger is not armed and `setEnabled` will not arm it, so a mission that switches its own triggers about cannot turn the hard-only wave back on at easy.

A skip is not a refusal, and the log levels say so. A spawn the engine would not make is an Error, because a mission that placed nothing and a mission whose units did not arrive look identical from outside ([issue #2165](https://github.com/tomjn/coilbox/issues/2165)). A placement the author gated out is neither, so it is dropped without a word. An action aimed at a group this difficulty leaves out gets one Notice, which explains a wave that never came without putting every difficulty-aware mission in the test drawer's problem list.

## The start

The runtime takes over the start rather than sharing it, so a mission plays the same wherever it was launched from:

- `GameStart`: every actor is created at the ground height under its position, each prefab's buildings at their origin plus their own offset, each team's `startUnits` in a square grid on that team's engine start position, and last every group the scenario does not call `dormant`. Actors are addressable afterwards through `GG.CoilboxMission.units`, groups through `GG.CoilboxMission.groups`, and a prefab building the scenario gave an id to through `units` as well. Groups are placed last so one ordered to guard an actor has something to guard. An actor that carries `heading`, an angle in radians with 0 facing +z and a positive angle turning toward +x, is created at its `facing` and then turned to the heading with `Spring.SetUnitDirection`, because the engine creates a unit at one of four facings only ([issue #5845](https://github.com/tomjn/coilbox/issues/5845)). The editor writes `facing` as the facing nearest the heading, so a runtime behind 23 still creates the unit facing nearly the right way.
- Last of all, one anchor for each mission team a human is playing, so that team can never be empty. See [the anchor](#the-anchor).
- A building is put through `Spring.Pos2BuildPos` on the way. `Spring.CreateUnit` does not snap, and a base a few elmos off the build grid cannot be rebuilt where it stood and sits at the wrong height on a slope. That call answers with the height a builder would have used, so it replaces the ground read for buildings.
- Game frame 1: every mission team's bank is set to its `resources`, defaulting to nothing. This is how the normal starting resources are suppressed. `income` is then paid in every frame, spread over the second it is quoted per.
- A team whose scenario entry sets `noCommander` gets no start from the game. The game is asked not to spawn one, and a game that has not been asked has anything it spawns removed instead, from load until the end of game frame 1. Only creations with no builder are touched, so nothing anyone has begun building is affected.

Asking is the third item in the [adoption contract](../../docs/developers/mission-runtime.md). A game calls `GG.CoilboxMission.suppressesStart(teamID)` where its own start gadget would spawn, and spawns nothing when the answer is true. The answer is the scenario's, so it holds for the whole mission rather than for a window.

A game whose start is a sequence of pre-game phases rather than a call asks `GG.CoilboxMission.suppressesEveryStart()` at the top of the sequence and skips it. That is the same question asked about the game rather than about one team, true when the mission owns the start of every non-Gaia team in the engine's team list. A phase is global, so the whole game decides whether one is worth running, and a team the mission says nothing about still has a start to pick a faction and a position for.

Skipping is the game's, not the runtime's. A phase machine is the game's own gadget state and its own rules params, and the runtime can reach neither: all it can do is answer. Splinter Faction ran a faction picker and a spot picker to frame 1800 over a mission that was already playing ([issue #888](https://github.com/tomjn/coilbox/issues/888)).

Removing is the fallback for a game that has not adopted that item, and it only reaches as far as game frame 1, which is late enough for a game that spawns at frame 0 and no use at all to one that does not. Splinter Faction spawns at frame 1800 ([issue #884](https://github.com/tomjn/coilbox/issues/884)).

Widening that window is not the fix. A game that counts commanders counts the one the runtime is about to destroy, and Splinter Faction's `game_team_com_ends.lua` answers an ally team's last commander dying with `Spring.KillTeam`: the player loses every unit they have and their seat in the game. Undoing a start at frame 1 is ahead of that bookkeeping and undoing one at frame 1800 is not, so the only reliable answer is for the game not to spawn.

Removing rather than preventing is forced, because the engine offers no veto: `AllowUnitCreation` is consulted for builders and factories only, never for `Spring.CreateUnit`, which is what a game's start gadget uses.

The gadget sits at `layer = 1000`, behind a game's own gadgets. `gadgetHandler` runs low layers first, and the runtime is overriding the game rather than pre-empting it, so it wants the last word on starting resources and on damage modifiers.

## Features

A mission may list `features`, and each one is created at `GameStart` with `Spring.CreateFeature` ([issue #5841](https://github.com/tomjn/coilbox/issues/5841)). It needs runtime 22.

```lua
features = {
	{ id = "wreck", featureDef = "armcom_dead", pos = { x = 640, z = 320 }, heading = 1.5708 },
},
```

- `featureDef` is the feature type's lowercased name, as `FeatureDefNames` keys it. A type the game does not have is logged at Error and not placed, and the rest of the mission carries on.
- `heading` is an angle in radians, any angle and not one of four facings. 0 faces +z and a positive angle turns toward +x. The runtime converts it with `START.engineHeading` to the engine's 16 bit heading, 65536 to a full turn, passed as a signed short in -32768 to 32767, which is what the engine reads the argument as. The conversion is arithmetic with no sine or cosine, so every machine gets the same number.
- A feature belongs to no team. It is created with team `-1`.
- `difficulty` works as it does on an actor. A feature outside the level being played is left out without a log line.
- The `id` is not shared with an actor's or a group's: `validateMission` refuses a mission where two of the three have the same one, because triggers will name features by id.
- Features are created at game start only. The engine keeps them across `/luarules reload`, so a reloaded runtime does not place them again.

Three conditions name a placed feature by its id ([issue #5846](https://github.com/tomjn/coilbox/issues/5846)). They need runtime 24.

- `feature_reclaimed` holds once the feature was reclaimed.
- `feature_destroyed` holds once it went any other way than a reclaim or a resurrection: a weapon, a crush, or a gadget's `Spring.DestroyFeature`.
- `feature_gone` holds once it is not on the map, for any reason. That includes a feature the difficulty left out and one the game has no type for, as `unit_dead` holds for an actor that never spawned.

`FeatureDestroyed` does not say why a feature went, but the engine calls it before it frees the feature, so the runtime reads the feature then. A reclaim that finishes leaves `reclaimLeft` at 0, from `Spring.GetFeatureResources`. A resurrection first restores the feature to a `reclaimLeft` of 1 and then finishes with a resurrect progress of 1, from `Spring.GetFeatureHealth`. A feature with neither was destroyed. A resurrected wreck is gone and is neither of the other two, because it is back on the map as a unit.

The game rules param `coilbox_mission_feature_<id>` holds the feature's id while it is on the map and `"reclaimed"`, `"destroyed"` or `"resurrected"` once it has gone, so a reload keeps both.

## Doors

A map that coilbox drew rooms on has doors. A mission may name the ones it uses in `doors` ([issue #7510](https://github.com/tomjn/coilbox/issues/7510)). It needs runtime 26.

```lua
doors = {
	{ id = "gate", door = "door-1", starts = "shut" },
},
```

- `id` is the name that triggers use. `door` is the door's id in the map's `mapconfig/coilbox_rooms.lua`.
- `starts` is `"open"`, `"shut"` or `"barrier"`. The door has that state from `GameStart`, before any unit is placed. Without it the door is as the map has it.
- `open_door` opens a door. `shut_door` shuts one, with its leaves or, with `as = "barrier"`, with a barrier that units see through and nothing gets through.
- A door waits while a unit is in its way, for as long as it takes. `ifBlocked = "crush"` destroys the unit instead.
- `door_open` holds while units can pass, so for a broken door too. A door on its way is still what it was until they can. The condition is polled and not woken by an event, so a trigger that is enabled after the door opened finds it open.

The map moves its doors, not the runtime. Its gadget `coilbox_walls_doors.lua` runs in LuaGaia and is called through `Script.LuaGaia.CoilboxWalls`. It keeps the state of each door in the game rules param `coilbox_door_<id in the map>`, which is what `door_open` reads. A `/luarules reload` leaves the doors alone and does not start them again.

A door that does not move is logged at Error once, with the reason, and the mission carries on: the map has no such door, the door is broken, or the ground of the map cannot change.

## Triggers

A scenario's triggers are a flat list of "when these conditions hold, run these actions". Triggers that enable and disable other triggers are what turn the list into a state machine, so `coilbox_triggers.lua` owns the arming and nothing else. What a condition or action *means* is registered onto it:

```lua
GG.CoilboxMission.triggers:addCondition("units_in_zone", {
  -- The events this condition reacts to. Leave it out and the condition is an
  -- aggregate, evaluated on the polled tick instead.
  events = { "unit_destroyed" },
  test = function(params, ctx) return true end,
})

GG.CoilboxMission.triggers:addAction("set_var", function(params, ctx) end)
```

`ctx` is shared by every condition and action. It carries `state` (the table above), `engine`, `gameSpeed`, the current `frame`, `event` when this pass came from one, and `armedAt`, the stamp of when the trigger being tested was last armed or last fired. Register in the gadget's `Initialize`, before the first frame.

A condition answers a question at the moment it is asked, which is no use to a condition about duration: `test` runs once per armed trigger per pass, so it is neither a clock nor guaranteed to run at all. Anything that has to sample the world on a fixed beat registers a sampler instead and leaves its `test` a lookup:

```lua
GG.CoilboxMission.triggers:addTick(function(ctx) end)
```

Samplers run at the top of every polled tick, before the pass, and never on an event or inside a cascade. So one runs once per beat however many passes follow it, and a condition reading what one wrote reads this tick's reading rather than the last one's.

Evaluation splits two ways:

- Events. The runtime raises `unit_created`, `unit_finished`, `unit_destroyed`, `unit_captured`, `command_given`, `selection_changed`, `unit_attacked` and `feature_gone`, and anything may raise its own name with `engine:event(name, payload)`. A trigger is woken by an event only when *every* one of its conditions watches events, because a trigger that fired on a unit's death without rechecking its zone condition would be firing on a half-truth.
- The polled tick, every 15 frames. Aggregates land here: unit counts, zone occupancy, elapsed time. A trigger with one polled condition is polled.

A trigger fires when its condition group holds. The group is flat, one `op` over one list, with no nesting. An empty list holds under `all` and does not under `any`. Firing settles the trigger's own state first and runs its actions second, so an action has the last word: a fire-once trigger that re-enables itself stays armed.

- `repeat = false` disarms the trigger when it fires. `enable_trigger` re-arms it.
- `repeat = true` leaves it armed, so it fires on every pass its conditions hold. `cooldown`, in seconds, is how a mission slows that down.
- `onBecomingTrue = true`, on a repeating trigger, fires it only as its conditions go from not holding to holding. Enabling a disabled trigger while they hold counts, and so does mission start. A cooldown delays the firing and the conditions are still tested while it runs. Straight after a firing they are tested again with no event, so `unit_attacked`, `command_given` and `dialogue_dismissed` are used up and the next one fires it. Such a trigger is on the polled tick as well as on its events, because nothing raises an event when a condition stops holding ([issue #5295](https://github.com/tomjn/coilbox/issues/5295)).
- A condition may carry `latched = true`, and then, once it has held, it holds for the rest of the mission ([issue #5296](https://github.com/tomjn/coilbox/issues/5296)). It is asked only while its trigger is armed, but then on every pass that reaches the trigger, whatever the other conditions answer and during a cooldown. What is remembered is the answer after `negate`. Which conditions have held is kept per trigger, by their place in the list, and re-arming does not clear it. Nothing changes about when a trigger is evaluated, so a trigger of event-driven conditions is still woken only by its events.
- Nothing is raised while the start window is open, so a mission's own placed units are not counted as units its team built.
- A condition may carry `negate = true`, and then it holds when the type underneath it does not. That is how a mission asks whether something has *not* happened, which is what a bonus objective for finishing without building a fusion plant is made of. A flag rather than a table of opposite types, because "has not built one" is the question `unit_built` already asks read the other way round, and a second table would have to grow every time the first one did.
- A negated condition is polled, whatever the type underneath it watches. Its events are the moments the answer becomes no: "has not built a factory", woken only by a unit being finished, is a question that can only ever answer no. Only a real answer is turned over, so a condition nothing implements and one that raised are false either way round, and a broken trigger does not start firing on the first frame instead of never.
- A condition type nothing has registered is false, and an action type nothing has registered does nothing. Both are reported once. This is what a mission built for a newer runtime does, and it is why the capability table in `missions/runtime.lua` exists.
- Triggers that set each other off inside one frame are cut off after sixteen passes and reported. Synced Lua that does not return takes the game with it.

## Game extensions

`coilbox_extensions.lua` is the same registration seam, offered to the game. A game that ships `missions/extensions.lua` declaring condition and action types of its own, and a handler implementing them, gets a trigger naming one dispatched to its code. The format is in [docs/developers/mission-runtime.md](../../docs/developers/mission-runtime.md#4-optional-declare-your-own-condition-and-action-types), which is the page a game maintainer reads. What matters here is how the module holds the line.

- **Registration is the loader's, not the game's.** The handler returns a table of implementations rather than being handed the engine, so the two rules below are structural rather than something a game is asked to respect.
- **A type the version marker declares is refused**, whichever of its two lists it is in, with an error naming it. `missions/runtime.lua` is the boundary: what it declares is the runtime's, and everything else is the game's to add.
- **Only what the declaration lists is registered.** An implementation with no declaration would be a type the game can run and the editor cannot offer, so it is reported and dropped. A declaration with no implementation is reported too, and behaves like any type nothing registered.
- **It registers last**, after every module above, so the marker's list and the engine's registrations are the same list by the time a game's own are read.
- **The declaration is read in an empty environment and the handler in one that reaches the engine.** The handler's is a table of its own falling through to the gadget's, so it can read `GG`, where a game keeps everything an extension is likely to want, and its own globals stay out of the runtime's. `VFS.Include` with no environment at all does not reach `GG`, which is what the Splinter Faction proof found.
- **`ctx.teamOf(name)`** is added to the shared context here: the engine team number for a team the scenario names, which is the one piece of the runtime's bookkeeping an extension cannot do without.

What was registered is published on `GG.CoilboxMission.extensions` as `{ conditions = { ... }, actions = { ... } }`, so a game's own Lua can see what the runtime took.

## Zones

A zone is a named area of the map: a box with a `min` and a `max` corner, or a circle with a `center` and a `radius`. Both are flat. A scenario carries no height anywhere, because everything in one sits on terrain, so a zone is a footprint and a unit is in it or is not whatever its altitude.

Membership is the engine's own spatial queries, `Spring.GetUnitsInRectangle` and `Spring.GetUnitsInCylinder`. So a zone contains what everything else in the game would say it contains: a unit's mid position, and a boundary that counts as inside. A synced gadget reads every team, so nothing is hidden from the query by line of sight and every machine counts the same units. A box whose corners arrive the wrong way round is read as the box they describe, because one nothing can ever be inside is a silent mission.

- `units_in_zone` counts what is in a zone now, optionally narrowed to one `team` and to a list of `unitDefs`, and holds when the count sits between `min` and `max`. A condition stating neither means at least one, because asking about units in a zone with no number is asking whether anything is there. Stating only a maximum keeps its own meaning, so `max = 0` is how a mission asks whether a zone is clear. `exceptDefs`, on this and on `unit_count`, names types that are never counted, even ones `unitDefs` names too ([issue #5293](https://github.com/tomjn/coilbox/issues/5293)). With a `group` it counts only that group's living units, and `all = true` holds only while every living unit of the group is inside, which is false for a group with none. `unit_count` takes a `group` too, in place of a `team`, and `group_dead` holds once every unit of a group has died. A group that has not been placed is not dead. A group's units stay its own through `gift_units` and `release_group`, so a gifted group counts under its new owner with `team`, and only a death takes a unit out ([issue #5292](https://github.com/tomjn/coilbox/issues/5292)).
- `zone_held_for` holds once a `team` has had a unit in a `zone` continuously for `seconds`. Occupancy is one reading per polled tick, taken by a sampler rather than by the condition, so the clock does not depend on which triggers happened to be armed and asked. Leaving the zone drops the reading, so coming back starts the count again. The clock belongs to the world, not to the trigger: a hold that began before the trigger watching it was armed still counts.

Only the holds a mission's `zone_held_for` conditions actually name are sampled, so a mission that asks for no holds costs nothing per tick. One hold is a zone, a team and whether it has to be uncontested, so two triggers asking the same question of the same zone read one clock and two asking different questions do not.

A hold is presence unless the condition says `uncontested = true`, which makes it control ([#802](https://github.com/tomjn/coilbox/issues/802)). Then anyone the holding team is not allied with breaks it for as long as they are in the zone, and leaving starts the clock again from nothing rather than resuming it.

Gaia does not contest a hold. It owns the map's own furniture, critters and the units some maps place, which belongs to no side and fights for none, so a mission that asked the player to clear a keep would otherwise be asking them to hunt down a deer. The runtime's own anchors and spotters are left out for the same reason every other count here leaves them out. That is what runtime 3 added, and a scenario that asks for an uncontested hold says `runtimeVersion = 3` so a runtime 2 game refuses it rather than answering the presence question instead.

The zones are published as well as read, so anything else that has to work out where a zone is, `reveal_area` for one, reads the same corners the conditions do rather than parsing the shapes again.

## Being attacked

`unit_attacked` holds once an `actor`, a named prefab building included, or any unit of a `group` has taken damage from another unit since the trigger was armed, or since it last fired ([issue #5298](https://github.com/tomjn/coilbox/issues/5298)). A `group` takes the place of the actor. `attackerTeam` counts only one participant's hits and `attackerDefs` only hits by those unit types, and both have to match the same hit. Without `attackerTeam`, friendly fire counts, and so does a unit's own blast. That is what runtime 17 added.

A hit is a moment rather than a state, so it is counted by the stamps `command_given` uses. A fire-once trigger fires on the first hit. A repeating one fires on each hit, as often as a weapon lands them, so give it a `cooldown`. A trigger with a second condition remembers the hit until the second holds, and the blow that kills a unit still counts once it is dead.

- A hit with no attacker does not count: a fall, terrain, water, or `Spring.AddUnitDamage` with no attacker. The engine also names no attacker for a shot whose shooter has already left the game.
- A hit that does no damage does not count, and neither does a weapon that heals. A paralysing hit counts, until the unit can take no more paralysis damage.
- An actor with `state.invulnerable` is never attacked. The runtime takes its damage to nothing in `UnitPreDamaged`, and the engine then calls `UnitDamaged` on nobody.

`UnitDamaged` runs for every hit in the game, so the gadget defines it only when a trigger in the mission uses the condition. Only the actors and groups those conditions name are recorded and raise `unit_attacked`.

## Upgrades

An actor that a game upgrades is followed to its new unit ([issue #5297](https://github.com/tomjn/coilbox/issues/5297)), and so is a group's unit ([issue #5475](https://github.com/tomjn/coilbox/issues/5475)). Beyond All Reason's evolving commanders and Splinter Faction's morphs both upgrade a unit by creating a new one where it stands and destroying the old one. Headless runs on both, on engine 2026.09.03, gave the new unit a new id every time. Beyond All Reason destroys the old unit in the same frame. Splinter Faction destroys it on the next frame. The engine reports the destruction with no attacker and weapon id -21. Runtime 18 follows actors, and runtime 19 follows groups.

The rule is the replay logger's from [issue #3898](https://github.com/tomjn/coilbox/issues/3898), and it names no game and no unit:

- The new unit was created by no builder, for the old unit's team, while the old unit was alive.
- It was created exactly where the old unit stood. For a building, which a game snaps to the build grid, it was created no further away on each axis than half its footprint or one build square, whichever is less.
- A script destroyed the old unit with no attacker, on the frame the new unit was created or the next. A gadget handler as old as Balanced Annihilation's passes no weapon id at all, and then the other rules decide.
- Exactly one unit fits, and exactly one actor or group unit stood in that place. With two of either, the old unit dies.

The runtime's own units are never taken for a successor. Once followed, an actor is the new unit everywhere: `GG.CoilboxMission.units`, the rules param the panel reads, the unsynced half and invulnerability. The death raises `unit_destroyed` with no actor, so `unit_dead` stays false.

A group's new unit takes the old one's place in the group, so `group_dead`, `unit_count`, `units_in_zone`, `unit_attacked` and the group's orders all read it. A gifted or released group keeps it too. The runtime gives it no order of its own: its queue is the one the game left it. The unit of a sleeping group is the exception. It is told to hold position, and waking gives it the move state the old unit came with. A `/luarules reload` forgets which units are in a group, upgraded or not.

## What the player did

Three conditions read the player rather than the world, and `coilbox_player_actions.lua` owns them. The third, `dialogue_dismissed`, is described under [Pausing and held lines](#pausing-and-held-lines).

- `command_given` holds once a player has given an order since the trigger was armed, or since it last fired. `command` is an engine command name looked up in `CMD`, or `build` for any build order. `unitDef` asks for an order to build that type. With neither it is any order. `team` narrows it to one participant.
- `unit_selected` holds while a player has a unit selected. `unitDef` asks for a unit of that type, `actor` for one placed unit, and with neither it is any unit the player owns. `team` narrows it to one participant.

An order is synced. The engine calls `UnitCommand` in synced code on every machine once a unit has accepted an order, with the player it came from, so the gadget feeds the condition straight from that call-in. An order synced Lua gave is skipped, which covers the mission ordering its own groups, and so is an order to a unit on a team an AI plays, because the engine files an AI's orders under the player hosting it.

Who gave an order is in the last arguments of `UnitCommand` and `AllowCommand`, and a game's gadget handler has to pass them on. Balanced Annihilation's test build 7183 gives `AllowCommand` the player and not `fromLua`, and gives `UnitCommand` neither. The engine names no player for an order synced Lua gave, so the player is enough, and `AllowCommand` runs right before `UnitCommand` for the same order, so the runtime remembers whom it named. On a handler that passes neither to either, nobody can tell a player's order from the mission's. The runtime then logs a warning, `command_given` never holds, and a withheld command is refused to everybody. `coilbox_orders.lua` is where all of this lives.

"Since the trigger was armed" cannot be told by game frames. The order that fires one trigger and the arming of the next happen on the same frame, and a lesson's second "give a move order" must not be answered by the first. So the trigger engine hands out stamps with `engine:stamp()`, each higher than the last. Arming a trigger takes one, firing a repeating trigger takes one, and each recorded order takes one. The condition holds when the order's stamp is the higher.

A selection is not synced. It exists on the client of the player who made it, and the engine has no call-in for it changing. The unsynced half of the gadget compares `Spring.GetSelectedUnits()` against the last one in `Update`, the way the engine's own widget handler invents `SelectionChanged`, and sends what changed with `Spring.SendLuaRulesMsg`. The server relays that message to every client and writes it into the replay, and the synced half reads it in `RecvLuaMsg`. Every machine reads the same bytes at the same point, which is what makes it safe for a trigger to act on in a multiplayer game. A replay plays the recorded messages back, and a spectator's client sends none.

The message is whatever a client chose to send, so the synced half trusts none of it. A spectator's report is dropped. A unit the sender does not own is skipped. A report names at most one unit per unit type the mission's conditions ask about, the unit of each actor they name, and the first unit selected, and no more ids than that are read.

A report raises `selection_changed`, so a trigger waiting only on a selection fires as the report arrives. A selection the player already had when the trigger was armed sends no report, so the question is asked again on the polled tick while anybody has anything selected.

All three call-ins, `UnitCommand`, `RecvLuaMsg` and the unsynced `Update`, are defined only when a trigger in the mission uses the condition that needs them.

## Pausing and held lines

Runtime 9 lets a lesson stop the game and wait for the player to read. `coilbox_pause.lua` owns `pause_game` and `unpause_game`. The `hold` flag on a `dialogue` action is in `coilbox_dialogue.lua`, and the `dialogue_dismissed` condition is in `coilbox_player_actions.lua`.

Synced Lua cannot pause. The engine's synced Lua API has `Spring.SetNoPause` and nothing that sets the pause itself. A game pauses when a client sends `NETMSG_PAUSE` and the server accepts it, which is what the `pause` console command does (`PauseActionExecutor` in `UnsyncedGameCommands.cpp`). So the synced half sends its unsynced half a message, and the unsynced half calls `Spring.SendCommands("pause 1")` or `"pause 0"`. The state is always named, never toggled, because a client only learns the game is paused when the server's broadcast comes back.

The server takes a pause from the host whatever `nopause` says, and from another player only when the game is pausable. It refuses a spectator (`GameServer.cpp`, `case NETMSG_PAUSE`). During replay playback it reads any pause request as a toggle of the playback itself. So the unsynced half sends nothing when `Spring.IsReplay()` or `Spring.GetSpectatingState()` is true.

Both actions are single player only. With more than one player who is not a spectator, the synced half reports once and sends nothing. The count is read in synced code, so every machine decides the same way.

A paused server sends no `NETMSG_NEWFRAME`, so no client runs `SimFrame` and no gadget or widget gets `GameFrame`. `Update` still runs on every draw frame, and a Lua message is still relayed and handed to `RecvLuaMsg` as it arrives (`GameServer.cpp` and `NetCommands.cpp`, `case NETMSG_LUAMSG`). That is the road a dismissal takes:

1. The widget's `MousePress` lands on a held line. It takes the line off the panel and calls `Spring.SendLuaRulesMsg("coilbox_mission_dismissed:<line id>")`.
2. The server relays the message to every client, and writes it into the replay.
3. The synced half reads it in `RecvLuaMsg`. It drops a spectator's message and one for a line the mission is not holding.
4. It raises `dialogue_dismissed`, which wakes the triggers that subscribe to it, then calls `triggers:poll()` so a polled trigger waiting on the dismissal is asked too. No frame is coming to ask it.

`dialogue_dismissed` holds once the line has been dismissed since the trigger was armed, by the same stamps `command_given` uses.

While the game is paused nothing else drives the trigger engine. Samplers registered with `addTick` do not run, cooldowns do not expire, and `time_elapsed` does not move. A selection report and an order still arrive, and still wake the triggers subscribed to their events.

The widget runs its dialogue queue on game frames, so it would never show a line said into a paused game. Its `Update` covers the gap. While the game is paused, a waiting line takes an empty panel, and a timed line with a held line stuck behind it counts down on wall time. A timed line with nothing held behind it stays frozen through a pause, as before.

A spectator's widget shows a held line as a timed one, which covers a replay viewer. If LuaUI has no `CoilboxMissionDialogue` global, because the game has no LuaUI or the widget is off, the unsynced half sends the dismissal itself so the lesson does not wait for ever.

`RecvLuaMsg` is defined only when a trigger uses `unit_selected` or `dialogue_dismissed`.

```lua
GG.CoilboxMission.pause.set(true)    -- ask for a pause, false to unpause
GG.CoilboxMission.dialogue.say("warn", true)    -- say a line and hold it
```

## Revealing an area

`reveal_area` lifts the fog over a zone for a participant, so a mission can show the player the base it is about to send them at. `seconds` is how long for, and no seconds is the rest of the mission. No team named means the team a human is playing, the same team a `victory` that names none is about.

There is no engine call for it. Nothing in `LuaSyncedCtrl` grants sight over a region: `Spring.SetGlobalLos` is the whole map and per ally team, `Spring.SetUnitLosState` forces one unit's visibility and lifts no fog at all, and a feature emits no sight. The only thing in the engine that lights part of a map is a unit's own sight radius. So a reveal is a unit.

That unit is a spotter, and it is [the anchor](#the-anchor)'s twin: the same def that does nothing at all, invulnerable, blocking nothing, earning nothing, drawn nowhere, and left out of the runtime's own counting. It differs in the two ways that matter for standing in someone else's base rather than in an empty corner. It has sight, ground and air, at the radius the zone needs. And every other ally team is pinned to never see it, with `Spring.SetUnitLosMask` and `Spring.SetUnitLosState`, so an enemy army does not spend the mission shooting at an invulnerable box.

Two things follow from sight belonging to a unit, and neither is hidden:

- It is a circle. A box zone is covered by the circle around its corners, so a reveal spills past them. Under-revealing would leave the thing the author drew the box around in the dark.
- Terrain occludes it. Sight is a raycast from the spotter, so a ridge inside the zone shadows its far side, exactly as it would for a scout standing there. Air sight is granted at the same radius and is not occluded, so aircraft over the zone are seen wherever the ground is.

- Revealing a zone that is already lit for that participant keeps the one spotter and takes the new deadline, so a repeating trigger lights a zone once rather than filling it with units, and the last reveal decides when the fog comes back.
- A spotter goes on and comes off mid-mission, so neither is anything the triggers see: it is not a unit the team built and its going out is not a death. The start window does the same job for everything the runtime places at game start.
- When it comes off, the fog closes over what it saw and the ground it explored stays explored, the same as when any other unit walks away.
- A game with no def inert enough to be a spotter reveals nothing, and is told so.

```lua
GG.CoilboxMission.reveal.reveal("depot", "player", 30)
GG.CoilboxMission.reveal.hide("depot", "player")
```

## Pointing the player

`camera_pan` moves the camera to a place on the map, over `seconds`, defaulting to one second because a mission that teleports the camera has lost the player by the time they work out where it went. `map_marker` drops one of the map's own labelled points there, with the label the author wrote or none.

Both are the player's screen rather than the game, so, like a line of dialogue, synced Lua decides only that the mission asked and the unsynced half does it. They are the unsynced half's rather than the widget's because neither needs a panel and neither queues behind anything: a player who had the widget switched off would otherwise get no markers.

A marker is added locally. Every client runs that half, so a marker sent the way a player's own click sends one would be broadcast once per player and land on the map that many times over.

Both take an optional `team`, a participant id, and mean everyone when the author names none ([issue #827](https://github.com/tomjn/coilbox/issues/827)). The synced half resolves the participant into an engine team, because only the mission knows the mapping, and sends it along. Each client's unsynced half then compares it against `Spring.GetMyTeamID()` and drops the ones that are not its own. A spectator is whichever team the engine currently has them watching as. A participant the mission has no engine team for is reported and done for everyone: a camera move that reaches too many people is one the author can see going wrong, and one that never happens looks like a trigger that never fired. That is what runtime 3 added, and a scenario that names a team says `runtimeVersion = 3` so a runtime 2 game refuses it rather than moving every camera.

A scenario carries no height, so the ground under the position is read by the unsynced half at the moment the camera moves or the marker lands.

Neither action names a team. In a mission more than one person is playing, every player's camera moves and every player gets the marker ([#827](https://github.com/tomjn/coilbox/issues/827)).

```lua
GG.CoilboxMission.view.pan(500, 600, 2)
GG.CoilboxMission.view.mark(500, 600, "Ambush!")
```

## Vars

A var is a named number belonging to one mission: a kill counter, a phase number, a flag saying which branch the player took. Numbers and nothing else, by design, so `add_var` always has something to add to and the `var` condition is one comparison. A scenario's `vars` table is the name and the number each one starts at.

- `set_var` writes a number, `add_var` moves one by a delta, and `var` compares one against a number with `eq`, `ne`, `lt`, `lte`, `gt` or `gte`.
- `var` is polled rather than event-driven. A var changes only when an action changes it, so an event looks like the obvious fit, until a trigger reading a var nothing has changed yet, a mission's opening branch reading the number its author set, is never asked at all and the mission stalls.
- A name the scenario never declared reads as nothing and is reported. Writing one creates it. The compile step resolves every var a trigger names, so a stray name means a mission built by a newer editor or edited by hand, and a mission that half runs is harder to diagnose than one that says what it did.

Every write is mirrored into a game rules param named `coilbox_mission_var_<name>`, because a var nothing outside synced Lua can read is no use to an objectives panel, a debrief or a debug view. Reading the mirror needs no line of sight and no channel of our own: the engine keeps one table of game rules params for every Lua handle and answers `Spring.GetGameRulesParam` from all of them, LuaUI included. It stores each one as a float, so the mirror is a copy for readers and `GG.CoilboxMission.vars` stays the table the mission runs on.

A mission may list var names in `persistentVars`, and those are carried from one campaign mission to the next ([issue #5294](https://github.com/tomjn/coilbox/issues/5294)). It needs runtime 21.

- In: the `coilbox_campaign_vars` modoption holds the campaign's saved values as `name=value` pairs joined by commas, each name percent-encoded. A persistent var starts from its saved value when there is one, and from the scenario's otherwise. A var not in `persistentVars` never reads a saved value. A reloaded runtime takes the mirror instead, which is newer.
- Out: a launch from a campaign carries a `coilbox_campaign_run` token. With one, the unsynced half writes `coilbox-campaign-vars.json` in the engine's write directory when it loads and each time a persistent var changes, as `{"run":"<token>","vars":{"name":1}}`. It writes nothing while a replay plays. The replay records no game rules params, so it cannot carry the values itself. Coilbox reads the file from the folder that holds the replay's `demos/` folder, checks the token and, if the mission was won, saves the values with the campaign's progress.

A game's own actions read and write a var through that table rather than around it, so the mirror follows:

```lua
GG.CoilboxMission.vars.get("alertLevel")
GG.CoilboxMission.vars.set("alertLevel", 3)
GG.CoilboxMission.vars.add("kills", 1)
```

## Groups

A group is a block of units spawned and ordered together under one id: a raiding party, a reinforcement wave, a garrison. The scenario says what is in it, where it lands, what it does, and whether it is there from the start. A group's `units` are counts by def, which is what the editor draws, so the runtime expands them in the order the scenario lists them and places the block in a square grid on the group's own position.

A group has two states, and both actions earn their keep:

- On the map or not. A group the scenario does not call `dormant` is placed at game start. A dormant one waits for `spawn_group`.
- Awake or asleep. Asleep is a group standing there on hold position: its units exist, defend themselves, and do not wander off before the mission says so. Awake is a group running its orders. A group placed at game start is awake unless it carries `startsAsleep`.

So a garrison in its post from the first frame is `startsAsleep` and then `wake_group`. A dormant garrison is `spawn_group` when the mission wants it standing there and `wake_group` when it wants it moving, and a reinforcement wave is `wake_group` on its own, which spawns it and sends it off in one action.

- `spawn_group` places a group unless it already has units standing, so a trigger that fires twice does not double it and a wiped group can be sent again. It leaves the group as asleep or awake as it found it.
- `wake_group` runs the group's authored orders, placing it first if it is not on the map. "Wake the reinforcements" with nothing to wake would say nothing and do nothing.
- `give_orders` replaces a group's orders and wakes it, because a group told to move that stands there holding position is a mission that looks broken and reports nothing. It does not place one: ordering units nothing asked for is not what the author wrote.
- `gift_units` hands a group's units to another participant, as a capture rather than a gift. A give is the form a game refuses: the engine passes that flag straight to `AllowUnitTransfer`, and the usual anti-grief gadget says no to a share between teams that are not allied, which is most of what a mission gifts for. Everything else about the two is the same. The group keeps its units, so the mission can go on ordering a squad it gave the player, and a game that refuses the move outright is reported.
- `release_group` is the mission letting go ([#812](https://github.com/tomjn/coilbox/issues/812)). It drops the group's roll, so nothing the mission does afterwards reaches those units, and touches the units themselves not at all. They are woken first, because handing the player a squad pinned on hold position where the mission left it is a worse handover than none. A released group spawned again is a fresh block, the same as a wiped one, because the runtime is left holding nothing that says otherwise. That is what runtime 3 added.
- `build_unit` tells one of the mission's units to build something. Its builder is named the way a `guard` or an `attack` target is, out of the same table, so an actor, a named base building and a group all work. A build order is the negative of the unit def id, which is the command a player's own build click gives. With a position it is a site on the map, put through `Spring.Pos2BuildPos` the way every other building the runtime places is. With no position it is the same order given to a factory, which queues a unit in one: a factory has nowhere to put a building, so where is the whole difference between the two. Each of `count` is a separate order, because the engine reads the shift and control keys on a build order as "five of these" and "twenty of these". Every one of them is queued rather than replacing, so a mission adding a building to a builder's list does not cancel the road it is halfway through laying.
- An action aimed at a group with nothing on the map is reported once. That is what a mission that forgot its `spawn_group` looks like.

`gift_units` and `release_group` are separate actions rather than a flag on the gift, because the two decisions are not made at the same moment. A mission that hands over a rescued convoy does both in one trigger. One that lends an escort gifts it now and releases it when the loan ends. A mission that spawns a squad already on the player's team and drives it through a tutorial's opening releases it with no gift at all.

A game's own actions, and the rest of the runtime, drive a group through that handle rather than around it, so the roll of who is still standing stays right:

```lua
GG.CoilboxMission.groups.units("raiders")     -- its units that are alive
GG.CoilboxMission.groups.isAwake("raiders")
GG.CoilboxMission.groups.spawn("raiders")
GG.CoilboxMission.groups.wake("raiders")
GG.CoilboxMission.groups.orders("raiders", { { kind = "move", waypoints = { { x = 0, z = 0 } } } })
GG.CoilboxMission.groups.gift("raiders", "player")
GG.CoilboxMission.groups.release("raiders")
```

Sleep is the move state and nothing else. Each unit's own move state is read back before it is put on hold, so waking hands back the game's default for that unit type rather than guessing at one. Fire state is left alone: a garrison that will not defend itself is a stranger thing than one that will.

### Orders

An order list is one queue. The first command replaces whatever the unit was doing and the rest queue behind it, which is what a player holding shift through a path gets. Every unit in the group is given the same queue.

- `move`, `patrol` and `fight` are one command per waypoint. A scenario carries no height, so the ground is read at the moment the order is given.
- `patrol` is the engine's own. Giving the first patrol point to a unit with an empty queue makes the engine close the loop back to where the unit is standing, so a group patrols between its spawn and the points the author drew, exactly as it would if a player had shift-clicked them.
- `guard` is one command and no more. Guarding never finishes, so a second queued guard would never come up. A guard on a group names one of its units.
- `attack` is one command per unit in the target, which is what shift-attacking a squad gives a player and what lets a group work through what it was pointed at.
- `hunt` names a participant in `team` rather than a target, so "go and kill the player" holds wherever the player has gone (issue #903). Once a second, any unit in the group with an empty queue is given `CMD.FIGHT` to the position of the hunted team's unit nearest the first idle unit. The whole group goes to one target rather than splitting. A flying or cloaked unit is chosen only when the team has nothing else. The runtime's own anchors and spotters do not count, so a team holding only those is empty. An empty team gets no orders, and the hunt resumes if the team gets a unit. Orders before it are walked first, orders after it never come up, and `give_orders`, `gift_units` and `release_group` end it. It is `CMD.FIGHT` rather than `CMD.ATTACK` because a unit on an attack order walks past what is shooting it and follows a target it may have no weapon for.

A target is an actor id, a named prefab building's id or a group id, one name space, because the editor offers the author one list. A declared actor or building that has died, or a group that has been wiped, is a target that is not there rather than a name the mission got wrong, so only an undeclared name is reported.

## Prefab bases

A prefab is a base the author drags around as one piece, so its buildings are stored as offsets from an origin and resolved against it at game start. A building carries its own facing, and a factory carries the `queue` it starts with and whether it `repeat`s.

A building may also carry an `id`, and one that does is addressable exactly as an actor is: the runtime records which unit it became in `GG.CoilboxMission.units`, publishes the building's record in `GG.CoilboxMission.buildings`, and writes the same `coilbox_mission_actor_<id>` rules param. So "when the keep's factory dies" is a `unit_dead` naming the building, with no trigger type of its own. That is what runtime 2 added ([issue #878](https://github.com/tomjn/coilbox/issues/878)), and a scenario that names a building says `runtimeVersion = 2` so a runtime 1 game refuses it rather than reading past the name.

A build order is the negative of the unit def id. The engine reads the shift and control keys on one as "five of these" and "twenty of these", so each is given with no options at all and appends exactly one unit.

### Terrain changes

A base may carry `terrain`, steps that raise, level, ramp or smooth the ground, as offsets from its origin (issue #4799). The runtime sets that ground itself with `Spring.SetHeightMapFunc`, which every game has, so a mission's walls do not depend on the game's builders being able to terraform. That is what runtime 10 added.

- Every step comes before every building (issue #4817). At the start every base's ground is set first, then the actors and every base's buildings are placed, so each stands on the changed ground. `Spring.Pos2BuildPos` reads it like any other ground.
- The ground a step leaves is worked out by `coilbox_terraform.lua`, Zero-K's terraform rules ported to Lua: a wall gets its slopes rather than a cliff, and a slope stops short of a building already standing. It is a copy of the blueprint widget's `luaui/coilbox_blueprints/terraform.lua`, because a gadget cannot include a LuaUI file and a game vendors only this folder. `tests/terrain_test.lua` fails when the two files differ, and the widget's `terraform_test.lua` runs the cases from `src/blueprint/terraform.test.ts` against those same bytes.
- One `Spring.SetHeightMapFunc` call per base. The engine works out the rectangle round every corner a call set, at 3.5 to 3.8 ns a corner in [the rewind player's measurements](../rewind-player/README.md#the-ground-of-a-seek), and a base's corners are close together, so one call per base covers them at the least cost.
- Working the ground out is the Lua's cost, and it is paid once per base, at the start or when `spawn_base` places it. A walled compound, a 512 elmo wall ring at 64 with a 400 elmo levelled pad inside it, took 453 ms for ten runs in Splinter Faction and 376 ms for ten in Zero-K, timed in a windowed engine by the infolog's stamps either side. So a base like that is about 40 ms of one frame. A trigger that places several large bases at once puts their costs in the same frame.
- An engine with no `Spring.SetHeightMapFunc` places the base on the ground as it is and says so once at error level.
- A step the terraform rules refuse or cancel is logged as a warning naming the base.

A base may carry `dormant = true`, and then it is not placed at the start. `spawn_base` places it: its ground first, then its buildings, through the same two steps the start takes. Once only, because a raise step is measured from the ground it finds, so setting a base's ground twice would raise its walls twice. A second `spawn_base` is reported. Which dormant bases have been placed is kept in `coilbox_mission_base_<id>`, so a runtime reloaded into a running mission does not place one again.

```lua
GG.CoilboxMission.bases.placed("outpost")
GG.CoilboxMission.bases.spawn("outpost")
``` Build orders always append, so nothing clears the queue either. `repeat` goes last and needs its 0-or-1 parameter, and the engine refuses it outright for a factory whose def cannot repeat, which is the game's decision rather than the mission's.

## Economy

A team's bank, what it is paid and how much it can hold, all three of them movable mid-mission. `coilbox_economy.lua` owns them, including the per-frame payment of the income the scenario itself stated, which used to live in the gadget. Two copies of that number would be a `set_income` that appears to do nothing.

- `give_resources` moves a bank once. Positive is a gift and negative a drain, and every field is an amount, so a mission can hand over what a var holds.
- `set_income` says what a team is paid per second from now on, replacing whatever the scenario or an earlier trigger set. Negative is a continuous bleed. A resource the action does not name is left where it was.
- `give_storage` moves how much a team can hold, which is the ceiling every gift is clamped to. A gift of storage rather than a statement of it, so a mission handing the player a bigger tank does not also decide what the rest of their tanks were worth. Shrinking storage spills the excess, because the engine clamps what is held down to the new ceiling itself.

A gift goes through `Spring.AddTeamResource`, which is what a resource arriving looks like to the engine and to the post-game graph. A drain cannot: that call clamps its amount at zero, so it can only ever hand resources out. So a drain is the bank read back with `Spring.GetTeamResources` and written down with `Spring.SetTeamResource`. Not `Spring.UseTeamResource`, which refuses outright when there is less there than was asked for: a mission taking 1000 energy off a team holding 400 means take what they have, not leave them the 400. The price is that neither counts as anything a unit spent, which is what a drain the mission decided on is.

```lua
GG.CoilboxMission.economy.give("player", { metal = 500, energy = -50 })
GG.CoilboxMission.economy.setIncome("player", { energy = -5 })
GG.CoilboxMission.economy.giveStorage("player", { metal = 1000 })
GG.CoilboxMission.economy.income("player")   -- what it is paid per second now
```

## Calling the game's own Lua

`call_lua` calls a function the game already has, by dotted name. A name and not a body: a compiled mission is data read out of an archive, and a function written into a scenario would be source arriving from wherever that scenario came from and running in synced Lua on every machine in the game. Naming one the game shipped keeps what runs the game's, which is the same line `missions/extensions.lua` draws.

The name is walked from the gadget's own environment, so `GG.MyGame.StartTheStorm` reaches what a game's gadget put on `GG`, and nothing has to be listed here in advance. The function is called with the trigger's own parameters and the shared context. A name that points at nothing, or at something that is not a function, is reported once and does nothing. Whatever the function itself raises is caught by the engine's pcall around every action, so a game's mistake is a reported action rather than a callin that took the game with it.

```lua
GG.CoilboxMission.call.call("GG.MyGame.StartTheStorm", params, ctx)
```

## Restrictions

A scenario says what its teams may build, with `restrictions.buildable`, an allow or a deny list of unit defs, and what they may do, with `restrictions.commands`, engine command names withheld. `AllowUnitCreation` and `AllowCommand` are where both land.

The engine has its own `[RESTRICT]` block and the runtime does not use it, because it is global and permanent. `unlock_unit` is why: a restriction a mission lifts halfway through, for one participant, is the thing `[RESTRICT]` cannot express.

A restriction binds every team the scenario declares, which is the reach `[RESTRICT]` has. The format names no team, so binding the human player alone would be a rule the mission never stated, and it would leave an author no way to restrict an enemy at all. `unlock_unit` is the other end: an author who wants a rule for the player only writes the restriction and unlocks the def for everyone else. A team the scenario says nothing about, Gaia included, is not the mission's to restrict.

- A refused build drops the order that asked for it. Otherwise a factory queue jams on a unit it will never be allowed to build and a builder stands at the site retrying for the rest of the mission.
- The build icon is greyed out before any of that. `AllowUnitCreation` is the last possible moment to say no and it tells the player nothing, so the menu is painted as well.
- What the runtime itself places is unaffected. `AllowUnitCreation` is consulted for builders and factories only, never for `Spring.CreateUnit`, so a mission may hand a team a unit that team is forbidden to build.
- A command synced Lua gave is let through. A restriction is what the player may not do, and a mission that withheld `attack` and then could not order its own raiders to attack would be restricting its author.
- A command is named the way the engine names it, so `selfd` is `CMD.SELFD`. A name the engine has no command for is reported.
- A withheld command is refused however the player gives it. `CMD.INSERT` is read for the command inside it. Zero-K and newer Balanced Annihilation builds have a move order of their own, which is what a right click gives there, so withholding `move` withholds that too. It is known by the action `rawmove` in the unit's command descriptions.
- Neither callin is defined unless the mission asks for one. `AllowCommand` is consulted for every order anyone gives for the length of the game, and a mission that restricts nothing should pay nothing. A mission that uses `command_given` defines it too, for the reason under [What the player did](#what-the-player-did).

`unlock_unit` lifts the buildable restriction on one def for one participant, and no participant named means the team a human is playing, the same team a `victory` that names none is about. Under an allow list it adds the def rather than taking it off a list: both modes are the same question asked from opposite ends, which is why one action answers both. Unlocking a def nothing was restricting is reported, because an author's mid-mission reward that the player already had is a mission that looks like it did something and did not.

```lua
GG.CoilboxMission.restrictions.allowsBuild(unitDefID, team)   -- team is an engine team
GG.CoilboxMission.restrictions.allowsCommand(cmdID, team)
GG.CoilboxMission.restrictions.unlock("armestor", "player")
```

### The build menu

The engine draws a command description with `disabled` set greyed, refuses a click on it and refuses a keybind for it, so setting that flag on the build icons a team may not use is the whole of what the player sees. `Spring.EditUnitCmdDesc` sets it, starting from a copy of the description already there, which is why nothing else about the icon has to be reproduced.

Edited rather than removed and put back. `Spring.RemoveUnitCmdDesc` shifts every index behind the one it took out, so putting an icon back means getting its old position exactly right, and getting it wrong quietly reorders the player's build menu. A run of the headless harness that removed and reappended one moved `armestor` from sixth to last in a thirty icon menu. Editing moves nothing.

- Every builder is painted at the moment it arrives on a team: created, gifted, captured, placed by the scenario itself inside the start window, and whatever is already on the map when the gadget loads. A restriction that only reached the units present at the first frame would be worse than none, because it would look like it worked.
- `unlock_unit` repaints every unit of the team it freed the def for, so the reward is the def and the icon for it.
- Only what the runtime greyed is ever ungreyed. A game with its own reason to lock a build icon, a tech tree or a supply limit, is still holding it afterwards.
- The cost is one read of a unit's command descriptions per builder that arrives, plus one edit per icon that changed, and one pass over every team unit per `unlock_unit`. A unit whose def builds nothing is not asked at all, from a list of which defs have a build menu worked out once at load. A mission with no `buildable` restriction does none of this and does not even build the list.
- The flag is display and input only. Nothing in the simulation refuses an order for a disabled description, so `AllowUnitCreation` is what actually holds and stays exactly where it was.
- A game that writes its own `disabled` on the same icon after the runtime has painted it wins the icon, because there is no arbitration and the last writer holds. The runtime is at layer 1000 and so is behind the game inside any one callin, but a game repainting on its own schedule is not something the runtime sees. Splinter Faction's `game_sticky_tech_progression.lua` is the case in hand: it greys tech-locked build icons exactly this way, on `UnitCreated`, `UnitFinished`, `UnitGiven` and every tech grant. If it un-greys a def the mission forbids, the icon is wrong and the build is still refused.

## Objectives

An objective is a line of text the player is working towards, with an id, a `kind` of `primary` or `secondary`, and whether it starts `hidden`. The runtime owns one thing about it: whether it is still open, and how it ended. `complete_objective` and `fail_objective` settle one.

- The first outcome sticks. A repeating trigger that goes on failing an objective the player has already completed would otherwise rewrite the debrief twice a second, and an author who wants a second chance at something writes a second objective. The second outcome is reported.
- An objective the scenario never declared is reported and settles nothing. Unlike a var it cannot be invented: its text and its kind are the scenario's, and there is nothing to draw without them.
- Settling an objective does not end the mission. A mission with three objectives and one ending is the ordinary case, so `victory` and `defeat` say when it is over.

Every objective is mirrored into a game rules param named `coilbox_mission_objective_<id>`, for the same reason a var is: the panel that draws them runs outside synced Lua. A rules param is a float, so the state is one: `0` still open, `1` completed, `-1` failed. Every declared objective is written before the first frame, so a reader never finds one missing.

The text, the kind and `hidden` are not mirrored. They never change, so a reader takes them from the compiled mission it is already looking at. A hidden objective is one to leave undrawn while its state is `0`.

```lua
GG.CoilboxMission.objectives.get("take-keep")   -- "active", "complete" or "failed"
GG.CoilboxMission.objectives.complete("take-keep")
GG.CoilboxMission.objectives.fail("take-keep")
```

## Dialogue and sound

A dialogue line is a radio message: an id, a speaker, a line of text, and optionally a portrait and a voice clip. The scenario declares them and a trigger fires one with `dialogue`. Portraits and clips are bare file names, and the launch path copies them in beside the compiled mission, so they are read from `missions/<id>/`.

`play_sound` is the same idea without the panel. Its `sound` is passed to `Spring.PlaySoundFile` as the author wrote it, so it is an item in the game's own `sounds.lua` or a path to a file in the game. Unlike a dialogue clip it is not something coilbox ships beside the mission.

- A line id the scenario never declared says nothing and is reported. Like an objective and unlike a var it cannot be invented: a line is its speaker and its text as much as its id.
- The synced half decides only that a line was said. Which is why the whole message is the id: what a line looks like and sounds like is the reader's, and the reader has the compiled mission.

```lua
GG.CoilboxMission.dialogue.get("warn")     -- the scenario's record for a line
GG.CoilboxMission.dialogue.say("warn")
GG.CoilboxMission.dialogue.sound("alarm.wav")
```

## The panels

The objectives panel, the dialogue panel and the debrief are one LuaUI widget, `coilbox_mission_ui`. It reads the mission's state out of game rules params, reads the mission itself out of the archive the same way the gadget does, and talks back in one case only, when the player dismisses a held line (see [Pausing and held lines](#pausing-and-held-lines)). Apart from that, nothing on one player's screen may reach the game.

- The objectives panel lists what the mission is asking for: primaries first, then secondaries, each in the order the scenario lists them. A hidden objective is left out while it is active, and settling one is what reveals it.
- The dialogue panel shows one line at a time, with its speaker, its portrait and its clip. Lines queue rather than interrupt, because a trigger with two lines in it is an author writing an exchange. A line holds the panel for as long as its text takes to read, three seconds at least and twelve at most, and the backlog behind it is capped at six.
- The debrief appears once the mission is over and says whether the player won, with how each objective ended. Clicking it closes it for good.
- An actor the author gave a `name` has that name drawn over its unit. This is the one piece of actor state with no engine call behind it, because nothing renames a unit.

What the widget draws is decided in `coilbox_panel_model.lua`, which is pure: it takes a function that reads a game rules param and a function that measures a string, and answers with what to draw. That is the only part of a widget a test outside the engine can reach, so all of it lives there.

The panels' own words, such as "Objectives" and "Mission accomplished", come from `luaui/mission_ui/strings.lua`, one table per locale with `en` complete. `coilbox_i18n.lua` beside it picks the table: the `coilbox_lang` mod option coilbox writes into the start script first, then the engine config key `language`, then `en`. A key a table lacks is drawn in English. `en-XA` is the pseudo-locale, made from `en` with every letter accented, padded and bracketed. Dialogue and objective text are the author's and are never translated. The rewind timeline, the blueprint widget and the skeleton widget carry the same `coilbox_i18n.lua`, and `tests/i18n_test.lua` fails if the copies differ.

### What crosses between the halves

Anything that never changes, the widget reads out of the compiled mission itself. Everything else is a game rules param, because the engine keeps one table of them for every Lua handle and answers `Spring.GetGameRulesParam` from all of them:

| Param | What it says |
| --- | --- |
| `coilbox_mission_objective_<id>` | `0` active, `1` complete, `-1` failed |
| `coilbox_mission_var_<name>` | the var's number |
| `coilbox_mission_actor_<id>` | the unit that actor is, or `0` when it is not on the map |
| `coilbox_mission_over` | `1` once the mission has ended |
| `coilbox_mission_winners` | how many ally teams won |
| `coilbox_mission_winner_<allyTeam>` | `1` for each of them |

Every one of those is written before the first frame, so a reader never finds one missing.

The exceptions are the things that happen rather than the things that are. A line of dialogue is one: two lines in one frame would overwrite each other in a param, and the second half of an exchange is the half worth having. So the synced half sends it to its unsynced half, which passes it to LuaUI with `Script.LuaUI.CoilboxMissionDialogue(<line id>)`. A game with no LuaUI, or a player who has switched the widget off, gets no dialogue: the engine treats a call to a global nothing registered as doing nothing, and there is nowhere for a line to appear anyway.

A sound, a camera move and a map marker go to the unsynced half and stop there rather than going on to LuaUI. None of the three has a conversation to queue behind, none needs a panel, and a player with the widget switched off should still get their markers.

The outcome is mirrored despite `Spring.GameOver` already carrying it, because LuaUI cannot read it back: the engine hands the winning ally teams to the `GameOver` callin and the stock widget handler calls a widget's `GameOver` with no arguments at all.

## Ending a mission

The runtime ends a mission with `Spring.GameOver`, the same call a normal game ends with, so the result lands in the replay and coilbox reads a scenario's outcome through the code path it already reads a skirmish's through. Nothing of ours in between, and nothing to keep in step.

- `victory` names a participant and declares its ally team the only winner.
- `defeat` names a participant and declares every other ally team the winner, Gaia aside. That is what a losing player's replay has to say: a reader deciding whether the player lost asks whether the player's ally team is in the winning list, so a loss is that list without them in it.
- Either with no team named means the team a human is playing. Failing that, the lowest engine team number, said out loud, because that is the first slot in the start script and where the player sits in a mission coilbox launched.
- A mission ends once. The second ending is reported, and nothing is evaluated afterwards: no polled tick, no event. The result is already in the replay, and a trigger that spawns a wave into a finished mission is a mission that looks broken.
- The outcome is mirrored into `coilbox_mission_over`, `coilbox_mission_winners` and one `coilbox_mission_winner_<allyTeam>` per winner. That is a copy of what went to `Spring.GameOver` and it exists for the debrief, which cannot read the call back. See [what crosses between the halves](#what-crosses-between-the-halves).

The actions run in the order the trigger lists them, so a trigger that wins and then plays a line plays the line.

### The anchor

A game ends itself when an ally team has nothing left. The engine's own `game_end` gadget kills every team in that ally team, which demotes its players to spectators and hands the win to the survivors. A mission where the player legitimately reaches zero units, the convoy driving off the map or the last commando spent, would end there in a loss halfway through.

So each mission team a human is playing gets one anchor: a unit that is on the map for no other reason. The team is never empty, so nothing but the runtime decides the mission is over. This is the other half of the adoption contract, and it holds whether or not the vendoring game has added its guard to `Spring.GameOver`, because being spectated mid-mission is the damage even when nobody declares a winner.

- The def is the first one the game has that does nothing at all: immobile, unarmed, builds nothing, and neither makes nor spends resources. Chosen by ascending def id, because a unit created on one machine and not another is a desync. A game with no such def gets no anchor, and is told what that costs. [A spotter](#revealing-an-area) is built from the same def, for the same reasons.
- It is placed with everything else the runtime places, inside the start window, so no trigger sees it arrive and no team counts it as something it built. The engine clamps a creation into the map, so it stands in the corner.
- It is invulnerable, blocks nothing, sees nothing, is stealthed, earns nothing, and the unsynced half draws it nowhere, puts it on no minimap and lets nothing select it.
- The runtime's own counting skips it. `unit_count` takes it off a team's total and `units_in_zone` and `zone_held_for` leave it out, so a mission asking whether the player has anything left, or whether a zone is clear, gets the answer it would have got without an anchor. It still shows in that team's unit count in the game's own UI, which is the price.
- Whether it holds is the game's rule rather than the runtime's, so it is checked rather than assumed. A game's own emptiness check may discount defs: Splinter Faction's `game_end.lua` discounts anything carrying `customParams.decoration`, and an anchor built from such a def would count for nothing. Nothing the runtime can read says which defs a game discounts, and picking around every convention a game might have is guessing. So a mission team the game kills while the mission is still running is reported as an error, naming the def the team was anchored with and whether that anchor was still standing ([#933](https://github.com/tomjn/coilbox/issues/933)). The mission has already ended wrongly by then. What the report buys is that it reads as the anchor not holding rather than as the runtime not working.

```lua
GG.CoilboxMission.gameOver.isOver()
GG.CoilboxMission.gameOver.victory("player")
GG.CoilboxMission.gameOver.defeat("player")
```

## Reloading in a running game

`/cheat 1` then `/luarules reload` loads every gadget again from nothing, in the middle of a mission. The engine keeps units, team resources and game rules params, and nothing the gadget held in its own variables ([what the engine reloads](../../docs/developers/engine-reload.md)). The runtime knows it has been loaded into a running game when `Spring.GetGameFrame()` is 1 or more, publishes that as `GG.CoilboxMission.resumed`, and takes its state back from the engine instead of starting from the scenario ([issue #4147](https://github.com/tomjn/coilbox/issues/4147)).

What it keeps, and where it comes from:

| State | Kept in |
|---|---|
| Which unit each actor is | the `coilbox_mission_actor_<id>` param, checked against the unit's def and that it is alive |
| Which actors are invulnerable | the scenario's `state.invulnerable`, applied to the actors found again |
| Which units are anchors | a `coilbox_mission_anchor_<team>` param |
| Variables | the `coilbox_mission_var_<name>` mirror, which the engine holds as a float |
| Objectives | the `coilbox_mission_objective_<id>` mirror |
| Which triggers are armed, when a repeating one may fire next, and whether an `onBecomingTrue` one has fired for conditions that still hold | `coilbox_mission_trigger_<id>`, `coilbox_mission_trigger_ready_<id>` and `coilbox_mission_trigger_held_<id>` |
| Which `latched` conditions have held | `coilbox_mission_trigger_latched_<id>` |
| Whether the mission has ended | `coilbox_mission_over` |
| What a team is paid after a `set_income` | `coilbox_mission_income_<team>_<kind>` |
| What `unlock_unit` freed | `coilbox_mission_unlocked_<team>_<def id>` |
| Which build icons the runtime greyed | a `coilbox_mission_greyed_<def id>` param on the builder, so an icon the game greyed is told apart |
| Which areas are revealed, and until when | `coilbox_mission_reveal` and `coilbox_mission_reveal_until` params on the spotter |

The params on a unit are private, so only the unit's own side can read them while the mission runs. The engine drops them with the unit.

Params rather than a table in `GG`, because `GG` is cleared by the same reload. They are the cheapest store the engine holds across it, and most of them were already being written for the mission panel.

What it cannot keep is named in the log, as a warning, every time. That is which units are in a group and what a group was ordered to do, how long a zone has been held, how many units a team has built or captured, which units have been attacked, what a player has selected or ordered, and which held lines of dialogue are on screen. The units themselves stay on the map. An actor whose unit is gone, or whose id now belongs to a different kind of unit, is reported by name and left dead. An upgraded actor is checked against the def it was upgraded to, which `coilbox_mission_upgraded_<actor>` holds.

Splinter Faction's `game_team_com_ends.lua` kills an ally team with no commander when it starts again past frame 1, so a mission team with `noCommander` set loses its units to the game on a full reload whatever the runtime does. The headless run uses Balanced Annihilation for that reason.

## Conventions

- Everything vendored is named `coilbox_*` so a game maintainer can see at a glance which files came from here.
- The gadget file is loaded twice, once synced and once unsynced. Put synced-only work behind `gadgetHandler:IsSyncedCode()`, and keep anything that runs in both deterministic. The two halves have separate `GG` tables, so the synced half tells the unsynced half what it did with `SendToUnsynced`.
- Files under `missions/` are data. They are read with an empty environment, so they may not call the engine or touch globals.
- Files under `luarules/mission_runtime/` are code. They are read with the gadget's own environment, so they may call the engine, and a module that does not need to should not.
- Adding a condition or action type means adding it to `missions/runtime.lua` and bumping `version` in the same change. A type that has shipped is never removed: a scenario asking for it would then silently do nothing.
- Version 1 has not shipped to a game yet, so a type it declares and does not implement is a gap to close rather than a lie to version around. There are none left: every condition and action in `missions/runtime.lua` is implemented.

## Tests

```sh
scripts/mission-tests.sh
```

Every `tests/*_test.lua` file, each in its own `luajit`. Adding a suite is adding a file, and running one on its own is still `luajit lua/mission-runtime/tests/<name>_test.lua`. This is what the lint workflow runs.

`tests/support.lua` holds the shared scaffolding: a stub of the slice of the engine the runtime touches, which records what the runtime asked for and plays back the callins it reacts to.

`persistent_test.lua` proves a persistent var starts from the saved value, a var not marked never does, and the unsynced half writes the file only in a campaign launch and never during a replay.

`debrief_test.lua` loads the widget itself under a stub of LuaUI and proves the debrief stays closed once it is clicked away.

`latched_test.lua` plays "visit both ridges, in either order" with a reload between the two visits.

`attacked_test.lua` proves what `unit_attacked` counts and for how long, and that a mission without it defines no `UnitDamaged`.

`upgrade_test.lua` proves an actor and a group's unit are followed through an upgrade in one frame and over two, that a reload keeps the actor, and that a unit beside it, on another team, with a builder, or one of two does not replace it.

`door_test.lua` proves what a mission asks of the map's doors and when, that a reload asks nothing again, and what the log says when a door does not move.

`terrain_test.lua` proves a base's ground is set before its buildings, at the start and from `spawn_base`, against the stub's heightmap and against the `stronghold` fixture.

`mission_trigger_test.lua` runs the scenario fixtures in `src/scenario/fixtures/missions/`, which are the files coilbox's own compiler emits. The runtime is proved against the emitted shape rather than against one written to suit it. `foundry_test.lua` does the same for everything runtime 7 added: the three economy actions, `build_unit` at a site and into a factory queue, `call_lua` against a function a game shipped and against a name it has not, and a bonus objective a negated condition decides both ways. `drill_test.lua` does it for runtime 8, with two stub engines standing for one machine's two halves: the unsynced one reports a selection, and the test carries the message to the synced one the way the server does.

Nothing here proves the widget. Everything a widget does is OpenGL, a font and a mouse, and none of the three exists outside a running engine. `panel_test.lua` proves what the widget decides before it draws: which objectives are visible and in what order, which name goes over which unit, how long a line holds the panel, where a line of text breaks, and whether the player won. That the drawing then lands where it should, that the panels do not sit on top of the game's own UI, and that a portrait loads, are claims only a real engine can settle.

## In a real engine

```sh
scripts/mission-headless.sh
```

The suites above run against a stub, so every engine call in them is a claim read off the engine's source rather than something anyone has watched happen. This settles the ones that can be settled by watching. It builds a scratch game out of `luarules/`, `luaui/` and `missions/` on top of an installed game, and plays each fixture mission in `spring-headless`, which simulates with no OpenGL context. `tests/headless/probe.lua` is the player: a headless run has nobody at the keyboard, so the probe walks a unit into a zone, kills an actor, hands one over, tells a factory and a builder to make something the mission forbids, waits for the mission to unlock one of those, and checks what the runtime did about it.

It needs a `spring-headless` binary, a game carrying the fixture missions' unit defs (Balanced Annihilation by default) and any map. The script's own header lists the environment variables that point it at them. Nothing in CI runs it, because a runner has none of the three.

The widget half needs a fourth thing. A game's LuaUI entry point includes the `LuaUI/*.lua` a Spring install used to leave loose in the data directory, and a current engine ships none of them: Balanced Annihilation dies on `LuaUI/utils.lua` before it reaches a widget, and so do Metal Factions and Splinter Faction. So the script links the data directory's own `LuaUI/` in beside `base/`, minus a player's widgets and their config, and says so and skips the widget checks when there is none to link.

What it has settled:

- The modoption gate. A game with no `coilbox_mission` loads no runtime gadget at all, so nothing here is in a normal game's way.
- The start, against a real game's own start gadget. A team the scenario marks `noCommander` ends the start owning only what the scenario placed, a team's `startUnits` are on its start position, and every mission team's bank is the scenario's number rather than the game's.
- The start window. What the runtime placed is not counted as something the team built, and a unit finished after it is.
- A prefab's factory queue is the three units the prefab wrote, one order each, with the factory repeating.
- The rules params. Objectives, vars, the unit an actor became, the game over and the winning ally team all come back out of `Spring.GetGameRulesParam`.
- Triggers firing on a zone entered, a unit count reached, a unit finished, a death and a capture, and one mission ending: `zone_held_for` completes its objective and hands the win to the player's ally team at the frame the clock says.
- A reveal. A capture lights a zone with one spotter, no other ally team can see it, and it comes off the map when its 30 seconds are up.
- `gift_units` across ally lines. The garrison mission hands the player's squad to an enemy team, and both units arrive.
- The restrictions. The siege mission denies two unit defs and withholds one command. A factory and a builder both drop a build order for a denied def rather than keeping it, and both build the order behind it. A withheld command given as the player's never reaches the unit, and the same command from the runtime does. The `withheld` mission does the same with every way a player has of giving one.
- The build menu those restrictions paint, read back off a real builder and a real factory. The icon for a denied def is greyed and the one beside it is not, on a builder the player made, on a builder the scenario placed itself, and on a factory belonging to a team no human is playing.
- `unlock_unit`, the other end of the same mechanism. The garrison mission denies a def from the start and its `unlock` trigger frees it for the player part way through. One builder given one order at one site is refused before that trigger fires and builds after it, its icon is greyed before and not after, the other twenty nine icons in the menu are in the order they were in, and the team the unlock did not name still has its own icon greyed.
- A pause and the dismissals that end it. The briefing mission pauses on frame 30 and holds two lines. The engine's own log names the frame of the pause and of the unpause, and the harness passes only when they are the same frame. In between, two dismissals crossed the server and three triggers fired, one of them polled. On a machine with no LuaUI the runtime's unsynced half sends both dismissals, which is its fallback for a player with no panel. With LuaUI the probe sends them in place of the widget's click. Not covered: the click itself, the "Click to continue" line being drawn, two players, a spectator and a replay.
- The two conditions that read the player, on one client. The drill mission's probe selects a unit with `Spring.SelectUnitArray` and gives orders from unsynced code, which is the path a click takes. The selection reaches the synced half through the runtime's own `Update` and `RecvLuaMsg`, a player's order arrives at `UnitCommand` and completes `command_given`, and an order synced Lua gave does not. Two players at once, a spectator and a replay are not in that run.
- The widget, as far as a run with no screen can take it. A real game's own widget handler finds `coilbox_mission_ui.lua` in the vendored `luaui/widgets/`, and it initialises: the panel model and the compiled mission both come out of the archive, and it registers `CoilboxMissionDialogue`. `Script.LuaUI` is how the probe reads that, because the global a widget registers is the one thing about it a gadget can see, and it is what the runtime's own dialogue call reaches. The widget is still registered when the mission ends, having run every frame in between: the panels' text goes through `gl.Text` for real, the backdrops stay off because a headless engine answers `gl.GetVBO` with nothing and the widget carries on without them, and a widget that raised in any callin would have been thrown out with its global. A game with no mission is left with no widget, because the widget takes itself back off.

- A group that starts asleep. The `sentries` mission's group is on the map at frame 1, holding with no orders at frame 5, and patrolling away from its post once its `wake_group` has fired.
- A group hunting a participant. The `pursuit` mission's group is sent to fight at the player's nearest unit and kills it with real weapons, moves on to the other, follows that one when the probe moves it, and has an empty queue once the player holds only the anchor. The anchor is a unit in `Spring.GetTeamUnits`, which is what this run caught: the first version walked the group to it.
- A base's terrain changes. The `stronghold` mission's wall ring stands 48 above the map's own ground from frame 5, and its outpost's hill is not there until its trigger fires a minute in, then rises by 32 with the turret on it.

- A unit being attacked. The `attacked` mission, written by hand in `tests/headless/missions/`, puts an enemy turret in range of one of the player's units and of a group, and its triggers fire from the engine's own `UnitDamaged`, narrowed by the attacker's team and type. Damage dealt with no attacker fires nothing. The `sentries` run, whose mission asks no such condition, checks that the runtime gadget has no `UnitDamaged` in the engine's gadget handler.
- An actor and a group's units upgraded. The `upgrade` mission, written by hand in `tests/headless/missions/`, has the probe replace three actors with the engine's own `Spring.CreateUnit` and `Spring.DestroyUnit`: one in one frame, one over two frames and a building half a build square off. Each is its new unit afterwards, `unit_dead` stays false, `unit_health_below` reads the new unit, and the new unit's death still counts. It does the same to both units of a sleeping group: the new units are the group's, hold position, take its next order and keep `group_dead` false until they die. This run caught that Balanced Annihilation's gadget handler passes `UnitDestroyed` no weapon id.
- A full `/luarules reload` in the middle of a mission. The `reload` mission is written by hand in `tests/headless/missions/` rather than compiled, because no scenario is it: an invulnerable actor, an ordinary one, a var, two objectives and a trigger that fires once. The probe records what the engine holds, sends `luarules reload`, and the probe the reload loads checks the same things with real damage and real units: the actors are still the units they were, the invulnerable actor and the anchor still survive a hit, the var, the objective and the spent trigger are where they were. Before the fix 8 of those 17 checks failed. It also holds a player's factory with a greyed icon and two reveals. After the reload the areas are still in sight on the engine's own sight map, an unlock frees the icon, the timed reveal goes dark and the endless one stays. An enemy with the factory in sight reads nothing of either. On runtime 24 six of those checks fail.

What it has caught:

- `gift_units` moved nothing between teams that were not allied, and the runtime never noticed, because it asked for a share and threw the refusal away ([#857](https://github.com/tomjn/coilbox/issues/857)). The stub agreed with everything, so all fifteen suites passed on it. Fixed by asking for a capture and reporting a refusal. The stub now takes an `AllowUnitTransfer` of its own.
- A game's extension handler could not see `GG`, so both of its types failed on their first call ([#776](https://github.com/tomjn/coilbox/issues/776)). `VFS.Include` with no environment does not hand the chunk the gadget's, and the stub's stand-in did. Fixed by naming the environment. `scripts/mission-sf-extension.sh` is where it showed up.

What it still cannot settle:

- What the widget drew. A headless run has no screen to read back, so the pixels are still nobody's claim: that a panel lands where it should, that it does not sit on top of the game's own UI, and that a portrait loads. `panel_test.lua` is what decides the first two before the drawing, and the run above proves the drawing itself does not raise.
- That a line of dialogue reached the widget's queue. The probe reads the seam rather than the far side of it: when the runtime hands a line to LuaUI, the widget's global is there to take it. What the widget then does with the line is `panel_test.lua`'s, because the queue is a local in another Lua state.
