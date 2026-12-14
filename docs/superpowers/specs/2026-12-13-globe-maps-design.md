# Globe maps

## Goal

A land map in Conquest or Warpath can be drawn on a planet. The player sees the same land, provinces, towns and roads, curved over a globe. Zooming out lifts the camera to orbit, where the whole planet shows with stars and nebula behind it.

Success means:

- a player picks Globe for a Cities or Territories map in the Conquest wizard and the Warpath setup
- close to the ground the map plays as it does today, with the horizon curving away
- zooming out ends at an orbital view of the whole planet, with space behind it and an atmosphere at its rim
- the land, the locations, the links and the rules are identical to the flat map of the same settings, so a challenge code plays the same game either way
- every flat map draws exactly as it does today, and no golden test changes
- a hand-made map can ask for a globe in `map.json`

Out of scope:

- land that covers the whole planet. The map is one region of the planet, and the rest is scenery. See [Follow-on work](#follow-on-work).
- the Galaxy and Theatre styles, which have no land
- clouds, a day and night cycle, and moons

## What exists

- `GalaxyDoc.terrain.projection?: "flat"` in `src/conquest/model.ts` was added for this. Its comment says another value is refused "so a globe can be added without a format change". `parseTerrain` refuses anything but `flat`, and no renderer code reads the field.
- Land is generated as a square of 512 pixels (`TERRAIN_PIXELS` in `src/conquest/terrainGen.ts`). The noise is 2D, the land does not tile, and the generators avoid `sin` and `cos` so a seed gives the same map on every machine. Golden tests pin the output. Covering a sphere would mean a second generator.
- Every land layer in `src/conquest/galaxy3d/` positions itself in a flat world, with Y up, through `TerrainSurface` in `terrain.ts`. The terrain and ground shaders work in map space.
- The game's rules use links only. `rules.ts`, `ai.ts`, `fog.ts`, `threat.ts` and Warpath's routing read no positions.
- A land map draws no space backdrop today. `buildBackdrop` in `backdrop.ts` is only called for maps with no terrain, and its stars are laid out as a disc around the play plane.
- The camera is three.js `OrbitControls` over the flat sheet, with limits from `terrainCameraLimits`, a pan clamp, an intro and a focus ease in `focus.ts`.

## Approach

Three were considered.

| Approach | Verdict |
| --- | --- |
| A second generator that makes land on a sphere | No. It rewrites most of `terrainGen.ts`, `territories.ts` and `cities.ts`, needs its own shaders, and gives a different map from the flat one. |
| Wrap the flat map right round the planet | No. The land does not tile, so there is a seam, and the poles stretch. |
| Bend the flat map onto one region of a planet | Yes. |

The whole scene stays in the flat world it is built in today. One function, the bend, moves each vertex onto the sphere as the last step before it is drawn. The camera is bent the same way. So the generators, the layout, the layers' own maths and the lighting are untouched, and only the last step and the things that look at the screen change.

## Design

### 1. The bend

`src/conquest/galaxy3d/globe/bend.ts` holds the maths.

The sheet is centred on the flat world's origin, with Y up. A flat point `(x, y, z)` is `r = sqrt(x*x + z*z)` from the centre. On the globe it sits at the angle `r / R` from the centre of the region, along the same bearing, at the distance `R + y` from the planet's centre. The planet's centre is at `(0, -R, 0)`, so the middle of the map stays at the origin and a very large `R` gives back the flat map.

This is an azimuthal equidistant projection. Distances from the map's centre are kept, and widths across that direction shrink by `sin(a) / a` at the angle `a`.

`R` comes from the sheet's longer side and one constant, `GLOBE_CAP_ANGLE`, the angle that side spans. It starts at 90 degrees. By the formula that shrinks the middle of each edge to 0.90 of its flat width and each corner to 0.81. The first drawing ticket judges the value on screen and may change it.

The module gives:

- `bend(point)` and `unbend(point)`
- `bendDirection(point, direction)`, for the camera's up
- `GLOBE_BEND_GLSL`, the same maths as a GLSL function, with the radius as a uniform. A radius of 0 means flat, so one shader serves both.
- `bendMaterial(material)`, which adds the function to a built-in three.js material through `onBeforeCompile`

A layer with its own `ShaderMaterial` calls the GLSL function on its world position before `projectionMatrix * viewMatrix`. Varyings stay flat, so texture lookups, normals and lighting do not change.

The terrain's materials already have an `onBeforeCompile`, set by `applyTerrainShader` in `terrainShader.ts`, which edits the same shader chunk. `bendMaterial` chains with a hook that is already there, in either order.

### 2. The flag

`terrain.projection` becomes `"flat" | "globe"`. Absent still means flat.

- `parseTerrain` accepts `globe`.
- `GenerateOptions` and `GalaxyDoc.generated` gain `projection?: "globe"`. `generateTerritories` and `generateCities` copy it to `terrain.projection`. Nothing else in the generators reads it, so the land is the same.
- `regenerateGalaxy` keeps it.
- A Conquest challenge code carries it as an optional field. An older coilbox ignores it and builds the same map flat. It is left out of `src/challenge/identity.ts`, so flat and globe players of one code are playing the same challenge.
- Warpath's `RunMapRef` gains `projection?`, and `resolveRunMap` passes it on. `GenerateRunOpts` and `generateStyledRun` carry it to the generators.
- `model.test.ts` has a test that `globe` is refused. It moves to another value.

### 3. The camera

`OrbitControls` keeps driving a camera in the flat world. The pan clamp, the snap back, the intro and the focus ease all keep working on it unchanged. Call it the flat camera.

Each frame the camera that draws is set from it:

- its position is `bend(flatCamera.position)`
- it looks at `bend(controls.target)`
- its up is the flat camera's own screen up, taken through `bendDirection` at the target. The world up will not do, because the terrain camera can look straight down.

Two limits change on a globe, in a new `globeCameraLimits` beside `terrainCameraLimits`.

- The furthest zoom is where the whole planet fits the view: `R * (margin / sin(fov / 2) - 1)` above the ground, with `FIT_MARGIN` as the margin and the smaller of the two view angles as `fov`, so a tall narrow window still fits the planet.
- The steepest tilt falls in a straight line as the camera rises, from `GALAXY_MAX_POLAR` at `TERRAIN_MIN_DISTANCE` to straight down at the furthest zoom. A tilted flat camera a long way up would bend round the back of the planet. Looking straight down from far away puts the planet in the middle of the view. The intro and the focus ease move the camera without the controls, so the limit applies to their poses too.

`zoomToCursor` is turned off on a globe, because the controls find the point under the pointer with the flat camera. The zoom goes to the middle of the view. Panning stays as the controls do it.

Anything that reads the camera for flat maths takes the flat camera: the forest's level of detail, `fitToCamera`, and shader terms that use the eye position, such as the glint on the sea.

three.js culls by bounding spheres, which are flat. Bent objects turn culling off, or set a bent bound.

### 4. The pointer and the labels

The pointer no longer maps to the flat world by a straight ray.

- The pointer's ray is sampled along its length and each sample is taken through `unbend`, which gives the same ray as a path in the flat world.
- The existing raycast runs along each segment of that path. The first marker it meets is the marker under the pointer. Markers stand above the ground, so a ray can meet one before it meets the ground.
- The segment that crosses the ground goes to `pickProvince`, which is not changed.
- A label's position is bent before it is projected. A label on the far side of the limb is hidden.

### 5. The layers

Each layer draws through the bend, in three groups.

- The terrain sheet and its margin. Roads and bridges are painted through the terrain's own material, so they follow the sheet. The draw that bakes the terrain's detail into tiles stays unbent.
- Markers and lines: cities, play markers, the home ring, end markers, province borders, crossing lines, cue lines, chevrons and ferries.
- Models: towns, the forest, landmarks and their shadows, and placed models.

### 6. The rest of the planet

A sphere of radius `R` sits under the map, drawn in real space, not through the bend.

- Its surface is made in its shader from the map's planet: sea in the planet's sea colours and land in its biome colours, from 3D noise. It is display only, so it is free to use `sin` and `cos`.
- The map's margin already fades out past the edge. On a globe it fades onto this sphere.
- The map's sea sits at exactly the sphere's radius. The sphere is drawn first and writes no depth, so the two do not flicker.
- A hand-made map has no planet. Its sphere takes the colour at the edge of its picture, as the short fade does today.
- An atmosphere is a thin shell at the rim, coloured by a new optional `atmosphere` entry on each planet in `src/conquest/planets.ts`. The Moon has none.

### 7. Space

A globe map draws a sky. `backdrop.ts` gains a land form: the existing dome, a shell of stars in every direction, and nebula sprites. The sky follows the drawing camera's position, so the stars do not slide as the camera moves. `buildStarfield` in `starfield.ts` lays stars out as a disc today, so it gains a shell form. It uses the map's `theme` colours where it has them and the hash of the document id for placement, as the galaxy backdrop does.

### 8. Display settings

- Performance mode drops the atmosphere and the nebula, cuts the stars, and paints the rest of the planet in flat colours.
- Reduced motion cuts the intro and the focus ease, as now.
- The draw on demand scheduler and adaptive resolution keep working, because the drawing camera still moves when the view does.
- The view borrows its renderer from `lib/keptRenderer` as now.

### 9. Choosing it

- The Conquest wizard gets a World field for the Cities and Territories styles, with Flat map and Globe. It is remembered with the other choices in `generateChoices.ts`.
- Warpath's setup gets the same field, remembered in `setupChoices.ts`.
- The 2D preview, the home cards and the hub preview keep drawing the flat map. It is the same land.
- This field lands last, so no player can pick a globe that is half built.

### 10. Hand-made maps

`map.json` gains an optional `projection`, `flat` or `globe`. The reader copies it to `terrain.projection`. The fingerprint reads nothing from `terrain`, so a challenge code works for the map flat or as a globe, and a test pins that.

A surround is not used on a globe. The reader gives its existing `surround-unusable` warning when a map has both.

### 11. Docs

`docs/players/conquest.md`, `docs/players/warpath.md` and `docs/developers/hand-made-maps.md` describe the globe.

## Testing

- Unit tests for the bend: `unbend(bend(p))` gives `p`, the map's centre does not move, a very large radius gives the flat point, and the `sin(a) / a` shrink at the edge.
- Unit tests for the parser, the generators' flag, `regenerateGalaxy`, the challenge field and `RunMapRef`.
- The golden tests pass with no update. No update command is run.
- Unit tests for `globeCameraLimits` and the pointer's hit.
- Each drawing ticket is checked on screen in a portable instance, with screenshots at ground level, mid zoom and orbit. Before the World field lands, a globe is reached by setting `projection` to `globe` under `terrain` in a saved conquest's file in the portable instance's data folder. Setting it under `generated` as well keeps it through Regenerate map.

## Issues

Each is one pull request against `main`. The order is the build order.

1. The bend maths, its GLSL twin and `bendMaterial`. Size S.
2. Documents, generators, challenge codes and Warpath runs carry the globe flag. Size M.
3. Draw the terrain sheet, its margin and the ground layer on a globe, with the drawing camera set from the flat camera. Size L. Needs 1 and 2.
4. Globe camera limits: the orbital zoom, the tilt that falls with height, the intro and the focus ease. Size M. Needs 3.
5. The pointer and the labels on a globe. Size M. Needs 3.
6. Markers and lines on a globe. Size M. Needs 3.
7. Towns, forest, landmarks and placed models on a globe. Size L. Needs 3.
8. The rest of the planet and the atmosphere. Size M. Needs 3.
9. Space behind the planet. Size M. Needs 4.
10. Performance mode and frame rate on a globe. Size S. Needs 6, 7, 8 and 9.
11. The World field in the Conquest wizard and the Warpath setup. Size S. Needs 4 to 10.
12. A hand-made map can ask for a globe. Size S. Needs 8.
13. Docs. Size S. Needs 11 and 12.

## Follow-on work

- Land that covers the whole planet, from a generator that works on a sphere. The planet tables and the bend's camera would carry over. The generator, the province code and the shaders would not.
- Campaign maps, milestone 120, store a generated map's settings. Once both have landed, a campaign's generated map can take the World field too.
- Clouds, a day and night line, and a slow spin at orbit.
