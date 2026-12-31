# Indoor kit

Draws the mockups of the indoor maps: a starship, a military base, a research outpost, the same base in a lockdown, and a mining hall with metal spots and a geothermal vent. It makes the 3D parts and the pieces that they are built from. The unit builder's [indoor library](../../docs/developers/indoor-library.md) has parts for all of these pieces.

The design is in [`docs/superpowers/specs/2026-12-30-indoor-tile-set-design.md`](../../docs/superpowers/specs/2026-12-30-indoor-tile-set-design.md). [Issue #7487](https://github.com/tomjn/coilbox/issues/7487) shows the pictures you should get, and [issue #7518](https://github.com/tomjn/coilbox/issues/7518) has those of the metal spots and the vent. In both, plain blocks now stand where those pictures have units and buildings from games. The clamps round a metal spot are 6 elmos further out than in the pictures of #7518, so that large buildings fit. The military base has no pointed roofs beside its east door any more, because no wall piece fits such a point.

## Run it

You need Node, [bun](https://bun.sh) and [`agent-browser`](https://agent-browser.dev) on `PATH`. `agent-browser` runs Chrome without a window. On a Mac, `brew install agent-browser` and then `agent-browser install` gets both it and Chrome.

You can do without `agent-browser`. After step 3, open `http://127.0.0.1:8772/render.html?shot=military` or `?shot=flagship` in any Chrome to see the picture, 1920 by 1080 pixels, and save it from there.

Run every command from the root of the repository.

1. Install the repository's packages, which include three.js.

   ```sh
   bun install --frozen-lockfile
   ```

2. Make the texture sheet in all four styles. This writes 36 MB to `scripts/indoor-kit/data/`.

   ```sh
   bun run indoor:sheet --kit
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

With the server running, draw the mining hall and the picture of sizes, which has a spot under extractors from 2x2 to 7x7 squares.

```sh
node scripts/indoor-kit/final.mjs 12-mining-hall 14-resource-sizes
```

## Draw floors at different heights

This is the hall with a platform 32 elmos up, a vehicle bay 32 down and three ramps. [Issue #7507](https://github.com/tomjn/coilbox/issues/7507) is about them. With the server running, draw it in the military and the flagship style from three heights.

```sh
node scripts/indoor-kit/final.mjs levels
```

To look round it, open `http://127.0.0.1:8772/render.html?shot=levels&style=military&x=24&z=14&dist=900` in a browser. `view` is `play`, `low` or `far`. `x`, `z`, `dist`, `pitch` and `head` work as in the next section, and `units=0` leaves the units out.

`ledge` picks one of the ways to show an edge that the design was chosen from: `rim`, `plate`, `bright`, `lamps`, `lit`, `shade`, `stripes`, `tone`, `accent`, `white` or `yellow`. Without it you get the design. The list is `LOOKS` in `level-pieces.js`.

## What else you can draw

`final.mjs` without a name draws all 25 pictures. A name picks every picture that contains it. The list is at the top of `final.mjs`.

To look round a layout yourself, open `http://127.0.0.1:8772/render.html?shot=zoom&layout=military&x=27&z=22&dist=1400` in a browser. `x` and `z` are the place to look at in cells of 64 elmos, and `dist` is how far away the camera is in elmos. `layout` is `flagship` or `military`. `style`, `pitch` and `head` change the style, the camera's angle above the horizon and its heading.

To see the mining hall in another style, open `http://127.0.0.1:8772/render.html?shot=mining-hall&style=research`. `x` and `z` are in elmos there, and `dist` and `pitch` work as above.

To build the pieces from the parts of the unit builder's library in place of the mockup's own, run `bun scripts/indoor-library/build.ts --kit` and add `&library=1` to any of these addresses.

To compare the styles on five pieces, draw `19-piece-styles`. With `&sky=dusk` in the address, all four stand in the same light. `&style=` also works with `shot=closeup`.

The blue and red blocks stand in for units, to show the scale. Add `&teams=1` to make every second one red, so that both teams stand on both floors, or `&units=0` to leave them out. Grey shapes with a blue band stand in for buildings. Their sizes are in `units.js`.

## Draw the moving energy

The barriers, engine plumes and holograms of an indoor map are drawn in a game by the gadget in `lua/room-effects`. These pictures run the shader out of that file, over the pieces of the unit builder's library. Films need `ffmpeg`.

1. Write the shader and the pieces to `data/effects.json`. Do this again after each change to the gadget.

   ```sh
   bun scripts/indoor-kit/effects-data.ts
   ```

2. With the server running, draw a picture or a film of five seconds.

   ```sh
   node scripts/indoor-kit/effects-shot.mjs "views=barrier,open,engines,core&across=2" energy.png
   node scripts/indoor-kit/effects-shot.mjs "views=barrier,engines" energy.mp4
   ```

3. Print how much of each effect changes over time.

   ```sh
   node scripts/indoor-kit/effects-motion.mjs
   ```

The views are at the end of `effects.js`. `x`, `z`, `dist`, `pitch`, `head` and `style` work as above.

A game may refuse a shader that runs here, because the engine uses another version of the language. Check it in the engine too.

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

The code that draws the texture sheet is in `src/lego/indoor/`. [Change the texture sheet of the indoor LEGO library](../../docs/developers/indoor-sheet.md) describes it.

| File | What it holds |
| --- | --- |
| `field.mjs` | Noise, plates and hexagons for the ground |
| `styles.mjs` | The ground and the light of the four styles. The materials of the sheet are in `src/lego/indoor/styles.json`. |
| `parts.js` | The four part generators: strip, prism, lathe and plane |
| `pieces.js` | Every piece, as a list of parts |
| `pieces.json` | The same pieces with their measured size and triangles. Generated from `pieces.js`. |
| `resource-pieces.js`, `resource-pieces.json` | The same two for metal spots and vents, and where the pieces stand round a spot |
| `resource-hall.js` | The layout of the mining hall |
| `level-pieces.js` | The pieces where two floors of different height meet, and the sides of ramps |
| `level-hall.js` | The layout of the hall on three levels |
| `layouts.js` | The rooms, paint and props of the two layouts |
| `world.js` | Turns a layout into a grid, finds its edges and puts pieces along them |
| `lights.js` | Which pieces give light, and how it falls on the floor |
| `ground.js` | The height and the pictures of the ground, with the water in the dim style |
| `below.js` | What is under the drops: the haze, and the lower decks of the military style |
| `scene.js` | Puts the ground, pieces and light together in three.js |
| `shots.js`, `render.html` | One function for each picture, and the page that runs it |
| `resource-shots.js` | The pictures of metal spots and vents |
| `level-shots.js` | The pictures of floors at different heights |
| `page.js` | The labels on a picture |
| `units.js` | The sizes of the blocks that stand in for units and buildings |
| `serve.mjs`, `shot.mjs`, `final.mjs` | The server, a script that saves one picture, and a script that saves the set |
| `tools/budget.mjs` | Prints the counts |
