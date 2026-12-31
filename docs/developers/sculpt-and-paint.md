# Shape and paint the ground of a map

This guide makes the ground of one small map in coilbox, from an empty project to a compiled map. You raise a hill, dig a lake, cut a ramp, lay a road and paint the ground. You do not need any other program.

The map is Docs Lake, for two players. Each has a hill that only a ramp leads up to, with metal on top. A lake lies in the middle, and a road runs across it. Units can also go round the lake at both ends.

Mapping tools is hidden until you turn it on. Open Settings, then General, and under Tools turn on Mapping tools.

## 1. Start a project

1. Open Mapping tools > Projects, and select Start a new project.
2. Under Start from, choose Blank map.
3. Type Docs Lake in Map name. Coilbox makes a folder of that name inside Location.
4. Leave Width and Height at 8, and Ground height at 100.
5. Select Create project.

The map opens as flat ground in the 3D view, which is called the stage. The buttons down the left side are the tools, and the panel on the right holds the settings, with those of the chosen tool at the top. Hold the pointer over a button to see its name.

## 2. Cover the ground and set the symmetry

1. Open Materials in the panel, below Ground texture. Open the list under Cover the whole map and choose Grass.
2. Open Symmetry, near the top of the panel, and select Left to right. Leave Mirror what I place turned on.

A dashed line shows the middle of the map. From now on you work on the left half, and coilbox does the same on the right.

3. Select Look from above, at the top left of the stage. North is now at the top.

The line at the bottom left of the stage gives the place under the pointer. x goes from 0 at the left edge to 4096 at the right, and z from 0 at the top to 4096 at the bottom. This guide uses those numbers to say where things go. Where you only click or drag, 50 more or less makes no difference.

![The flat map covered in grass, seen from above, with a dashed line down the middle and Left to right chosen under Symmetry.](/screenshots/sculpt-and-paint/01-start.jpg)

## 3. Raise a hill

1. Select the Sculpt tool, and then Raise.
2. Choose Mesa in the list of shapes. It has a flat top and steep sides.
3. Choose Fixed in the list below it, and type 0 in Angle.
4. Type 500 in Radius and 50 in Strength. Press Enter after each number you type.
5. Put the pointer at x 1000, z 1000. Hold the left mouse button down for about a second, and let go.

The hill rises for as long as you hold the button, and so does its copy. The height at the bottom left rises with it. To make both hills exactly as high as in this guide, use Level:

6. Select Level, and type 260 in Height.
7. Put the pointer at x 1000, z 1000 again. The hill under it is higher now, so the numbers may have changed although you did not move. Hold the button down for about three seconds.

The top is now flat at 260 elmos, 160 above the ground round it. An elmo is the engine's unit of length. Point at the hill and read its height at the bottom left.

