# Indoor tile set design

Indoor maps are military bases, starships and research outposts with rooms, halls, doors and open decks, for missions with a small force. An author draws the rooms in Mapping tools. Coilbox builds the floor, the walls and the outside from a kit of pieces, each made of LEGO style parts.

This document says how the kit is built, what it looks like and what it costs. The look was settled on 30 December 2026 with mockups drawn in three.js. They are in [issue #7487](https://github.com/tomjn/coilbox/issues/7487), and `scripts/indoor-kit/` holds the code that draws them. That code is not part of the app.

## Decisions

1. Wide floors are ground, because the engine gives ground a normal map and a sheen in every game. Flat inlays and the pools of light on a floor are part of that ground. Everything raised, and every object that gives light of its own, is a map feature with a 3D model.
2. The pieces have a LEGO library and a texture sheet of their own. The parts coilbox already has draw dark lines on every panel, which look like ink.
3. Solid walls block sight. Players can see across open decks.
4. Missions can open and shut doors.

## Words used here

- Elmo: the engine's unit of distance.
- Mass: the solid part of a building between and around its rooms. Nobody walks on it. Its flat top is what a player sees from above.
- Room line: the edge of the floor, where a wall or a deck edge stands.
- Bay: one length of wall or deck edge. A run of wall is a row of bays.
- Drop: the open air or space beside a deck or outside a hull.
- Sheet: the one texture picture that every piece takes its surfaces from. A panel is one rectangle of it.

## What makes the look

- No drawn lines. Every panel is authored as height. The normal map, the soft shading in hollows and the bright edges are worked out from that one height picture. The style and the material of each surface give its colour, wear, reflection and gloss. The height only says where wear and grime gather, on edges and in hollows.
- Floors and the tops of the mass are ground, not features. The engine's ground already has a normal map, a specular map and glow, so a plain floor gets a real sheen and costs no features.
- There are two kinds of room edge. Ships and bunkers have a wall against solid mass. Bases and labs can have a deck edge instead, a row of separate machines over a drop, with no wall top at all.
- Walls are 57 elmos high with a moulded profile, and can run at 45 degrees.

## Grid and wall profile

| Thing | Elmos | Why |
|---|---|---|
| Layout cell | 64, split into four triangles | The triangles let an edge run at 45 degrees. Two cells make the smallest map tile. |
| Straight bay | 64 | One recessed bay and one pilaster, a flat upright post between bays. |
| Diagonal bay | 90.5 | One cell diagonal. |
| Corner arms | 32 straight, 45.25 diagonal | A corner piece reaches this far along each wall. A run between two corners is then always whole bays plus at most one half bay. |
| Wall height | 57 to the rim, mass top at 48 | Above a commander (45). At a 60 degree camera it covers 33 elmos of floor behind it (57 / tan 60), so a light bot against a near wall still shows its top. |
| Wall thickness | 10 out from the room line over the floor, 14.5 in over the mass | Hides the ridge of ground inside the wall. |
| Deck edge | kerb 6 high, 6 in and 39 out, skirt 52 down | Machines stand on the kerb, outside the line units can walk to. The skirt is the panel that hangs below it. |
| Narrow hall and bridge | 128 | The door leaves 96 clear, with a 16 wide post on each side. |
| Main hall | 256, or 181 on a diagonal | The door leaves 192 clear. |

The wall from the floor up:

1. A plinth, the thicker foot of the wall, 10 out and 9 high with a sloped top edge.
2. The back panel of the bay, set 3 behind the room line, from 9 to 40. A pilaster 12 wide stands between bays.
3. A cornice, the moulding under the top, which steps out to 9 between 40 and 53.
4. A rolled rim at 57.
5. A channel 2 lower that holds a conduit.
6. An inner ridge at 57, then a drop to the mass top at 48.

A buttress, a thick upright support, stands over the wall every third bay on long runs. A pier, an eight sided post, stands on every outward corner.

## Ground and features

Ground carries everything flat:

- floor colour and metal, in large slabs with soft seams
- areas inlaid in a second metal
- hexagon fields with ragged edges
- a trim band from 11 to 21 elmos from every wall
- paint, with wear
- pools of light, as glow
- the whole mass top

The mockup bakes these at 1 pixel per elmo with one small repeating normal map. The product should use the ground's four detail textures for plain floor, hexagons, plate and rock.

Features carry everything raised or moulded, and every object that gives light of its own: walls, deck edges, hull sides, doors, medallions (round or eight sided plates that lie on the floor), pads, hatches, grilles, props, the fittings on the mass top and the pieces outside.

The ground also does the blocking:

- Under a wall it rises to 48 by 13 elmos inside the room line. The slope between 5 and 13 is hidden inside the wall.
- Under a deck edge it falls away instead, starting 2 elmos out and hidden by the kerb. A drop stops movement but not sight, which is right for an open deck.

## Mass tops

Mass tops are ground. A map tool splits each area of mass with random lines at 45, 135, 0 and 90 degrees, four in five of them diagonal. The plates that result are about 9,000 to 26,000 square elmos. Each gets a step in height and a tint, written into the ground's colour, normal and specular pictures. Nothing repeats, so there is no grid to see.

A coaming, a low raised border, runs from 16 to 30 elmos inside every rim. Raised hull plates in eight outlines, hatches, fans, ducts, fins, antennas and pipe runs are scattered on top as features, at any multiple of 45 degrees.

## Walls at 45 degrees

Diagonal walls have the same profile on 90.5 bays. The ridge of ground follows the diagonal on the engine's 8 elmo height grid, and its stair steps stay inside the 24.5 thick wall. The angled joint is part of the corner piece, so bays have square ends.

## Pieces

There are 114 pieces. 65 are core, the set to build first. The other 49 come later. Triangles are measured, with no hidden faces removed. `scripts/indoor-kit/pieces.json` holds every piece with its measured size and triangles.

"Handed" means a piece has a mirrored twin. 14 pieces are handed, as 7 pairs.

| Group | Core | Later | Size | Triangles | Handed |
|---|---|---|---|---|---|
| Wall bays | plain-a, plain-b, vent, screen, light, conduit, half | locker | 64 x 57 x 25 | 38 to 106 | no |
| Wall diagonal bays | d-plain, d-light, d-half | none | 90.5 long | 38 to 66 | no |
| Wall corners | in and out, for 90 straight and two 45 degree turns | in and out, for 90 diagonal | arms as above | 92 to 196 | the two 45 degree turns are a pair |
| Buttress, pier | both | none | 26 x 66 x 34, 30 x 62 x 30 | 92, 120 | no |
| Deck edge bays | rail, low, machine, window, console, half | mast, tanks, pipes, crates, barrier | 64 wide, up to 76 above the floor | 10 to 260 | no |
| Deck edge diagonal | d-rail, d-low, d-half | d-machine, d-window | 90.5 long | 10 to 114 | no |
| Deck edge corners, bollard (short corner post), tower | corners as walls, bollard, tower | corners as walls | | 76 to 172 | 45 degree pair |
| Outer hull | plain, rib, half, d-plain, d-half, corners as walls | light, corners as walls | 64 x 127 x 59 | 22 to 104 | 45 degree pair |
| Doors | 96 and 192 clear: open, shut | 96 and 192 clear: barrier, blast | 128 or 256 wide | 266 to 302 | no |
| Floor | medallion-round, medallion-oct, ring-set, pad, hatch, grille | medallion-grand, hatch-big, grating, emblem, cable-trunk | 96 to 320 | 10 to 238 | no |
| Props | light-post, console, crates | stasis-cell, core, server, tank-big, holo-table, lab-panel, ammo-rack, lamp-mast, gantry, pipe-span, emergency-lamp | | 22 to 324 | no |
| Mass top | hull-plate-a to c, roof-fan, hatch, duct | hull-plate-d to h, roof-fins, antenna, pipes | 48 to 300 | 18 to 162 | no |
| Outside | none | engine, fin and fin-r, dome, dock-arm, pylon | up to 554 | 144 to 670 | fin pair |

## Parts and the sheet

A unit takes its surfaces from one sheet, so this is a new base parts pack with a sheet of its own, not an addition to the pack coilbox bundles. Each style is a second set of textures over the same pack. Authors of units and buildings get the same parts.

Four generators make the parts, and each part is mapped to named panels:

- strip: a profile pushed along a run, with ends cut at an angle for corners. The profiles are plinth, back, rim, kerb, skirt, under (the underside of a hull) and bulwark (the raised edge of a hull).
- prism: any polygon with a sloped top edge, and an optional taper and bottom. It makes boxes, cut boxes, regular polygons, plates and fins.
- lathe: a profile turned round an axis. It makes pipes, posts, tanks, domes and nozzles.
- plane: a flat panel, for effects.

The sheet is 4096 x 4096 at 4 pixels per elmo and holds 95 panels:

- walls: wall run, kerb, nine bay faces, pilaster, buttress, cap
- strips that repeat every 128 elmos: trim, pipe, cable, hazard, rail, grille and five light colours
- outside: hull plating 384 x 256, armour, fin, nozzle
- plain surfaces and lamp lenses
- floors: hexagon, cobble, grille, grating, slab, two medallions, ring set, emblem, pad, hatches, fan
- doors and machines: door leaves, screens, machine faces, window, glass, tank, crate, ammunition
- effect panels, digits, arrow and chevrons

Texture 1 is colour. Texture 2 holds glow in red, reflection in green and gloss in blue. One normal map serves every style.

## Styles

| Role | Flagship | Military | Research | Dim |
|---|---|---|---|---|
| Hull and mass | #48423b | #3d4247 | #3c4753 | #24282c |
| Wall face | #7b6442 bronze | #5b6240 olive paint | #c9d1d8 ceramic | #343a30 |
| Trim | #cfa650 gold | #82888d cast steel | #eef2f5 | #4c5053 |
| Light floor | #c7ab70, metal | #a3a299, sealed concrete | #b4bec6 | #34393d |
| Dark floor | #54432f, metal | #596067 steel deck | #2c394b | #15191d, gloss 0.88 |
| Inlay | #1d4c9f enamel | #8e3b2a oxide paint | #19bcd2 | #5c201b |
| Paint wear, grime (0 to 1) | 0, 0 | 0.9, 0.28 | 0.05, 0 | 0.7, 0.6 |
| Below | space | grey haze, lower decks, a flat topped rock | teal haze | near black |

Dim is the military base in a lockdown.

Each style has pieces that only it uses:

- Flagship: grand medallion, stasis cells, crystal core in an open shaft, energy barriers, engines, fins, domes.
- Military: blast doors, crane gantry, vehicle lift hatch, ammunition racks and lockers, sodium lamp masts, pylons, pipe spans, painted bays, numbers and insignia.
- Research: glazed leaning panels round the ring set, specimen tanks, projection table, server racks.
- Dim: emergency lamps, shut doors, fallen plates.

A glow means the same thing in every style:

| Glow | Meaning |
|---|---|
| Warm white, sodium or cool white, or red in a lockdown | ordinary light |
| Teal or cyan | energy and screens |
| Amber | caution |
| Red | locked or danger |
| Green | open or usable |

## Budgets

These are counted from the two mockup layouts, the flagship and the military base.

| | Flagship | Military |
|---|---|---|
| Features | 763 | 471 |
| Feature triangles | 68,660 | 44,448 |
| Triangles per feature | 90 | 94 |
| Built cells (floor and mass, 64 x 64) | 1,495 | 939 |
| Features per built cell | 0.51 | 0.50 |
| Length of all room and hull edges, elmos | 41,411 | 25,483 |

An 8192 x 8192 map built at the same density over its whole area would hold about 8,300 features and 750,000 to 780,000 triangles. That is about a quarter of the 32,000 feature limit.

## Risks to test in the engine

- See-through ground over space: whether units and shots treat it as a drop, and how its 8 elmo edge looks under the kerb.
- The ground's trim band and paint at 1 pixel per elmo. In a close view of a diagonal, the band's edge wobbles in the mockup.
- The range of the specular exponent on metal ground, and whether the sky's reflection gives a sheen without a mirror.
- Features fade out at 4500, which leaves bare plateaus and drops. The ground must carry the look alone.
- Gloss in the blue of texture 2 is an assumption about the shader that games with physically based materials use. Check how Splinter Faction reads it.
- Engine plumes, barriers, beams and projections are drawn as added light in the mockup. They need a Lua effect or a feature with transparency.
- The mockups add bloom and ambient occlusion over the whole picture. A game may have neither.
- Whether units find their way along 45 degree ridges.
