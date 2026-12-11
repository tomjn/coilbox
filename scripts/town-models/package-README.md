# Coilbox conquest town models

Every building in the conquest campaign map's towns, exported from the game's own generator, in every colourway the game uses.

- [`open-town/`](open-town/) has 46 buildings from the open towns on temperate, desert and ice planets.
- [`open-town-fillers/`](open-town-fillers/) has 8 lot fillers from the same towns: parks, courts, car parks.
- [`outpost/`](outpost/) has 39 structures from the sealed outposts on red, moon, volcanic and acid planets.
- [`street-furniture/`](street-furniture/) has the Persepolis map's street furniture: rows of bollards and railings, a cabinet, a mailbox and a bus shelter, a kiosk, a street lamp, a traffic signal and a tree.
- [`recoil/`](recoil/) has every model and colourway as a Recoil `.s3o` model with its two textures, ready to copy into a game or map archive.

The catalogue below shows every model. Click one to see all its colourways, each with links to its OBJ, texture, normal map and Recoil model.

## Downloading

Each release of the models replaces most of the textures, so the history of this repository is several times the size of the models themselves. Clone only the latest version:

```sh
git clone --depth 1 https://github.com/tomjn/coilbox-town-assets.git
```

To update a shallow clone later, run `git pull --depth 1`.

## Catalogue

<!-- catalogue -->


## In each model's folder

- `previews/<colourway>.png` is a picture of the model in that colourway, from the south-east at the isometric angle. It is path traced under a low sun and a soft sky, with shadows, and keeps the shadow the model casts on the ground.
- `<model>.stl` is the plain geometry, with no colour.
- `colourways/<model>-<colourway>.obj` is the same geometry with UVs. Each has its own `.mtl` pointing at its texture and normal map in `recoil/unittextures/`, so keep the `recoil/` folder beside the model folders. Select one in Finder and press space to preview it, then use the arrow keys to step through the colourways.
- `<model>_ao.png` is the model's ambient occlusion on its own, white where a surface sees open sky and dark where it is enclosed. The light baked into every texture already includes it. Use it if you light the model yourself and want the occlusion as a separate map.

Each image is stored once, in `recoil/unittextures/`, and the OBJ and Recoil models both use it. The textures are described under [The Recoil models](#the-recoil-models). A colour texture's alpha is 0 everywhere, as Recoil needs. The `.mtl` files set no transparency, and Finder's preview shows the OBJs opaque. If another tool shows them see-through, turn off the texture's alpha in its material.

Every colourway of a model shares one geometry and one UV layout, so any texture fits any of that model's OBJs, and the AO map fits them all.

## Colourways

- Open-town buildings are named `<planet>-<livery>`, with planets `temperate`, `desert` and `ice` and 25 liveries. Each building only takes the liveries the game allows for its height, so a tall tower has no brick.
- Open-town fillers are named after the planet alone, as the game gives them no livery.
- Outposts are named `<planet>-<colourway>`, from the colourways the game allows for that structure's family.
- Bollard rows, railings, cabinets, mailboxes and shelters come in `grey` and in the `yellow` Persepolis paints beside a start square. Trees are named after the planet whose leaf colour they take. The rest have one colourway, `standard`.

## Scale and orientation

- In the STL and OBJ files, Z is up and one game world unit is 100 mm. An open-town lot is 25 mm across, and an outpost lot is 75 mm.
- Each model stands on the ground plane, centred on its own origin. A street lamp and a traffic signal have their pole on the origin and their arm reaching along +X.
- A street furniture row runs along X. Bollard rows are 256 elmos long, half a world unit, and a kiosk is 48 elmos.

## What the textures hold

- The textures hold the game's surface colour and its painted patterns: stone courses, brick, glass panes, cast panels, ribs, metal plate and hazard stripes.
- Light from an even sky is baked in, with one bounce. Corners, recesses and courtyards are darker, and a surface beside a coloured wall takes on some of its colour. Outside corners have a thin lighter edge. Lamps and glass are left as they are.
- Weathering follows each model's shape. Grime gathers in inside corners, under overhangs and along the foot of walls, rain streaks run down below ledges, and faces open to the sky are a little lighter. Painted metal wears through to the primer, more where it is exposed. Outposts weather harder than open towns.
- Sunlight and sun shadows are not baked in, so a texture looks right under a sun from any side. In the game, glass reflects the sky and metal catches the sun, so glass looks darker here than it does in play.
- Every texture is baked at 512 texels per world unit, or as close as a 4096 texel texture allows, with each texel averaging 4 samples of its pattern. Models small enough to fit a smaller texture are baked denser, so every texture is at least 1024 texels on its longer side.

## The Recoil models

- `recoil/objects3d/<folder>-<model>-<colourway>.s3o` is one model. Its first texture is `recoil/unittextures/<folder>-<model>-<colourway>.png`, the colourway's baked colour.
- Colourways with the same wall finishes share their second texture and normal map. Each shared file is named after the first colourway that uses it, `<folder>-<model>-<colourway>_2.png` and `..._normals.png`. The `.s3o` names its second texture, and each model's page links the normal map for every colourway.
- The models are at 512 elmos per world unit, so an open-town lot is 128 elmos across, or 8 footprint squares. This is the scale the Persepolis map uses.
- The first texture's alpha is 0 everywhere, so no part takes team colour.
- The second texture holds glow in red, metalness in green and roughness in blue, as Recoil's model shaders read it. Lamps glow, glass is smooth, and occluded corners are rougher so they do not catch reflections.
- The normal map is in the tangent space BAR's and Splinter Faction's model shaders read, and holds the relief of joints, grooves and panels, and rounded outside corners. A model only uses it when its feature or unit def sets `customparams = { normaltex = "unittextures/<normal map>" }`, with the file its model page links.
- To use one as a map feature, add a feature def with `object = "<name>.s3o"`, a footprint to match its lot and the `normaltex` above.

## Printing

Models are made from overlapping solid parts rather than one closed shell. Most slicers accept this.
