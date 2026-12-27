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
