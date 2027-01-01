# Compile and decompile maps

Mapping tools is where you make a map for the engine. You start a project, shape the ground on a 3D view, place metal, start boxes and features on it, then compile, test play, package and publish it. You can also take an existing map apart and start from that.

Coilbox compiles maps with SpringMapConvNG, which comes with coilbox, so there is nothing else to install.

This page says what each part of the tools is for and what it writes. To follow one map from start to finish, read [Make a map from start to finish](make-a-map.md). To make the ground of a map in coilbox, read [Shape and paint the ground of a map](sculpt-and-paint.md). To make a base or a starship, read [Make a map of rooms](make-an-indoor-map.md). To start from a Total Annihilation or TA: Kingdoms map, read [Turn a Total Annihilation map into a Recoil map](import-ta-map.md). If you use PyMapConv today, [Coming from PyMapConv](from-pymapconv.md) says where each of its options is in coilbox. The detail of the map format belongs to the engine's own guides, listed under [Map making guides](#map-making-guides) at the end.

## Turn on Mapping tools

Mapping tools is hidden until you turn it on.

1. Open Settings, then General.
2. Under Tools, turn on Mapping tools.

Mapping tools now appears in the sidebar, with Projects and Decompile under it. Mapping wiki and Beginner guide open the Spring mapping wiki in your browser.

## Projects

Mapping tools > Projects opens Mapping projects, the list of your maps. Every map you make, open or decompile is added here, so you can come back to it. Open brings a map back with the settings you left it with, compiled or not.

At the top:

