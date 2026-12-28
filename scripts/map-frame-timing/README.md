# Map frame timing

Measures what one frame of the whole strategic map costs, so a terrain change can be checked against the 16.7 ms a frame that 60 FPS needs (issue #3666).

`probe.html` mounts the real `GalaxyView` on a generated land map. `run.mjs` drives it in headless Chrome through `agent-browser`. `summary.mjs` prints the table.

## What a number means

- The window is 1285 by 1003 CSS pixels at a device pixel ratio of 2, so the drawing buffer is 2570 by 2006, the size of the app's window.
- Each pose is the best of 6 batches of 30 renders of the whole scene. The renders are queued back to back and waited on once, so one number is what a frame costs the GPU with the CPU work overlapped. It is not the time between frames, because Chrome skips presenting frames when it can.
- The CSS labels are not in it. They cost 0.16 to 0.32 ms of CPU a frame on 29 labels when #3652 measured them.
- The poses are far (distance 118, 0.48 rad from vertical, over the middle of the map), close (distance 25, 0.48 rad, over the player's capital) and tilted (distance 60, 1.25 rad, over the middle).
- The maps are the temperate, desert and ice planets as Territories maps, and a 30 city Cities map, all from seed 54785. Temperate has rivers and towns. Ice has taiga. `--maps red` measures a red planet, whose towns are sealed outposts. It is not in the default set.
- `--perf 1` turns on performance mode. It also draws at a pixel ratio of 1, so the buffer is 1285 by 1003 and those numbers are not comparable pixel for pixel.
- The first page load of a map also records its startup: the time to make the land on the main thread (the app does that in a worker) and the ground's bake, one tile a frame. Each bake tile is timed to the end of its GPU work, so the first one or two include shader compiling. These are in the `.jsonl` file under `startup`.

## Run it

You need `agent-browser` on `PATH`. Measure with the machine quiet. `run.mjs` will not start a run at or above a 1 minute load average of 6 (`--max-load`), and waits up to 240 seconds for it to fall.

1. Start vite on a free port and leave it running. Launch it as `./node_modules/.bin/vite` so you can stop it by process ID.

   ```sh
   ./node_modules/.bin/vite --port 1479 --strictPort
   ```

2. Measure the checked out commit. Each run is one page load per map. Output goes to `docs/reports/map-frame-timing/<label>.jsonl`, which is gitignored.

   ```sh
   node scripts/map-frame-timing/run.mjs --label new --runs 1 --port 1479
   ```

3. Compare with an older commit by putting its `src/` in the working tree, measuring, and putting yours back. Measure each commit in turn, three rounds, and keep the best.

   ```sh
   git diff HEAD <old-commit> -- src > old.patch
   git apply old.patch
   node scripts/map-frame-timing/run.mjs --label old --runs 1
   git apply -R old.patch
   ```

   The probe only needs `GalaxyView`, `generateMap`, `generatedTerrainPixels` and `layoutStrategicMap`, so it runs on any commit that has the Territories and Cities land maps.

4. Print the table. Each cell is the best of every run in that file.

   ```sh
   node scripts/map-frame-timing/summary.mjs docs/reports/map-frame-timing/old.jsonl docs/reports/map-frame-timing/new.jsonl
   ```

`run.mjs` takes `--maps temperate,desert,ice,cities` to measure some of them, and `--out` to write elsewhere.

## What the effects add

`--effects` turns the map's effects on and times each pose twice: with its particles and cloud shadows shown, and with them hidden. Batches of the two take turns, so a busy spell on the machine falls on both. What the effects add is the best batch shown less the best one hidden. Particles that have faded away at a pose's distance stay hidden, as they do for a player.

The set of maps is every planet that has weather, the Cities map, and two more on the Moon, which has none:

- `emitters` has the 5 test emitters of `../map-effects`
- `fires` has 5 locations burning and 5 smouldering

The `run` map is Temperate as a Warpath run standing at the capital, with chevrons along the roads to every neighbour. All its poses look at the capital, so do not compare them with the Temperate map's.

Output goes to `<label>-effects.jsonl`, and `summary.mjs` prints what the effects add first.

```sh
node scripts/map-frame-timing/run.mjs --label new --effects --runs 1 --port 1479
```

Measured on 27 December 2026 for #5955, on a MacBook Pro with an M1 Pro. Each cell is the best of three rounds. The 1 minute load average was 1.0 to 6.0 as each page load started. Figures taken before #7233 were from the wrong camera, so do not compare these with them.

| Map | Pose | Without effects, ms | With effects, ms | Effects add, ms |
| --- | --- | --- | --- | --- |
| Temperate | far | 24.74 | 25.64 | 0.90 |
| Temperate | close | 6.08 | 6.64 | 0.56 |
| Temperate | tilted | 31.12 | 31.83 | 0.71 |
| Desert | far | 11.08 | none drawn | none |
| Desert | close | 5.16 | 6.35 | 1.19 |
| Desert | tilted | 9.80 | 10.80 | 1.00 |
| Ice | far | 33.76 | none drawn | none |
| Ice | close | 3.99 | 4.05 | 0.06 |
| Ice | tilted | 49.91 | 50.41 | 0.50 |
| Red planet | far | 7.27 | none drawn | none |
| Red planet | close | 4.00 | 4.34 | 0.34 |
| Red planet | tilted | 7.69 | 8.07 | 0.38 |
| Cities, Temperate | far | 26.77 | 27.42 | 0.65 |
| Cities, Temperate | close | 4.30 | 4.80 | 0.50 |
| Cities, Temperate | tilted | 31.85 | 32.86 | 1.01 |
| Volcanic | far | 12.25 | none drawn | none |
| Volcanic | close | 5.46 | 5.56 | 0.10 |
| Volcanic | tilted | 17.25 | 17.48 | 0.23 |
| Acid | far | 21.23 | 22.21 | 0.98 |
| Acid | close | 4.98 | 6.25 | 1.27 |
| Acid | tilted | 25.90 | 25.80 | -0.10 |
| Moon, 5 test emitters | far | 8.75 | 8.73 | -0.02 |
| Moon, 5 test emitters | close | 4.06 | 4.21 | 0.15 |
| Moon, 5 test emitters | tilted | 9.93 | 9.97 | 0.04 |
| Moon, 5 burning and 5 smouldering | far | 8.79 | 9.00 | 0.21 |
| Moon, 5 burning and 5 smouldering | close | 4.08 | 4.34 | 0.26 |
| Moon, 5 burning and 5 smouldering | tilted | 9.91 | 10.17 | 0.26 |

The effects are cheap. The most they add is 1.27 ms. Read a difference under 0.25 ms as noise, because one round of a pose with nothing to hide came out 0.25 ms apart.

What costs is that every frame an effect asks for draws the whole map again. Temperate, Ice, Cities and Acid take more than the 16.7 ms budget at the far and tilted poses with or without effects. So while only effects move, `EFFECT_FRAME_REFRESHES` in `src/conquest/galaxy3d/frameDemand.ts` draws one frame for every three refreshes, which is 20 a second on a 60 Hz display. At the tilted pose on Temperate that was 32 ms of drawing in every 50 ms until #5961, below.

## A frame in which only effects move

While only effects move, the view draws them over a saved picture of the rest of the map (`src/conquest/galaxy3d/stillMap.ts`). `--effects` times that frame too, in turn with the other two. It also times the frame that takes the picture, which is the first one after anything else has changed.

Measured on 27 December 2026 for #5961, on a MacBook Pro with an M1 Pro. Each cell is the best of three rounds. The 1 minute load average was 1.5 to 5.9 as each page load started. Before is the whole map with its effects, which is what such a frame drew until then.

| Map | Pose | Before, ms | After, ms | Frame that takes the picture, ms |
| --- | --- | --- | --- | --- |
| Temperate | far | 25.55 | 1.36 | 38.30 |
| Temperate | close | 6.63 | 1.28 | 18.90 |
| Temperate | tilted | 31.52 | 1.22 | 40.80 |
| Desert | far | no effects drawn | | |
| Desert | close | 6.35 | 1.29 | 9.60 |
| Desert | tilted | 10.81 | 1.28 | 14.50 |
| Ice | far | no effects drawn | | |
| Ice | close | 4.04 | 0.65 | 8.50 |
| Ice | tilted | 49.48 | 0.74 | 33.20 |
| Red planet | far | no effects drawn | | |
| Red planet | close | 4.34 | 0.72 | 7.60 |
| Red planet | tilted | 8.13 | 0.74 | 11.80 |
| Cities, Temperate | far | 27.45 | 1.36 | 40.10 |
| Cities, Temperate | close | 4.83 | 1.29 | 15.40 |
| Cities, Temperate | tilted | 32.83 | 1.24 | 41.60 |
| Volcanic | far | no effects drawn | | |
| Volcanic | close | 5.55 | 0.58 | 9.20 |
| Volcanic | tilted | 17.49 | 0.60 | 17.00 |
| Acid | far | 22.15 | 1.27 | 21.30 |
| Acid | close | 6.28 | 1.53 | 10.20 |
| Acid | tilted | 25.99 | 0.62 | 21.50 |
| Moon, 5 test emitters | far | 8.81 | 0.54 | 12.40 |
| Moon, 5 test emitters | close | 4.22 | 0.59 | 7.80 |
| Moon, 5 test emitters | tilted | 10.04 | 0.56 | 12.80 |
| Moon, 5 burning and 5 smouldering | far | 8.96 | 0.69 | 12.50 |
| Moon, 5 burning and 5 smouldering | close | 4.34 | 0.67 | 7.80 |
| Moon, 5 burning and 5 smouldering | tilted | 10.19 | 0.68 | 12.90 |

The heat haze over a Volcanic map's lava came after that table (#5962). It is only drawn in a frame like this. It takes the close pose from 0.57 to 0.88 ms and the tilted pose from 0.59 to 0.71 ms, each the best of two rounds before and three after, on the same machine and day.

A Warpath run was drawn in full on every refresh until #7265, because its chevrons never stop. Measured on 28 December 2026 with `--maps run` on a MacBook Pro with an M1 Pro. Each cell is the best of three page loads, which were at most 0.30 ms apart before and 0.02 ms after. The 1 minute load average was 2.7 to 5.4 as each page load started. A run still draws on every refresh.

| Map | Pose | Before, ms | After, ms | Frame that takes the picture, ms |
| --- | --- | --- | --- | --- |
| Run, Temperate | far | 20.61 | 1.65 | 34.00 |
| Run, Temperate | close | 6.87 | 1.55 | 19.00 |
| Run, Temperate | tilted | 19.84 | 1.58 | 31.40 |

The picture takes longest on a Temperate map, which needs two: one of everything, and one with the borders and badges in black, because the cloud shadows go between them and the ground.

## The towns' share

`--towns 1` times the 3D towns on their own. It measures far, close and tilted over both the map centre and the capital, six views. In each, batches with the 3D towns shown and hidden take turns, and the towns' share is the best shown batch less the best hidden one. With `towns=1` the probe also sets `window.__townShadowBytes` to the bytes of shadow texture the towns hold, once the shadows are baked. Output goes to `<label>-towns.jsonl`, and `summary.mjs` prints the share first.

```sh
node scripts/map-frame-timing/run.mjs --label new --runs 1 --towns 1 --maps cities,temperate
```
