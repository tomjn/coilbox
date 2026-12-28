# Campaigns and scenarios

A campaign is a set of missions you play in order. Each mission has a briefing, and winning one opens the next. A scenario is a single mission you play on its own, with no campaign around it. Both open the game like a singleplayer battle, and coilbox keeps track of how you did.

Both are on the Campaigns page. Open it from Play > Campaigns in the sidebar, which appears once you have something to play there:

- A campaign. Some games come with one, or somebody can send you one.
- A scenario that is ready to play and is not part of a campaign.

To make your own, see [Campaigns](../developers/campaigns.md) and [Scenarios](../developers/scenarios.md) in the game developer guides.

## Play a campaign

1. Open Play > Campaigns in the sidebar.
2. Select a campaign from the row of cards at the bottom.
3. Select Start, or Continue if you have already begun it. The briefing for your next mission opens.
4. Select Start mission. The game opens in its own window.

![The Campaigns page with Quarry Run selected. Its picture fills the page, with its title, its description, "3 missions" and the Start and All missions buttons on the left. Buttons for two games are at the top. Six cards run along the bottom. The first has a Draft label. Two have a progress bar, and one of those has a green tick. One has a padlock. The last is Standalone scenarios.](/screenshots/campaigns-page.jpg)

### Find your way around the Campaigns page

The campaign you have selected fills the page with its picture. Its title, what it is about and how far you have got are on the left. The page opens on the campaign you played most recently and have not finished.

The cards along the bottom are all the campaigns for one game. Scroll the row sideways if they do not all fit. Each card shows how you stand with that campaign:

