# Singleplayer battles

A singleplayer battle is you against AI opponents on one map. You set it up on the Singleplayer page, start it, and coilbox opens the game. When the game closes, coilbox tells you who won.

Open it from Play > Singleplayer in the sidebar.

## Choose a game

The game is in the card at the bottom right of the page, under the map. It shows the game's loading screen and its name and version.

1. Select Choose game.
2. Pick a game from the list. Type in the search box to narrow it down.

Changing the game resets the game options, because each game has its own.

## Choose a map

The map card is at the top right. It shows the minimap, the map's name, its size, how many start positions it has, its wind range and, on maps with water, its tidal strength.

1. Select Choose map.
2. Pick a map from the list.

The Map, Metal and Height buttons under the map change what the minimap shows. Metal shows where the metal is. Height shows the high and low ground.

## Add and remove opponents

The player list is on the left. You are the row called You. Every other row is an AI.

- To add an opponent, select + Add AI opponent.
- To remove one, select the cross at the end of its row.
- To remove every AI at once, select Clear AIs.
- To change which AI plays a row, select its name and pick another. The list splits into Engine AIs and Game AIs (Lua). The game AIs are written for that game.

Under each AI's name is Bonus. Select it to give that AI extra resource income, as a percentage. 0 means no bonus. With more than one AI, Bonus for every AI under the list sets them all at once.

To watch instead of play, turn on Spectate at the top of the page. The AIs then fight each other.

## Set factions, teams and allies

Each row has four settings.

| Column | What it does |
| --- | --- |
| Colour | The square at the start of the row. Select it to pick the player's colour. |
| Faction | Which side the player fights as. Random picks one when the battle starts. |
| Team | Players on the same team share one army and control it together. Give each player their own team unless you want that. |
| Ally | Players with the same letter are on the same side and do not fight each other. Give yourself and your allies one letter, and your enemies another. |

When two rows share a team, the second row takes its colour, faction and ally from the first.

## Choose start positions

Start positions is under the map. It decides where each team begins.

- Fixed (map). Each team starts at the map's numbered position with the same number as the team. Team 1 starts at position 1. To start somewhere else, change your team number.
- Choose in-game (start boxes). Each side picks its start point once the game loads, inside a box you draw.
- Random. The game places each team at one of the map's positions.

With start boxes, the letters under Start boxes are the allies. Pick a letter, then drag on the minimap to draw that ally's box. Drag a box to move it, drag its handles to resize it, or select its cross to remove it. Swap moves the boxes between allies and Clear all removes them. If you draw no boxes, every team may start anywhere.

## Change the game options

Game options is under the player list. Select it to open it. The line beside the name says how many options you have changed.

The options under Mod options come from the game, so every game has different ones. Change one by typing a number, ticking a box or picking from a list. Reset beside Game options puts every option back to the game's default.

Splinter Faction scatters its metal spots at random. On a map with rooms drawn in coilbox, Placement Algorithm starts at Map Defined instead, so the metal is where the map's author put it. To play with random spots, pick another value.