To give the cliffs gullies and soil at their foot, select Weather. The panel says Working out how the ground wears. Wait until that line is gone, because a press before it does nothing. Then hold the button on the hill for two seconds. The flat top stays flat. This step is optional, and the pictures in this guide are without it. [Decks](mapping-tools.md#decks) turns hills of metal into platforms instead.

To see the cliffs, select Look from above again, which tilts the view. With the Select tool on, drag to turn it. Before you go on, select Look from above once more.

If a stroke goes wrong, select Undo at the top of the tools. One stroke is one step.

![Two flat hills with cliffs of rock, one on each side of the map, and the Sculpt panel with Level, Mesa and a Height of 260.](/screenshots/sculpt-and-paint/02-hill.jpg)

## 4. Dig a lake

1. Select Lower, and choose Round in the list of shapes.
2. Type 1000 in Radius and 7 in Strength.
3. Put the pointer on the dashed line in the middle of the map, at x 2048, z 2048. Hold the button for about three seconds, and let go.
4. Read the height at the middle of the lake. It should be between -160 and -60. If it is higher, hold the button there a little longer. If it is lower, undo and try again.

Water stands at height 0, so the ground below that is under water. This lake is too deep for tanks.

![A round lake in the middle of the map, with sand along its shore and a hill on each side.](/screenshots/sculpt-and-paint/03-lake.jpg)

## 5. Cut a ramp up the hill

The hill has cliffs all round, so nothing on the ground can get up yet.

1. Select the Ramp tool.
2. Drag from the ground below the hill, near x 1000, z 1900, to the top near x 1000, z 1300. Let go, and the ramp stays selected.
3. In the panel, type 200 in Width.
4. Under Start, type 1000 in X, 1900 in Z and 100 in Height.
5. Under End, type 1000 in X, 1300 in Z and 260 in Height.
6. Choose Soil in Material. Leave Side material at None.

To see where units can go, select Passable above the stage. Then select the arrow beside it and pick a tank. You need a game installed for that, and the list has the names that game uses, such as MTANK3 in Beyond All Reason. The cliffs are coloured and the ramp is not. The lake is coloured too, because it is too deep for a tank.

Select Passable again to turn it off.

![The Passable layer on. The lake and the cliffs of the hill are coloured, with a clear gap where the ramp goes up, and the panel shows the ramp's Start and End.](/screenshots/sculpt-and-paint/04-ramp.jpg)

## 6. Lay a road across the lake

1. Select the Path tool.
2. Click the ground near x 700, z 2700, then near x 1200, z 2048, and then in the middle of the lake at x 2048, z 2048.
3. Press Enter to end the path. It stays selected, and its copy makes the other half of the road.
4. In the panel, select Height of each point.
5. Click the first point on the stage. Its fields show under Point 1. Type the numbers from this table, and do the same for the other two points.

| Point | X | Z | Height |
|---|---|---|---|
| 1 | 700 | 2700 | 100 |
| 2 | 1200 | 2048 | 100 |
| 3 | 2048 | 2048 | 30 |

6. Choose Soil in Material. Leave Width at 160 and Side slope width at 64.

The road runs down to the lake and crosses it 30 elmos above the water. Tanks can drive over it.

A ramp or a path stays one that you can change. If you move it, the ground where it was goes back to how you sculpted it.

![A road of soil from the left side of the map across the lake to the right side, with its three points on the stage and the numbers of the third in the panel.](/screenshots/sculpt-and-paint/05-road.jpg)

## 7. Change the rock and the sand

You have not painted anything, yet the cliffs are rock, the shore is sand and the lake has a bed. Automatic ground does that by the shape of the land, and a new blank map has it on.

1. Open Automatic ground in the panel. Slopes, Shore and Sea bed each have a tick box and a material.
2. Under Shore, type 120 in On land and 40 in Greatest height. The beach gets wider.

The rules follow the land. If you sculpt again, rock and sand move with it.

![The lake with a wide beach, rock on the sides of the road, and the Automatic ground section with 120 in On land and 40 in Greatest height.](/screenshots/sculpt-and-paint/06-automatic-ground.jpg)

## 8. Paint by hand

Paint goes over all that you have so far. Give each player's base ground of its own:

1. Select the Paint tool. In the panel, select Paint and then Dry grass in the list of materials.
2. Choose Round in the list of shapes. Type 600 in Radius and 100 in Strength.
3. Click once at x 600, z 2900.

The paint covers the start of the road too. Take it away there:

4. Select Erase, and choose Disc in the list of shapes.
5. Type 90 in Radius, and leave Strength at 100.
6. Drag along the road from its start until you are out of the dry grass.

Erase takes away only paint, so the road shows again.

The Paint tool can also keep part of the ground from being changed in a match, by craters or by Zero-K's terraforming. [Protect the ground](mapping-tools.md#protect-the-ground) says how. This map does not need it.

![A round area of dry grass with the start of the road clear in it, and the Paint panel with Erase and Disc chosen.](/screenshots/sculpt-and-paint/07-paint.jpg)

## 9. Add metal and start positions

The symmetry is still on, so you place these for one player. Select Look from above first if it is off.

1. Open Metal in the panel, below the tool's own part. Set Maximum metal to 1 and Extractor radius to 100. Your game may want others.
2. Select the Metal tool. Leave the amount in Metal at 2.
3. Click the ground at these six places.

| Where | x | z |
|---|---|---|
| Base | 400 | 2700 |
| Base | 400 | 3100 |
| Base | 800 | 3200 |
| On top of the hill | 1000 | 1000 |
| Behind the lake | 1700 | 500 |
| In front of the lake | 1700 | 3300 |

4. Select the Start boxes tool. Drag from x 200, z 2400 to x 1100, z 3500 to draw a box round the base.
5. Select Add start point and click inside the box at x 600, z 2900. Press Escape once to stop adding.
6. Select Use the start points as start positions. The markers 1 and 2 appear on the map.

The metal spots are hidden while you use another tool. Select Metal above the stage to keep them in view.

![The finished map with six metal spots on each side, a start box at the lower left and one at the lower right, and the markers 1 and 2.](/screenshots/sculpt-and-paint/08-metal-and-starts.jpg)

## 10. Compile the map

1. Look at the number beside the warning sign at the bottom, if there is one. Select it for the list of problems, and Show to go to each one.
2. Select Compile. The run state at the left says when the map was compiled.

Compile puts all your work into the map, and makes a heightmap and a ground picture of it in the project folder. You can still change everything you made. Compile again after a change.

![The finished map on the stage, with its hills, ramps, road and lake, and the time of the compile at the left of the action bar.](/screenshots/sculpt-and-paint/09-compiled.jpg)

## Go on from here

[Make a map from start to finish](make-a-map.md) goes on with the ground's close up look in [step 3](make-a-map.md#_3-give-the-ground-its-close-up-look) and the sky and sun in step 4. Trees and rocks are in step 7, and [step 9](make-a-map.md#_9-test-play) plays a match on the map.

[Compile and decompile maps](mapping-tools.md) says more about [Sculpt](mapping-tools.md#sculpt), [Paint](mapping-tools.md#paint), [ramps](mapping-tools.md#ramps), [paths](mapping-tools.md#paths) and [Automatic ground](mapping-tools.md#automatic-ground). To cover the ground with trees and rocks that follow it, read [Automatic features](mapping-tools.md#automatic-features).