- Start a new project makes a new map. See [Start a new project](#start-a-new-project).
- Create from existing map picks one of your installed maps and opens it on the Decompile page, ready to take apart.
- Open from folder adds a map folder you already have, such as a `.sdd`.

Each card shows a picture of the map, its name and its folder. The picture is the map as you last compiled it. Before the first compile it is the ground picture, without anything that you placed or painted on it.

- Open opens the map on the Compile page, with the options you used last time.
- Folder opens the project's folder on your computer.
- The bin removes the project from the list. The files stay on your computer.

## Start a new project

Start a new project opens a drawer. Give the map a name and pick a Location. Coilbox makes a folder with the map's name inside the Location, and the compiled map goes in a `maps` folder inside that. The first time, Location is a folder called Coilbox maps in your Documents, which coilbox makes with your first project. A portable coilbox has that folder beside the app. After that, Location is the folder you used last.

Until Create project can be selected, the line beside it says what is still needed.

A map's width times its height must be less than 4,096, because coilbox cannot compile a ground picture of 1,073,741,824 pixels or more. So 64 by 62 works and 64 by 64 does not. New project does not create a larger one, and says why.

If either side is more than 64 map size units, New project warns you that the map may run out of memory when you compile or play it. Metal Factions runs out of memory while loading a map of about 38 by 38 or more, so you get a warning from there up too. Both warnings say how much memory the ground picture takes. You can still create the project.

Under Start from, choose one of these. Generated land is chosen the first time, and the one you chose last after that.

- Image files starts from a ground picture you already have. Pick it under Texture. Each side must be a multiple of 1024 pixels, and New project says which size is nearest if yours is not. Pick a Heightmap too if you have one. Without one the ground is flat until you pick one under Terrain.
- Blank map starts from flat ground of one colour. Type the Width and Height in map size units as even numbers, the Ground colour and the Ground height above the sea. Its Min height is 400 elmos below the ground and its Max height is 400 above it, so you can dig and raise it with the [Sculpt](#sculpt) tool. [Automatic ground](#automatic-ground) is on, so the ground you shape gets rock, sand and a sea bed by itself. Choose a [Look](#look) to start with grass, sand, snow or metal and a sky to match.
- Generated land makes hills, valleys and sea for you, with a preview beside the form. Choose the Planet, the Land layout, a Seed, and how high the Highest ground and how deep the Deepest sea are.
- Sample map starts from one of two finished maps of rooms, to play, take apart or change. Both are 14 by 10, for two players. Military base over a canyon is Canyon Base, with a player on each cliff and a base hung between them. Flagship in space is a ship with a player on each side of it. Nothing is downloaded. The project is one like any other, so you can change all that is in it.
- Total Annihilation or TA: Kingdoms map starts from a map in your own copy of either game. See [Turn a Total Annihilation map into a Recoil map](import-ta-map.md) for the steps, and for what comes across and what does not.

For a Total Annihilation or TA: Kingdoms map, fill in these fields:

- Folder of the installed game is where the game is. Its maps are listed on the right, with a search box. Select one.
- Map name starts as the name of the map you select.
- Fit appears when a side of the map is not a multiple of 1024 pixels. Pad extends the map to the next size up by mirroring its edges. Crop trims it to the next size down.
- Features from, under Trees and rocks, is the installed game whose features replace the map's flat trees and rocks.
- Each kind of tree or rock has a choice of Features, Grass or None. Share (%) is how many of that kind to keep.

Select Create project. The map opens on the Compile page. In Map info, the Name is the map name you typed and the Version is 1.0, and you can change both. For a Total Annihilation or TA: Kingdoms map, the Description is filled in too.

A blank map or generated land comes with a heightmap made for the heights you chose, and an imported map comes with one made for its own heights, so Disable height clamping is on. A heightmap of your own starts with a Min height of 0 and a Max height of 400, and you can change both under Terrain. Generated land also writes the ground detail textures after its first compile.

The project folder holds `coilbox-map.json`. It keeps what you place on the map: metal spots, points, start boxes, features and map options. It travels with the folder, so copy the whole folder to move a project to another computer.

## The Compile page

The Compile page has five parts:

- The stage, the 3D view of the map, in the middle.
- The tool rail down the left of the stage.
- The layer switches along the top of the stage.
- The panel on the right, with the map's settings in sections. The button at the right end of the layer switches hides it and shows it again. In a narrow window it hides by itself, and opens below the stage.
- The action bar along the bottom.

Drag the line between the stage and the panel to change the panel's width. In a narrow window the panel moves under the map. If the window is too short for all the tools, scroll the tool rail.

### The stage

The stage shows the map as ground, from the texture and the heightmap, with its water, sky and sun. It draws the heights the compile will write, so what you see is the map you will get.

A map with no picture of a sky has about the sky of a game: the Sky colour over the Fog colour, half of each straight up and nearly all fog at the horizon, with a glow round the sun. Fog colour counts even with No fog on. The clouds have the colour of a game's and hide about as much of the sky, so you can set Cloud colour and Cloud density by them. Their shapes are coilbox's own, and they stand still where a game's drift. Write sky makes another sky from the same colours, which the view shows once it is written.

The haze is that of a game with the same camera. It begins at Fog start and is full at Fog end, which are shares of how far the engine sees. From far above, the engine sees twice as far as the camera is high. So the ground straight below is about half way there, and a Fog start under 0.5 lays haze over the whole map. From low down it sees as far as the map's furthest corner, and up to twice that the more the camera looks down. A map that sets no fog gets the engine's own, from 0.1 to 1 in a pale violet. No fog takes it away. Splinter Faction and some other games put their own fog in place of the map's, and the view shows the map's.

- Scroll to zoom. A map opens with all of it in view, and stays that way when you resize the window or the panel until you move the view yourself.
- With the Select tool, drag to turn the view. With any tool, drag with the middle or right button to move the map.
- Water shows or hides the water.
- Wireframe shows the ground as a wire mesh.
- Show the whole map, at the top left, puts all of the map in view again. The view then follows the size of the window until you move it.
- Look from above, beside it, looks straight down with north at the top, from as far away as before. Dragging with the Select tool then moves the map and does not tilt it. All tools work as usual. Select the button again to go back to the view you had when you turned it on, even if you have moved the map since.
- The full screen button at the top left opens the stage full screen. Select it again to go back, or press Esc with the Select tool on. With another tool on, Esc is for the tool first.

The line at the bottom left gives the position, height and slope of the ground under the pointer. In a room that is the floor. A note at the bottom right names the map's symmetry when it has one.

The numbered markers are the start positions. With the Select tool, drag a marker to move that start.

### The tool rail

The tool rail picks what a click or drag on the stage does. Each tool except Select opens its own panel at the top of the panel on the right. The tools are in four groups with a gap between them: Select, then the ground, then the things on it, then Measure and Sun. Each tool has a key, which its tooltip shows.

- Select (V) turns the view, and lets you drag start positions.
- Tiles (T) builds the ground from ready made squares. See [Tiles](#tiles).
- Patches (P) puts your own pictures on parts of the ground. See [Patches](#patches).
- Sculpt (S) raises and lowers the ground with a brush. See [Sculpt](#sculpt).
- Paint (G) paints the ground with grass, sand, rock and other materials. See [Paint](#paint).
- Ramp (A) makes an even slope between two points of the ground. See [Ramps](#ramps).
- Path (C) raises, cuts or levels the ground along a line of points, such as a ridge, a river bed or a road. See [Paths](#paths).
- Rooms (W) draws the rooms, halls and doors of a base or a starship. See [Rooms](#rooms).
- Metal (M) places, moves and deletes metal spots. See [Metal](#metal).
- Points (O) places spots that a game can use as it likes, such as oil wells. See [Points](#points).
- Features (F) places, scatters and imports trees, rocks and other features. See [Features](#features).
- Start boxes (B) draws the areas each team starts in. See [Start boxes](#start-boxes).
- Measure (R) gives the distance, height difference and average slope between two points you click.
- Sun (L) sets the light direction. Drag left or right to turn the sun around the map, and up or down to raise or lower it. You can also type a Direction and Height in degrees.

A key does nothing while you type in a field, while a list, a menu or a drawer is open, or while a mouse button is held down on the map. It does nothing with Ctrl, Cmd or Alt held. The key is the letter that your keyboard layout types, so with a layout that has no Latin letters, such as Russian or Greek, switch to one that has them or use the buttons.

Tiles, Patches, Ramp, Path, Rooms, Metal, Points, Features and Start boxes work alike:

- A thick white line is round what is selected, and a thin green line shows what a click would place. A dashed line is a mirrored copy of either. A start box keeps its team's colour, and the white line beside it is thicker when it is selected.
- Press Escape once to put down what you are placing, or to drop what is selected. Press it again to leave the tool. If you put a tile or a feature down, the one you placed last is selected, and the next Escape still leaves the tool. If you change that one first, the next Escape drops it.
- The arrow keys move what is selected. A press is 128 elmos for a tile, 64 for a room, 16 for a metal spot, a point or a start box, and 8 for a patch, a ramp, a path or a feature. A key you hold down is one step for undo.
- Delete on the keyboard, or the Delete button in the panel, removes what is selected.
- The cross beside a name in the panel does what Escape does there.

Undo and redo at the top of the rail take back what you did with the tools. Ctrl+Z and Ctrl+Shift+Z do the same. On a Mac, use Cmd. Min height, Max height and the Sea level slider are not part of undo.

### What lies on top of what

The ground is made of parts that lie on each other. You can work on them in any order, and each stays in its place. For what the ground looks like, the order from the bottom to the top is:

1. Your ground picture.
2. The material that covers the whole map, from [Materials](#materials).
3. [Automatic ground](#automatic-ground), with Sea bed lowest, then Shore, then Slopes.
4. [Terrain tiles](#tiles).
5. The colour from Paint the sea floor, under [Sky and light](#the-panel).
6. [Patches](#patches), as they are in their list.
7. The materials of [ramps](#ramps) and [paths](#paths), as they are in their list.
8. What you [paint](#paint) by hand.
9. The floors, walls and drops of [rooms](#rooms). They hide everything under them.
10. The marks at metal spots, vents and points.

So paint covers a road, and Erase shows the road again. A tile covers rock from Automatic ground, but you can paint on the tile.

The height of the ground has an order too:

1. Your heightmap, or level ground at Min height if you have none.
2. Terrain tiles.
3. Patches that have a heightmap.
4. What you [sculpt](#sculpt).
5. Ramps and paths.
6. The floors, walls and drops of rooms.

So sculpting does not show under a ramp. If you move a tile or a patch, what you sculpted and painted stays where it is on the map.

Compile puts all of this into copies, whose names start with `coilbox-`, and leaves your own ground picture and heightmap as they are. If you gave mip levels, Compile puts parts 2 to 10 into copies of those too. Each square of 32 by 32 pixels with nothing on it keeps your own.

### Tiles

The Tiles tool builds the ground from [terrain tiles](../reference/terrain-tiles.md), squares of ready made ground. Choose a tile in the panel, then click the map to place it. To follow one map from an empty project to a match, read [Build a map from terrain tiles](map-from-tiles.md).

![The Tiles panel with a plateau selected on the map. Under the list of tiles are the X, Z and Height of the plateau and the buttons to turn, order and delete it, then Fill the map.](/screenshots/map-from-tiles/09-selected-tile.jpg)

#### Tile sets

The list at the top of the panel chooses the tile set. Temperate comes with coilbox. The buttons beside it are Blend joins, Cut a tile and, with three dots, the options of the set. Hold the pointer over a button to see its name. The options also show the licence of the tiles:

- Make tiles from Total Annihilation makes sets from your own copy of the game, or from a pack of terrain sections that somebody made for it.
- Add tile set adds a set from a zip.
- Save set as a zip saves Temperate, or a set you cut yourself, to share.
- Remove takes a set out of the list. Temperate cannot be removed.

A project keeps its own copy of each tile it uses. Removing a set does not change your maps, and In this project in the list still has the tiles.

#### Place, move and turn

- A tile snaps to a grid of 128 elmos. It stays in hand after you place it, so the next click places another one. Click where the same tile already lies, turned the same way and at the same height, and no second one is added.
- Press Escape to put the tile down. The one you placed last is then selected, and the panel shows its place and height. You can also select the cross beside its name.
- With no tile in hand, click a tile to select it. Shift and drag selects several. Drag to move them, or use the arrow keys. Delete removes them. If you drag a tile, or a box round several, with one in hand, coilbox puts that one down.
- The first four buttons under the list turn and mirror the tile in hand, or the selected tiles. `[` and `]` turn them as well. A warning sign appears when light painted into the picture now comes from the wrong side.
- Where two tiles overlap, Bring to front and Send to back choose which one shows. They are the buttons with an arrow up and an arrow down.
- With a symmetry set and Mirror what I place turned on, the copies follow every change.

If you placed tiles before you set a symmetry, use Make symmetric to copy those of one side to the others.

#### Height

A tile goes in at the height where its edges meet the tiles beside it, and the preview under the pointer shows it there. To build a second level, raise one tile and place the next ones beside it. A tile goes in at the height stored in its set when:

- No other tile is beside it. Your own ground does not count, and ground from Fill the map counts only when no other tile is beside the new one.
- The tiles beside it need different heights. The joins that do not fit are then marked on the map.
- Meeting them would put some of its land under water, or lift its seabed out. A coast beside raised ground therefore stays at the water.

Moving or turning a tile does not change its height. Select one tile to type its Height, or select Match height to raise or lower it to meet the tiles beside it. Where those need different heights, Match height goes by the one it shares the longest edge with. With several tiles selected, Raise by moves them all up, or down with a number below 0.

#### Tiles that fit

With no tile in hand, click an empty place beside a tile. The panel then lists the tiles under Fits here, Nearly fits and Other tiles. The one you choose is turned the way it fits.

A pink line on the map marks a join that does not fit, and the list of problems counts them. Blend joins smooths the ground over at each join, up to the width you choose there. Turned off, a dotted yellow line marks each join that nearly fits. A red outline with a cross marks a tile that coilbox cannot read.

#### Fill the map

Fill the map covers the whole map with the tile you chose and the others of its kind, under the tiles you placed. All the edges of the tile must be at one height. With a symmetry set and Mirror what I place turned on, the ground of one side is the mirror image or the turned copy of the other. Turn it off to fill the map without that. Filled ground counts as empty when you look for tiles that fit.

#### Match map

Match map gives the map the light, sky and water that the tiles were made for. It shows only for a set that says what those are, such as one made from Total Annihilation. Tiles with a painted sea need it to look right.

For tiles of the metal world it also turns their shine on: in a game they shine a little in the sun, as they do on a map you import. Tiles of other worlds on the same map do not. Match a map that you made with an earlier coilbox again to get the shine.

#### Cut a tile

Cut a tile makes a tile from the map you have open. To make and share a whole set, read [Make a tile set](make-a-tile-set.md). Select Cut a tile, then drag a square on the map. A panel opens with the piece. It has the ground as you see it, with its patches, ramps and paths and all that you sculpted and painted:

- Tile set is the set it goes in, or New set.
- World is the kind of land, such as Temperate.
- Sea shows when the square has ground under water on a map with a painted sea, and says what kind it is, or None.
- Base height is the height the tile is placed by.
- Level the edges brings the edges to one height, over the width you choose.
- Include features keeps the trees, rocks and vents of the piece. Features that only this map has come too, with their models and pictures, and show on every map you place the tile on. The trees and rocks of a map imported from Total Annihilation or TA: Kingdoms come with what they turn into. A tree burns as it does on the imported map, but without flames. The panel counts those that cannot be copied: features with a `.3do` model, and features with a file that is missing or damaged.
- Light painted into the picture says that the picture has shadows in it.

For Sea, choose the kind that the ground shows, and Compile paints the tile for the water of each map you place it on. Choose None for your own bare ground, which was not painted for the water. The tile then keeps the colours that Compile writes there, and looks as that ground would in the water of the other map. If a tile or a patch with a painted sea is in the same square, it stays painted for the map you cut it from.

A tile has no metal spots and no points.

### Patches

A patch is a picture of your own on part of the ground, such as a road or a repainted crater. It works on any map project. On its own it changes only how the ground looks, and with a heightmap it changes the height of the ground too.

1. Select the Patches tool and then Add picture. The picture can be a PNG, BMP, TGA, JPEG or TIFF. It goes where you are looking, at one pixel for each elmo, or smaller if it is larger than the map.
2. Drag the patch to move it. Press [ to turn it 15 degrees clockwise and ] to turn it the other way. The four buttons beside Angle give it a quarter turn or mirror it.
3. For exact values, type X, Z, Width, Depth, Blend width and Angle in the panel. X and Z are the middle of the patch. A turn keeps the middle where it is. Any other change of place or size puts the patch on whole elmos again. Width and Depth can be up to twice the map's diagonal, which is enough to cover the map from any place and at any angle.

Where the picture is transparent, the ground under it shows. Blend width is how far in from its edges the patch fades into the ground. At 0 it has a hard edge.

To change the height of the ground too, select the patch and then Add heightmap. Darkest and Brightest are how far above the sea those points of the heightmap are, in elmos. They start as the map's Min height and Max height. The heightmap covers the whole patch, whatever its size in pixels. A 16 bit PNG gives the smoothest ground. Where the picture is transparent the ground keeps its height, and the heights fade over the Blend width as the picture does. A patch with heights moves in steps of 8 elmos, because heights are 8 elmos apart in the engine. The Sea level slider moves Darkest and Brightest with the rest of the map. Remove heightmap gives the ground its own height back.

If a patch goes above Max height or below Min height, Compile makes the map's range wider and leaves your fields as they are. The rest of the ground stays as high as it was. Compile writes the heights to `coilbox-patches-height.png`.

The panel lists the patches with the top one first. The arrows beside a patch move it up or down. See [What lies on top of what](#what-lies-on-top-of-what) for the rest of the ground.

On a map imported from Total Annihilation the picture on the sea floor is painted for the map's water. Coilbox paints a patch for it too, so it looks like your picture on both sides of the shore. A very bright picture in deep water comes out darker, because the floor cannot be brighter than white. Where a patch with a heightmap raises or lowers a painted sea floor, your own ground keeps the paint of its old depth. You can see that where the patch fades out.

A picture with more pixels than the map's ground picture is refused, because no more than that can show. Coilbox keeps a copy of each picture in `.patches/` in the project folder, which is not part of the map's package. If you delete a patch, its copy stays until you next open the project, so that undo works. Compile writes the ground with the patches to `coilbox-ground.png`.

### Sculpt

The Sculpt tool changes the height of the ground with a brush, which is round or has another shape. It can raise, lower, smooth, level and weather it. It works on any map project, also on one with no heightmap. It needs a Min height and a Max height under Terrain, and the panel says which is missing.

1. Select the Sculpt tool, and then Raise, Lower, Smooth, Level or Weather.
2. Choose the [shape of the brush](#brush-shapes).
3. Set the Radius of the brush in elmos. The slider goes from 8 to 1,000, and you can type more.
4. Set the Strength from 1 to 100. It is how fast the ground moves. For Raise, Lower and Level, at 100 the ground in the middle of the brush moves by the Radius each second. At 100 Smooth goes over the ground 50 times a second, and Weather does all it will do in one second.
5. Hold the left mouse button down on the ground, and drag to sculpt along a line. The ground keeps moving while you hold the button, also when the pointer is still.

Coilbox keeps the shape, the angle, the Radius and the Strength for your next project.

Smooth moves each height towards the mean of those round it, so it takes off spikes and softens cliffs.

Level brings the ground to the height in the Height field. Type one, or hold Shift and click the ground to take its height. While Shift is held the ring closes in on the pointer. With the field empty, a stroke takes the height where it starts.

[Weather](#weather) wears the ground as rain does.

[Decks](#decks) turns all metal ground into flat decks at once. It has no brush, and is in the panel only on a map with metal.

The ground moves most in the middle of the brush and not at all at its edge. It stops at Min height and Max height. To go further, change those under Terrain first. On a map with a heightmap that stretches the heightmap over the new range, so the ground that is there moves too. On a map with no heightmap the ground lies at Min height, so Lower works only on ground that you have raised. When a stroke stops at either one, the panel says which.

One stroke, from when you press the button until you let go, is one step for undo. Press Escape during a stroke to give it up. Clear sculpting takes away everything you sculpted, and undo brings it back.

If you move a tile or a patch, the sculpting [stays where it is](#what-lies-on-top-of-what) and raises or lowers whatever is under it now. The Sea level slider moves it with the rest of the ground.

With Mirror what I place on, a stroke is copied by the map's [symmetry](#symmetry). Where the brush reaches over the axis the ground does not move faster. In a copy the shape of the brush is mirrored or turned as the ground there is.

Paint as well lays a [material](#materials) on the ground that you sculpt, such as rock on a cliff as you raise it. Turn it on in the panel and select the material in the list below it. The Paint tool then has the same one selected. The material is there most in the middle of the brush, as much as the Strength says, and fades out to the edge. It does not grow while you hold the button, as the ground does. The heights and the paint of one stroke are one step for undo. Clear sculpting leaves the paint. Erase it with the [Paint](#paint) tool.

[Ramps](#ramps) and [paths](#paths) lie over what you sculpt. The panel says so when a stroke goes under one that sets the height of the ground. A path on Raise or lower does not, so the stroke still shows there.

Coilbox keeps what you sculpt and paint in `.strokes/` in the project folder, which is not part of the map's package.

#### Weather

Weather makes smooth hills look natural. Rain cuts gullies into the slopes and carries the soil down. The soil comes to rest at the foot, as low aprons where the gullies come out. Soil that runs into water, onto metal, onto a terrain tile or off the map is lost. Raise a few rough hills first, then weather them.

- With the brush, hold the mouse button down on a hill. The ground stops at its natural depth, however long you hold the button. Press again to wear it further. A brush as large as the hill is enough, because the soil runs on past the edge of the brush.
- To do the whole map at once, set the Strength above Weather the whole map and select it. The 3D view shows a preview, and you can still change the Strength. Select Keep or Cancel in the bar at the bottom. Keep is one step for undo. Choosing another tool drops the preview, and so does any change of the ground.

The same ground always gets the same gullies.

Some ground keeps its shape:

- Ground under water stays as it is, and the waterline does not move.
- Metal does not wear. It counts where at least half of the ground shows Metal or Ribbed metal, whether from the cover, a rule of [Automatic ground](#automatic-ground), a ramp, a path or paint. A picture of your own always wears, whatever it shows.
- Terrain tiles keep their own heights, and ramps and paths stay on top.
- Ground of up to 22.5 degrees never gets steeper than that, which a hovercraft with the engine's default `maxSlope` of 15 can climb. Steeper ground can get steeper still. The flat top of a cliff stays flat.

Weathering can close a way up a hill. After you select Keep, look at the [Passable](#layers) layer for each kind of unit that has to get up there, whatever it can climb. A unit that climbs more than 22.5 degrees may use ground that got too steep for it. One that climbs less can lose gentle ground too. To open the way again, add a [ramp](#ramps) or undo.

With Mirror what I place on, every side gets the same gullies. On a map whose sides differ, they are those of the side that wears most, so they can run across a slope on the others. Metal or a terrain tile on one side still keeps its shape there. If that is the side that wears most, the ground at the same place on the others keeps its shape too. Turn Mirror what I place off to weather such a map.

Where all the land is metal or terrain tiles, Weather the whole map is off, the panel says why and the brush does nothing.

Coilbox works out the weathering each time the ground changes, and on a map with metal also when its materials or paint change. A stroke starts only once that is done. The panel shows when it is at work. A 32 by 32 map can take half a minute if all of it is rough. More strokes of Weather do not have to wait for that.

#### Decks

Decks turns hills and lakes of metal into flat decks with straight slopes between them, as on Core Prime in Total Annihilation. Sculpt the ground roughly first.

1. Select the Sculpt tool, and then Decks.
2. Set the Step, which is how far apart two decks are in elmos. It starts at 116.
3. Set the Angle of the slopes, from 20 to 80 degrees. It starts at 57, which is too steep for a unit with the engine's default `maxSlope`.
4. Leave Add ramps on to get ramps between the decks.
5. Select Turn the whole map into decks. The 3D view shows a preview. You can still change the settings.
6. Select Keep or Cancel in the bar at the bottom. Keep is one step for undo. Choosing another tool or way drops the preview, and so does any change of the ground.

The deck that most of the dry ground is on stays as high as it is, and the others are whole steps above or below it. Water changes that in two ways, on a map with a Min height below 0. Land comes to lie at least a quarter of a step above the water, so low land rises to that and is then less than a step below the next deck. If most of the dry ground is that low, all the decks rise with it. The floor of a lake comes to lie at least half a step below the water.

Edges run along the plates of Metal or at 45 degrees to them. A deck is at least 384 elmos wide, and so is the land between a lake and a deck above the lowest. Ground that is narrower goes down by a step or joins the deck beside it, and a narrow stream is filled. The panel says so if more than half of the water goes.

- Each start position and metal spot gets flat ground, on its own side of the water. The panel counts those that have no room for it, for example two that are close together with a high wall between them.
- Ramps and paths keep their own heights. The panel counts the ramps with an end that no longer meets the ground. Move those, or delete them and run Decks again.
- Ground that is not metal stays as it is, and so do terrain tiles. The metal beside it comes to it in one slope, 256 elmos wide. A start or a metal spot on that slope does not stand flat, and the panel counts it.
- A picture of your own does not count as metal, whatever it shows. Metal that only a ramp or a path has does not count either.

Add ramps puts [ramps](#ramps) between the decks, so that tanks can drive from deck to deck where there is room for one. It uses as few as it can. A deck as large as 36 cells of 128 by 128 elmos, whatever its shape, gets a second way up where there is room.

- A ramp goes straight up a wall and is 192 elmos wide, or 160 where there is no room for more. Its sides slope as the walls do. It stands in front of the wall, and is cut into the deck only where nothing else fits. The largest units can get stuck in such a slot.
- It needs a straight piece of wall, with 64 elmos more on each side of it. A deck that is too high for a ramp from the ground can get one from a lower deck.
- It is as steep as 22 degrees, or less if the slowest tank of the game under Playability needs that.
- It stays off starts, metal spots, ground that is not metal, and your own ramps and paths.
- The panel counts the decks that tanks cannot reach, and the preview has a red line round each of them. It has that with Add ramps off too. To see it again after Keep, select Turn the whole map into decks once more. That changes nothing while the settings are the same. Where water parts the two sides of a symmetry, neither side counts as cut off. A small Step, a narrow deck or a crowded map leaves less room for ramps.
- They are ordinary ramps once you select Keep. Select the Ramp tool to move, widen or delete one, or to set the angle of its sides.

With Mirror what I place on, every side gets the same decks and ramps. On a map whose sides differ, they are those of the side that changes most. Decks is off with a symmetry of three or more sides or at an angle of your own, because its copies do not lie on the plates.

Doing it again with the same Step and Angle changes nothing. The rare exception is a map with a symmetry where all the land on the metal lies on the slopes beside other ground. If you sculpt on after Keep, do it again, and only the ground near what you sculpted changes.

#### Brush shapes

A shape says how far the ground moves at each place under the brush. The list shows each one from above. The ground moves furthest where the picture is white, and not at all where it is black.

- Round is a smooth hill.
- Mesa has a flat top and steep sides.
- Crater has a rim round a bowl.
- Ridge has a long crest.
- Terraces goes up in steps.
- Dunes has rows of sand waves.
- Channels is raised land with stream beds cut into it.
- Rock is broken into blocks with cracks between them.
- Deck is a flat square with straight walls. It is there on a map with metal, for Raise, Lower and Level. On a map that is covered with metal the brush starts with it, until you pick a shape.

They look like this with Raise. Lower turns them upside down. Smooth, Level and Weather work fastest where the shape is highest.

Every shape but Round and Deck has an Angle, clockwise in degrees. The list beside it says where the angle comes from:

- Fixed uses the angle you type.
- Random gives each stamp an angle of its own. The line on the ground shows the next one.
- Follow the drag turns the shape along the way you drag, so Ridge makes one long crest. The ground starts to move once you have dragged for half a radius. If you press and do not drag, the shape is put down when you let go.

Deck works at once, and holding the pointer longer does nothing more. It has a Strength only while Paint as well is on, for how much of the material it lays down. The square on the ground shows what it will set. It lies on the same plates as [Decks](#decks), and its size goes to whole plates of 128 elmos.

- Raise sets the ground one Step above the place where you press, and Lower one Step below it. Press on the new deck to go up another Step.
- Level sets it to the Height.
- Angle is how steep the walls are. Step and Angle are the same ones as for Decks.
- A drag joins its squares into one deck, whichever way you go. A side at a slant becomes a straight wall at 45 degrees. At other angles it is long straight parts, along the plates and at 45 degrees to them. The deck gets somewhat wider there, and always covers the squares you dragged over.
- A drag along the plates keeps its square corners. So do a click and the two ends of a drag.
- While you drag at a slant, a bend in the wall behind the pointer can still move. What you see when you let go is what you get.

A round brush works along the whole drag, and Deck sets every plate that the drag crosses, with those that make its walls straight. Any other shape is put down as stamps, half a radius apart, so that it stays sharp. A stamp grows for as long as you hold the pointer near it.

Add shape loads a shape of your own from a PNG. White is full strength, and black and transparent do nothing. The picture keeps its proportions. A shape whose white reaches the edge of its picture has a hard edge there. The shape joins the list for Sculpt and Paint in every project. Remove takes the selected one out of the list. A project keeps the strokes and not the shape, so it opens and compiles the same on a computer without it.

### Paint

The Paint tool lays a [material](#materials) on part of the ground with a brush, such as a sand path or snow on a hill. It works on any map project, also on one with no heightmap.

1. Select the Paint tool, and then a material in the list. They are the same as under Materials in the panel, where you can add your own.
2. Choose the shape of the brush. Disc has a hard edge, which suits paths and roads. The others are those of [Sculpt](#brush-shapes) and fade out.
3. Set the Radius in elmos, from 4.
4. Set the Strength from 1 to 100. It is how much of the material one stroke lays down at most.
5. Drag over the ground.

Below 100 the material mixes with what is there. Holding the brush still or crossing your own stroke adds nothing. Another stroke over the same place adds more.

Erase takes paint away with the same brush, and the ground under it shows again.

One stroke is one step for undo. Press Escape during a stroke to give it up. With Mirror what I place on, a stroke is copied by the map's [symmetry](#symmetry).

Paint lies over everything else on the ground but the marks, and stays where it is when you move a tile or a patch under it. See [What lies on top of what](#what-lies-on-top-of-what).

Keep a rule off and Let it back in work on [Automatic ground](#automatic-ground) and [Automatic features](#automatic-features) with the same brush. [Keep a rule off](#keep-a-rule-off) says how.

Protect the ground and Stop protecting it are for ground that has to keep its height in a match. See [Protect the ground](#protect-the-ground).

If you change the Tile size, the Angle or the Ground detail of a material, all ground that is painted with it changes. A map can be painted with 16 materials, and those of ramps and paths count too. After that the lists have only those.

A hard edge is 4 elmos soft, because paint is kept for every 4 elmos. [Ground detail](#the-panel) follows the paint too, unless you brought a distribution of your own.

#### Protect the ground

Players can change the ground during a match. Weapons dig craters, some buildings level the ground under them, and in Zero-K players raise and dig it on purpose. You can choose parts of the map that keep their height whatever happens, such as a town square or the ground under a scenery building. The rest of the map stays as it is. It works on any map and in every game.

1. Select the [Paint](#paint) tool, and then Protect the ground.
2. Choose the shape and the Radius of the brush. There is no Strength, because ground is protected or not.
3. Drag over the ground. The 3D view shows what is protected in violet.

Stop protecting it takes the protection off with the same brush. Each stroke is one step for undo, and Mirror what I place on copies it. Map size, a copy of the map and Make symmetric take the area along.

Protected ground is made of squares of 16 elmos. The brush takes every square that it touches, and Stop protecting it lets go of every square that it touches. A shape that fades out takes the squares where it has half of its strength or more.

To see the protected ground with another tool, turn on the Protected ground layer above the 3D view.

To protect the ground under features:

1. Select the [Features](#features) tool, and select one or more features. A click on a type in the list selects all of that type.
2. Select Protect the ground in the panel.

This protects the ground that each feature stands on and 16 elmos round it, and turns on the Protected ground layer. If you move a feature later, the protected ground stays where it was. Coilbox needs the size of a feature for this, so if the game that has it is not installed, the panel says which ones it left out.

[Rooms](#rooms) need no paint. Their floors, walls and drops are always protected, and the violet does not show them.

What it does in a match:

- Weapons dig no craters in protected ground. The ground up to 24 elmos outside it does not crater either.
- In Zero-K, players cannot terraform it. A support power that is aimed at a place cannot be aimed at it, because the game asks the map the same question for both.
- A building that levels its ground still does so for as long as it stands. The ground goes back within about a second of the building going. On flat ground nobody sees this.
- Units move over it as before.

It protects only the ground. It does not protect models that stand on it, such as a bridge or a house.

If Terrain is not deformable is on, under Gameplay, the whole map keeps its height already. The panel then says so and the brush does nothing.

Compile gives protected ground terrain types of its own and puts a gadget into the map. [Rooms](#rooms) says which files those are. When nothing is protected any more, the next Compile takes them away. If Compile cannot protect the ground, its output says why.

### Ramps

A ramp is an even slope from one point of the ground to another, such as a way up a cliff. The Ramp tool needs a Min height and a Max height under Terrain, and the panel says which is missing.

1. Select the Ramp tool, and drag on the ground from the bottom to the top. The stage shows the ramp and its slope in degrees while you drag. Both ends take the height that the ground had there.
2. Drag an end to move it, or drag the middle to move the whole ramp. The heights of the ends stay as they are.
3. For exact values, type X, Z and Height for the Start and the End in the panel. Height is in elmos above the sea.

Width is how wide the flat middle is. It has the slope that the stage shows, from end to end. Side slope width is how far beside the middle the ramp takes to reach the ground, and 0 makes a hard edge. A ramp that [Decks](#decks) made has Side angle instead, and its sides are flat walls at that angle. Run in and Run out are the same before the start and after the end.

Material is what the middle is made of, such as sand for a road. Side material is for the sides, the run in and the run out. Both are None at first, and the lists have the same [materials](#materials) as Paint. A material goes with the ramp when you change it, and the ground that the ramp leaves looks as it did before. A ramp over another ramp or a path covers the materials there too, also where its own is None. [Paint](#paint) lies over them, so you can paint on a ramp.

To see whether a unit can use the ramp, turn on [Passable](#layers) and pick the kind of unit. The layer follows while you drag. On a map with [rooms](#rooms) it follows once you let go.

A ramp stays a ramp, so you can change it at any time. When you move or delete one, the ground that it no longer covers goes back to what it was. The panel lists the ramps and paths with the top one first, and the arrows beside a ramp move it up or down. Each ramp and each copy gets a name with a number when it is made, and keeps it when you move it in the list.

A ramp stops at Min height and Max height, and the panel says when it does. The Sea level slider moves the heights of ramps with the rest of the map.

With Mirror what I place on, a ramp gets its copies, and they change with it. If you change one with the switch off, it is on its own from then on. Where a ramp crosses its own copy, the ground goes between the two, so it does not have the slope that is shown there.

### Paths

A path changes the ground along a line of points. Use one for a ridge, a river bed or a road. The Path tool needs a Min height and a Max height under Terrain, and the panel says which is missing.

1. Select the Path tool, and click the ground for each point. The stage shows where the next click goes. A drag still turns the view while you draw. Backspace takes the last point back.
2. Press Enter, or click the last point again, to end the path. A double click adds a point and ends the path there. Escape ends it too.
3. Say what the path does to the ground. A new path leaves the height of the ground as it is until you do.

There are four ways to set the height:

- Raise or lower adds Raise by to the ground along the path. Type a number below 0 for a river bed.
- One height brings the ground to the Height you type.
- Height of each point goes evenly from the height of one point to that of the next, as a road does. The points start at the height of the ground. Click a point to type its height.
- None leaves the height as it is. Use it with a Material for a track over open ground.

Click a path to select it. Then drag a point to move it, or drag the path between its points to move all of it. Click the line to put a point in there, and press Delete to take the chosen point away. Without a chosen point, Delete removes the path. Add points carries on from the end. Each point you add is one step for undo.

Curved takes the path through its points in a curve. With it off, the parts between the points are straight. Width is how wide the flat middle is, and Side slope width is how far beside it the path takes to reach the ground. A point can have a Width of its own. Empty that field to give it the path's again.

Material and Side material are what the flat middle and its sides are made of, as for a [ramp](#ramps).

Rough edges moves the edge of the flat middle in and out, with its material, so that it does not look drawn with a ruler. Strength is how far it moves at most, and Size is how long its bends are. The map gets the same edge each time you compile it. When you drag a point of a long path, the edge behind that point follows once the pointer stops.

While a path does not use the height of each point, a point you move takes the height of the ground at its new place. With Height of each point on, it keeps the height it has.

Like a ramp, a path stays a path that you can change at any time, and stops at Min height and Max height. It is in the same list as the ramps, and the one that is higher in the list lies over the others. A path that crosses itself changes the ground there once.

With Mirror what I place on, a path gets its copies, with their rough edges mirrored too. Where a path meets its own copy, Raise or lower counts once, so a river is not twice as deep there.

### Rooms

The Rooms tool draws the inside of a base or a starship: rooms, the halls that join them, open decks over a drop, and doors. You draw where the floors are, and coilbox works out where the walls and deck edges stand. To follow one small map from an empty project to a match, read [Make a map of rooms](make-an-indoor-map.md).

Compile makes the ground of the rooms:

- Every floor is level at the Floor height. Land beside a floor slopes to it over 64 elmos.
- The ground inside a wall is 48 elmos higher than the floor. In Splinter Faction, units on the floor cannot see, shoot or walk through it.
- A drop goes down to 20 elmos above the water, or to the lowest ground of the map if that is higher. It is at least 48 elmos deep. Bots walk down into a drop that is less deep: up to 24 elmos in Splinter Faction, and up to 32 in Metal Factions.
- The floors and the walls get metal plates in place of your ground picture, and a drop looks as you chose under Below. The floors have seams and shine in the sun. The metal and the seams are ground detail, which Compile writes by itself for a map with rooms. If you brought ground detail textures or a distribution of your own, those stay, and the rooms have only the seams.
- Where the rooms do not fit between Min height and Max height, the map gets a wider range. The fields stay as you set them.
- Smooth the heights is left out, because it would take the walls down.

Nothing can change this ground in a match. Weapons dig no craters in it. In Zero-K, players cannot terraform it. If a building levels a part that is not flat, it goes back when the building is gone. Compile does this in two ways:

- It gives the squares of the rooms, and those that you [protect with the brush](#protect-the-ground), terrain types of their own in the type map. Each has the speeds and tracks of the ground that was there, and a hardness of 1,000,000,000. The rows are in `mapinfo.lua`, with the highest free numbers. `coilbox-protected-ground.json` beside the map says which rows those are. The list of terrain types in the form leaves them out. A map with doors gets one row more, Coilbox barrier, on which no unit moves. No ground of the map file has it. The gadget for doors puts it under a door while its ground is up, because bots of Metal Factions walk over the low foot of a barrier.
- It writes the gadget `LuaRules/Gadgets/coilbox_protected_ground.lua`. If you have a file of your own with that name, it stays, and the output of Compile says so.

When the last room and all painted protection go, the next Compile takes all of it away.

In Zero-K, a support power that is aimed at a place cannot be aimed at protected ground, because the game asks the map the same question as for terraforming.

The walls, deck edges, doors and roof parts are features that stand on this ground. Compile puts them on the map beside the features you placed. If you set Features to Do not write them, the rooms get no walls and no doors, and the list of problems says so.

A door starts in the State you gave it. Nothing on the map moves it. A [mission](mission-runtime.md) can, or other Lua, and then its leaves sink into the floor or rise out of it. A broken door stays as it is.

A map with rooms also gets gadgets in `LuaGaia/Gadgets/`, which run in every game:

- `coilbox_walls.lua` stops sight, shots and blasts at a wall, however tall the unit is or however high the shot flies. A room with walls is closed from above. It also hides units behind a shut door, because the engine sees through one in games with a coarse map of sight.
- `coilbox_walls_air.lua` keeps aircraft from crossing a wall. In a room, gunships and transports fly low and planes park on the floor. On an order a plane moves out through the doors and takes off outside.
- `coilbox_walls_holds.lua` refuses buildings on a wall, over a drop and in a doorway, and keeps units that are thrown or pushed on their deck.
- `coilbox_walls_doors.lua` opens and shuts the doors. A map without doors does not get it. Its top says how other Lua moves a door.
- `coilbox_room_effects.lua` draws what moves and glows: the field of an energy barrier, the plume of an engine, the beam under a crystal core, the picture over a projection table and the steam of a vent stack. Each fades with its piece, where the `FeatureFadeDistance` and `FeatureDrawDistance` of the player say, so no plume burns where the engine draws no nozzle any more. A map with none of those pieces does not get it. It takes its colour from `energy` in the file of rooms.

One more goes to `LuaRules/Gadgets/`. `coilbox_room_vents.lua` keeps Splinter Faction from adding geothermal vents of its own, which would come up through the floors. It has to run before the game's own gadget, and `LuaGaia` starts too late for that.

They read the rooms from `mapconfig/coilbox_rooms.lua`, which Compile writes too. The top of `coilbox_walls.lua` describes that file. A file of your own with one of these names stays, and the output of Compile says so. When the last room goes, the next Compile takes all of them away.

What they do not do:

- A game that hurts units with its own Lua, and names no attacker, is not stopped by a wall.
- Very tall radar towers show dots of units in a room.
- A unit that is ordered to shoot at something behind a wall walks round the wall, and then it may shoot.
- For an aircraft, the fog lifts over the floor of the next room. The units there stay hidden.
- In a game with a coarse map of sight, such as Metal Factions, the fog lifts over the floor behind a shut door. The units there stay hidden.
- A plane that is parked in a room does not fight.

Splinter Faction has rain, fog and night. Compile asks it to keep them out of a map with rooms, in `custom.weather` of `mapinfo.lua`:

- A map that is all rooms, decks and drops has no weather, and keeps its own sun and light for the whole match.
- A map that has open land too keeps its own sun, so it has no night. Rain and fog come and go over the land, over decks that stand on land and over their drops. Rooms with walls stay dry, and so do decks over Space. `maps/coilbox_weather.png` says where, with a pixel for each 16 elmos.

This needs a version of Splinter Faction with [this change](https://github.com/SplinterFaction/SplinterFaction/pull/26). In 0.2.26 and before, and in other games, nothing changes: it still rains into the rooms, and at night the sky turns blue, so players can see where the map ends.

To let the weather in, open Sky and light and turn on Weather in the rooms. If you wrote `custom.weather` yourself, Compile leaves it alone. The fog of the map starts out of sight on a map with rooms, unless you chose a Fog start or a Fog end.

Some games, such as Splinter Faction, scatter metal spots at random over every map. On a map with rooms they would land in the middle of a room or a hall. So when coilbox starts a match on such a map, it asks the game for the metal spots that you placed. This works in a game with an option `placementalgo` that has the value `map_defined`, and on a map with at least one metal spot. It holds for Test play, Skirmish, scenarios and campaign missions. A value that somebody chose for the option stays. On a lobby server the host has to choose Map Defined.

The 3D view shows the rooms while the Rooms or the Metal tool or the Features layer is on. It has their floors, walls and drops as a game shows them, with the zones, the markings and the light of the lamps. Your ground is cut away where they are. A room that you just changed has plain floors for a moment, until its new ground is drawn. Seams and thin lines are weaker than in a game, because the view has at most one pixel for every 4 elmos. It shows no shadows.

1. Select the Rooms tool. On a map with no rooms, Room is on.
2. Drag on the ground to draw a room. Its walls and its size show while you drag. For any other shape, click each corner instead, then press Enter or click the first corner again. A side runs straight or at 45 degrees. If none fits between the last corner and the first, coilbox adds one more corner.
3. Select Hall and drag from one room to the other. A hall that stops in the wall of a room goes on to its floor. If one line does not reach the floor under the pointer, the hall bends. You can also click each of its points, and press Enter or click the last one again.
4. Select Door and point at a hall or a wall. The door shows where a click would put it.
5. Select Walls and click a piece of a wall to put another one there.
6. Select Zone to draw a part of a floor in another material. See [The floor of a room](#the-floor-of-a-room).

Under Room and Hall, choose what the next shape is:

- Walled is floor with walls round it. Drawn over another room, it joins the two.
- Deck is floor without walls.
- Solid is the inside of walls. Drawn over a room, it cuts a piece out.
- Drop is a hole in a floor, or the open space round a deck. For a starship, draw one drop over the whole map first and the decks on top.
- Land is the ground of the map again.

Everything stays as you drew it, and nothing is merged. The list has the shapes with the top one first, and one that is higher in it lies over the others. So you can move a cut, or delete it and have the whole room back.

Choose Select, or press Escape, to change what is there:

- Drag a room to move it, or hold Alt to drag a copy.
- With a room selected, click what lies on its floor to select that. See [The floor of a room](#the-floor-of-a-room).
- With a room selected, drag a side to move that side, and a corner to move both of its sides. Click a side to put a corner in there. Delete removes the chosen corner.
- Corners cuts all square corners of the room back by 64, 128 or 192 elmos, or only the chosen one.
- Wall thickness is how much solid there is round the room. It goes in steps of 64 elmos.
- Drag a door to move it along its wall. It has a width of 96, 192 or 320 elmos and a State: Open, Shut, Barrier or Broken.

With Walls on, click a bay of a wall, a deck edge or the outside of a building. A bay is 64 elmos wide, or 90.5 on a slant. The panel shows the pieces that fit there:

- Click a piece to put it there. No other bay changes.
- None takes the wall away, and so does Delete. The ground behind it stays, so nothing can walk through. A deck edge has no None.
- Automatic gives the bay back to coilbox.

A bay you chose goes along when you move or resize its room, and every side of a symmetric map gets it.

These change many pieces at once:

- Style is one look for all rooms: Military base, Flagship, Research outpost or Dim base. It sets what the walls and floors look like, and which pieces the walls get. After a change of style, the 3D view keeps the old walls until the new ones are read. The next Compile writes the new pictures into the map. It also gives the map a sun, a sky and fog that go with it, as one step of undo with the style. A map keeps a sky, a light or a [Look](#look) that you chose, and what you change after that stays too.
- Use the light of this style gives the map all of that light, over the sky and light you have. It leaves the water and a sky picture of your own as they are. The button is there while the map has another light.
- Below is what lies under every drop: Space, Haze, Lower decks, or The land. For this style is Lower decks for a Military base, Space for a Flagship, and Haze for the other two. Space gives the map a sky full of stars, which the 3D view shows and Compile writes to `maps/generated_sky.dds`. A sky picture of your own stays. If you chose the colours of the sky yourself, pick Space to get stars over them. When you pick something else, the next Compile takes the stars out.
  - Space cuts holes in the ground, so the stars show under the decks. Compile adds `voidGround = true` to `mapinfo.lua`, and takes `planeColor` of the water out, because it would paint the lower half of the sky. Both go back when you pick something else.
  - Haze is a dark drop that glows softly, thicker the further it is from a deck. It stays as bright at night. Towards the end of the map it takes the colour of the style's sky, so players do not see where the map ends. If you change that sky yourself, they do.
  - Lower decks puts other decks with lamps far down in that haze. They are ground, and units cannot get back up from one. They need floors that are at least 200 elmos above the lowest land. With less there is plain haze, and the list of problems says so if you chose Lower decks yourself.
  - The land leaves your own ground in the drop and only lowers it. The side under a deck has the dark metal of the style.
- Open space round the rooms puts one drop over the whole map, under all rooms. Where that would be less than 380 elmos deep, it also raises the floors to 400. It is there in place of Below on a map with no drop.
- Other pieces makes another pick for every bay you did not choose. The number beside it is how many pieces the rooms have.
- Use says what the selected room is for, such as Lab or Storage, and gives it pieces that go with that.
- Furnish puts props for that use along the walls of the selected room and of its mirrored copies, such as crates in Storage and tanks in a Lab. They are ordinary features from then on, so you move or delete them with the Features tool, and one undo takes all of them away. They stay where they are when you move the room. A way 96 elmos wide stays free from door to door, and no prop stands at a door, a metal spot, a vent or a start position. Furnish is off when no more fits. Choose a use first.

#### The floor of a room

Every floor starts with zones, painted markings and light that go with the style and the use of the room. A hangar has parking bays and a lane, for example. Of two dark decks beside each other, one has a plate of the second metal in the middle and the next has hexagons at its corners. Select a room to change them:

- Floor is Light or Dark. Automatic goes by the use, so that rooms beside each other can be told apart. In Military base, Research outpost and Dim base the floors of Command, Storage and all open decks are dark, and those of Hangar, Lab and Hall are light. In Flagship, Command and Hangar are dark and the others are light, also on a deck. A room without a use gets the floor that the rooms beside it do not have. Halls are dark.
- Zones are parts of the floor with another material. Markings are the paint. None turns all of them off in this room, and Automatic has coilbox pick them.
- Lighting turns off the light that the lamps in the room throw on its floor. The lamps stay.

A row is only there where the room has something to turn off. Below them is a list of what lies on the floor. Point at a row to see where that is. Click it, or click the thing itself in the 3D view, to select it:

- Drag it to move it in steps of 8 elmos, or use the arrow keys.
- Turn takes degrees. The keys `[` and `]` turn a marking too.
- A code is a letter and a digit, such as B7. Parking bays have a First number, and Bays says how many there are.
- A zone is Second metal, Hexagons, Grate or Inlay.
- Delete removes it. Close, or Escape, goes back to the room.

Parking bays take the plates under them along, and a lane takes its plate and its arrows.

Zone, at the top of the panel, draws a new zone. Choose its Kind and then its Shape:

- Corners: drag a box, or click each corner and press Enter or click the first one again. A side can go in any direction.
- Circle: drag from the middle. It starts at the middle of the room or of another zone if that is within 32 elmos.
- Along a side: click a side of a room or a hall. The zone has the Width you chose and goes along when you move that side.

A corner goes to a wall, to another zone or to a corner of one that is within 16 elmos, and otherwise to a grid of 32. Hold Shift to put it anywhere. The same holds when you drag a zone, or a corner of a selected one. A zone belongs to the room or hall under its middle. Where there is no floor the line is red, and nothing is drawn. A round zone has a Radius and a Hole, which makes a ring of it.

Add to the floor puts a marking or a light at a free place near the middle of the room. A light has a colour and a size, and is there beside those of the lamps.

The first change to a zone or a marking saves all zones and markings of the room as they lie there. So nothing else in it moves, then or when you change its use or the style. The two rows say Own. Automatic gives both back to coilbox, but ones that you set to None stay off. A mirrored copy of the room gets each change mirrored, and its numbers can still be read.

A changed marking shows in plain colours for a moment, until its new ground is drawn.

A line turns red where a side or a corner cannot go, such as where an outline would cross itself. Letting go there leaves the room as it was.

Where the walls of two rooms or of a hall and a room come close, coilbox makes one solid block of them. It does so where the gap is less than 128 elmos wide, or 90.5 at a slant, because no wall piece fits in there. A Drop or Land that you draw over both walls stays, and so does an alley over land that units can walk through.

A door in a wall opens the way through it, up to the next floor or the land outside. A door goes along with its room when you move that.

Floor height is one height for all floors. The first room takes it from the ground under it. When a deck has less than 380 elmos below it, Raise the floors to 400 makes the drop deep.

With Mirror what I place on, every side gets the same rooms and doors. A ring, or a line at an angle that does not divide by 45, would take them off the grid, so rooms get no copies there.

The list of problems warns about these, and stops nothing:

- A room that no hall, door or land leads to.
- Two rooms that touch only at a corner. The wall has no thickness there, so units see through it.
- A door that leads nowhere, is wider than its wall or hall, stands where another one does, or can be walked round because there is open floor or another door right beside it.
- A hall or a door that is narrower than the start unit of a side of the game you chose.
- A point or a notch in the solid that is too sharp for wall pieces, such as the tip of a triangle of Solid.
- Floors lower than 56 elmos above the water beside a drop. The bottom of the drop would be in the water.
- A deck edge where the ground is higher than the floor, so that nothing drops there.
- A room that is partly outside the map.
- A start position in a room that no aircraft can leave, because no door on the way out is open. A shut door and a barrier count as walls, although a mission can open them.
- A start position in a room that large aircraft cannot leave. In Splinter Faction those are the three with wings of more than 88 elmos. They need open doors of 192 and halls of at least that width.
- Two start positions that no aircraft can fly between, because walls or solid ground go across the whole map.
- A door that has no frame, because its width is none of the three. It is an open way.
- A metal spot or a vent in a room that has less than 128 elmos of floor to each side, is in a hall or a doorway, has a feature or another spot in its way, or has an open side that no builder can get to.
- A map with rooms that gets no metal at all. Metal Factions leaves out its rules for the ground on such a map.

These checks go by the ground with the rooms on it, as Compile makes it: starts that are cut off or under water, metal spots that take no extractor, the figures under Playability and [Compare the starts](#compare-the-starts). So do Max slope and Keep out of water of the Scatter brush. A shut door is closed for them. An open door is a way, and so is a barrier, because the ground under one is level. After an edit the list keeps its last answer until the next one is there.

The engine has room for 32,000 features on a map, and every piece counts. If the rooms and the other features come to more, Compile stops until you make some rooms smaller or take features away. The rules of [Automatic features](#automatic-features) stay 48 elmos away from rooms.

The rooms are the `rooms` field of `coilbox-map.json`. What they come to is worked out again after each change, in `src/mapconv/roomGrid.ts`. The gaps between walls are filled in `src/mapconv/solidGaps.ts`. Halls have a dark floor. Where a hall is drawn on into a room, the floor of the room stays.

`src/mapconv/roomPieces.ts` works out which pieces stand on the edges of the rooms: bays, corners, posts, doors and roof parts. It reads the same grid as the ground, so a wall piece is where the wall of the ground is.

- A corner piece takes one step of 32 elmos, or 45.25 on a slant, of each edge that meets there. A bay takes two. Whole bays and at most one half bay fill the rest. Where an edge is too short for the corners at both ends, one of them becomes a post.
- Which bays there are comes from the style and the use of the room, in `src/mapconv/roomMixes.ts`. The choice hangs on the seed, the shape and the step of its side, so a room keeps its bays when another one moves.
- In a dim base, light bays on up to half of the way round a room are red ones. They are on sides that follow each other, so the rest of the room stays dark. An author can choose a red one in any style.
- A bay that the author chose does not change the pick for the others.
- The outside of solid has hull pieces over a drop and armour beside land. Units walk past the armour, so it is not as deep, and one post stands where the two meet.
- `src/mapconv/roomChains.ts` joins edges that look like one, such as a hull that goes on from a drop to land. Where two floors touch in a point it follows the solid between them.
- `src/mapconv/pages/components/roomPiecesLayer.ts` draws them. It keeps the model of each piece, so a change writes only where the copies are.
- `src/mapconv/pages/components/roomGroundLayer.ts` draws the floors, the tops of solid, the bottoms of the drops and the upright sides between them and the land, from the four pictures of `mc_room_ground`. It lights them by the formula of `SMFFragProg.glsl`, on the values of the screen, because three's own light came out paler than a game. A shape that lies elsewhere than when the pictures were drawn is plain until the next ones.
- `src/mapconv/pages/components/useRoomGround.ts` asks for those pictures 400 milliseconds after the last edit, with exactly the rooms that Compile gets (`roomsWithFloors` in `CompilePage.tsx`). The last pictures stay until the next ones are there. On the largest maps the four take 90 MB of the graphics card, and twice that while they are changed for new ones.
- `cutLand` of the scene takes the land away under the rooms, from a mask with a part for each quarter of a square (`src/mapconv/roomCutShader.ts`). Where the land is what lies below a drop, it goes down in place of that. The heights that the tools read do not change. What stands on the ground gets its height from `src/mapconv/roomHeights.ts`.
- `placedRooms` in `src/mapconv/roomGround.ts` is what Compile gets for the ground: the grid, the style, what is below, the seed, and the places in doorways where the ground is as high as inside a wall.
- A door is several pieces with one origin: a frame, a leaf, the foot of a barrier, what is left of a broken leaf, and a pair of lamps for each state. `pieces` has what shows in the state that the author chose. `doors` lists every part that a mission can show, with the ground under the leaf, for the gadgets of the map. `featuresOfRooms` in `indoorFeatures.ts` puts all of those parts on the map, because the gadget makes no features of its own. It hides what does not show before the match starts. So a door counts as six features beside its posts, or seven if it is broken. The list of features that the map viewers read, in `mapfeatures.rs`, leaves the hidden ones out.
- `raised` is the ground under a shut leaf and beside a frame. On a slant it goes under the jambs too, because the posts of a slanted door stand behind them. No sample of the ground is in two of its places, so a leaf that opens takes nothing from the wall beside it.
- The engine puts a feature as high as the ground at its origin, so the ground of a door may be under no piece but its own parts. A wall bay whose middle is behind a door is two half bays, and a buttress there is left out. Near a corner of the walls the raised ground is narrower on that side, down to half of its depth. The page tests check this at every width and turn.
- `src/mapconv/furnish.ts` works out what Furnish adds. It fills places at even distances along each edge of the room, and skips one that has something on it. It takes no prop that would cut off a way for a square of 96. The seed, the shape and the side decide what stands where.
- A shape can hold `use` and `bays`, the bays that the author chose, and `rooms` can hold `style`, `seed` and `below`.
- `src/mapconv/styleLight.ts` decides whether a style may light the map, and `lookSkies.ts` has the values. The light is a `tileLook` whose planet is `coilbox flagship` and so on, so the code of Looks takes it off and undoes it. Values of the engine's own and those that a new Blank map starts with do not count as chosen.
- `src/mapconv/spaceSky.ts` makes the stars. It places them by direction, with a gap between them, because stars placed on the flat picture bunch up straight below. The picture is 1,536 pixels high, and the six faces that Rust makes of it are 1,024 wide, which is a file of 25 MB. From a picture only 1,024 high the stars are blobs. `coilbox-sky.txt` in the project has the hash of the file, and it goes when `mapinfo.lua` no longer names it.
- `outputs.starrySky` says that the sky in the map's folder is the stars. It is `over sky` where they took the place of a sky from Write sky, which comes back when the map is no longer Space.
- `src/mapconv/roomFloors.ts` works out the zones and markings of each floor: parking bays and a lane in a Hangar, a ring in a Command room, a field in a Lab, and so on. They hang on the use, the style and the seed, and nothing of them is saved. They leave a strip along the walls for the props of Furnish. What coilbox picks keeps clear of the pieces and the metal spots on the floor, which `src/mapconv/floorCovers.ts` works out: bays move along their wall, to another wall, or get fewer, and a sign goes to another side. What an author put down stays. A new piece without `blocks` needs `covers` in `indoorPieces.json`, or paint goes under it. `src/mapconv/floorPaint.ts` turns a marking into lines and filled shapes. `room_ground/laid.rs` draws both: a shape says how far a place is inside it, so its edge is as straight or as round as it is drawn. The colours of paint are those of the pieces, from `src/lego/indoor/styles.json`.
- `src/mapconv/roomLights.ts` works out the light on the floors from the lamps that are there: the light bays of walls, the posts of decks and the props. A new piece with a lamp needs a line in its table. Doors give no light, because a mission can change them. `room_ground/light.rs` draws them into the glow texture. The engine adds that texture to the ground and knows nothing of a wall or of the ground's colour, so both are in it: light stops at solid and has the colour of what it falls on. The strengths are in `styles.rs` and were chosen in the game.
- `room_ground/below.rs` has what is under the drops. The haze is in the glow texture and not in the ground, so no shadow lies on it. The glow has a pixel for each 4 elmos, so anything smaller than 12 is a square. The lower decks hang on the seed and on which squares are drop, and `heights.rs` raises the ground for them.
- `void_ground.rs` writes `voidGround` and takes `water.planeColor` out. `coilbox-void-ground.json` beside the map says what was changed, so that an author's own line stays.
- `room_weather.rs` writes `custom.weather` and the mask. `coilbox-room-weather.json` beside the map says whether the one in the file is coilbox's.
- `mc_room_ground` draws the colour, light, shine and relief of the rooms for the 3D view from the rule that Compile draws with, at 4 elmos to a pixel and at most 2,048 pixels to a side. It writes nothing. It answers with the outline and height of each lower deck too, which `roomGroundLayer.ts` draws with their slopes.
- `mc_room_heights` answers the heights that Compile would write to `coilbox-rooms-height.png`, from the same function in `room_ground/heights.rs`, and writes nothing. `src/mapconv/useRoomHeights.ts` sends it the land once an edit has sat still for 400 milliseconds, and keeps the last answer until the next one is there. It does not ask for an edit that leaves the ground alone, such as another style with the same thing below the drops. `CompilePage.tsx` has two grounds: `sourceHeights` is the author's own land, and `walked` is that with the rooms. What units walk on and what stands on the ground goes by `walked`. Sculpting, the 3D view's land, the sea level and the rules of Automatic features stay on `sourceHeights`, and so do the checks of the rooms themselves, which compare the land with the floors.
- The rules of Automatic ground in the 3D view go by `walked` as well, because Compile's do. What the rooms add to each height is in a second channel of the texture that lifts the ground (`heightTexture.ts`), since the ground's shader has no room for one more texture. `ruleHeight` in `src/mapconv/materialShader.ts` adds it to the land, so the rules still follow a stroke. The land itself is not drawn higher or lower. A map with no rooms has the one channel.
- `src/mapconv/samples/samples.test.ts` checks the starts of the sample maps on that ground. Rust's answers for them are in `room_ground/tests/ground/`, and a Rust test checks that they are still right. After a change of the heights or of a sample, write them again with `COILBOX_WRITE_FIXTURES=1`, as that file says.
- `src/mapconv/minimapRender.ts` draws the rooms on the minimap with a layer of its own from `createRoomPiecesLayer`, so what that layer draws for the view is on the minimap too. It lifts the layer over all land, so that no hill beside a room covers its walls. The ground does not reflect the sun there, because that hangs on where the camera is.
- `room_ground/small.rs` draws the rooms on the minimap that Compile makes. The ground is on it already, made smaller, and this adds what the ground does not have: the light of the lamps, a line along each wall and deck edge, the doors, and a dot at each metal spot and vent. The widths are in pixels of a minimap of 256, so a small minimap shows them on a map of any size. Floors are lighter than in the game there, and solid is darker, because in some styles both have nearly one colour. `Marks` in `styles.rs` has the numbers. Both minimaps have the same doors, so a change to their measures or to their colour in dim goes in `small.rs` or `styles.rs`, and in `minimapRender.ts`.
- `src/mapconv/floorSnap.ts` works out where the corners of a zone go, and the middles that a medallion goes to.
- `src/mapconv/floorEdits.ts` has the changes to a floor. A zone or a marking whose `with` is the id of a marking moves, turns and goes with that one. A copy in the same group as its original has the same number in its signs, or a change to one would change the sign of the other. `flatFloor.ts` draws what the pictures of the ground do not have yet.
- A shape can also hold what an author chose for its floor: `floor`, `zones`, `marks`, `lights` and `lamps`, which is `false` where the lamps light nothing. `lights` are there beside those of the lamps. Their places are those of the map, so `mapShape` moves and mirrors them with the shape. Without a list coilbox picks, and an empty list is for none.

### Metal

The Metal tool places metal spots. Type an amount in Metal first, then click the ground to place a spot. Drag a spot to move it, and press Delete to remove the selected spot.

The panel lists every spot. Metal sets the amount of the selected spot, and of the next one you place. With start positions on the map, the panel says how far the selected spot is from the nearest one. How large a spot is drawn on the stage depends on Maximum metal and Extractor radius in the Metal section. Its amount stays the same. Even out sets every spot within a percentage of the middle amount to that amount, so spots that are meant to match do.

The amount of the selected spot stands beside it on the stage, and so do the amounts of its mirrored copies, so you can see whether both sides of the map have the same metal. Point at any other spot to see its amount.

Leave Maximum metal empty unless your game wants a value of its own. With metal from the Metal tool, a map without a `mapinfo.lua` then gets 1.4, so that a game finds one spot for each spot you placed. An empty Extractor radius is then 100, so that an extractor takes the metal of its own spot and leaves that of the next. A value that you typed stays. A map with a `mapinfo.lua` keeps the value in it, also the 0.02 that older versions of coilbox wrote, and has 0.02 if there is none. If a spot then covers so much ground that a game can find several in it, the list of problems says which value to set. Compile the map again after you change it. Metal Factions leaves out a spot that is much smaller than the others, such as 0.5 among spots of 5.

Metal is a figure for the map, not what a player earns. To see the income, choose a game and one of its extractors in the panel. It starts with the extractor that takes the least, and the game is the one Passable and the playability figures use. The selected spot then says what that extractor earns there each second. Type an Income and the spot's amount is set from it. The Metal section shows the total for all spots. The figures are before any bonus the game's scripts add, and a game with no extractor in its unit definitions shows amounts alone.

Coilbox also checks that players of that game can build on each spot you placed. A spot passes if at least one of the game's extractors can stand close enough for its radius to reach the middle of the spot. If none can, the spot's disc gets a dark cross, and turns red while the spot is not selected. The list of problems says why: the ground is too steep, the water is too deep or too shallow, or the map's edge is too near. Move the spot, change the ground there or make Extractor radius larger. The check leaves out features, so look yourself for a rock on the spot that a player cannot clear. It warns you and stops nothing.

If the map already has metal, from its metal map or from a `mapconfig/map_metal_layout.lua`, the panel offers to use those spots. Nothing changes until you select the offer.

Mark on the ground is the picture drawn on the ground at the selected spot, and at the next one you place. The list holds the pictures in the project. Add picture adds one of your own, and a map imported from Total Annihilation brings its own with it. The picture moves with its spot, and the stage shows it as you will see it in the game. Compile stamps the pictures onto a copy of your texture, `coilbox-ground.png`, so your own file does not change. Use for all spots gives every metal spot the mark that is chosen there, or takes the marks off them all when None is chosen. It is off when every spot has that mark already, and when the selected spot has several pictures.

#### Metal spots and vents in a room

A metal spot on the floor of a [room](#rooms) becomes a socket with a clamp at each corner and lumps of raw metal round it. Coilbox adds them, and they go along when you move the spot. The metal stays as you set it. For a spot in a room, the panel has these in place of Mark on the ground:

- Look is Poor, Normal or Rich. Automatic goes by the middle amount of all spots on the map: two thirds of it or less is Poor, and one and a half times or more is Rich.
- Turn the open side moves the side without lumps, where a builder comes in, on by a quarter. At first it is the side away from the nearest wall.
- Cable to the wall lays a cable on the floor from the spot to the wall behind it. It is off where the wall is too close or another spot is in the way.

A geothermal vent on the floor of a room gets a socket and clamps too, with two chimneys in place of the lumps. Select it with the [Features](#features) tool to turn it or lay its cable. If the vent comes from a features file in the project, take the features into the project first, or it stays a plain vent.

A spot or a vent that you move out of the room has its mark on the ground again. With Mirror what I place on, the copies change as well.

Buildings of up to 9 by 9 squares fit between the clamps. In a narrow hall there is no room for clamps, so a spot there is the socket alone.

`src/mapconv/indoorSpots.ts` works out what stands round a spot. Only what the author changed is saved, in the `indoor` field of the spot or the vent. Nothing that blocks may be closer than 80 elmos to the middle, because the engine refuses a building that has a blocking feature under it.

Under Write the spots as:

- Metal map image draws the spots into the metal map the compile uses, `coilbox-metal.png`. It turns on when you place the first spot. Your own metal map is not changed.
- Zero-K layout file writes the spots as `mapconfig/map_metal_layout.lua`, the file Zero-K reads its metal from.

### Points

The Points tool places spots that mean something to one game. The engine knows about metal and geothermal vents. A game can have more than that, such as oil that players build derricks on. The tool lets you say where on your map those spots are.

Points are kept in overlays. An overlay is a named set of points of one sort, such as all the oil on the map. A map can have several.

Nothing happens at a point until the game does something with it. A game has to be made to read your overlay, and every other game ignores it. So ask the people who make the game, or read its documentation, for three things:

- The key it looks for, such as `oil`.
- What a point's value means, such as barrels of oil.
- Which features it has for the points, if any.

If you make the game too, [Point overlays](../reference/point-overlays.md) says how it reads the points.

![The Points tool with two overlays on the map, Oil in orange and Gas in blue. An oil point with a rock on it is selected, and its value of 150 stands beside it. The panel on the right has the overlays, the fields of Oil, its one kind and its points in Barrels.](/screenshots/mapping-points.jpg)

#### Make an overlay and place points

1. Select the Points tool, then Add overlay.
2. Type the Key and select Add. The key has to be the one the game looks for. It can have small letters, digits and `_`, and it starts with a letter.
3. Fill in the other fields if you want to. Name is what the list shows in place of the key. Description is a note on what the overlay is for. Colour is the colour of its points on the stage. Value name is what the values count, such as Barrels, and the panel then uses that word in place of Value.
4. If the points need a value, type it in Next value. Each new point gets that value until you change it. Leave it empty for points with no value.
5. Click the ground to place a point. Drag a point to move it.

Select a point on the stage or in the list to change it. You can type its X, Z and value, and its Angle, which is the way its feature faces. The value of the selected point is shown beside it on the stage.

You can only select the points of the overlay that is chosen in the list. Choose another overlay to work on its points. The bin beside the overlay's name deletes the overlay and all its points.

A point is drawn as a disc in the colour of its overlay. A point with a feature has a ring in place of the disc, so that you can see the feature.

#### Put something on the points

A point can have a feature, such as an oil seep, and a picture on the ground, such as a stain. You set these up as kinds, and each point gets one of the kinds of its overlay. With several kinds the points do not all look the same.

1. Under Kinds, select Add kind.
2. Select Pick a feature, or choose a picture under Mark on the ground. A kind can have both. Add picture adds a picture of your own.
3. Add more kinds if you want variety.

The two do not reach the game in the same way:

- A picture is painted into the map's texture when you compile. It shows in every game.
- A feature is put there by the game. The stage shows it, but a match has it only if the game reads the overlay and creates its features. The panel says Placed by the game under it.

The list has the features of one game, and those you added to the map yourself. Once the map has a feature, or a point with one, the game picker at the end of the layer switches changes the game. Vents are not in the list. Place those with the Features tool.

Each point is on Automatic at first, and coilbox picks its kind:

- With From empty in every kind, the pick is random.
- To pick by value, type the lowest value for each kind in From. With kinds from 0, 100 and 300, a point of 150 gets the one from 100.
- Kinds with the same From share those points at random.
- A point with no value, or with one below every From, gets a kind with the lowest From.

The pick is saved with the map, so all players see the same. If you change a point's value, it gets another kind only when the old one no longer fits. Pick again makes a new pick for every point on Automatic.

To choose for one point, select it and change its Kind. None leaves the point with no feature and no picture, as with the oil points of 40 and 60 barrels in the picture above. The point keeps your choice until you set it back to Automatic, or delete the kind.

#### The overlay files

Compile, Package and Test play write each overlay into the map as a file of its own, `mapconfig/overlays/<key>.lua`. After a compile, you can also write them alone, with Write point overlays under Write. An overlay with no points has no file.

If you delete an overlay, or change its key, the next compile removes its old file. That is only so for a file that coilbox wrote and nobody has changed since. Any other file stays, and the panel lists it.

#### Use the overlay files that a map already has

A map that you decompile, or that somebody made by hand, can have overlay files already. The Points tool lists those that your project does not use, under the overlays. Nothing changes until you select Use its points.

Use its points makes an overlay with the file's points, values, angles, name and description. Each feature in the file becomes a kind, and each point keeps its own. The pictures on the ground do not come with them, because they are part of the map's texture. A file that coilbox cannot use has the reason beside it in place of the button.

A file with more than 3,000 points, or with more than 32 different features, cannot be taken in. The panel then says that it has too many points or too many different features, and the file stays as it is. Points that you place yourself have no limit.

Coilbox does not replace a file without asking if:

- it was written by hand
- it was changed outside coilbox since coilbox wrote it
- it belongs to another project, and you have not taken in its points.

If you give an overlay the key of such a file, coilbox says that the map already has it, and you choose:

- Use its points takes the points into the overlay. If the overlay has points already, those of the file take their place.
- Replace the file keeps your own points. The next compile replaces the file, and what was in it is lost.
- Cancel leaves the overlay and the file as they were.

After you take in a file that coilbox wrote for another project, the next compile replaces it. Nothing is lost, because its points are in your project.

A file that was written by hand, or changed outside coilbox, stays as it is after you take it in. While it is there, changes you make in coilbox do not reach the game, and the panel says so. Select Replace the file when you are happy with the points. Any other Lua in the file is lost then, so keep a copy if you need it.

Undo takes back Replace the file until the next compile. After that the old file is gone.

#### Problems with points

The list of problems in the action bar covers points too, and Show takes you to each one.

- A key that is not allowed, or that two overlays have, is an error. That overlay cannot be written, and you cannot package the map until you change the key.
- The others are warnings: an overlay that is not written because of a file that is there, points outside the map, a feature that neither the chosen game nor the map has, and a picture that is missing.
- An overlay file that your project does not use is a warning as well, because it goes out with the map. Take in its points, or delete the file.

### Features

The Features tool puts trees, rocks, wrecks and geothermal vents on the map. Pick a feature lists the features of a game you have installed. The game picker at the end of the layer switches chooses which game that is. A feature the game has no model for is drawn as a post, orange for a vent and purple for anything else.

The 3D view lights features the way that game does, which you see on the lamps and the metal of [indoor pieces](#indoor-pieces):

- Splinter Faction and Beyond All Reason show metal, strong lamps and bumps.
- Zero-K shows the same without the bumps.
- Metal Factions and other games that leave features to the engine show weaker lamps and flat metal that mirrors the sky.

The game only changes the view. The map has the same features in every game, and the minimap stays the same.

How to add features has three ways:

- Place puts the chosen feature where you click. See [Place, turn and select features](#place-turn-and-select-features).
- Scatter fills the ground under a brush as you drag. Choose the Types to scatter, the Brush radius and the Spacing. Max slope, Keep out of water, Keep off metal and Keep off starts keep features off ground where they would get in the way. Shift drag removes the chosen types.
- From image scatters features over the whole map from a picture you painted. Red, green and blue each place a feature you choose, with a Chance for each. Low alpha marks vents places a geothermal vent at each see-through patch. Apply adds them.

To have trees and rocks that follow the land when you change it, use [Automatic features](#automatic-features) in the panel.

Import features brings in placements from other tools: a PyMapConv feature map with its feature list, a PyMapConv placement file, or a SpringBoard `model.lua`. Imported features are added to what is already there.

Add your own makes a feature from an `.s3o` model of your own. [Make your own piece for an indoor map](make-an-indoor-piece.md) follows one from the unit builder to a room. The map carries the model, and the picker lists it under This map.

Glow and metal from the second texture writes `cuspbr = "1"` into the definition, and Normal map copies a picture into `unittextures/` and names it in `normaltex`. Splinter Faction, Beyond All Reason and other games with their shader read both. Coilbox fills them in for a model that the unit builder exported, which it knows by the names of its textures: `coilbox_x.png` with `coilbox_x-tex2.png`, and a normal map called `coilbox_x-normal.png` or the same with the end of `x` left off. Leave the switch off for a model from another game. There the second texture has a sheen in green and no roughness, and it would look wrong.

On a map with [rooms](#rooms), Pick a feature starts with a group called Indoor pieces. It has the walls, doors, deck edges, machines and other parts of a base or a starship. See [Indoor pieces](#indoor-pieces).

Vent mark is a small picture Compile stamps onto the ground texture under each geothermal vent, so the vent has a mark on the ground. A vent on a map imported from Total Annihilation has its own picture, and that one is used in place of Vent mark. Mark on the ground changes it for the selected vent.

#### Place, turn and select features

- A feature stays in hand after you place it, so the next click places another one. Press Escape or select the cross beside its name to put it down.
- To choose the way a feature faces as you place it, press on the ground, drag towards where it should face and let go. The feature turns with the pointer, and its mirrored copies turn with it. Press Escape before you let go to place nothing. A press that moves 4 pixels or less is a click.
- A click places the feature at Angle, or at an angle of its own with Random angle on. A drag changes Angle to the angle you gave, so with Random angle off the next click places one that faces the same way.
- `[` and `]` turn the feature in hand, or the selected ones, by 15 degrees.
- Click a feature to select it, or drag it to move it. That puts down the one in hand.
- Drag on bare ground to select several. With a feature in hand, hold Shift and drag instead, from anywhere on the map. If the box has a feature in it, that puts down the one in hand.

#### Indoor pieces

Coilbox brings the indoor pieces itself, so a map with them needs no files of yours. You place, turn and move them like any other feature, with five differences:

- The list has them under Indoor pieces in the language of the app, and the search finds them by that name. Props, floor pieces and doors come first. The walls, edges and roof parts that the Rooms tool lays by itself come last.
- A piece goes on a grid of 8 elmos, so that two wall bays meet.
- A door is in the list once for each width and state. It goes down as a frame, its leaf or barrier and its lamps, and you select and move these together. A shut door that you place by hand does not raise the ground under it, and one of the Rooms tool does.
- A door has posts that units cannot walk through, and many props block in small squares, always at 45 degrees. Coilbox adds these when it writes the map. They move with the piece, and you do not see them on the stage.
- Pieces always go into the map with Lua, also with In the map file. A map file holds whole elmos, and walls at 45 degrees would have gaps.

The parts of a ship go beside its hull, and each has its own place:

| Piece | Where to put it | Angle |
|---|---|---|
| Main engine, hull fin | On the solid, 24 elmos inside its edge | 0 for one that points east, 90 for north, 180 for west and 270 for south |
| Docking arm | On a deck, 8 or 16 elmos inside its edge, in the middle of a rail or a bench | The same |
| Observatory dome | On solid that is at least 256 elmos wide | Any |

Each style has a set piece for the middle of a large room. Units walk between its parts, and what blocks turns with it in steps of 45 degrees.

A medallion, a ring platform, a hatch or a landing pad that you place or drag goes to the middle of a room or a zone if that is within 32 elmos. Hold Shift while you drag to leave it beside the middle.

| Set piece | Style | Room it takes |
|---|---|---|
| Crystal core | Flagship | A drop of 4 by 4 squares with cut corners. Put the piece on the floor, 8 elmos outside the middle of one side of the drop. At angle 0 that is the west side, and the core hangs in the middle |
| Ring of glass | Research | 384 elmos across |
| Silo hatch | Military | 304 elmos across |
| Containment vessel | Dim | 304 elmos across |

An engine or a fin that you put over the drop itself falls to the bottom. An engine needs 128 elmos of the side for itself. A left and a right fin beside each other sweep apart.

Compile puts the models, the definitions and three pictures of the pieces you used into the map. The pictures take 33.6 MB before the map is packed, however many pieces there are. Compile also adds a gadget that keeps the pieces standing, because some games delete features near a new building or let units walk through them. When the last piece goes, the next Compile takes all of this away again. It leaves a file or a definition of your own with the same name.

`src/mapconv/indoorFeatures.ts` works out what blocks beside a piece. `indoor_pieces.rs` finds what ships with coilbox and makes the pictures, and `tile_features.rs` writes everything into the map. To change a piece, see [the indoor library](indoor-library.md#the-pieces).

#### How features reach the game

Write the features decides how the features reach the game:

- In the map file stores them in the compiled map. A feature name can be at most 31 characters. Long features that are turned sideways go in with Lua, and so do geothermal vents on a map with Lua of its own. See [Long features that are turned](#long-features-that-are-turned) and [Vents on a map with Lua](#vents-on-a-map-with-lua).
- With Lua, when the match starts writes Lua into the map's `LuaGaia` folder that places them when the match starts. A tree can then move without a compile, and names can be any length.
- Do not write them leaves the features out.

##### Long features that are turned

A fence or a pipe can be longer than it is wide. The engine does not turn the ground that a feature in the map file blocks. After a quarter turn, units would stop beside the model and walk through its ends. Compile leaves such a feature out of the map file and writes it as Lua, which places it when the match starts. The rest stay in the map file, and a map without such a feature gets no Lua for this.

Compile does this for a feature that you placed or that a rule of [Automatic features](#automatic-features) made, if all of these are true:

- It blocks units, and its footprint is not square.
- It faces nearer to east or west than to north or south. Of the four angles in between, 45 and 225 degrees count as sideways, and 135 and 315 do not.
- Coilbox can read its type, from the game that the Features tool uses or from the map. A feature whose type it cannot read stays in the map file.

If the map has a feature placer list, a `LuaGaia/main.lua` or a `LuaGaia/draw.lua` of your own, coilbox does not write over it. All features then stay in the map file, and the list of problems says how many block the wrong ground and which file is the reason. If you do not need that file, delete it and compile again.

`src/mapconv/turnedFeatures.ts` makes the choice. It follows the engine's `GetFacingFromHeading`, which `Spring.CreateFeature` uses to turn the footprint. `CFeatureHandler::LoadFeaturesFromMap` has every feature of a map file face south. Once a compile has written such Lua, `coilbox-map.json` has `"turnedFeatures": true` under `outputs`, so that a later compile takes the Lua away when it is no longer needed. It has that too when only vents are written as Lua.

##### Vents on a map with Lua

If a map has a `LuaGaia/main.lua`, the engine also runs the gadgets that the game has in its own `LuaGaia` folder. It does not do that for any other map. Splinter Faction has a gadget there that deletes every vent of the map file when the match starts.

So on a map that has a `LuaGaia/main.lua`, Compile leaves the vents out of the map file and writes them as Lua. They then appear after the game's gadget has looked. Coilbox writes that file when:

- it places a long feature that is turned sideways, or an [indoor piece](#indoor-pieces)
- the map has the look of a world with lava, or with ground that only aircraft can cross
- the map has features from terrain tiles that burn, float or are marks on the ground
- the map was imported from Total Annihilation with any of these, or with ground that glows
- you added gadgets of your own and had coilbox write what loads them

Point overlays bring no `LuaGaia`. A map without any stays as it was, with its vents in the map file.

A vent is a feature whose definition has `geoThermal`, so also one that you made yourself. If coilbox cannot read the definition, it goes by `geovent` in the name, as the engine does.

Coilbox cannot move the vents if the map has a feature placer list, a `LuaGaia/main.lua` or a `LuaGaia/draw.lua` of your own, or if they come from a features file that you chose in Source maps. The list of problems then says that some games delete them.

`mc_compile` makes the choice after it has written the map's gadgets, with `runs_without_list` in `placer.rs`. Code that writes another gadget into `LuaGaia/Gadgets/` has to do so before `leave_vents` runs. The gadget in `lua/feature-placer` sets the rules parameter `customGeovent` to 1 on each vent. The game's gadget passes over vents with that mark, so they also stay after `/luagaia reload`. `/luarules reload` does not start `LuaGaia` again. A saved game brings back the features with their marks, and the gadgets do not start afresh.

### Start boxes

The Start boxes tool draws the area each team may start in. Drag on the ground to draw a rectangle, or select Add box and click each corner for any other shape. Drag a corner to move it.

Click inside a box, or choose it in the list, to select all of it. The arrow keys then move it with its start points. With a corner or a start point selected, the arrow keys and Delete act on that alone, and the panel says which one it is.

Each box has a Long name and a Short name. Select Add start point, then click inside the box, to say where that team's commander starts. Each click adds one, until you press Escape. Use the start points as start positions copies them into the Start positions section.

- Write the Zero-K start box file writes `mapconfig/map_startboxes.lua`.
- Copy as SPADS commands copies the boxes as `!addbox` commands to paste into a battle room. SPADS takes only rectangles, so any other shape is copied as the smallest rectangle around it.

### Layers

The layer switches colour the ground to show what the map holds. Each one shows a count or a key in its tooltip. When there is no room for their names they are icons, and the tooltip has the name.

- Metal shows where the metal is and marks each spot with a ring at the extractor's reach. Point at a spot with any tool to see its amount. A cross on a spot means that the chosen game has no extractor that can be built there.
- Features shows the features the project places.
- Points shows the points of every overlay, with their features. It turns on when you select the Points tool.
- Slope colours the ground from flat to steep. It shows your own land, without the rooms.
- Passable shows where one kind of unit cannot go. Pick the kind of unit beside it. On a map with [rooms](#rooms) it goes by the ground that Compile makes, so a bridge is a way and a wall is not.
- Type map shows the terrain type of each part of the map.
- Grass shows where grass grows.
- Protected ground shows in violet what you painted with [Protect the ground](#protect-the-ground).

A layer with nothing to show stays off, and its tooltip says why.

### The panel

The panel holds the map's settings, in this order. Select a heading to open or close its section. A new project has only Map info open. Each project keeps its own sections open or shut, also after you close coilbox. A section that holds images shows a small picture of the first one beside its heading.

- Map info is the map's Name, Short name, Description, Author and Version, as lobbies show them.
- Symmetry sets how the map is symmetric. See [Symmetry](#symmetry).
- Map size adds ground at the sides of the map, or cuts ground off. See [Make the map larger or smaller](#make-the-map-larger-or-smaller). It can also put a copy of the map beside it. See [Extend the map with a copy of itself](#extend-the-map-with-a-copy-of-itself).
- Terrain is the heightmap, Min height and Max height, Smooth the heights, the Sea level slider and Terrain hardness. Moving the slider changes both heights at once and says how much of the map is under water. It is there once the map has a heightmap. A raw `.raw` or `.r16` heightmap, or one larger than the map needs, is shrunk. Shrink with then shows under it, to choose how. Smooth the heights makes the ground of the whole map softer when you compile, so cliffs, walls and small hills get flatter. The 3D view does not show it.
- Metal is the metal map, Maximum metal, Extractor radius and Show metal automatically. An empty Maximum metal shows the value that the map gets. Under them are the map's metal figures: how many spots, which are closer together than the extractor radius, and how far each start is from its nearest spots.
- Start positions is where each team starts, in elmos.
- Look gives the map its ground, sky and water in one step, such as a desert or a snow field. See [Look](#look).
- Sky and light, Water, Gameplay and Terrain types are the `mapinfo.lua` settings of the same names. Gameplay holds wind, gravity, tides and whether the ground can be dug into.
- The water on the stage is worked out as the engine does it, so a lake that is black in a game is black there too.
  - Base colour, Minimum colour and the three absorptions are the light on the ground under water. Your ground is multiplied by them, so dark ground stays dark. The light starts at Base colour, loses the absorption for each elmo of depth, and stops at Minimum colour. It comes in over the first 10 elmos from the shore.
  - With no Base colour and no Minimum colour, ground deeper than 10 elmos is black, and only the surface shows. The engine does the same.
  - Water colour and Water opacity are the surface. It covers 10% to 20% of what is under it while the opacity is 1 or less, and it mirrors the sky, more so from a low camera.
  - A game also has clouds that drift in the water, waves and foam. The stage draws the ground above water brighter than a game does, so on the stage a lake looks darker beside its shore.
- World in Sky and light gives the map the sky, fog, clouds, sun colour and water of a world of Total Annihilation, or of a kingdom of TA: Kingdoms. Barathrum is the lava world and Core Prime the metal one. A map you import from one of these games gets the same sky and fog. Picking a world is one step of undo, and you can change any of its settings afterwards. None takes the world out again and brings your own settings back. It takes out what Match map did too.
  - Your ground stays as it is. The light on it, its detail textures and its picture do not change.
  - The water is the average of the game's own maps. In those games the sea is painted on the sea floor, and the water only tints it a little. So on your own ground you would see your own sea floor through it. Paint the sea floor covers that.
  - Units cannot cross the lava of Barathrum or the cloud of Temblor, and both damage a unit that lands in them. Acid only damages.
  - On a map you import with lava or cloud, a world with another sea, such as Gelidus, lets ships sail on the old lava and lets players build in it. None, undo and a world with no sea bring the lava back as it was. If you changed type 2 in Terrain types, coilbox leaves it as you have it.
  - A world with no sea, such as Aegus, leaves your own water alone. If you pick it after a world with a sea, your own water comes back.
- Paint the sea floor, under World, paints the ground under water in the colour of the world's sea. It is there while the map has the sea of a world, from World or from Match map. The 3D view shows what Compile paints. The map needs a heightmap, a Min height and a Max height for it.
  - It is on when you first pick a world with a sea. After that it stays as you leave it when you pick another world. It starts off on a map you import from Total Annihilation, because the game painted that sea floor, and on a map that already had a world in an earlier coilbox. Match map does not turn it on.
  - Lava has a mottle and other seas have a fine speckle. The cloud of Temblor is one flat colour.
  - The paint starts at the waterline and covers your ground fully from 4 elmos deep. Nothing above the water changes.
  - It covers the floor of terrain tiles too, but not a sea that is in a tile's own picture. Patches stay on top.
  - Turn it on for an imported lava map and pick Gelidus to make the lava into an icy sea.
  - Steep floor comes out darker, because the engine shades it. Coilbox does not change your heights to prevent that.
  - Compile writes the painted ground to `coilbox-ground.png` in the project's folder. It needs the heightmap, Min height and Max height to know what is under water, and paints nothing without them.
  - If you change Water so that its floor cannot be painted, such as a Water opacity of 1 or less, nothing is painted and you cannot turn it on or off.
- No fog in Sky and light puts the fog further off than the engine draws. Turn it off to get your own fog back. Once you have left the page, you get the fog in `mapinfo.lua`, or the engine's own if that has none. Fog colour still counts with no fog, because the engine mixes it into the sky and into the sea past the map's edge.
- Map options are the settings a host can change before a match, written to `mapoptions.lua`.
- Playability measures the map with a game's units: how much of it each kind of unit can reach, the narrowest points between starts, and where buildings fit. With two or more start positions it also compares them. See [Compare the starts](#compare-the-starts).
- Files lists every file the map's package will hold, and lets you add and remove files. Files that `mapinfo.lua` names but cannot find are listed at the top.
- Other settings lists every other `mapinfo.lua` setting, so you can change one without editing the file.
- Ground texture is the main texture, the minimap and the mip levels. Make from the 3D view makes a 1024 pixel minimap from the stage, With features or without. On a map with rooms it always has their floors, solid, walls, deck edges and doors, whatever layers are on. Each door is as it is when the map starts, between two wide stripes on dark ground that can still be seen on a small minimap. Props, what stands on the solid and what stands round metal spots and vents come With features. Without a minimap file Compile makes one from the ground. On a map with rooms that one has the walls, the doors, the light of the lamps and the metal spots too, but no props and not the state of a door.
- Materials covers the map with a picture that repeats, such as grass or sand. See [Materials](#materials).
- Automatic ground puts rock on slopes, sand at the shore and a sea bed under water. See [Automatic ground](#automatic-ground).
- Automatic features places trees and rocks by the shape of the land and its materials. See [Automatic features](#automatic-features).
- Ground detail chooses the small detail textures repeated over the ground up close, each with a tile size and strength. You can also bring your own detail distribution, normal map and specular map. Write ground detail turns them into the DDS files the engine reads. A terrain tile can carry its own distribution, which is then used where the tile shows, unless you brought one of your own.
- Source maps is the type map, vegetation map, shine map and features file. A shine map says where the ground shines like metal: white shines most and black does not shine. Compile makes `maps/coilbox_shine.dds` from it and the ground picture, so bright plates shine more than rust and dark seams. A terrain tile on top shines only if its world is Metal and it is above the water. Such tiles shine with no shine map too, after [Match map](#match-map). A patch does not shine, and takes away the shine of the ground under it. A material on top shines only if it is Metal, Ribbed metal or one of your own with `"shine": true` in `coilbox-map.json`. If you clear the field, the shine that this map gave goes, and that of the materials stays. The 3D view does not show it.
- Output is the output folder and the output name, which is the file name of the `.smf` and `.smt`. Another output folder changes only where the map is written. What you placed stays in the project's own folder, and Mapping projects opens the project with the folder you chose. If that folder has no `mapinfo.lua`, coilbox starts the new one from the one it wrote last, or from the project's own. Files that you added under Files stay in the old folder. If the folder belongs to another project too, or is not there, the panel says so. Coilbox does not compile into a chosen folder that is missing.
- Compression tuning is the compression type, Threshold and Compare count. Threshold is how different two squares of the ground can be before the compiler stops using one for both. At 0 it does that only for squares that are exactly alike. An empty field means 0.8, or 0 on a decompiled map and on one with terrain tiles, a mark on the ground, patches, a painted sea floor, a cover from Materials, a rule of Automatic ground, paint, or a ramp or path with a material. A project started from a Total Annihilation or TA: Kingdoms map has 0 filled in. Compare count is how many squares before it the compiler compares each one with. An empty field means 64. It means 8 where the cover or the material of a rule that is on has tones, because hardly two squares of such ground are alike. That is so only with a threshold of 0 and no terrain tiles. Tones that are only in paint, or on a ramp or a path, do not count.

Select the question mark beside a field to read what it does. Many also have Learn more, which opens the matching page of the Spring mapping wiki, and name the option that the compiler has for the field.

### Compare the starts

Compare the starts is a table in Playability with a row for each start position. It shows whether one player has it better than the others. It is there once the map has a heightmap and two start positions.

- Metal is what the start gets to before any other start, with the number of spots. With an extractor of the chosen game, it is the metal that extractor earns there each second.
- Room to build is how much of the ground near the start takes a building of the chosen game. Near means within a circle that has room for one of each of the game's buildings. Ground past the edge of the map counts as ground where nothing fits.
- Way to an enemy is how far a tank and a kbot travel to the nearest enemy start, round cliffs and deep water. It says so when they cannot get to one. A game with no tanks or no kbots has no column for them.
- Land is the share of the map that the start gets to before any other start.

The names under the table are the game's units that it measures with. If a game has many tanks or kbots, the table takes the movement limits that most of them share. Metal and land are measured with the kbot, or with the tank in a game without kbots.

An orange figure says how far a start is behind the best one. Small differences are not marked, because the two sides of a symmetric map can differ a little too. Metal and ground that two starts get to at about the same time belong to nobody.

Starts in the same start box are allies. Without start boxes, every other start is an enemy.

Select a row to see that start's land in blue on the 3D view, with its metal spots. Select it again to hide them. The figures follow the map as you change it, also after a compile.

### Symmetry

Pick the symmetry under Symmetry: Left to right, Top to bottom, both of those at once, the two diagonals, Half turn, Quarter turn, Mirror at an angle or Ring. The diagonals and Quarter turn need a square map. The stage draws the axis as a dashed blue line, or as a dashed ring at the middle for a turn.

With Mirror what I place on, the Tiles, Patches, Ramp, Path, Rooms, Metal, Points, Features and Start boxes tools put a copy on the other side of everything you place, move or delete. The Sculpt and Paint tools do the same to the ground on the other side. The copy of a point starts with the same value and kind. If you change either later, only the point you selected changes. A tile or a patch that reaches over the axis gets no copy. A ramp or a path that reaches over it does. With Left to right and top to bottom, a tile or a patch that reaches over a single axis gets a copy across the other, and only one that reaches over both gets none. Cut a tile takes only the square you drag. The copies of what is selected have a dashed line round them, so you can see what else will change.

A feature can be turned but not mirrored. For a tree or a crate the right turn is enough. Some indoor pieces have a left and a right: the copy of a left hull fin is a right one, a corner from straight to slanted becomes one from slanted to straight, and an engine keeps its flame on the outside of the ship. `image` in `src/lego/indoorPieces.json` says what the copy of each piece is, and `scripts/indoor-library/images.test.ts` works it out from the models, so a new piece that needs one fails that test. Broken doors, fallen plates and girders, a wrecked machine, toppled crates and a few roof plates have no image in the library, so their copies are turned like a tree. A map with a wrong copy from an older coilbox stays as it is until you move or turn one of the pair, which puts the other right.

Mirror at an angle is for two sides that face each other across a slant, such as a river that does not follow an edge of the map. The line goes through the middle and works on a map of any shape. Type the Angle in degrees, clockwise from a line that runs from top to bottom. 45 runs from the top right to the bottom left, and 90 from left to right. Decimals such as 22.5 work too. With the Select tool you can also drag either end of the line on the 3D view, which turns it by whole degrees. Press Escape during the drag to put it back. Turning the line does not move what you have placed, so copies you made before stay where they were and no longer change together.

Ring is for a map with 3 sides, or with 5 or more, and works on a map of any shape. Type the number of Sides, from 3 to 255. The map is divided into that many equal slices round its middle, and the 3D view draws the lines between them. Each slice has a number, counted clockwise from north. When you zoom out too far for all the numbers to fit, some of them are hidden.

With Mirror what I place on, what you put in one slice of a ring gets a copy in each of the others, turned to match. The rest is the same for a ring and for a mirror at an angle:

- A copy that would be outside the map is left out, as happens near the corners. For a start box that is when any of its corners would be outside, and for a patch, a ramp or a path when its middle would be. The panel says how many copies are left out.
- If you move something so that a copy would leave the map, that copy goes. It comes back when you move the thing to where the copy fits again. All the copies of a metal spot, point or feature are then made again, so an amount, value or kind that you gave one of them alone is lost. Undo brings it back. A start box that comes back is the last in the list.
- Terrain tiles turn only by quarter turns, so they get no copies in a ring. Fill the map covers the map as it does with no symmetry. Across a line they get copies at 0, 45, 90 and 135 degrees only, and only a copy that is wholly on the map is placed.
- Make symmetric keeps one slice of a ring and turns it into the others. Of a line it keeps one side and mirrors it onto the other.

For 2 sides use Half turn, and for 4 sides on a square map use Quarter turn.

Make symmetric copies one side of the map onto the other, or one quarter onto the other three. Choose the Side to keep and a Blend width to soften the join, and the stage shows a preview. Keep writes mirrored copies of the source images, with `-sym` in their names, and mirrors what you have placed. Cancel throws the preview away.

With Ring, choose the Slice to keep by its number in the 3D view. With Mirror at an angle, choose the Side to keep by the compass direction nearest to it. The heights and the colours are turned or mirrored with it, so they come out a little softer in the parts that are replaced. The type map, the grass map and your paint keep their exact values. Ground in the corners can have no match, because its place in the part you keep would be outside the map. That ground stays as it is, with what stands on it. Terrain tiles all stay where they are, unless the line is at 0, 45, 90 or 135 degrees. A metal spot, point, feature or start position on the line itself stays, whichever side you keep.

The sculpted ground on the side or slice you keep is copied to the others, and Blend width softens its join too. The paint is copied as well, and the areas where you keep a rule of Automatic ground off. Blend width does not change those, so an edge in them stays as hard as it was. Terrain tiles, patches, ramps and paths go by their middle. One whose middle is on the side you keep stays and gets its copies, with the features that came with it. One on another side goes. A tile or a patch that reaches over the axis stays as it is, so the two sides can differ there. The preview shows the tiles, the patches, the ramps, the paths, the paint and Automatic ground as they will be. The features, metal spots, points and start positions move when you select Keep. Each overlay is copied by itself. One undo takes all of it back.

### Make the map larger or smaller

Map size in the panel adds ground at any side of a map that you have already worked on, or cuts ground off. Everything on the map stays where it is on the ground: what you sculpted and painted, ramps, paths, terrain tiles, patches, metal spots, points, start positions, start boxes, features and marks.

1. Open Map size.
2. Under Map size units to add, type how much to add at West, East, North or South. One unit is 512 elmos. Type a minus to cut ground off, such as -2. The panel gives the new size, and the stage draws a line round it and colours the ground that goes red. If part of the new map is out of view, the view moves back to show all of it. Clear the numbers to get your own view back. The width and the height must each be an even number of units.
3. If you add ground, set its Ground height and Ground colour, or leave them as they are. They start as the height and colour along the side you add to. The height leaves out patches, ramps and paths, because those reach onto the new ground themselves. If you add to more than one side, Other ground at each side gives each its own.
4. If you add ground, set the Width of the slope. The new ground starts at the height of the old edge and reaches its own height over this distance. The old ground does not change.
5. Select Apply.

What you have placed on ground that you cut off goes with it. The panel counts it before you select Apply, and Undo brings it back. What you sculpted and painted there goes too, and does not come back if you add ground there later. A terrain tile, a patch, a ramp or a path stays while a part of it is on the map, and shows in full if you make the map larger again. A start box that reaches over the new edge is cut to the edge. If a team has no start left it is taken out, and the teams after it move up. Min height and Max height stay as they are, also when you cut off the highest hill.

If the map has a symmetry, sides that belong together change together. With Ring and Mirror at an angle those are west with east, and north with south. Turn off Keep the symmetry to change one alone. Apply then sets Symmetry to None, and what you have placed stays.

Apply writes the ground picture, the heightmap and the map's other pictures and features file again at the new size, in `.ground/` in the project folder, and the panel's fields then name those files. Your own files are not changed. No clamp is turned on, because the new heightmap holds the map's real heights. If the new ground is higher than Max height or lower than Min height, that field changes too. Compile the map again before you package it.

Undo takes the map back to its old size. Coilbox keeps the files of the old size for that, and deletes those that no project uses when you next open the project. It deletes only files in `.ground/` that it wrote on this computer, such as `coilbox-ground-8192x12288.png`. The pictures of a project that was copied from another computer or folder stay.

Some things cannot be moved. The panel lists them before you select Apply:

- The minimap. Its field is emptied, and Compile draws one from the ground.
- A `map_metal_layout.lua`, `map_startboxes.lua` or feature placer list that you wrote yourself. Take what is in it into the project with the Metal, Start boxes or Features tool first, and delete the file.
- Pictures over the whole map that only `mapinfo.lua` names.
- Other scripts in the map, because coilbox cannot tell whether they hold places. An overlay file that you wrote yourself is one of these. Take in its points with the [Points](#points) tool first, and select Replace the file.
- Ground detail that coilbox wrote. Select Write ground detail after you compile.

Terrain tiles do not grow. If you covered the map with Fill, use Fill again to cover the new ground. That lays all the filled ground again, on the old part of the map too, so it can look different there. Tiles that you placed yourself stay.

### Extend the map with a copy of itself

Map size can fill the new ground with the map that is already there. You can build one half or one quarter of a map and get the rest from it. A copy takes the ground, the heights, what you sculpted and painted, ramps, paths, the metal, type and grass maps, terrain tiles, patches, metal spots, points, start positions, start boxes, features and marks. Each overlay is copied by itself. Your map stays as it is in one part of the new map.

1. Open Map size and set New ground to Copy of the map.
2. Under West or east, choose the Side that a copy goes on, or No copy. Do the same under North or south. With a copy both ways the new map has four parts. The one in the corner lies the one copy's way after the other's.
3. For each copy, choose How the copy lies. Mirrored has the same heights as your map where the two meet. Half turn and Repeated as it is can have other heights there, which makes a cliff. With no gap, the stage draws a line along the places where the heights differ. It is dotted and yellow where they are more than 4 elmos apart, and unbroken and pink where they are more than 16 apart. The panel counts those places, each 128 elmos long.
4. For each copy, set the Gap between it and your map, in map size units. It is 0 or an even number. With 0 they lie side by side. With 2 or more, the ground in the gap slopes from one edge to the other, in height and in colour. Its metal, type and grass are those that the nearer edge has most of.
5. Look at the copies on the stage. They show the ground, the heights, the sculpting, the paint, the water, the terrain tiles and the patches. Metal spots, points, start positions, features and marks are added when you select Apply. The ground of a gap is grey until then.
6. Select Apply.

One undo takes all of it back. As with other changes of size, your own files are not changed, and you have to compile the map again.

Apply sets Symmetry to match the new map, and the panel says to what. Mirror what I place then works on all the parts.

- With one copy it is Left to right or Top to bottom for a mirrored copy, Half turn for a turned one, and None for a repeated one.
- With two mirrored copies it is Left to right and top to bottom.
- With one mirrored copy and another kind, it is that of the mirrored copy.
- With one turned and one repeated copy it is Half turn.
- With two turned or two repeated copies it is None.

A map can be too large to compile. The panel says so before you select Apply, and Apply is then off. Four parts have four times the ground, so a square map of 30 by 30 units is the largest that you can extend both ways. For a map that is too large for Metal Factions, or that has a side of more than 64 units, the panel gives the memory that the ground picture takes. That is 3.8 GB for 60 by 60 units, and compiling the map takes more than its picture.

The start positions of the copies come after yours, one copy of the map after another. On a map with 4 teams, team 5 is a copy of team 1, and with four parts so are teams 9 and 13. A start position that you added and left empty is taken out, because the engine reads no team after it. The engine reads no more than 255.

The gap has no terrain tiles. Place some there yourself, add a patch, or use Fill.

The panel tells you about these before you select Apply:

- A tile or patch that reaches over the edge lies on the part beside it too, and its copy lies on your map, under your own tiles and patches. A gap of 2 leaves room for the part that reaches over.
- A tile that coilbox cannot read, and whose size it does not know, has no copy in a part that is mirrored or turned.
- Light and shadow painted into the ground fall the wrong way on a mirrored or turned copy. That is so for maps and tiles from Total Annihilation.

With a gap of 0, a metal spot, point, feature, mark or start position on the edge itself is not doubled. What is off the map is not copied.

Where two tiles that do not fit meet at the old edge, the ground there can change. Compile blends a join between tiles, but not where it touches ground without a tile, and the new ground is that. It changes only as far from the old edge as joins are blended. The same happens at the new edge when you cut the map along such a join, because one of the two tiles is gone.

### Look

A look sets the ground, the sky, the fog, the sun and the water of the map in one step. Choose one when you start a Blank map, or open Look in the panel for a map that you have.

| Look | Cover | Slopes | Shore | Sea bed | Sky and water |
|---|---|---|---|---|---|
| Plain | None | Rock | Sand | Sea bed | Your own |
| Temperate | Grass | Rock | Soil | Sea bed | Blue sky and blue water |
| Desert | Sand | Rock | Sand | Sea bed | Pale sky, a low warm sun and green water |
| Snow | Snow | Rock | Soil | Sea bed | Cold light and dark water |
| Metal | Metal | Ribbed metal | Metal | Ribbed metal | Nearly black sky and dark water |

You can change any part afterwards in its own section: [Materials](#materials), [Automatic ground](#automatic-ground), Sky and light, and Water. No look is marked as chosen once the map differs from it.

- Picking a look is one step of undo.
- What you painted, sculpted and placed stays. So do your terrain tiles and patches.
- The first look you pick replaces the cover and the materials of Automatic ground that you had, and turns its three rules on. The numbers of the rules stay.
- Another look replaces what the last look or World set. If you have changed a part since then, such as the cover or the fog colour, that part stays as you have it. A rule that you turned off stays off.
- Plain takes the look's sky and water out and brings your own back.
- The Metal look has stars, in the picture `maps/metal_space.dds`. Picking the look does not write it yet. Compile writes the picture, and Write mapinfo.lua writes the setting that names it. The 3D view shows the stars after both. The look also has a fine grain of steel, which you see close up. Compile writes it to `maps/metal_detail.png` and names it as the map's detail texture, unless you have one of your own. While the map has what Write ground detail makes, the engine does not draw the grain. After you pick another look, the next Compile takes the picture away and the next Write mapinfo.lua takes out the setting. Write sky is not there for this look, because it has its sky already.
- A look and a World in Sky and light set the same sky, fog and water, so the one you pick last counts. A World leaves the ground of a look alone.
- A map made with an earlier coilbox has the old Metal, which was one small pattern. Its Metal and Ribbed metal do not shine in a game. Pick the Metal look to get the plates and the shine of today, also where you painted Metal. The angle and the ground detail that you set stay, and so does how large you made the plates. Rock was the first ground detail of Metal, so Rock becomes None.
- A map made with an earlier coilbox keeps the Rock, Soil, Grass and Sand it has until you ask for those of today. See [Old rock and soil](#old-rock-and-soil).
- Temperate has a lighter Rock than the others. Snow has a pale Soil like frozen gravel, and its shore has gaps where snow reaches the water. Plain has a narrower and uneven sand shore. If you pick another look, coilbox's materials change to suit that one.
- A new Blank map with the Plain look starts with a neutral sky and fog under Sky and light. They are yours to change, and a map you already have does not get them.
- The water of a look does no damage, and there is no water past the edge of the map. The sea floor under it is your own ground, so Paint the sea floor is not there.

### Materials

A material is a small picture that repeats over the ground. Coilbox has nine: Grass, Dry grass, Soil, Sand, Rock, Snow, Sea bed, Metal and Ribbed metal. You can add pictures of your own.

Metal is the deck of a ship: large plates and small panels, channels with pipes and gratings between them, and hatches, vents and ribs. Patches of rust run on over several plates. It does not repeat, however large the map is. Ribbed metal is darker, with long ribbed panels, and suits slopes. On a flat wall that faces between the four directions, such as north east, its panels turn by 45 degrees to follow the wall. On round hills they do not turn. In a game both shine where the sun is mirrored in them, and rust and seams shine less. They do not shine under water, and the 3D view does not show it. Compile writes the shine to `maps/coilbox_shine.dds`. Neither wears under [Weather](#weather). [Decks](#decks) gives them flat levels and straight slopes.

Rock and Soil follow the shape of the land. On ground steeper than about 45 degrees their picture is laid on from the side, so it is not pulled into strips. Layers of stone run along a slope at a height, with ledges and breaks. On level ground you see only the picture. Compile gives the detail normals the same layers.

Grass and Sand change their tone over the map, in patches a few hundred elmos wide. High ground is lighter and low ground is darker. Slopes that are too gentle for rock look bare. Each square of such ground is different, so a map that they cover takes longer to compile and to pack, and its `.smt` is as large as that of a map with a painted ground picture.

To cover the ground with one:

1. Open Materials in the panel.
2. Choose a material under Cover the whole map. The 3D view shows it at once.

The cover stays until you choose another one or None. It goes over your ground picture and [under everything else](#what-lies-on-top-of-what). A part of your picture that is clear, so that the map has a hole there, stays a hole.

Select a material in the list to change it:

- Tile size is how many elmos of ground the picture's width covers. One pixel of the ground picture is one elmo, so a picture 512 pixels wide is sharpest at 512. The picture of Metal is 2048 pixels wide.
- Angle turns it clockwise, in degrees, as seen from above with north up.
- Ground detail is the kind of detail that goes with it: rock, pebbles, ground, shore or none. It counts wherever the material shows. Metal and Ribbed metal have none, so their plates stay plain.

Shore has grains with small pebbles spread evenly between them, which suit a beach. A material with Shore that covers the whole map gets Ground instead, which is plainer.

The Ground detail is grass, sand or snow. Coilbox picks it by the colour of the material that covers the map, or of your ground picture without one.

The first picture always starts at the north west corner of the map. If you add ground at the west or the north side, the pattern moves on your old ground. So do the layers of Rock and the tones of Grass and Sand.

Add material takes a PNG, BMP, TGA, JPEG or TIFF. It works best with a picture made to repeat, because the edges of any other one show as lines. A picture with more pixels than the map's ground picture is refused. Remove takes one that you added out of the list. If it covers the map, is painted on it or is that of a ramp or path, coilbox asks which material goes in its place.

Coilbox keeps a copy of each material that you use, add or change in `.materials/` in the project folder, which is not part of the map's package. So you can move the project to another computer, and a later coilbox with another Sand does not change your map. An old Metal, Rock, Soil, Grass or Sand that is on the map stays until you pick a look that has it. If it is not on the map, choosing it brings the one of today. A copy that you no longer use stays until you next open the project, so that undo works. If a copy that shows on the map cannot be read, the problems list names it and Compile stops.

The picture of a material can also be a grid of 16 by 16 cells, which has `"cells": 16` in `coilbox-map.json`. The map then shows one of the 256 cells at each place, so that the ground does not repeat. A row of the picture is a state, which says which corners of the cell are rusty, and the 16 cells of a row are its designs. Counted from 0, design 0 is a channel with pipes from west to east, 1 is a walkway of grating from north to south, and 2 is where they cross. Designs 3 and 4 are the west and the east half of one long plate. Designs 5 to 8 are the quarters of one large plate: north west, north east, south west and south east. Each of 9 to 15 stands alone, and no two of the same of 13 to 15 lie side by side. The picture has to be square, with sides that divide by 16, and only one material on a map can have cells. If one cannot be used, the 3D view repeats its whole picture, the problems list says why and Compile stops. Of coilbox's own, Metal has cells.

`"shine": true` in `coilbox-map.json` makes a material shine, also one of your own. `"shine": false` keeps Metal or Ribbed metal dull, also after you pick the Metal look.

Three more settings in `coilbox-map.json` say how a material lies. You can use them for your own materials too:

- `"rough": true` makes it follow the land as Rock and Soil do.
- `"tones"` is three lists of red, green and blue, such as `[[0.9, 0.9, 0.8], [1.1, 1.1, 1.1], [0.7, 0.7, 0.6]]`. The colour of the picture is multiplied by them: the first on low ground, the second on high ground and the third on bare slopes. Each number is above 0, and 1 changes nothing.
- `"gaps"` is from 0 to 1 and says about how much of a shore made of it is missing. With 0 the shore only gets an uneven edge.

A look leaves the tones and gaps that you changed as they are.

Compile writes the covered ground to `coilbox-ground.png`.

#### Old rock and soil

A map made with coilbox 1.43.0 or earlier has a Rock and a Soil with a dark line round every stone. Nothing changes on such a map until you ask for it. To get the ones of today:

1. Open Look in the panel.
2. Pick a look that has the material. All looks but Metal have Rock. Temperate and Snow have Soil.

The new pictures then show wherever the old ones did, also where you painted them. The tile size, the angle and the ground detail that you set stay.

The first look you pick also sets the cover, the materials of [Automatic ground](#automatic-ground) and, but for Plain, the sky and the water. If you want only the new Rock, pick Plain and then choose your own cover and your own materials for the rules again. Undo takes all of it back.

Grass and Sand from before stay plain in the same way, and get their tones when you pick a look that has them.

The ground detail called Rock and Pebbles is new too, and no copy of it is in the project. So a map from before gets it the next time you select Write ground detail. Rock has grit in place of stones with a line round them, and there is less of it on steep ground, where it was pulled into streaks. Pebbles has earth with stones that lie apart. This also counts for maps with no look and for imported ones.

### Automatic ground

Automatic ground lays materials by the shape of the land. It has three rules, under Automatic ground in the panel. Each has a switch, a material and its own numbers, but for Sea bed, which has no numbers.

| Rule | Where it lays its material | Material at first |
|---|---|---|
| Slopes | On steep ground | Rock |
| Shore | On both sides of the waterline | Sand |
| Sea bed | Under water | Sea bed |

All three are on in a new Blank map. They are off in any other project until you turn them on. The rules need a Min height and a Max height under Terrain, because they go by the height above the water.

Slopes has two angles, from 0 for level ground to 90:

- Starts at is where the material begins to show. It is 30 at first.
- Full at is where nothing else shows. It is 40 at first. The further the two are apart, the softer the edge.

Shore has four numbers:

- On land and Into the water are how far it reaches from the waterline along the ground, in elmos. It fades out over the second half of that. Both are 64 at first.
- Greatest height is how far above the water it goes, in elmos. It is 16 at first.
- Steepest ground is the angle where it stops. It is 32 at first, so a cliff at the sea has no sand.

With Rock or Soil on Slopes, the edge goes in and out by some degrees round these angles, and what lies above the cliff lies on some of its ledges too. A shore of Rock or Soil has an uneven edge as well, and is never higher or wider than these numbers say.

Sea bed fades in from the waterline and covers the ground fully from 4 elmos deep. It is off while Paint the sea floor is on, under Sky and light, because that covers the same ground. The section also says when the map has no ground under water.

On a map with [rooms](#rooms) the rules go by the ground that Compile makes, in the 3D view too. So land that rises or falls to a floor can get rock, and so can the side of a drop with Land below it. After an edit that shows once the ground has sat still for a moment.

Where rules meet, Shore covers Sea bed, and Slopes covers both. The rules show only where nothing else [lies over them](#what-lies-on-top-of-what).

The rules follow the land. When you sculpt, place a patch with heights, add a ramp or move the sea level, the 3D view shows the change. Rock and the sea bed follow a stroke of the Sculpt brush while you make it. Sand follows when the stroke has ended.

Ground detail follows the materials of the rules. Compile writes the ground to `coilbox-ground.png`, as it does for a cover.

#### Keep a rule off

1. Select the [Paint](#paint) tool, and then Keep a rule off.
2. Choose the rule. Only those that are on can be chosen. Features is all the rules of [Automatic features](#automatic-features) together.
3. Set the brush as for paint, and drag over the ground.

Let it back in does the opposite. With a Strength below 100 the rule stays there in part. Each stroke is one step for undo, and Mirror what I place on copies it to the other side. The area belongs to its place on the map, and stays if you turn the rule off and on again. Map size, a copy of the map and Make symmetric take it along as they do the paint.

While Features is chosen, the 3D view shows in red where they are kept off. The features go once the stroke has ended. With a Strength below 100 only some of them do. On a map with a [symmetry](#symmetry) they go on all sides, also with Mirror what I place off. If the project has such an area, you can choose Features without a rule too.

### Automatic features

Automatic features places trees, rocks and other features by rules, such as a forest on grass or boulders at the foot of the cliffs. When you change the land or its materials, the features follow. A project has no rules until you add one.

1. Open Automatic features in the panel.
2. Select Add trees or Add rocks. Trees start with the numbers for a forest on what covers your map, and rocks with those for boulders below cliffs. You can change any of them, so it does not matter which you start with.
3. Select Pick a feature, and pick one or more. They are those of the game that the [Features](#features) tool uses, and those you added to the map. Vents are not in the list, because players build on them.

The 3D view shows the features once they are worked out, with the Features layer on. The list has how many each rule makes, and under it is how many there are in all. When the features go into the map, Compile waits until these are worked out and writes them with those you placed. Do not write them leaves both out.

Each rule has these fields:

- Only on is the ground that it grows on: your ground picture, or any material that is on the map. With none ticked it grows on any ground. Where a material fades out, the features thin out with it. Terrain tiles and patches have no material of their own, so a rule with a material leaves them bare, except where you painted that material over them.
- Density is how many there are, in percent of all that have room. Spacing is the least distance between two of them.
- In groups is how much they gather. At 0 they are spread evenly, and at 100 there is bare land between the groups.
- Slope from and Slope to are in degrees. Height from and Height to are in elmos above the water. Leave a height empty for no limit.
- Near a cliff keeps the features at the foot of cliffs, up to this far from it. Leave it empty to have them everywhere. Slope of a cliff is how steep the ground has to be to count as one.
- Keep off metal and Keep off starts are how far they stay from metal spots and start positions. A team with no place under Start positions counts where the map's `mapinfo.lua` has it. If you removed every start position, the project says that the map has none, and `mapinfo.lua` does not count.
- Keep off ramps and paths leaves the flat middle of each [ramp](#ramps) and [path](#paths) bare, with 16 elmos beside it.
- Keep away from other features leaves room for what you placed and for the features of the other rules. The rule that is higher in the list goes first. Between two rules the larger Spacing counts.

A change of the map does not move the features elsewhere. If you raise a hill, features go or come on the ground that changed, and for rocks near a cliff as far round it as Near a cliff says. Next to those, features of the rules further down the list can go or come too, if they keep away from other features. All others stay in their place. [Map size](#make-the-map-larger-or-smaller) takes them along with the ground. If the map loses its symmetry with that, or gets another one from a copy of itself, the features on the other sides change, so select Make them mine first if you want to keep them.

With a [symmetry](#symmetry) all sides get the same features, whether Mirror what I place is on or off. A place is left out on every side if it is no good on one of them.

To clear a place that you want to build on, use [Keep a rule off](#keep-a-rule-off) with Features. One area counts for all rules. What you placed yourself stays there.

You cannot select or move the features of a rule. Select Make them mine to turn them into ordinary ones. That takes the rule away and leaves the other rules as they are. Undo brings the rule back.

Features that you place by hand are never moved. If your project has a features file, the first rule takes its features into the project in the same step. A list for a feature placer that you wrote yourself stays as it is, and so do its features. The panel says how many there are, because the 3D view does not show them once there is a rule. Lines of the file that cannot be read are listed before that, because they are not on the map from then on.

A new rule for trees has a larger Spacing on a map above 16 by 16, so that it does not make too many. The engine has room for 32,000 features on a map. Those you placed, the walls of rooms, those on the points of overlays and the wrecks of a match all count. If the rules would go over that they make none, and the list of problems says so. Compile then stops until you raise a Spacing or lower a Density, unless you chose Do not write them. Above 12,000 features a match gets slow, so the section and the list of problems warn you then.

The rules need a Min height and a Max height under Terrain. Without them Compile stops and says so.

### The action bar

The action bar runs the steps that turn the project into a map players can use. In a narrow window its buttons are icons. Hold the pointer over one to see its name.

- The run state at the left says whether the map is compiled, and when. Select it to open the output drawer, which shows the compiler's messages and what each step wrote. Compile opens the drawer too, and shuts it again when it worked, unless you had it open.
- The number beside the warning triangle counts the problems with the map. Select it to list them. Show takes you to each one. A warning lets you carry on. An error turns off Package, Publish and Test play until you fix it.
- Compile builds the `.smf` and `.smt` in the output folder. It is off while the main texture, the output folder or the output name is missing. Its tooltip says which, and Show in the list of problems takes you there. It also writes the two lobby pictures beside them, `<name>.jpg` and a small `<name>.png`.
- Write writes the map's other files into its folder: `mapinfo.lua`, a sky, the ground detail textures, and the features Lua, Zero-K layout file, start boxes and map options when you have chosen them, and the point overlays when the map has any.
- Package puts the map into an archive in its output folder, named after the output name. The arrow beside it opens a menu with the package format, Publish, Install and Show in folder. The format is `.sd7` unless you pick `.sdz`. An `.sd7` is smaller and takes longer to write.
- Publish sends the packaged map to the hub, with its details, minimap and height, metal and type pictures. It shows what will be sent and what the hub already has before anything is sent. You need to be signed in to the hub.
- Install copies the package into your maps folder, so games can load it.
- Show in folder opens the output folder.
- Test play does every step it needs, compile, write, package and install, then starts a match on the map. The arrow beside it picks the Game, the AI to play Against, or Look around alone.

Coilbox keeps what you filled in when you leave the page or close coilbox.

#### The ground picture that Compile makes

With anything on the ground, Compile draws it all on one copy of your texture, `coilbox-ground.png` in the project folder, and compiles that. From the bottom to the top these are the cover and the rules of Automatic ground, terrain tiles, the painted sea floor, patches, ramps and paths, paint, and marks.

After a change, Compile draws only the part of the map that changed, as a band from its west side to its east side. If you change two things, the band goes from the northernmost to the southernmost. Moving a patch, a tile, a mark or a stroke of paint is such a change. A new texture, another cover, another rule or a new height range changes all of the ground, so all of it is drawn again. Compile also draws all of it if you delete or edit `coilbox-ground.png`.

Cancel leaves the picture of the last compile as it was.

Earlier versions of coilbox left a picture for each kind of thing: `coilbox-materials-ground.png`, `coilbox-tiles-ground.png`, `coilbox-sea-ground.png`, `coilbox-patches-ground.png` and `coilbox-texture.png`. Nothing uses them now. Coilbox deletes the first four when you next open the project, if the record beside each one says that coilbox wrote it and it has not changed since. A project that you copied brings its records with it, so its pictures can go too. Earlier versions kept no record of `coilbox-texture.png`, so that one stays until you have compiled the map with marks on it and opened the project again. A file that any of your projects uses always stays.

## Decompile a map

Decompiling takes a map apart into its images, so you can change a map or see how one was made.

1. Open Mapping tools > Decompile.
2. Choose the map. Select Browse to pick a `.smf`, `.sdz` or `.sd7` file, or drag the file onto the window. For a map that is a `.sdd` folder, select Pick a .sdd folder….
3. Select Decompile.

Take chooses what to write: Everything, Everything but the ground picture, or The minimap only. With Everything, Extract mip levels also writes `mip1.png`, `mip2.png` and `mip3.png`, the ground texture at half, quarter and eighth size as the map holds it. It is ticked at first, so that a map you compile again still looks the same from far away. On Tumult, which is 14 by 14, the three take 25 MB beside a `texture.png` of 69 MB. A map that you decompiled without them has to be decompiled again to get them.

The images go into the folder that holds the map's `.smf`:

- A `.smf` file is decompiled where it is.
- A `.sdz` or `.sd7` archive is first unpacked into a folder beside it, with the same name ending in `-edit.sdd`. The images go inside that folder. The copy's `mapinfo.lua` gets `-edit` on the end of its version, so `Acidic Quarry 5.17` becomes `Acidic Quarry 5.17-edit`. That keeps your copy apart from the original in lobbies and map lists. The original archive is not changed. If the `-edit.sdd` folder is there from an earlier decompile, coilbox asks before it writes over the files in it. Files with other names are kept.
- A `.sdd` folder is decompiled in place.

Cancel stops the decompile at any step and leaves your files as they were before it. The unpacked folder is deleted, unless you had an `-edit.sdd` folder from before, which keeps everything it held.

Files that are there already are replaced only when the decompile has finished. If one of them is read only, the decompile stops before it starts and names the file. Until it ends, coilbox works in a folder whose name starts with a dot and has `coilbox-decompile` in it. If coilbox is closed part way, that folder stays, and the next decompile of the same map deletes it. A folder that an error message says was kept is yours to move or delete.

When it finishes, a 3D view of the map appears on the right. Under it, the page shows where the images went, the map's name, version, description and author, its minimap, a playability panel and the decompiler's output. The map's settings are shown read only, in the same sections as the Compile page.

- Show in folder opens the folder with the images.
- Recompile opens the map on the Compile page, with its images and its `mapinfo.lua` settings filled in. Check Output name before you compile. If the map has point overlays, take them into the project with the [Points](#use-the-overlay-files-that-a-map-already-has) tool.

You can also start from a map you already have. Open Library > Maps, select the map, then select Decompile. Create from existing map on Mapping projects does the same.

### Decompile a folder of maps

Select Pick a folder of maps… to take apart every `.smf`, `.sdz` and `.sd7` in a folder in one run. Each map gets its own row with its progress. Show draws a finished map on the page, and each one is added to Projects. A map whose output folder is already there is reported as failed, so your edits are never overwritten. Cancel stops after the map in progress.

## Settings

Open Settings, then Advanced > Map compiler.

- Compression is the compression type a new map starts with.
- Remember folders starts each Browse in the folder you used last time.

Tools shows whether coilbox can find its two compiler programs, as Found or Missing. mapcompile compiles and mapdecompile decompiles. If one is missing, its page shows a warning and the tool cannot run.

## Map making guides

The engine and the compiler have their own guides. They cover the map format in more detail than this page.

- [Mapping wiki](https://springrts.com/wiki/Mapdev:Main) is the engine's map making guide. It covers every image, `mapinfo.lua` and how to package a map.
- [Beginner guide](https://springrts.com/wiki/Mapdev:Tutorial_Simple) walks through making a first map.
- [mapinfo.lua](https://springrts.com/wiki/Mapdev:mapinfo.lua) lists what a map's `mapinfo.lua` can set.
- [MapConvNG](https://springrts.com/wiki/MapConvNG) is the compiler's guide on the wiki.
- [SpringMapConvNG](https://github.com/tomjn/SpringMapConvNG) is the compiler's source and releases.
