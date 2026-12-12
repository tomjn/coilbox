# Town models and Persepolis

Exports the conquest map's town buildings from the app's own generator, as a model package and as the Persepolis Recoil map. The buildings come from `src/conquest/galaxy3d/towns3d/`, so a change to a building there shows up in the next export.

Each step is a vitest file run with this folder's `vitest.config.ts`. None of them run in `bun run test`. Everything they write goes to `docs/reports/town-models/`, which is gitignored. The map's Lua in `persepolis-lua/` is source and stays here.

Run every command from this folder.

## The model package

`bake.test.ts` writes the model package, to `PACKAGE_DIR` or `docs/reports/town-models/out/coilbox-town-models/`. It has every open town building, lot filler, outpost and piece of Persepolis street furniture as STL, OBJ per colourway, baked textures and AO, plus Recoil `.s3o` models. Every model gets a preview picture per colourway and a README showing them, and every folder a README showing its models. `package-README.md` becomes the package's own README.

The package is published as the [coilbox-town-assets](https://github.com/tomjn/coilbox-town-assets) repo, whose GitHub page browses it and offers it as a zip. To update it, bake straight into a clone of the repo, then commit there:

```sh
PACKAGE_DIR=<absolute path to the clone> ./bake-package.sh
```

The package's files are hard links to the bake cache, so the clone takes no disk beyond its own `.git`. A full run empties the folder first but keeps its dotfiles, and refuses a folder that holds anything other than the package. Without `PACKAGE_DIR` the package goes to `docs/reports/town-models/out/coilbox-town-models/`.

The bake runs in `crates/coilbox-town-bake`, a command-line tool the bake builds with cargo and starts once per process. Nothing in the app uses it. It traces the light on the GPU, which needs a GPU wgpu can use (Metal on a Mac). It then bakes every texture of a model on all cores and writes the PNG files, while the GPU works on the next colourway. `package-bake.ts` unwraps the model, sends the tool the geometry and the numbers from `facade.ts` and `material.ts`, and writes the other files. The patterns are ports of `townkit.ts` and `bake-math.ts`, written to give the same pixels, and the open town window code is `window.rs`, a port of `window-facade.ts`. Persepolis's buildings and street furniture bake in the same tool, so the map has the package's lighting. `map.test.ts` asks it for the colour as raw pixels, which it tones down and adds the floors' patch to before it writes the PNG, and takes the normal map and second texture as the tool's own PNG files.

A model's cache key hashes the tool's source, except `window.rs`, which only the models with windows hash.

`bake-package.sh` bakes in 2 shards side by side, then a last run that writes the package. `SHARDS=1` bakes in the one run that writes the package. Baked models are kept in `docs/reports/town-models/package-bake-cache/` and hard-linked into the package, so a model is baked again only when its geometry, the bake code or a bake setting changes, and a run that stops part way carries on where it left off. Each run writes the seconds each model took, by phase, to `out/timing.txt`, or `out/timing-<shard>.txt` for a shard.

On a full bake of every model on the 8 core M1 Pro, 2 shards took 803 s (746 and 768 s for the shards, then 35 s to write the package) and one process took 1067 s with one model already cached. That model took 30 s alone, so 1097 s for all of them. Each tool runs slower beside the other, but the two together finish sooner.

Shards share the GPU. With 4 of them the GPU once returned parts of 22 models' passes unwritten without an error, which baked black AO and half-drawn previews. The bake tool now fails a model when that happens. A run that fails this way keeps every model it finished, so run it again with fewer shards.

`BAKE=1 bunx vitest run bake.test.ts --testTimeout=0` is the same bake in one process. Without `BAKE=1` it writes the geometry and the plan but no textures or previews. `ONLY=tower` bakes one model and keeps the rest of the package.

`PLACE_ONLY=1` with `BAKE=1` builds the package from the bakes already in the cache and bakes nothing, in under a minute. Use it after a change that alters the cache key without altering what a bake makes. The READMEs are written by `package-readme.ts`, which is not part of the cache key, so changing a page never needs a rebake.

`compare.test.ts` checks a bake against an earlier one, such as a clone of the repo, PNGs by their pixels and other files byte for byte. Run it after changing the bake code where the output should not change:

```sh
REF=<clone> bunx vitest run compare.test.ts
```

## Persepolis

Building a release takes four steps. Set `VERSION` in `map.test.ts` first, because it names the `.smf` and `.smt` files as well as the map.

1. Render the skybox. `map.test.ts` reads it, so rerun this only when the sky or the skyline changes.

   ```sh
   DENSITY=256 bunx vitest run sky.test.ts
   ```

2. Bake the buildings and write the map's archive folder and source images. `bake-parallel.sh` runs 2 shards side by side, each with its own bake tool, then a last run that writes `docs/reports/town-models/persepolis/`.

   ```sh
   DENSITY=256 ./bake-parallel.sh
   ```

   Bakes are kept in `docs/reports/town-models/persepolis-bake-cache/`. A building is baked again only when its geometry, `townkit.ts`, the bake tool's source, the window code (for buildings with windows) or the numbers it reads from `facade.ts` and `material.ts` change.

3. Compile the map with mapconv. `mapcompile` is in `src-tauri/mapconv/`, which `bun tauri dev` fills. Call it by name on `PATH`, because the git-safe hook rejects the command when it has the absolute path. `height-range.txt` holds the `-minh` and `-maxh` the heightmap was written with. The `-o` name is `persepolis_` plus `VERSION` with underscores.

   ```sh
   cd ../../docs/reports/town-models/persepolis/src
   read LO HI < height-range.txt
   PATH="$(git rev-parse --show-toplevel)/src-tauri/mapconv:$PATH" mapcompile -t texture.png -m metal.png -h height.png -minh "$LO" -maxh "$HI" -minimap minimap.png -ct 1 -features features.txt -o persepolis_v1_7 > ../mapconv.log 2>&1
   ```

4. Pack the archive with `7zz` (`brew install sevenzip`). Every release so far was packed with solid compression off (`-ms=off`).

   ```sh
   cd ..
   mv src/persepolis_v1_7.smf src/persepolis_v1_7.smt persepolis.sdd/maps/
   cd persepolis.sdd
   7zz a -t7z -mx=9 -ms=off ../persepolis_v1.7.sd7 mapinfo.lua mapconfig maps features objects3d unittextures LuaRules LuaUI > ../7z.log 2>&1
   ```

   Copy the `.sd7` to `~/.spring/maps/` to play it.

`map.test.ts -t layout` writes only the street layout to `persepolis-layout.json`, in seconds, for checking a layout change. `-t "ground crops"` writes the paving round a junction and a walk to `persepolis-crop-*.png` without an export. `-t "plinth caps"` writes each building's cap at the plinth cut to `persepolis-caps.txt`.

## Checks

These write files to look at, in `docs/reports/town-models/`. Use them while changing a building or the bake.

- `dims.test.ts` writes every building's footprint and height to `dims.txt`.
- `tris.test.ts` writes triangle counts per model to `tris.txt`.
- `zfight.test.ts` writes coplanar overlapping faces per building to `zfight-report.txt`.
- `ao.test.ts` bakes `ONLY` (default `tower`) with and without AO, and `render.test.ts` renders those bakes to PNG for comparison.
- `normals.test.ts` writes normal bake previews to `out/normals/`.
- `colourways.test.ts` writes an OBJ per colourway for models already in `out/`.
