# Make a map from start to finish

This guide follows one small map through every step, from an empty project to a map on the hub. It uses Mapping tools, so turn that on first: open Settings, then General, and under Tools turn on Mapping tools.

The map in the pictures is Docs Valley, an island 4 by 4 in map size units. Each step names the part of the Compile page it uses. [Compile and decompile maps](mapping-tools.md) describes every part in more detail.

## 1. Start a project

1. Open Mapping tools > Projects.
2. Select Start a new project.
3. Under Start from, choose Generated land, if it is not chosen already.
4. Type a Map name. Coilbox makes a folder of that name inside Location.
5. Choose the Width and Height, the Planet and the Land layout. The preview on the right changes as you go. Select the button beside Seed for different land of the same kind.
6. Select Create project.

![The Start a new project drawer with Generated land chosen, the fields on the left and a preview of an island on the right.](/screenshots/make-a-map/01-new-project.jpg)

Image files starts from a ground picture you painted yourself, with a heightmap if you have one, and Blank map starts from flat ground, plain or with a Look such as Desert or Snow. The steps after this one are the same whichever you choose. To make the ground of a blank map yourself, read [Shape and paint the ground of a map](sculpt-and-paint.md). To build it from ready made pieces, read [Build a map from terrain tiles](map-from-tiles.md). To make the inside of a base or a starship, read [Make a map of rooms](make-an-indoor-map.md).

The map opens on the Compile page. The 3D view in the middle is the stage, the tools run down its left side, and the panel on the right holds the map's settings.

## 2. Shape the ground

1. Open Terrain in the panel.
2. Min height is how deep the lowest ground goes, and Max height how high the highest ground stands, in elmos. Below 0 is under water.
3. Drag the Sea level slider to flood more or less of the map. It changes both heights at once, and says how much of the map is under water.

![The Terrain section with the sea level raised so that 50.5% of the map is under water, and shallow water around the shore of the island on the stage.](/screenshots/make-a-map/02-sea-level.jpg)

To raise hills, dig lakes, cut ramps and lay roads, use the Sculpt, Ramp and Path tools on the rail. The Paint tool puts grass, sand or rock where you want it. [Shape and paint the ground of a map](sculpt-and-paint.md) shows how.

The stage draws the ground at the heights the compile will write. The line at the bottom left gives the position, height and slope under the pointer.

## 3. Give the ground its close up look

Ground detail is the small textures repeated over the ground, so it stays sharp when players zoom in.

1. Open Ground detail.
2. Each of the four channels has a Texture, a Tile size and a Strength. Coilbox puts rock on cliffs, pebbles on slopes, ground on the flats and shore by the water.
3. Scroll in on the stage to see the result up close.

![The stage zoomed in on a hillside, with the Ground detail section open showing Rock, Pebbles and Ground.](/screenshots/make-a-map/03-ground-detail.jpg)

Write > Write ground detail in the action bar writes these textures into the map. A project started from generated land writes them by itself after its first compile.

## 4. Set the sky, sun and water

1. Select the Sun tool on the rail.
2. Drag on the stage. Left and right turn the sun around the map, and up and down raise and lower it. The Direction and Height at the top of the panel follow.
3. Open Sky and light and Water for the colours, fog and clouds, and the water's colour and depth. Look in the panel sets all of them in one step, with ground to match, such as a desert or a snow field. World in Sky and light sets them to those of a world of Total Annihilation and leaves your ground alone.

![The Sun tool on, with the sun shown low in the sky behind the island and the near side of the hills in shade.](/screenshots/make-a-map/04-sun.jpg)

## 5. Place metal, with symmetry

Most maps give both sides the same ground and the same metal. Set the symmetry first, so the tools copy what you place.

1. Open Symmetry and choose Left to right.
2. To make the ground itself symmetric, choose the Side to keep and select Make symmetric. The stage shows a preview. Select Keep in the action bar to write it, or Cancel to throw it away.

![The symmetry preview, with the western half of the island mirrored onto the east and Keep and Cancel in the action bar.](/screenshots/make-a-map/05a-symmetry-preview.jpg)

