# Operations

Operations is where you play [Galactic conquest](conquest.md) and [Warpath](warpath.md). Every conquest, every warpath run and every hand-made map you can play is a card on one page, with a picture of its own map. Open it from Play > Operations in the sidebar.

- In a conquest you hold the map and take every enemy capital, one battle at a time.
- In a warpath you cross a map once, with no way back, until you beat the boss or run out of health.

Operations needs an engine and at least one game. Until you have both, the page offers to download a game or install an engine.

## Find your way around Operations

The operation you have selected fills the page with its picture. Its title, what it is and how far you have got are on the left, with the buttons for what you can do next. The page opens on the operation you played most recently that is still in progress.

![Operations with the conquest Antares selected. A star map fills the page behind it. On the left are the title, a Conquest label, "Turn 0, 80 systems, Galaxy", a bar of who holds what with the four factions named under it, and the Continue, Share and Abandon buttons. Buttons for three games are at the top. Under the buttons are the All, Conquest, Warpath and Your maps chips and Import. A row of cards runs along the bottom, starting with New operation, then Antares and other conquests, two of them showing planets.](/screenshots/operations-conquest.jpg)

The cards along the bottom are the operations for one game. Scroll the row sideways if they do not all fit. Select a card to select that operation. The first card is always New operation.

Each card shows:

- a picture of its map
- a label saying what it is: Conquest, Warpath, Your map, Bundled or From the game
- its title
- how it stands, such as Turn 12, Sector 3 of 8, Not started, Conquered or Defeated
- a bar while it is in progress, showing how much of the map you hold in a conquest, or your health in a warpath

If you have operations for more than one game, the games are listed at the top. Select one to see what you have for it. A green dot beside a game means something is in progress there.

The chips above the cards narrow them down:

- All shows everything.
- Conquest shows conquests, and the hand-made maps you have a conquest on.
- Warpath shows warpath runs, and the hand-made maps a warpath can cross.
- Your maps shows the hand-made maps you imported or drew yourself.

You can also use the keyboard. The Left and Right arrow keys move along the cards, and Enter does the same as the first button, such as Continue.

### What each card offers

| You select | It shows | Buttons |
| --- | --- | --- |
| A conquest in progress | The turn, how many locations the map has, its planet or style, and a bar of who holds what. An attack you have not answered shows how many turns you have left. | Continue, Share, Abandon |
| A conquest not started | How many locations and factions the map has, and its planet or style | Start, Share, Delete |
| A conquest you won or lost | Which, and on what turn | View, Share, Delete |
| A warpath in progress | The sector you reached, your salvage, and a bar of your health | Continue, Share, Abandon |
| A warpath that ended | How far you got and your health | View, Share, Abandon |
| A hand-made map | Where it came from, and its conquest if it has one | Start conquest or Continue, Start warpath, Share, Edit map, Export, Remove |
| A conquest whose map is missing | Why it cannot be opened | Abandon |

Not every button shows every time:

- Share shows only when there is a challenge code to share. A generated map has one. A hand-made map has one once you have started a conquest on it.
- Delete shows only for a map you generated or imported as a challenge, and not while its conquest is in progress.
- Start warpath shows only on a hand-made map its author marked for Warpath.
- Start conquest is turned off on a hand-made map that has no enemy capital to take. A line above it says the map needs a second faction with a capital.
- Edit map, Export and Remove show only on a map you made or imported. Remove becomes Abandon while you have a conquest on the map.

![Operations with the hand-made map Harbour Lights selected and the Your maps chip on. Beside the title is a Your map label. A line says Start conquest needs a second faction with a capital on this map. The buttons are Start conquest, turned off, Edit map, Export and Remove. The row along the bottom holds New operation and the Harbour Lights card, which shows a picture of its star map.](/screenshots/operations-handmade-map.jpg)

The bar of who holds what counts only what you have seen. With fog of war on, it does not give away where the enemy is.

### Names and pictures

