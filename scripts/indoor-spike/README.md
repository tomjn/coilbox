# Indoor test room

A map and a probe that try, in a real engine, what the design of the indoor maps rests on. It answers the questions of [issue #7488](https://github.com/tomjn/coilbox/issues/7488) and tests the rule on walls of [issue #7516](https://github.com/tomjn/coilbox/issues/7516).

This branch is a spike and is never merged. Only `walls.lua` and `walls_test.lua` are written to be kept. They are for [#7503](https://github.com/tomjn/coilbox/issues/7503).

## Run it

You need Splinter Faction, the map Tumult and a Recoil engine under `~/.spring`, and Node, `luajit`, Rust and `cargo-nextest` on `PATH`. Run every command from the root of the repository. Run one engine at a time.

1. Install the packages, and build the unitsync worker that the test asks for.

   ```sh
   bun install --frozen-lockfile
   cargo build -p coilbox-unitsync-worker
   ```

2. Draw the texture sheet. This writes 54 MB to `scripts/indoor-kit/data/`.

   ```sh
   node scripts/indoor-kit/tools/sheet.mjs
   ```

3. Write the map, 45 MB, to `docs/reports/indoor-spike/`. It uses `src-tauri/mapconv/mapcompile`, which `bun tauri dev` puts there. In a checkout without it, name one with `MAPCOMPILE=<path>`.

   ```sh
   node scripts/indoor-spike/build.mjs
   ```

4. Measure. This runs `spring-headless` and opens no window.

   ```sh
   cargo nextest run -p tauri-plugin-coilbox-content --run-ignored only --no-capture --test-threads 1 -E 'test(indoor_spike_headless)'
   ```

5. Take the pictures. This opens a window that stays behind the others, takes neither mouse nor keyboard and makes no sound. It needs a Mac and `swiftc`. Ask the person at the machine first.

   ```sh
   cargo nextest run -p tauri-plugin-coilbox-content --run-ignored only --no-capture --test-threads 1 -E 'test(indoor_spike_window)'
   ```

   It takes one picture and waits up to 5,400 frames for an answer. Look at that picture. Then write `go` or `stop` to `spike_answer.txt` in the engine's write folder, which the log names. `COILBOX_SPIKE_ONLY=sheen` before the command takes only the pictures of the floor and of turning aircraft, and asks nothing.

To repeat a part of step 4, name its groups: `COILBOX_SPIKE_ONLY='rule,flights'` before the command. The names are the ones after `==` in the log.

## Read the results

The logs are `docs/reports/indoor-spike/run-headless.log` and `run-window.log`, and the pictures are in `shots/` beside them. Every line of the probe has `FIXTURE` in it. A result is one line:

```
FIXTURE [walks] lane 1 (96 clear), fedak, 32 wide, walks through | expected: yes | seen: yes | RIGHT
```

- RIGHT and WRONG compare what was seen with what the engine's source says should happen.
- LOOK is a result that nobody could foretell.
- The test passes when the probe got to its end. A WRONG does not fail it.

All groups together took less than two minutes on an M-series Mac. If the log says `gave up`, the run took more than 540 seconds. Run the groups that are missing with `COILBOX_SPIKE_ONLY`.

## The files

| File | What it is |
| --- | --- |
| `walls.lua` | The gadget for the rule on walls. The build puts it in the map's `LuaGaia/Gadgets/`. What a mission may ask of it is in one table, `asks`, near its end |
| `walls_test.lua` | Its tests: `luajit scripts/indoor-spike/walls_test.lua` |
| `layout.mjs` | Where everything stands, and the tables for the gadgets |
| `ground.mjs` | Heights and pictures of the ground |
| `models.mjs` | Models, their definitions and the texture sheet |
| `expect.mjs` | What the engine should answer, worked out with its own formulas |
| `view.mjs` | Draws the map and the models without the engine |
| `build.mjs` | Runs all of these and `mapcompile` |
| `probe.lua` | The gadget that measures and takes the pictures |
| `dry_run.lua` | Plays the probe and the walls gadget against a pretend engine, to find mistakes in the Lua: `luajit scripts/indoor-spike/dry_run.lua`. Its WRONG lines mean nothing |
| `modinfo.lua`, `start-script.tdf` | The scratch game and the match |
| `crates/tauri-plugin-coilbox-content/src/indoor_spike.rs` | The two tests that run the engine |

The build also writes pictures to look at: `look-plan.png` is the map from above, where pink is ground that is not drawn, `look-heights.png` shows the heights, and `look-models.png` every model.

## What the engine's source says

Read in the engine at 6af066437a and Splinter Faction 0.2.26.

- A map must not answer `UnitPreDamaged`. The engine gives the game and the map the damage as it was before either changed it, asks the map last and takes the last answer. A map that answers undoes the game's own rules on damage. So the walls gadget gives the health back in `UnitDamaged`, which the engine calls before it looks whether the unit is dead.
- The engine puts a feature as high as the ground at its origin. A door whose origin is on the ridge inside it stands 48 too high. The shut doors here have their origin 32 in front of the ridge.
- The path finders look at the slope under a unit's middle alone. A unit that is wider than a door gets a path through it.
- The ground's normal map has green for +z. The indoor kit draws it the other way round.
- `Spring.IsUnitInLos` does not know what Lua has hidden. `Spring.GetUnitLosState` does.
- `Spring.SpawnExplosion` reads `damages` wrong when it is a table. A number works.

## What the engine showed

Seen in 2026.11.08 with Splinter Faction 0.2.26, headless, on 30 December 2026: 539 results right, 6 wrong, 126 to look at.

- Splinter Faction puts the eye of every walker and ship 50 over its middle (`Gamedata/alldefs_post.lua`), not the engine's 20. Its smallest bot has an eye at 63 and sees over a wall of 48. The gadget lowers the middle of such a unit to 14 under the ground. Shots, aiming and blasts still find it, because they go by the volume. Only water sets a limit.
- A door does not keep a wide unit out. Ground stops a unit by its middle alone, so a unit 184 wide walks through an opening of 96 with its sides in the walls. Two small posts that block, 96 apart, keep out everything wider than 96 and let everything else through. They have to block again after frame 30, when the game turns blocking off.
- Aircraft that patrol or fight choose a target without a question to `AllowWeaponTarget`. The gadget takes the order away within 15 frames, and takes away or gives back what was shot.
- A tall unit in a room is higher than the walls. A hit on its head counts at the height of its feet, or it would pass for a fight between aircraft.
- Burning ground is Lua that names the attacker and no weapon. The gadget keeps each unit's blasts for 20 seconds to judge it.
- The engine thrusts a plane along its nose. A gadget that turns a plane has to turn the nose to the new course, or a light scout flies on into the wall.
- `fedfalcon` turns in a circle about 1,400 wide. It stays out of the building, but it can need up to 2,730 frames to reach a place 330 behind it, where the straight way takes 161. One that is made in a bay 600 wide gets 24 over the building on its way out.
- Craters: all weapons of Splinter Faction have a crater strength of 0. A blast of strength 1,000 takes a ridge of hardness 1 from 48 to 35, three take it to 25 and ten to 4. A commander sees through after three. None walked over, because the floor beside the ridge sinks with it and the step stays. With hardness 1,000,000,000 the ridge does not change under ten blasts of 5,000.
- A building that levels its ground does nothing to a ridge beside a flat floor. Beside a floor with a step of 4 it turns the outer 16 elmos of the ridge into a ramp, and that stays when the building is gone. Nobody saw or walked through, also at a ridge 24 wide.

Three of the six wrong results are sight over a diagonal wall. The formula in `expect.mjs` is not exact there, and in each case the engine showed less than it foretold. The other three are `fedfalcon`, which takes too long to arrive or to land.

## What the pictures showed

Seen in two runs in a window on 30 December 2026.

- `skyReflectModTex` breaks the ground. With that texture in `mapinfo.lua`, engine 2026.11.08 logs `SMFShaderGLSL-Forward-Adv is not valid` and draws the ground with its plain shader. There is then no sheen, no normal map, no glow and no cast shadow on the ground. A second type of sampler in the shader is enough to do it, on every graphics card but AMD and Intel. The map here has no such texture any more.
- In Splinter Faction's shader for features, red of the second texture is glow, green is metal and blue is roughness. A feature gets that shader only with `cuspbr` in its `customparams`, and its own normal map only with `normaltex`. Without `cuspbr` the metal is white.
- Splinter Faction's weather replaces the sun and the light of the map in every frame. The probe switches four of its widgets off for the pictures.

## Open a window that disturbs nobody

`crates/tauri-plugin-coilbox-content/src/indoor_window.rs` does all of this.

1. Make an app of its own round the engine: `EngineWindow.app/Contents/Info.plist` with an ordinary bundle, without `LSUIElement` and `LSBackgroundOnly`, and `Contents/MacOS/EngineWindow`, a shell script that runs `exec <engine>/spring "$@"`.
2. Start it with `open -g -n -W -a EngineWindow.app`, with `--env SDL_MAC_BACKGROUND_APP=1 --env SDL_WINDOW_ACTIVATE_WHEN_SHOWN=0 --env SDL_WINDOW_ACTIVATE_WHEN_RAISED=0`, and after `--args` the engine's own arguments and `--background-window`.
3. Run `window/guard.swift` beside it. Once a second it looks whether the engine is in front, or its window on the space of a full screen app, and stops the engine if so.
4. Make the only human a spectator and give each team a NullAI. Otherwise Splinter Faction's faction picker is on every picture.
5. Put `Sound = 0`, all `snd_vol*` at 0 and `SFInitialSettingsVersion = 1` in the settings file. Without the last one Splinter Faction writes settings of its own, turns the sound up and loads twice.
6. Take the pictures in `DrawScreenPost`. The engine leaves `DrawScreen` out when the interface is hidden.

The reason for the app: SDL gives a bare program that is started with `SDL_MAC_BACKGROUND_APP` no ordinary activation policy, and macOS then lays its window over a full screen app. Without the variable, SDL brings the program to the front. `open` gives it the policy from the bundle, and `-g` leaves the app in front alone.

In both runs the guard saw the engine never in front and its window never on the screen, and the engine still drew every picture. No full screen app was in front during either run, so that case is not tested.