3. Leave Maximum metal and Extractor radius in the Metal section empty. Each spot you place is then one spot in the game, and an extractor on it leaves the metal of the next spot alone.
4. Select the Metal tool on the rail.
5. Type an amount in Metal, then click the ground to place a spot. With Mirror what I place on, each spot gets a copy on the other side.

![Six metal spots on the island, three on each side of the axis, each with a ring for the extractor's reach, and the list of spots in the panel.](/screenshots/make-a-map/05-metal.jpg)

Some games have other spots than metal, such as oil. If the game you make the map for reads those from the map, place them with the Points tool. See [Points](mapping-tools.md#points).

Drag a spot to move it, and press Delete to remove it. Even out sets spots that are close to the middle amount to that amount. Under Write the spots as, Metal map image puts the spots into the compiled map, and Zero-K layout file writes the file Zero-K reads.

## 6. Draw start boxes and set start positions

1. Select the Start boxes tool on the rail.
2. Drag on the ground to draw a box. With the mirror on, the other side gets one too. Boxes are named after where they are, such as North west.
3. Select Add start point, then click inside the box. The copy gets its own start point.
4. Select Use the start points as start positions. The numbered markers stand on the map.

![Two start boxes, North west and North east, each with a start point, and start markers 1 and 2 standing in them.](/screenshots/make-a-map/06-start-boxes.jpg)

Write the Zero-K start box file writes the boxes for games that read them, and Copy as SPADS commands copies them for a battle room.

## 7. Place and scatter features

1. Select the Features tool on the rail, then Scatter.
2. Open Pick a feature and choose a tree. Search narrows the list.
3. Drag over the ground. Trees fill the ground under the brush, and stay out of the water while Keep out of water is on.

The list starts with the features of the game you last set up a skirmish in. Once the map has a feature, the Features layer above the stage can be turned on, and the picker beside it changes the game.

To leave room for bases, set Keep off metal and Keep off starts before you drag. Start a drag away from the start markers, because dragging a marker moves it.

![The island covered in fir trees on both sides, with the Scatter panel showing treetype10 and 216 placed.](/screenshots/make-a-map/07-features.jpg)

Place puts one feature where you click. From image scatters features from a picture you painted. [Automatic features](mapping-tools.md#automatic-features) places them by the shape of the land, and follows it when you change it. Write the features chooses whether they go in the map file or in Lua that places them when the match starts.

## 8. Read the layers and the problems list

The layer switches above the stage show what the map holds. Slope colours steep ground red, and Passable shows where a kind of unit cannot go.

![The Slope layer on, with the steep mountain at the back of the island red and the flat ground around the start markers clear.](/screenshots/make-a-map/08b-slope.jpg)

The number beside the warning sign in the action bar is how many problems the map has. Select it to see the list, and Show to go to each problem.

1. Select Show beside each problem, if there are any, and put it right.
2. Select Compile. The run state at the left says when the map was compiled.

A warning lets you carry on. An error turns off Package, Publish and Test play until you fix it. Playability in the panel measures the compiled map with a game's units.

## 9. Test play

1. Select the arrow beside Test play.
2. Choose the Game, and the AI to play Against, or tick Look around alone.
3. Select Test play.

![The Test play options, with Beyond All Reason as the game and BARbarIAn as the opponent.](/screenshots/make-a-map/09-test-play.jpg)

Coilbox compiles the map if it has changed, writes its files, packages and installs it, then starts a match on it. Quit the game to come back.

## 10. Package and publish

1. Select the arrow beside Package and choose the package format, `.sd7` or `.sdz`. An `.sd7` is smaller and takes longer to write.
2. Select Package. The archive is written into the output folder.
3. Select Install from the same menu to copy it into your maps folder, so your games can load it.
4. Sign in to the hub, then select Publish from the same menu. The panel shows the file, its size and whether the hub already has a version of the map. Change Version if you need to.
5. Select the Publish button at the bottom of the panel to send it.

![The Publish panel for Docs Valley 1.0, showing that the hub has no version of the map yet, the file name, its size and the hub address.](/screenshots/make-a-map/10-publish.jpg)

The hub keeps each version, so raise the Version in Map info before you publish a changed map.