- A bar shows how many of its missions you have won.
- A green tick means you have finished it.
- A padlock means it is locked. See [Open a locked campaign](#open-a-locked-campaign).
- Draft means you cannot play the campaign yet. Either its author has not finished it, or none of its missions are released. Select it to see why.

The last card, Standalone scenarios, holds the scenarios for that game that you play on their own, and shows how many you have won. Select it to swap the campaign for the [scenarios](#play-a-scenario).

If you have campaigns or scenarios for more than one game, the games are listed at the top. Select one to see what you have for it. A green dot beside a game means you are part way through a campaign there. Other holds the campaigns that do not belong to one game.

You can also use the keyboard. The Left and Right arrow keys move along the cards, and Enter does the same as Start, Continue or Play. Once you have selected a scenario's picture, all four arrow keys move between the pictures.

A label beside the title says where a campaign came from. Bundled means it came with your copy of coilbox. From and a game's name means it is part of that game. A campaign you imported or made has no label.

### See all the missions

Select All missions to open the campaign's own page. It lists the missions in order, with how many you have completed. Select a mission to open its briefing.

Each mission shows its state:

- A tick means you have completed it.
- A padlock means it is locked. Win the mission before it to open it.
- A Draft or Coming soon label means its author has not released it. Nothing you win opens it.
- An arrow means you can play it now.

This is also how you replay a mission after you have finished the campaign.

### Draft and Coming soon

An author can release a campaign a few missions at a time, and list the ones still to come.

- Draft means the author is still working on the mission.
- Coming soon means the author has planned the mission and wants you to know about it.

You cannot play a mission with either label. It does not hold you up. Win the mission before it and the one after it opens. It does not count towards finishing the campaign either, or in the number of missions you have completed.

![A campaign's list of missions, under "0/2 missions complete". Mission 1 can be played. Mission 2 is greyed out, with a Coming soon label and a padlock. Mission 3 has only a padlock.](/screenshots/campaign-mission-coming-soon.jpg)

You get the mission once its author releases it and you have the new version of the campaign. How that works depends on where the campaign came from:

- If it came with your game or with your copy of coilbox, update that. You keep your progress, and the new mission is there to play. If you had finished the campaign, everything it unlocked stays open.
- If somebody sent you a file, [import](#import-a-campaign-somebody-shared) the new one. Coilbox asks whether to update your copy. Updating keeps your progress. The new mission is in the campaign, and it opens once you have won the mission before it. If you would rather keep your copy as it is, add the file as a second campaign instead. The second campaign has no missions completed, and the first copy and its progress stay as they were. Either way, everything the campaign unlocked stays open.

If you imported a campaign and Mission builders is still on in Settings > General, coilbox treats the campaign as your own work. You can then open missions with these labels, and you also see missions marked Hidden, which the author is not showing to players. Wins in any of them are not saved. Turn Mission builders off to see the campaign as its author means players to.

### Open a locked campaign

Some campaigns stay locked until you have finished others, such as the second part of a story. A locked campaign has a grey card with a padlock. Select the card to see which campaigns to finish first.

![A locked campaign, The crossing, selected on the Campaigns page. Under its title it says "Finish these campaigns to unlock this one", with a button for The landing.](/screenshots/campaigns-page-locked.jpg)

Select a campaign's name there to go to it. When you have finished every campaign named, the locked one opens.

A name marked "(not installed)" is a campaign you do not have. You need to get that campaign and finish it too. It may come with a game you have not installed, or as a file to [import](#import-a-campaign-somebody-shared).

Once a campaign has opened, it stays open. Starting a campaign again, or deleting your progress in it, does not lock anything.

### Campaigns on a map

Some campaigns put their missions on a map. The map then fills the campaign's page, and a panel on the left holds the campaign's name, how far through you are and the list of missions.

![A campaign's page with a map. The panel on the left lists five missions, two of them completed. On the map, a line runs between the first two places, the next mission is bright red and the locked ones are faded.](/screenshots/campaign-map.png)

Each mission sits on a place on the map. A line on the map follows the route from mission to mission, as far as the last one you completed.

- A place in the campaign's colour holds only missions you have completed.
- A bright red place holds the mission you can play now.
- A faded red place holds missions that are still locked.
- A faded grey place holds no mission.

To open a mission, select its place on the map or its row in the list. The camera moves in on the place, then the briefing opens. Back on the briefing returns you to the map. A locked place or row does nothing.

If the map has land, it can show a planet's weather, such as snow or drifting cloud shadows. It is only for show. You can [turn it off](conquest.md#turn-the-map-s-effects-off).

Two missions can share a place. Selecting it opens the first released one there you have not completed. A mission the author has not put on the map is only in the list.

If the campaign uses a map you do not have, the page shows the list as usual, with a note naming the map. Import the map on [Operations](operations.md#import) and it appears. You can play the campaign without it.

## Read the briefing

The briefing fills the screen. The campaign's name is at the top left. Select it to go back to the campaign's page. At the top right, "Mission 2 of 8" says where this mission comes in the campaign, beside a bar showing how many missions you have won.

The bar along the bottom stays in place however long the briefing is. It holds:

- Difficulty, with Easy, Normal and Hard, on a mission that plays differently at each level.
- Battle history, which lists your earlier attempts at this mission.
- Watch cutscene, when the mission has a cutscene.
- Start mission, at the right.

The level you pick applies to the rest of this [playthrough](#play-a-campaign-more-than-once), and you can change it on any later briefing. If you never pick a level, you play at Normal.

Battle history lists the attempts in the playthrough you are on. Attempts from before coilbox had playthroughs are listed in all of them.

In a campaign on a map, the briefing shows that map behind it, with the camera on the mission's place, unless the mission has a picture of its own.

![A Dossier briefing with the campaign name and Mission 2 of 8 at the top, a card with the briefing text, voiceover player, caption and objectives, and a bottom bar with Battle history, Watch cutscene and Start mission.](/screenshots/briefing-dossier.png)

### How a briefing can look

The campaign's author chooses one of three layouts, and a mission can use a different one from the rest of its campaign.

- Dossier is a card with the mission's title, the briefing text and the objectives. Some missions add a picture, a spinning map or a unit beside it.
- Tactical puts the mission's map beside the briefing, with the start areas drawn on it when the mission has them. Under Forces, it lists everyone in the battle, with you first.
- Transmission gives the briefing a line at a time from whoever is speaking, with their name and portrait. The mission's title and objectives are in a small panel at the top right.

![A Tactical briefing with the briefing text, objectives and Forces list on the left, and the mission's map on the right with two start areas drawn on it.](/screenshots/briefing-tactical.png)

![A Transmission briefing with a speaker's portrait, name and current line at the bottom left, and the mission title and objectives in a small panel at the top right.](/screenshots/briefing-transmission.png)

A briefing can also say what you are playing, such as "You play Aven", "Against Gear and Claw", the map's name, or "3 units withheld" when some units are not allowed. Each author chooses which of these to show. Some leave them out on purpose, so the enemy is a surprise.

In Transmission, the briefing moves on in one of three ways:

- With a voiceover whose lines are timed, each line appears as it is spoken.
- With a voiceover whose lines are not timed, every line is shown at once in a list you can scroll.
- With no voiceover, select Next or press Space or Enter to move to the next line, and Back to return to the one before.

Select Skip briefing in the bottom bar to stop the voiceover and go to the last line. You can select Start mission at any point. You never have to hear the whole briefing first.

### Voiceover, captions and the transcript

Some briefings have a voiceover. Its player has play and pause, restart, mute and a bar you can drag to move through it. Some voiceovers start by themselves. If coilbox could not start the sound, select Play voiceover.

When the author has timed the words to the voiceover, captions show each line as it is spoken, with the speaker's name and portrait. Captions are on to begin with. Select Captions on the player to turn them off or on again. Coilbox remembers your choice for every campaign, and for cutscenes too.

Select Transcript to read every line of the briefing, with who says it. It is there whenever the author wrote the voiceover's words down, whether or not they are timed.

![The voiceover player under the briefing text, with the Captions button pressed, a Transcript button beside it, and a caption showing the speaker's portrait, name and line.](/screenshots/briefing-captions.png)

### Cutscenes

A mission can have a cutscene, a video that plays over the whole window. It has play and pause, mute, a bar to move through it, and Captions when the author has timed its words.

Some cutscenes play by themselves when the briefing opens. That only happens the first time you open the mission's briefing each time you run coilbox, and only until you have won the mission. So retrying after a defeat takes you straight to the briefing.

- To skip a cutscene, select Skip or press Esc. The briefing then shows.
- To watch it again, select Watch cutscene in the bottom bar.

If coilbox could not start the sound, select Play cutscene.

![A cutscene filling the window, with a caption along the bottom and controls under it for pause, mute, the progress bar, Captions and Skip.](/screenshots/cutscene.png)

## If the mission needs something you do not have

A mission plays on one game and one map. If either is missing, or you have no engine, the briefing is replaced by a card that names what is needed.

1. Select Download & Install under each item.
2. Wait for the download to finish. The briefing then appears.

If the download cannot find it by name, select Find it in Downloads to look for it yourself.

If the card says Unfinished mission instead, the author never chose a game or a map for it. Nothing you install will fix that. Ask whoever made the campaign.

## After the mission

While the game starts, the briefing makes way for a panel with the mission's title and how far the launch has got: Preparing the mission, Starting the game, then Game running while you play.

When the game closes, coilbox reads the replay to see whether you won. While it does, the screen says Checking result.

- Victory means the mission is complete. Some missions have a debrief from the author under the heading. Select Continue to go to the next mission's briefing, or Back to campaign.
- Defeat means you did not win. You lose no progress. Select Retry to go back to the briefing and try again, or Back to campaign.

When coilbox read the result from the replay, the screen says "Result detected from the replay."

### When coilbox cannot tell who won

Sometimes the replay does not say who won. This happens when you quit before the mission ended, or when no replay was written. Coilbox then asks "How did it go?" Select Victory or Defeat to record the result yourself.

If the game crashes before it records anything, you go back to the briefing with a message saying what went wrong.

## How your progress is kept

Coilbox saves your progress for each campaign as you play. It is still there the next time you open coilbox.

- Winning a mission marks it complete and opens the next one.
- Losing a mission does not undo anything. Missions you have already won stay won.
- You can replay any mission you have completed.
- Some campaigns let you skip a mission. The mission after it opens even before you win the one you skipped.

You finish a campaign when you have won every mission its author has released, apart from any you are allowed to skip. Its card then keeps its green tick, even if you play it again or delete your progress.

### Play a campaign more than once

Each run through a campaign is a playthrough, with its own progress and its own difficulty. Start a new one to play from the first mission again without losing the run you have.

1. Select the campaign on the Campaigns page.
2. Select Playthroughs. The button appears once you have played a mission or picked a difficulty.
3. Select New playthrough.
4. If the campaign plays differently at each difficulty, pick a level and select Start.

The new playthrough is now the active one. Close the panel and select Continue to play its first mission.

![The Playthroughs panel for The long road. The first playthrough is marked Active, at 1 of 3 missions on Hard. The second is Complete, on Normal. Each has a bin button beside it, and New playthrough is underneath.](/screenshots/campaign-playthroughs.jpg)

Coilbox always plays and saves to the active playthrough. To go back to another one, select it in the list. There is no limit on how many you keep.

To delete a playthrough, select the bin beside it and then Delete. Its progress is gone for good. If it was the active one, the one you played most recently takes over. A campaign you finished stays finished, and everything it unlocked stays open.

You cannot start, switch or delete a playthrough while a game is starting or running. Close the game first.

The Playthroughs button is on the campaign's own page too.

### If coilbox cannot read your progress

If the Campaigns page says "Campaign progress could not be read", the file that holds your progress is damaged. Your campaigns are still installed. Coilbox hides them so that nothing is saved over the damaged file.

The file is `campaign/progress.json` in coilbox's data folder. If you have a backup of it, put the backup in its place and open the Campaigns page again. If you do not, move the damaged file out of the folder. Your campaigns come back, with no progress.

## Play a scenario

1. Open Play > Campaigns in the sidebar.
2. If games are listed at the top, select the one you want to play.
3. Select Standalone scenarios, the last card in the row at the bottom. If there is no row, the scenarios are already showing.
4. Select the picture of a scenario's map. Its name, its description, its objectives and its map's name are on the left.
5. Select Play. A panel opens on the right.
6. If the scenario plays differently at each difficulty, pick Easy, Normal or Hard under "How hard should it be?"
7. Select Play in the panel.

![The Campaigns page with a scenario selected. Its name, description, objectives, map and Play button are on the left. The Standalone scenarios wall of map pictures is on the right, with an Import button at the end of its heading.](/screenshots/campaigns-page-scenarios.jpg)

A green tick on a picture means you have won that scenario. A faded picture with a download arrow means you need to download something to play it.

A scenario that comes inside your game is marked From and the game's name.

The page only shows scenarios you play on their own. If one of your campaigns uses a scenario as a mission, play it from the campaign.

A scenario its author has not released is not shown. If you made or imported it yourself and Mission builders is on in Settings > General, coilbox treats it as your own work. You may then see it with a Draft or Coming soon label and no Play button.

When the game closes, the panel says "You won. Play it again from here." or "The game has closed. Play it again from here." If coilbox could not tell how the game ended, it says so and offers I won, so you can record the win yourself.

If you are missing the game, the map or an engine, the page says what is missing. In place of Play there is a button to download it, such as Download map. When the download is done, the button says Play.

## What a scenario needs from the game

A game has to be set up to play scenarios. Some games are and some are not. Before you select Play, the panel says which kind you have:

- "This mission comes with" and the game's name. The mission is part of the game, and the game plays it.
- The game's name and "plays this scenario itself". The game is set up to play scenarios.
- The game's name and "cannot play a scenario on its own, so coilbox sets up what it needs". Coilbox makes a small extra game that adds the scenario to yours. Your copy of the game is not changed.

In the last case the scenario still plays, but it may not play as its author meant. You may notice:

- The game asks its usual questions at the start, such as which faction to play or where to start, even though the mission has already placed your units.
- The game ends by its own rules before you finish the mission's objectives.

None of this is something you can fix. It is up to the people who make the game. You can still play the scenario.

If the panel says "This scenario was made for a newer version of coilbox", update coilbox to play it. If it says the scenario has problems and did not start, the scenario itself has a fault. Tell whoever shared it.

## Import a scenario somebody shared

A scenario can come to you as a code, a link, a file or an item on the community hub.

To import a code or a file:

1. Open Play > Campaigns.
2. Select Standalone scenarios, the last card in the row at the bottom.
3. Select Import, above the pictures.
4. Paste the code into the box and select Import scenario. For a file, select Import from file… and pick the file.

If you have no scenarios yet, there is no Standalone scenarios card. Open Settings, then Library > Import. Paste the code and select Import, or select Open a file instead… and pick the file. Coilbox asks you to confirm, then opens the Campaigns page and imports it there.

When the import is done, the Campaigns page shows the new scenario, ready to play.

If the scenario plays on a game or a map you do not have, coilbox offers to download them first. Nothing is imported until they are all installed, so cancelling leaves nothing behind.

Importing always adds a new copy. Importing a scenario you already have gives you two.

If coilbox says the scenario was imported but is not released yet, its author has marked it Draft or Coming soon. You cannot play it on the Campaigns page. Ask its author for the finished version.

A coilbox link asks you to confirm, then opens the Campaigns page with the import ready to run.

To import from the [community hub](https://hub.coilbox.org), open Coilbox hub in the sidebar, find the scenario and select Import. Coilbox takes you to the Campaigns page and imports it in the same way.

## Import a campaign somebody shared

Campaigns come as a single file. They are not on the community hub and do not have codes.

1. Turn on Mission builders in Settings > General, under Tools.
2. Open Campaign builder > Campaigns in the sidebar.
3. Select Import and pick the campaign file.

If the campaign uses a game or a map you do not have, coilbox offers to download it. The campaign then appears under Play > Campaigns.

If you already imported an earlier version of the campaign, coilbox asks whether to update that copy or add the file separately. Update replaces your copy with the new version and keeps your progress and replays. It is the main button when you have not changed your copy and the file is newer. Add separately is the main button when you changed your copy, because updating would replace your changes. It is also the main button when the file is older than your copy or the same version, because updating would give you nothing new. If you have several copies, choose the one to update. A game that is starting or running stops you updating until it finishes.

A campaign you made yourself is never offered for updating. Importing your own exported file adds a second campaign.

A campaign that came with your game, or with a copy of coilbox set up for your game, needs no importing. It is already on the Campaigns page.