If you have installed a coilbox widget and the game has an `allowuserwidgets` option, coilbox turns that option on for the battle unless you have set it yourself. See [Games that switch user widgets off](blueprints.md#games-that-switch-user-widgets-off).

The map card shows the map's details but has no settings of its own.

## What you need to start

Start game stays greyed out until all of these are true:

- An engine is installed.
- A game and a map are chosen.
- At least two players will play. Spectating does not count as playing.
- Every AI row has an AI picked.

If no engine is installed, the page says so and offers Download engine. Select it to download one and start playing.

The game and map lists only show what you have installed. If a list is empty, get games from Library > Games and maps from Library > Maps in the sidebar, then come back.

Some games need another archive to run. If that archive is missing, the page shows "This game is missing something it depends on" and names it. Open game downloads takes you to the page where you can get it.

## Start the battle

Select Start game. The game opens in its own window.

While it runs, the setup on the Singleplayer page is frozen. If the game stops responding and never closes, End game on the page closes it.

Host, beside Start game, takes the same setup to a multiplayer battle instead, so friends can join.

## After the battle

When the game closes, coilbox checks the replay to work out who won. Match debrief then opens on the right. It shows:

- Victory, Defeat or Outcome unknown.
- How long the battle lasted.
- View replay, which opens the replay of the battle you just played.

It also lets you play again:

- Rematch starts the same battle again.
- Rematch with tweak changes every AI's bonus and starts again. Pick an easier or harder setting from the list above it first.
- Save as preset keeps this setup so you can come back to it.

If the game crashes, The game stopped unexpectedly opens instead. It says what was being played and shows the end of the game's log. Copy details copies that report, ready to paste into a bug report.

## Save and keep a setup

The page remembers your setup, so it is still there next time you open coilbox. To keep several setups and switch between them, use the Presets button, the bookmark at the top of the page. See [Battle presets](presets.md).

## Load a saved game

You save a game from inside the game, not from coilbox. There are two ways:

- Press Ctrl+Shift+F8 in the game. This works once you have added the save key, see below. Each save is named after the map, the date and the time, so a new save never replaces an old one.
- Type /save and a name into the game's chat box, for example /save mybase. This works in any game.

### Add the save key

Most games do nothing when you press Ctrl+Shift+F8. Coilbox has a small widget that makes the key save the game.

1. Open Play > Save games in the sidebar.
2. Select Add save keybind Ctrl + Shift + F8. It is at the top of the page, or under the other buttons when you have no saves yet.

The widget goes into the content folder of your preferred engine. A game that does not load widgets you add yourself will not load it either. In that game, use /save.

![The Save games page with no saves. It says "No saved games yet" and "Type /save and a name in a game's chat to save it", with buttons for Singleplayer, Campaigns and Add save keybind Ctrl + Shift + F8.](/screenshots/savegames-empty.jpg)

### Carry on from a save

1. Open Play > Save games in the sidebar.
2. The newest save fills the page, with its map behind it. Your other saves are cards along the bottom. If you have saves from more than one game, pick the game from the buttons at the top.
3. Select a card, or use the left and right arrow keys.
4. Select Resume, or press Enter.

The game opens where you left it.

![The Save games page with a Tumult save selected and the map's picture on the right. On the left are the map's name, Skirmish, 3 saves, the player's faction on a square in their colour, 32 minutes in, who they played with and against, when it was saved, and the Resume, Earlier saves and Delete buttons. Three cards run along the bottom, and Add save keybind Ctrl + Shift + F8 and Refresh are at the top right.](/screenshots/savegames-page.jpg)

The page shows saves from every content folder, not only the one your preferred engine uses. Each card shows:

- the map
- the faction you played and your colour, and the other players
- how long the game had been played when you saved it
- when it was saved

If you only watched the game, the card says Watching in place of your faction. A watched game cannot be resumed.

Time played only shows for saves made in a game you started from coilbox, in this version of coilbox or later. A save made outside coilbox, or with an earlier version, shows the rest without the time.

Coilbox checks for new saves when you open the page and when a game you started from it ends. If a save you made is not there, select Refresh, the round arrow at the top right.

### Saves from one game

All the saves you make in one game share a card. The card shows the newest, and says how many saves it has. To go back to an earlier point, select Earlier saves. A panel opens with every save of that game, newest first, each with its own Resume. Show in folder opens the folder the saves are in.

![The Earlier saves panel for a Tumult game with three saves, 32, 24 and 12 minutes in. Each row shows how long the game had been played, when it was saved and the file name, with a Resume button and a bin. Show in folder and Delete all are underneath.](/screenshots/savegames-earlier.jpg)

### When a save needs a download

A save only opens on the engine version that wrote it. Coilbox picks that engine for you. If that version is not installed, the page says which version the save needs and offers Download. Download installs it, then starts the save. The same goes for a game or map the save needs that you do not have. Some engine versions cannot be downloaded for your computer, and the page then says so.

The engine must be in the same content folder as the save. If it is only installed in another content folder, the page says so and the save cannot be resumed from here.

![A save on the map Persepolis v1.8 that needs a download. It says "Needs the map Persepolis v1.8." The Download button is first, and Resume is greyed out beside it. Its card on the shelf says Needs the map.](/screenshots/savegames-needs-download.jpg)

### Delete saves

To delete the save on show, select Delete, then Delete again to confirm. To delete one earlier save, open Earlier saves and select the bin beside it. To delete every save of that game, open Earlier saves and select Delete all. A deleted save cannot be brought back.
