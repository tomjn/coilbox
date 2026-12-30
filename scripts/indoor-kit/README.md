# Indoor kit

Draws the mockups of the indoor maps: a starship, a military base, a research outpost, the same base in a lockdown, and a mining hall with metal spots and a geothermal vent. It makes the texture sheet, the 3D parts and the pieces that they are built from. The app does not use any of it yet.

The design is in [`docs/superpowers/specs/2026-12-30-indoor-tile-set-design.md`](../../docs/superpowers/specs/2026-12-30-indoor-tile-set-design.md). [Issue #7487](https://github.com/tomjn/coilbox/issues/7487) shows the pictures you should get, and [issue #7518](https://github.com/tomjn/coilbox/issues/7518) has those of the metal spots and the vent. In both, plain blocks now stand where those pictures have units and buildings from games. The clamps round a metal spot are 6 elmos further out than in the pictures of #7518, so that large buildings fit.

## Run it

You need Node, [bun](https://bun.sh) and [`agent-browser`](https://agent-browser.dev) on `PATH`. `agent-browser` runs Chrome without a window. On a Mac, `brew install agent-browser` and then `agent-browser install` gets both it and Chrome.

You can do without `agent-browser`. After step 3, open `http://127.0.0.1:8772/render.html?shot=military` or `?shot=flagship` in any Chrome to see the picture, 1920 by 1080 pixels, and save it from there.

Run every command from the root of the repository.

1. Install the repository's packages, which include three.js.

   ```sh
   bun install --frozen-lockfile
   ```

2. Make the texture sheet. This writes 54 MB to `scripts/indoor-kit/data/`.

   ```sh
   node scripts/indoor-kit/tools/sheet.mjs
   ```

3. Start the server and leave it running. It uses port 8772.

   ```sh
   node scripts/indoor-kit/serve.mjs
   ```

4. In a second terminal, draw the starship and the military base.

   ```sh
   node scripts/indoor-kit/final.mjs 01-flagship 02-military
   ```

The pictures are `scripts/indoor-kit/out/01-flagship.png` and `02-military.png`. Git ignores `data/` and `out/`.

## Draw the metal spots and the vent

These need steps 1 to 3 above.

1. Make the second texture sheet. This adds 18 MB to `scripts/indoor-kit/data/`.

   ```sh
   node scripts/indoor-kit/tools/resource-sheet.mjs
   ```

2. With the server running, draw the mining hall and the picture of sizes, which has a spot under extractors from 2x2 to 7x7 squares.

   ```sh
   node scripts/indoor-kit/final.mjs 12-mining-hall 14-resource-sizes
   ```

The spots keep a sheet of their own until [#7492](https://github.com/tomjn/coilbox/issues/7492) draws one sheet for everything.

## What else you can draw

`final.mjs` without a name draws all 18 pictures. Numbers 12 to 18 need the second sheet. A name picks every picture that contains it. The list is at the top of `final.mjs`.

To look round a layout yourself, open `http://127.0.0.1:8772/render.html?shot=zoom&layout=military&x=27&z=22&dist=1400` in a browser. `x` and `z` are the place to look at in cells of 64 elmos, and `dist` is how far away the camera is in elmos. `layout` is `flagship` or `military`. `style`, `pitch` and `head` change the style, the camera's angle above the horizon and its heading.

To see the mining hall in another style, open `http://127.0.0.1:8772/render.html?shot=mining-hall&style=research`. `x` and `z` are in elmos there, and `dist` and `pitch` work as above.

The blue and red blocks stand in for units, to show the scale. Grey shapes with a blue band stand in for buildings. Their sizes are in `units.js`.

## After you change a piece

1. Draw the picture of the whole kit. This also measures every piece and writes `pieces.json`.

   ```sh
   node scripts/indoor-kit/final.mjs 09-kit
   ```

2. Format the file, then commit it.

   ```sh
   bunx biome format --write scripts/indoor-kit/pieces.json
   ```

3. To count the features and triangles of the two layouts, draw `01-flagship` and `02-military` again, then print the counts.

   ```sh
   node scripts/indoor-kit/tools/budget.mjs
   ```

For a piece of a metal spot or a vent, draw `18-resource-pieces` instead. It writes `resource-pieces.json`, which you format in the same way.

## The files

| File | What it holds |
| --- | --- |
| `tools/sheet.mjs` | Every panel of the texture sheet, drawn as height. Makes the colour, normal, reflection, gloss and glow pictures from it. Add a number such as `1024` for a smaller, faster sheet. |
| `tools/resource-sheet.mjs` | The panels that only metal spots and vents use, made in the same way |
| `field.mjs` | The height, noise and shape tools that the sheet and the ground share |
| `styles.mjs` | The colours and materials of the four styles, and their light |
| `parts.js` | The four part generators: strip, prism, lathe and plane |
| `pieces.js` | Every piece, as a list of parts |
| `pieces.json` | The same pieces with their measured size and triangles. Generated from `pieces.js`. |
| `resource-pieces.js`, `resource-pieces.json` | The same two for metal spots and vents, and where the pieces stand round a spot |
| `resource-hall.js` | The layout of the mining hall |
| `layouts.js` | The rooms, paint, lights and props of the two layouts |
| `world.js` | Turns a layout into a grid, finds its edges and puts pieces along them |
| `ground.js` | The height and the pictures of the ground |
| `scene.js` | Puts the ground, pieces and light together in three.js |
| `shots.js`, `render.html` | One function for each picture, and the page that runs it |
| `resource-shots.js` | The pictures of metal spots and vents |
| `page.js` | The labels on a picture |
| `units.js` | The sizes of the blocks that stand in for units and buildings |
| `serve.mjs`, `shot.mjs`, `final.mjs` | The server, a script that saves one picture, and a script that saves the set |
| `tools/png.mjs` | Writes PNG files |
| `tools/budget.mjs` | Prints the counts |
