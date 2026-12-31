# Make a map of rooms

This guide makes one small indoor map, from an empty project to a match on it. You draw rooms, join them with halls, add doors and give the floors something to look at. You do not need any other program, and you do not need to have made a map before.

The map is Docs Station, for two players. Each starts in a hangar. A hall leads from both hangars to a control room in the middle, and another one goes from there to an open deck with a vent. All of it hangs in space.

Mapping tools is hidden until you turn it on. Open Settings, then General, and under Tools turn on Mapping tools.

To look at a finished map first, start a project from Sample map in place of Blank map. There are two, for two players each:

- Military base over a canyon has a player on each cliff and a base hung between them. It has open decks, a cargo gate, lower decks and a silo.
- Flagship in space has a player on each side of the ship. It has a reactor with a core, an energy barrier, engines and a bridge.

Both are ordinary projects. Select a room, a door or a prop in one to see how it is made, and change what you like.

[Rooms](mapping-tools.md#rooms) says what each button and field of the tool does. This guide uses only some of them.

## 1. Start a project

1. Open Mapping tools > Projects, and select Start a new project.
2. Under Start from, choose Blank map.
3. Type Docs Station in Map name. Coilbox makes a folder of that name inside Location.
4. Leave Width and Height at 8, and Ground height at 100.
5. Select Create project.

The map opens as flat ground in the 3D view, which is called the stage. The buttons down the left side are the tools, and the panel on the right holds the settings, with those of the chosen tool at the top. Hold the pointer over a button to see its name.

6. Open Symmetry, near the top of the panel, and select Left to right. Leave Mirror what I place turned on.
7. Select Look from above, at the top left of the stage. North is now at the top.

A dashed line shows the middle of the map. You draw the left half, and coilbox makes the same on the right.

The line at the bottom left of the stage gives the place under the pointer. x goes from 0 at the left edge to 4096 at the right, and z from 0 at the top to 4096 at the bottom. The numbers are in elmos, the engine's unit of length. This guide uses them to say where things go. Rooms snap to a grid of 64, so you only have to be near.

## 2. Draw two rooms

1. Select the Rooms tool, or press W. Room is on in the panel, with Walled under it.
2. Drag from x 384, z 1408 to x 1344, z 2688. That is the hangar. Its walls and its size show while you drag, and its copy appears on the right.
3. Drag from x 1664, z 1600 to x 2432, z 2496, across the dashed line. That is the control room. It gets no copy, because it lies the same on both sides.

You now have three rooms with walls round them. A walled room stops sight and shots, however high they fly. Nobody can get in or out yet, and the number beside the warning sign at the bottom goes up. Select it to read why. Step 3 puts that right.

If a room comes out wrong, select Undo at the top of the tools. You can also choose Select in the panel, click the room, and drag one of its sides or corners.

![Two hangars and a control room between them, drawn as rooms with walls, and a dashed line down the middle of the map.](/screenshots/make-an-indoor-map/01-rooms.jpg)

## 3. Join them with a hall and a door

1. Select Hall, and choose 256 under Width.
2. Drag from x 1024, z 2048, inside the hangar, to x 2048, z 2048, inside the control room.

The hall opens the walls at both ends, and its copy does the same on the right.

3. Select Door, and choose 192 under Width and Open under State.
4. Point at the hall between the two rooms, at about x 1504. The door shows where a click would put it. Click.

You have rooms with a door between them, and you could play on this already.

![A hall between the hangar and the control room, with an open door across it.](/screenshots/make-an-indoor-map/02-door.jpg)

How wide a way is decides who gets through:

- 96 lets units through that are up to 96 elmos wide. A Splinter Faction commander starts at 48 and grows past that to 112.
- 192 lets every unit of Splinter Faction through, also its largest walkers and aircraft.
- 320 is a cargo door. In a hall it needs a Width of 384.

Aircraft obey walls too. Gunships fly low in a room, and planes park on the floor. When you order a plane out, it moves through the doors and takes off outside. No aircraft crosses a wall, so an aircraft built in a room needs open doors all the way out.

A door stays in the State you give it for the whole match, unless a mission moves it. So use Shut only on a map for a mission. A shut door stops units, sight and shots. A Barrier stops units and shots, and players see through it. A Broken door is always open.

## 4. Add a deck

A deck is a floor without walls. Units see and shoot across it, and aircraft fly over it as they do outside.

1. Select Room, and choose Deck.
2. Drag from x 1664, z 576 to x 2432, z 1152.
3. Select Hall, and choose Walled. Leave Width at 256.
4. Drag from x 2048, z 1088 on the deck to x 2048, z 1728 in the control room.
5. Select Door, and click that hall at about z 1376.

The deck lies on the ground of the map for now.

![An open deck north of the control room, with a hall that joins the two.](/screenshots/make-an-indoor-map/03-deck.jpg)

## 5. Choose a style, and what lies below

1. Under Style, choose Flagship.

The walls, the floors and the light all change. Style is one look for all rooms of the map. You can try the other three at any time, because nothing that you drew changes.

2. Select Open space round the rooms.

The ground of the map goes, and stars show under the deck. Floor height goes to 400, so that the drop is deep. Nothing can walk over the edge of a deck.

![The station over a sky of stars, with gold walls, and Style and Below in the panel.](/screenshots/make-an-indoor-map/04-space.jpg)

The button is gone now, and Below is in its place. For this style means Space for a Flagship. For the other styles it means Haze or Lower decks:

- Haze is a dark drop that glows softly.
- Lower decks shows other decks far down. The floors have to be at least 200 elmos above the lowest land.
- The land keeps your own ground, only lower. Use it for a base beside a cliff.

Other pieces puts other wall panels and machines along the rooms. Select it until you like what you see.

## 6. Give each room a use

1. Choose Select in the panel, and click the hangar.
2. Under Use, choose Hangar.
3. Click the control room and choose Command. Click the deck and choose Storage.

The walls change to suit. A command room gets screens, and a storage deck gets crates. The copy of the hangar changes with it.

## 7. Draw a zone and add a number

A zone is a part of the floor in another material. A marking is paint.

1. Select Zone. Choose Hexagons under Kind, and Circle under Shape.
2. Drag from the middle of the control room outwards for about 256 elmos. The circle starts at the exact middle if you begin within 32 elmos of it.
3. Choose Select, and click the hangar.
4. Select Add to the floor, and then Code. A1 appears near the middle of the floor.
5. Type B7 in Code and press Enter. Drag the marking to where you want it.

The hangar on the right shows B7 too, and it is not mirrored, so you can read it.

![A circle of hexagons on the floor of the control room and B7 in the hangar, with the list of what lies on the floor in the panel.](/screenshots/make-an-indoor-map/05-floor.jpg)

The list in the panel has all that lies on the floor of the room. Point at a row to see where it is. To change the paint of a room back, choose Automatic under Markings.

## 8. Place metal and a vent

1. Select the Metal tool, and type 2 in Metal.
2. Click three corners of the hangar: x 576, z 1632, then x 576, z 2464, then x 1152, z 1632.

Each spot becomes a socket in the floor with clamps and lumps of metal round it. The side without lumps is where a builder comes in. A spot needs 128 elmos of floor to each side, and it cannot be in a hall or a doorway.

3. Open Metal in the panel and check that Maximum metal is empty. Each spot you placed is then one spot in the game.
4. Select the Features tool, then Place. Open Pick a feature and choose GeoVent.
5. Click the deck at x 2048, z 800. Press Escape to put the vent down.
6. Click the vent, and type 2048 in X in the panel. A vent beside the dashed line has a copy on the other side of it, and the two would be in each other's way. One on the line has no copy.

![Three metal spots in the hangar, each a socket with clamps round it, and a vent on the deck.](/screenshots/make-an-indoor-map/06-metal.jpg)

Some games, such as Splinter Faction, scatter metal at random over every map. When coilbox starts a match on a map with rooms, it asks such a game for your spots. If somebody hosts your map elsewhere, they have to set Placement Algorithm to Map Defined.

## 9. Set where players start

1. Select the Start boxes tool.
2. Drag a box over the hangar.
3. Select Add start point, and click the floor of the hangar at x 960, z 2048. Press Escape.
4. Select Use the start points as start positions.

Markers 1 and 2 stand in the two hangars.

![A start box over each hangar, with start markers 1 and 2.](/screenshots/make-an-indoor-map/07-starts.jpg)

Both players have the same map in front of them, so it is fair. Half turn is fair in another way. In the sample map over the canyon, the silo in the north is nearer to player 2. Its copy in the south is nearer to player 1 by just as much.

## 10. Furnish the rooms

Do this after the metal and the starts, because the props stay clear of both.

1. Select the Rooms tool, choose Select, and click the hangar.
2. Select Furnish. Do the same in the control room and on the deck.

Props stand along the walls: crates in the hangar, consoles in the control room. A way 96 elmos wide stays free from door to door. For larger units, look at the room afterwards and delete what is in their way.

![Crates along the walls of the hangar, with the way to the door left free.](/screenshots/make-an-indoor-map/08-furnish.jpg)

The props are ordinary features from now on. Use the Features tool to move or delete one, or to add another. Pick a feature starts with a group called Indoor pieces, which has the machines, medallions and engines that ship with coilbox. To make a piece yourself, read [Make your own piece for an indoor map](make-an-indoor-piece.md).

## 11. Check and compile

1. Look at the number beside the warning sign at the bottom. If there is one, select it. Show takes you to each problem.
2. Open Ground texture in the panel. Leave the minimap empty, and Compile makes one that shows the walls, the doors and the metal. If you would rather have a picture of the 3D view, select Make from the 3D view. Tick With features to have the props on it.
3. Select Compile.

Compile makes the ground under the rooms and puts the walls on the map. The run state at the left says when it is done.

![The compiled station, with no problems in the action bar.](/screenshots/make-an-indoor-map/09-compiled.jpg)

The style gave the map its light. In Splinter Faction the weather also matters: rain, fog and night. Compile asks the game to keep them out of the rooms, which works in versions with [this change](https://github.com/SplinterFaction/SplinterFaction/pull/26). Versions up to 0.2.26 do not have it. There it rains in the rooms and night falls, and a player can switch that off with Weather in the graphics options. The glow of the lamps does not come from the sun, so a room with enough lamps looks good at night too.

## 12. Play it

1. Select the arrow beside Test play.
2. Choose the Game and the AI to play Against, or turn on Look around alone.
3. Select Test play.

The match starts in the hangar. Send a unit through the door to the control room, and look at what it can see from there. Quit the game to come back.

![The hangar in a match, with a few units on its floor.](/screenshots/make-an-indoor-map/10-match.jpg)

To give the map to others, see [Package and publish](make-a-map.md#_10-package-and-publish).

## 13. Use it in a mission

A mission can open and shut the doors, so a map like this suits one well. A locked door can wait for the player to win a fight, or shut behind them.

1. In the Rooms tool, choose Select, click each door that the mission needs and give it a Name, such as Gate. Compile the map again, then Package and Install it.
2. In Settings > General, turn on Mission builders.
3. Set up a skirmish on the map in Play > Singleplayer, and save it as a preset.
4. Open Campaign builder > Scenarios, select New scenario, and choose your preset with From preset.
5. The map scene draws a bar across each door. Click one and select Use in the mission.
6. Set how the door starts, such as shut. The map keeps it open for skirmishes.
7. Add a trigger with the action Open door, and a condition such as a zone that the player has to hold.

![A door selected on the map of the scenario editor, with how it starts beside its name.](/screenshots/make-an-indoor-map/11-mission-door.jpg)

There is a mission to play and take apart, on the sample map over the canyon: [Stop the launch](scenarios.md#play-the-indoor-example). Its doors open as you win rooms, and one shuts behind you.

[Doors](scenarios.md#doors) and [Triggers](scenarios.md#triggers) in the scenarios guide have the details. A door goes by its name in the map project, and stays connected if you move it and compile again.