A conquest on a generated map is named after your capital on it, such as Wrenmoor. Two maps can share a name. Every Real stars map starts at Sol, so each is called Sol. The picture and the line under the title tell them apart.

A warpath run keeps the name of its sector. A hand-made map and a map that came with your copy of coilbox keep their own titles.

The picture on a card is taken from the map itself, in 3D, as it looks when you open it. Coilbox takes a new one when you open the map and after every turn or node, so a conquest's card shows the front line as it stands. Operations also takes a picture in the background for each operation that has none yet. Until then, the card shows a drawing in the planet's colours or the game's own picture.

## Start a new operation

1. Select New operation, the first card on the row. The New operation page opens.
2. Choose the Game, if you have more than one.
3. Choose Conquest or Warpath.
4. Under Map, choose where the map comes from:
    - Generate a world builds a new map from your choices.
    - Play a map plays one of the game's hand-made maps. It shows only when the game has one.
    - Draw a map opens the [map editor](../developers/map-editor.md) on a new map of your own.
5. Make your choices. With Generate a world, the map on the right redraws as you change them.
6. Select Begin conquest or Begin warpath. The map opens, ready for your first move.

If your copy of coilbox offers only one mode, or only one place for the map, New operation skips that question.

![New operation with the Game set to SplinterFaction 0.2.08 and Conquest chosen under Mode. Under Map are two tiles, Generate a world and Draw a map.](/screenshots/new-operation-source.jpg)

### Generate a world

The choices that change how the map looks are pictures. Select one to choose it.

- Map style: Galaxy, Theatre, Cities or Territories. See [Map styles](conquest.md#map-styles).
- Planet: one of seven worlds, or Surprise me. Only for Cities and Territories. See [Planets](conquest.md#planets).
- World: Flat map or Globe. Only for Cities and Territories. See [On a globe](conquest.md#on-a-globe).
- Shape: how the land or the stars are laid out, or Surprise me. A conquest only.
- Map size for a conquest, or Length for a warpath.

The rest are lists, switches and fields. Start position, Starting territory, Side trips to every town and Units from the builder are under More options. [Galactic conquest](conquest.md#start-a-conquest) and [Warpath](warpath.md#start-a-run) list every choice.

The map on the right is the map you will play, drawn in 3D. A Building the map note shows while it redraws, and Begin conquest stays off until the map matches your choices.

![New operation with Conquest, Generate a world, Territories, Temperate and Globe chosen on the left, and Begin conquest at the bottom. On the right, the map is drawn in 3D as one region of a globe: a forested land mass with named provinces, borders and roads, surrounded by sea and stars.](/screenshots/new-operation-territories-globe.jpg)

The same choices and the same seed always build the same map. Reroll seed picks a new one.

### Play a map

Choose a map from the pictures. A map you cannot play in the mode you chose is greyed out.

- For a conquest, select Open map. The map opens with a setup panel for fog of war, a threat level and a seed. Select Start conquest there.
- For a warpath, the warpath choices show under the map, without Length, because the map decides it. Select Begin warpath.

## Import

Import, beside the chips, opens a drawer that takes three things:

- a challenge code. Paste it and select Import challenge. Coilbox works out whether it is a conquest or a warpath.
- a challenge file. Select Import from file.
- a hand-made map as a zip. Select Import a map zip, then pick the zip.

![The Import drawer open beside Operations. It has a box to paste a challenge code, an Import challenge button, an Import from file button and, under a line, an Import a map zip button.](/screenshots/operations-import.jpg)

A challenge opens on its new card. A map shows as a card with the Your map label. If a map with the same id is installed, coilbox asks whether to replace it. A conquest in progress on it carries on with the new map.

A challenge link or a challenge from the [Coilbox hub](hub.md) opens Operations with the drawer open and the code filled in.

## Share an operation

Select the card, then select Share. The drawer shows the challenge code, with Copy code and Export as file. Whoever imports it plays the same map with the same settings. See [The Coilbox hub](hub.md) to publish a challenge for everyone.
