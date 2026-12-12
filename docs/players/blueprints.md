# Base blueprints

A blueprint is a layout of buildings that you draw once and put down wherever you like, such as an opening, a wall or a corner of factories. It has no map and no team. Each blueprint belongs to one game, because it names that game's buildings. Inside a match, the coilbox widget lists your blueprints and gives the orders to your builders.

Open your blueprints from Library > Blueprints in the sidebar.

## The Blueprints page

The page is called Base blueprints. Each blueprint shows a small drawing of its layout, its name, how many buildings it has and the game it is for.

- A blueprint that says build order is built in a set order. See [Set a build order](#set-a-build-order).
- The line with an icon says where the blueprint came from, for example From a shared code, From the hub or Saved in game.
- "That game is not installed here" means you do not have the blueprint's game. You can still keep and share it.
- Select a blueprint to open its page.
- The menu at the top right of each blueprint has Rename and Duplicate.

When your blueprints are for more than one game, a list above them picks one game or Every game.

Next to the list is a Terrain changes switch for the game you picked. It also shows when all your blueprints are for one game. See [Which games support terrain changes](#which-games-support-terrain-changes).

The buttons at the top of the page are:

- Open a pack, which reads a file holding many blueprints. See [Open a pack](#open-a-pack).
- Save a pack, which writes some of your blueprints into one file. See [Save a pack](#save-a-pack).
- Widget, which installs the widget that lets you use blueprints in a game. See [Install the widget](#install-the-widget).
- Import, which reads a blueprint someone shared. See [Import a blueprint](#import-a-blueprint).
- New blueprint, which starts an empty one.

## Make a blueprint

1. Select New blueprint.
2. Type a name. If you leave it empty, the blueprint is called Untitled blueprint.
3. Pick the game whose buildings you want to use.
4. Select Make it.

The new blueprint's page opens, ready for buildings. You can also save a base you built during a match. See [Save a base from a game](#save-a-base-from-a-game).

## A blueprint's page

The name, the game and the number of buildings are at the top. Blueprints at the top left goes back to the list.

Under them is a flat build grid with the buildings drawn on it. There is no map, because a blueprint is not tied to one. Drag or middle drag to pan, right drag to turn the view and scroll to zoom.

When the blueprint's game is installed, every drawing of it colours buildings the same way the in-game widget does.

Every change saves itself a moment after you make it. There is no save button.

### Add, move and remove buildings

1. Select Pick a unit and choose a building.
2. Click the grid to put one down. Keep clicking to put down more.
3. Press Escape to stop placing.

Drag a building to move it. Select a building to show two buttons beside it. Turn gives it a quarter turn, and Delete removes it. Click bare ground to deselect. Undo and Redo are at the top right of the grid.

The button with the blueprint's name opens a box where you can rename it.

### Change the ground

In a game that can make terrain changes, such as Zero-K, a Terrain button sits next to Pick a unit. Select it to show the terrain toolbar. No tool is picked until you pick one:

- Wall: click points along a path.
- Area: click the corners of an outline, or drag a rectangle. A click on the first corner also finishes it.
- Ramp: click the low end, then the high end. The ramp is made on the second click.
- Smooth: draw an area the same way as the Area tool. It evens out the ground inside.

Enter, a double click, a right click or Done finishes the change you are drawing and puts the tool down. Escape throws the change away, and a second Escape puts the tool down. Cancel does both. Points snap to the 8 elmo grid the game changes the ground on.

The toolbar sets what the change is made with, before you start drawing or while you draw:

- Raise or Level, for walls and areas. Raise adds the height to the ground under each point. Level makes the ground that height above the point you hold the blueprint by. A wall starts as Raise and an area as Level.
- Height, in elmos. A negative raise digs. A wall starts at 40 and an area at 0.
- Width, Low end and High end, for ramps. A ramp starts 64 elmos wide and climbs 40 elmos.

The grid rises and dips the way the changes leave it, slopes included, and a change you are drawing shows on it before you finish. Buildings stand on the ground the changes leave.

Select a change to show its buttons beside it: Raise or Level, Height, the ramp's Width and ends, and Delete. Drag a change to move it, and drag a corner to reshape it. Click the dot in the middle of a side to add a corner there, and right click a corner to remove it.

The tools stop at Zero-K's limits rather than make a change the game would refuse: a wall of more than 700 points (one every 16 elmos), an area wider or deeper than 2,000 elmos, more than 2,500 points in one change, and a ramp shorter than 64 or longer than 3,000 elmos, or narrower than 48 or wider than 1,600. A note says which limit stopped it.

The toolbar also has the game's terrain changes switch. Turning it off hides the Terrain button, and the Blueprints page has the switch to turn it back on.

A blueprint can be terrain changes alone, with no buildings.

### Set a build order

At first the buildings are in the order you clicked them. To say what gets built first:

1. Select Build order.
2. Turn on Build these in this order.
3. Use the arrows beside each building to build it sooner or later.

A blueprint with terrain changes lists them first, each with a mountain icon, because a building cannot be raised or lowered once it is built. The arrows move a change sooner or later among the changes, and a building among the buildings.

Watch it go up plays the layout being built one step at a time, terrain changes included. Copy as a build order copies the buildings.

### Try it on a map

Select Try it on a map, then Choose a map. The blueprint is drawn on the real ground, so you can see which buildings the terrain would refuse. Nothing you do here changes the blueprint. Done with the map puts the view away.

### The other buttons

- Convert swaps the buildings for another side's, in a game with more than one side. Pick the side in Say this blueprint in, check the suggested swaps, then select the Convert button at the bottom.
- Duplicate makes a copy and opens it, so you can change the copy.
- Share gives you a code, a link and a file to send. See [Share a blueprint](#share-a-blueprint).
- Delete removes the blueprint after you confirm.

## Use a blueprint in a game

A widget runs inside the game and lists your blueprints there. You install it once.

### Install the widget

1. On the Blueprints page, select Widget.
2. Select Install widget.

The panel says where the widget goes and whether it is up to date. When coilbox has a newer widget, the button says Update widget. Remove widget takes it out again.

The widget panel opens by itself the first time you start a match. If it never appears, press F11 in the game and check that Coilbox blueprints is turned on.

### Place a blueprint

1. Start a match in the blueprint's game.
2. Open the panel. Select the Blueprints button on the right of the screen, or type /coilbox_blueprints in the game's chat.
3. Select one or more builders.
4. Select a blueprint in the list. Its buildings follow the cursor, which holds the building nearest the middle. A building the ground will not take is marked with dark stripes and a dashed red outline.
5. Press [ or ] to turn it, F to flip it side to side or G to flip it top to bottom. It turns and flips around the building under the cursor. A blueprint with an extractor or a geothermal plant is held by that building instead, and jumps onto a metal or geothermal spot when the cursor is near one, with the rest of the blueprint around it. This works in any game. Shift+[ and Shift+] switch to the previous or next blueprint.
6. Left click to place it.

While you place a blueprint, a second panel opens beside the first. It shows what the blueprint costs and how long your selected builders take to build it. Its buttons do the same as the keys, and each is labelled with the key that does it.

The Builders buttons in that panel choose how the work is shared:

- Together gives every builder every building, so they help each other with each one in turn. In most games this finishes soonest.
- Split up gives each building to one builder, the nearest one, until each has its share. Use this in games such as Splinter Faction, where only one builder can work on a building at a time.

The game remembers your choice for each game.

Each builder you selected is ordered to build the buildings it can. Right click or Escape puts the blueprint away without placing it. Hold Shift when you click to add the orders after what the builders are already doing, and to keep the blueprint on the cursor for another copy. Drag to lay copies in a line, each touching the last, and let go to place them.

A building that would sit partly off the map is marked like one the ground will not take, and is not ordered.

You can only pick up a blueprint your side can build. A blueprint with another side's buildings, such as one recorded by a player on the other faction, shows how many in its row and stays under the All tab.

A building your side only gets by upgrading another, such as a Tech 2 factory that starts as a Tech 1 factory, is placed as the building it starts from. The row says how many buildings you then need to upgrade.

### Which games support terrain changes

Coilbox switches terrain changes on for a game that has the `terraunit` unit, which Zero-K's terraform gadget needs. Zero-K has it. Beyond All Reason, Splinter Faction and Metal Factions do not, so the switch starts off for them. You do not have to change anything for this.

The Terrain changes switch is on the Blueprints page, next to the game list, once you have picked a game. It is also on the page of a blueprint that has terrain changes. Each game keeps its own setting. Turn it on for a game built on Zero-K's code that renamed `terraunit`, or off for a game that has it and where you do not want terrain changes.

Turning the switch off never removes anything. While it is off, a blueprint shows as a flat one: its terrain changes are hidden on its card and page and in the editor, and its buildings stand on flat ground. It keeps its terrain changes, and they stay in a share, a pack and an export. Turn the switch back on and everything is as you left it.

For a game that cannot make terrain changes, the card and the blueprint's page say how many it cannot make, for example "3 terrain changes this game cannot make". A blueprint with only terrain changes stays in your library and can be shared, but has nothing to place in that game.

The widget in a match decides for itself from the builders you have selected, so this switch does not change what happens in a match. See [Place terrain changes](#place-terrain-changes).

### Place terrain changes

A blueprint can hold terrain changes, such as a wall raised from the ground or a flattened pad. Only Zero-K can make them in a match. In any other game the widget places the buildings and leaves the terrain changes out.

In Zero-K your builders make each terrain change in the blueprint's order, and build the buildings after it once it is done. A turret on a raised wall is built when the wall is up. A blueprint with terrain changes and no buildings is placed the same way.

When your selected builders can terraform and the blueprint has terrain changes, the placing panel has a Terrain row beside Builders, with On and Off. Off places the buildings only. The widget remembers your choice for each game.

While you place it, the ground the terrain changes leave shows on the map as a see-through surface over the ground, green where it rises and red where it is dug, with a green wire grid on it and a cyan grid on the ground under it. The surface includes the slopes Zero-K adds round a raised or dug area, and stops where a slope would reach a building. A small white number says how much each change moves the ground, for example +112 or level +24. A building that would stand on a slope is marked like a building the ground refuses. It is still ordered. The preview shows only when the match can terraform and Terrain is On, and the same preview shows for a plan.

The cost under the blueprint's name adds the terraform. Its metal is the estimate Zero-K shows for the same terraform once you place it, and its time is the work over the build power of the selected builders that can terraform. The time is a little short of a real match, which also has builders walk to the work.

- Heights in a blueprint are measured from the ground under the building the cursor holds, at the moment you click. A blueprint with only terrain changes is held by its origin.
- Together gives every terrain change to every selected builder that can terraform. Split up gives each change to the nearest of them.
- Shift adds the changes after what the builders are already doing, as it does for buildings.
- With no builders selected, a plan keeps its terrain changes. Building the plan sends them.
- A terrain change with any point off the map is not ordered. The message says how many.

The widget works out in each match whether terraform is available, from the commands your selected builders have. A mission can switch it off. When it is not available, or Terrain is Off, the widget places the buildings and the message says how many terrain changes it skipped. You cannot pick up a blueprint of terrain changes alone then. Its row says "no terraforming here" or "Terrain is off", and it stays under the All tab.

### Plan a base ahead

You can place a blueprint with no builders selected. It stays on the map as a plan, drawn the way it looked while you placed it, and only you can see it. Place as many as you like. When you have the builders, select them and point at a plan. The building under the cursor gets a white outline, and the cursor shows whether they can build it. A building they cannot build is crossed out. Right click to build that building. Hold Shift to outline the whole plan, and right click to build all of it after whatever the builders are already doing. Right click a plan with nothing selected to remove it.

If the panel is in the way, drag the BLUEPRINTS tab somewhere else. Close to the edge of the screen, it snaps to the edge. Against an edge, the tab stays on the panel's other side, and selecting it closes the panel. Away from the edges, drag the panel by its title, and close it with the button at its top right or by selecting the title. If another panel of the game is in the way, it slides up or down the edge to a clear spot. The game remembers where you put it.

Each blueprint shows a small drawing of its layout. Buildings that make energy are yellow, buildings that build are green, and buildings with weapons are red. The marks on the ground use the same colours while you place it.

The two buttons at the bottom right switch between a list and a grid of drawings. In the grid, point at a drawing to see its name and buildings under the grid.

When a tab holds more blueprints than fit, the arrows next to those buttons turn the page. The mouse wheel turns it too.

The panel only lists blueprints for the game you are playing. It has three tabs:

- Now shows blueprints your selected builders can build all of.
- Partial shows blueprints they can build some of.
- All shows every blueprint for this game.

Under each name is where it came from, how many buildings it has and any buildings this game does not have.

If your builders cannot build every building, the rest stay on the map as a plan too. The panel says how many buildings your plans hold. Select builders, then select Place to build them all, or Dismiss to remove every plan.

You can bind other keys. Type /bind followed by a key and an action in the game's chat, for example /bind q coilbox_blueprints_rotate_left, or add the same line without the slash to uikeys.txt. The actions are:

- coilbox_blueprints opens and closes the panel
- coilbox_blueprints_rotate_left and coilbox_blueprints_rotate_right turn the blueprint
- coilbox_blueprints_flip_x and coilbox_blueprints_flip_z flip it side to side and top to bottom
- coilbox_blueprints_prev and coilbox_blueprints_next switch blueprint
- coilbox_blueprints_save saves the selection
- coilbox_blueprints_save_ground starts Capture

The widget only takes these keys while you place a blueprint, so the rest of the time F still means fight and G still means guard. Some games use [ and ] for their own keys, so those keys may not reach the widget. Bind other keys to the actions in that case.

### Save a base from a game

1. Select the buildings you want to keep.
2. Select Save as blueprint at the bottom of the panel.

Or capture an area without selecting anything:

1. With nothing selected, select Capture at the bottom of the panel. It stays lit and the cursor changes while it waits.
2. Drag a box over the buildings on the map. Your buildings inside the box are outlined while you drag.

Right click, press Esc or select Capture again to stop without saving.

The blueprint is named after what is in it, for example "2 Solar Collector, Light Laser Tower". It shows up on the Blueprints page the next time you open it with no game running. It is marked Saved in game.

In a game with terraform, such as Zero-K, a Terrain switch sits next to the button. While it is on, the save also takes the ground you changed under and round the buildings, so a wall you raised with turrets on it is saved as the wall and the turrets. Ground changes that touch the buildings are followed to their end, and ground changes with untouched ground between them and the buildings are left out. A box with ground changes and no buildings saves the ground inside it, named for what it holds, for example "Raised ground, dug ground". Either way the blueprint is marked Saved from the ground. Turn the switch off to save the buildings alone. Games with no terraform, such as Beyond All Reason, have no switch and never save the ground.

The game keeps no record of the shapes you drew, only the ground they left. So the widget works the shapes out from the ground: each area raised or dug by about the same height becomes one raise step, and the slopes round it are left out because the game makes them again when the step is placed. Detail is lost on the way. Ground levelled flat across a slope comes back as steps of different heights, for example. Open the blueprint in the editor and check it before you use it.

### Which games it works with

The widget loads in games that load widgets from your content folder. It has been checked with Splinter Faction, Metal Factions and Zero-K. It has not been checked with Beyond All Reason.

Zero-K only loads widgets from your content folder once it has saved its settings, which it does when the game closes. So the widget appears from your second Zero-K match, not the first.

Beyond All Reason has its own blueprint tool. The widget reads that tool's blueprints, and lists them marked BAR. To use your coilbox blueprints with the Beyond All Reason tool, write them into its file. See [Save a pack](#save-a-pack).

### Games that switch user widgets off

Some games, such as Splinter Faction, load widgets from your content folder only when their `allowuserwidgets` game option is on, and ship with it off. The same goes for every widget on the Widgets page, including the Skeleton widget. Whether coilbox turns it on depends on how you start the game:

- A singleplayer battle: coilbox turns the option on when the game has it and you have installed a coilbox widget. If you set `allowuserwidgets` yourself under Game options, coilbox uses your choice, so setting it to Off keeps widgets out.
- Test in game in the unit builder: coilbox installs the Skeleton widget, turns `allowuserwidgets` on for games that ship it off, and starts the match with the unit's skeleton shown.
- A battle you host: coilbox leaves the option alone, because it changes the rules for everyone in the room. Turn it on in the battle's options if you want widgets in that game.
- A battle someone else hosts: you cannot change the option. If the host leaves it off, the widget does not load, even when it is installed. The game's log then says it skipped user widget files.

## Import a blueprint

1. Select Import on the Blueprints page.
2. Paste a blueprint code into the box and select Read it, or select Read a file… to open a blueprint file.
3. Check what coilbox says about it. It tells you which game the blueprint is for and whether your copy of that game has its buildings.
4. Select Add to my library. If the game does not match, the button says Keep it anyway.

If every building in it belongs to one side and the game has other sides, coilbox offers Keep it as that side or Take it as another side before you add it.

A coilbox link to a blueprint opens the same box with the code already in it, after you confirm.

### From the hub

1. Select Coilbox hub in the sidebar.
2. Select Base blueprints to show only blueprints.
3. Open one and select Import.

Coilbox opens the Blueprints page with the blueprint read in. Select Add to my library. The blueprint's page then has a See it on the hub link.

You can also browse the hub website at [hub.coilbox.org](https://hub.coilbox.org).

### Open a pack

A pack is one file holding many blueprints, such as Beyond All Reason's own blueprints file or a file somebody posted.

1. Select Open a pack.
2. Select Open a file… and choose the file.
3. Under Read them against, pick the game the blueprints were drawn in.
4. Tick the blueprints you want. A button such as Tick the 12 that fit ticks every one your game can place.
5. Select Add to my library.

Coilbox never changes the file you opened.

## Share a blueprint

Select Share on a blueprint's page.

- Copy code copies a code. Anyone who pastes it into Import gets the blueprint.
- Copy link copies a coilbox link that opens the blueprint in coilbox. A very large blueprint is too long for a link, so this button does not appear.
- Export as file saves the blueprint as a file.

### Publish to the hub

The bottom of the Share drawer is about the Coilbox hub. If you are not signed in, select Sign in with Discord, or select Copy code & open hub to finish on the hub website.

Once you are signed in:

1. Type a title. A description and tags are optional.
2. Select Publish.

Anyone browsing the hub can then find and import it. Copy link and View on the hub then point at its page on the hub.

## Save a pack

Save a pack writes some of your blueprints into one file, for a game's own blueprint tool or for somebody else.

1. Select Save a pack on the Blueprints page.
2. Tick the blueprints you want. Tick every one ticks them all.
3. Choose where they go.

A button such as Write 3 blueprints into a game's file puts them into the game's own blueprints file, which Beyond All Reason's blueprint tool reads. Coilbox opens the file where your engine keeps it, and copies the file before it changes it. A blueprint with the same name as one already in the file replaces it. Close the game first, because this button is turned off while a game is running.

Save them as a file to share writes a new file you can post. Others open it with Open a pack.
