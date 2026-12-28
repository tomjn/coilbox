# Map effects screenshots

Shows the fire, smoke and weather on a generated land map from a fixed camera, so an effect can be judged without playing to it (issue #5954).

`view.html` mounts the real `GalaxyView`. `shoot.mjs` drives it in headless Chrome through `agent-browser` and saves one PNG per pose.

## Query keys

| Key | What it does |
| --- | --- |
| `pose` | `far` (default), `close` or `tilted`. The camera opens there with no intro. |
| `emitters` | A number. That many locations get a plain test emitter: the player's capital, then those nearest the middle of the map. |
| `burning` | A number. That many locations burn, taken in the same order. |
| `smouldering` | A number. The locations after the burning ones smoulder. |
| `skin` | `territories` (default) or `cities`. |
| `planet` | `temperate` (default), `desert`, `ice` and so on. |
| `seed` | The map's seed, default 54785. |
| `nodes` | How many locations, default 28. |
| `globe` | `1` draws the map as a globe. |
| `perf` | `1` turns on performance mode, which draws no particles. |
| `run` | `1` shows the map as a Warpath run standing at the capital, with chevrons along the roads to every neighbour. Every pose then looks at the capital. |
| `stand` | With `run=1`, the ID of the location the run stands at instead, such as `node-17`. The roads from it are the next choices, which are the brightest. |

The poses are the ones in `../map-frame-timing/README.md`, and both pages take them from `../map-frame-timing/shared.ts`.

## Run it

You need `agent-browser` on `PATH`.

1. Start vite on a free port and leave it running.

   ```sh
   ./node_modules/.bin/vite --port 1479 --strictPort
   ```

2. Take the screenshots. They go to `docs/reports/map-effects/<label>-<planet>-<pose>.png`, which is gitignored.

   ```sh
   node scripts/map-effects/shoot.mjs --planet ice --port 1479 --label snow --query "emitters=5"
   ```

| Option | What it does |
| --- | --- |
| `--label` | Names the output, default `run`. |
| `--planet` | The planet, default `temperate`. |
| `--port` | The vite server's port, default 1479. |
| `--poses` | Comma list of `far`, `close` and `tilted`, default all three. |
| `--query` | Added to the page's query, such as `"emitters=5&globe=1"`. |
| `--out` | Another folder for the PNGs. |

The page sets `window.__mapReady` once the map has finished building and the particles have run for 3 seconds, and `shoot.mjs` waits for that.

## Check the saved picture

While only effects move, the view draws them over a saved picture of the rest of the map (`src/conquest/galaxy3d/stillMap.ts`). `compare.mjs` checks that a player cannot tell. At each pose it draws one moment in full and from the picture, and prints the largest difference in any channel out of 255 and how many pixels differ by more than 0, 1, 2, 8 and 32. `held` is the result to read. `fullAgain` compares two full draws and should be 0. `fullCost` and `heldCost` are the draw calls and triangles of each way.

```sh
node scripts/map-effects/compare.mjs --planet volcanic --port 1479 --query "burning=5"
```

It takes the options of `shoot.mjs` apart from `--poses`. `--spot x,z,distance,turn` looks at one place at the lowest tilt instead of the three poses, with `turn` in radians round from the south. A negative `x` needs `--spot=`. This shows a road on steep ground, where its edges once broke into streaks (issue #7378):

```sh
node scripts/map-effects/compare.mjs --planet volcanic --port 1479 --query "skin=cities&seed=1&run=1&stand=node-12" --spot=-43.85,-1.95,22,-0.56
```

It saves both draws and their difference, eight times brighter, as PNGs.

Expect most differences to be 1 from rounding. A few pixels differ by more where an effect passes right behind the outline of something solid, because the picture has one depth for each pixel. With `run=1` the same goes for a chevron that a tree or a hill cuts. `seed=3` has chevrons among trees at the tilted pose.
