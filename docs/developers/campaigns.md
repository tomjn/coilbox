# Campaigns

A **campaign** is an authored, linear sequence of skirmish missions. Each mission is a full skirmish setup (map, game, players/AI, mod options, unit restrictions) plus a Markdown briefing, objectives, and optional media — a panorama backdrop, side graphic, briefing voiceover and intro cutscene. Playing a mission launches it like any other skirmish; on exit Coilbox works out whether you won or lost and advances your progress.

A mission can also carry a [scenario](scenarios.md), which is what puts spawns, triggers, objectives and dialogue inside the game rather than only in the briefing. See [Missions that play a scenario](#missions-that-play-a-scenario).

![A mission briefing screen: title, subtitle, briefing text and objectives over the mission's panorama, with a Start mission button.](/screenshots/mission-briefing.png)

Everything below is about authoring and shipping those missions — the mission is the unit of work in a campaign, so most of the detail (setup snapshot, briefing media, unit restrictions, win/loss) is per-mission.

## Author a campaign

The **Campaign builder** is hidden until you turn on **Mission builders** in Settings > General. **Campaign builder** then appears in the sidebar. From there you can create a campaign, add missions, and edit each mission's briefing, objectives, panorama and skirmish setup.

### Step by step

1. **Turn on Mission builders** in Settings > General. **Campaign builder** now appears in the sidebar (it lives in its own group, not under Play).
2. **Set up a skirmish preset first.** A mission reuses a Singleplayer preset as its starting point, so go to **Play > Singleplayer**, configure the map, game, AI opponents, teams and mod options you want, and save it as a preset (the presets drawer, button next to Spectate).
3. **Create a campaign** — Campaign builder > New. Give it a title; optionally add a campaign icon, background image, portrait [cover](#give-a-campaign-a-cover) and the [campaigns a player must finish first](#require-other-campaigns-first).
4. **Add a mission** and open its editor. Attach the preset from step 2 — this **snapshots** its whole setup into the mission (see the note below). Then write the mission's briefing, objectives, and add any media.
5. **Repeat** for each mission. Missions play in the order you list them. You do not have to finish them all before you share the campaign. See [Release missions over time](#release-missions-over-time).
6. **Play-test** from **Play > Campaigns**, which is in the sidebar once a campaign exists. Select your campaign's card, then **Start**. Each mission launches like a normal skirmish; on exit Coilbox works out win/loss.
7. **Export** the campaign to a single `.json` to share it, or bundle it into a distribution (both below).

A mission's skirmish setup is a **snapshot**: when you attach a preset to a mission, its full configuration (map, game, participants, start positions, mod options) is copied in at that point. Editing the source preset later does not change missions that already used it — a campaign always plays the setup it was authored with.

### Give a mission the setup from a preset

Open the mission's editor, open **Scenario** and select **Use preset**. It is there for a mission with no scenario attached. The mission takes the preset's game, map, opponents, start positions and mod options. It keeps its title, briefing, objectives, pictures, unit restrictions and release status. If the mission already has a game or map, coilbox asks before replacing them.

### Mission media

Missions carry more than a still panorama:

- **Briefing** — authored as **Markdown**. Embed media inline by relative path with the image syntax: `![](images/intro.jpg)` shows an image, and a source ending in an audio or video extension renders an `<audio>` / `<video>` player instead (`![](briefings/vo.mp3)`, `![](briefings/intro.mp4)`). These paths are for a [bundled campaign](#bundle-a-campaign-in-a-distribution). A [campaign inside a game](#ship-a-campaign-inside-your-game) names its files differently. A link to `https:`, `mailto:` or `tel:` opens in the reader's browser, mail client or dialler. Any other link is refused, because Coilbox has no back button to return from a page drawn over it, so link a bundled file with the image syntax above rather than as a link.
- **Panorama** and **side graphic**: each can be a still image, a looping muted video, the mission's map as a live 3D preview, or one of the mission's game's units as a spinning 3D model. Pick the source in the mission editor. If the player's install can't draw the chosen unit, the briefing shows that slot's image instead.
- **Voiceover** (audio): an optional player on the briefing screen, with captions and a transcript when you write its [script](#write-a-script).
- **Cutscene** (video): plays full window from the Watch cutscene button on the briefing screen. See [The cutscene](#the-cutscene).

How the files are stored depends on where the campaign comes from:

- **Local (Campaign builder)** campaigns import media into app-data: images (PNG, JPEG or BMP) are decoded, turned upright if the photo says which way up it is, and re-encoded, while audio/video are copied verbatim (they're streamed to the app, never re-encoded or inlined as data URIs).
- **Bundled / distribution** campaigns reference files by relative path from the `.coilbox/` folder (a `"local"` media reference) — the same mechanism a [distribution profile](distribution-profile.md) uses for welcome-screen media. This is how a campaign ships audio/video, which are too large to inline (see *Export / import* below).

### Unit restrictions

Each mission can disable specific units via **Restricted Units** in the mission editor. These are engine-level `[RESTRICT] Limit=0` entries, so:

- They apply to **every team**, including enemy AI — there's no way to restrict units for the player only.
- Unknown unit internal names are silently ignored by the engine.

Use this for scripted difficulty (e.g. no artillery in mission 1) rather than as a player-only handicap.

A [scenario](scenarios.md#restrictions) has restrictions of its own, which are a different mechanism. Those are enforced by the mission runtime, bind only the teams the scenario declares, and can be lifted mid-mission. **Restricted Units** here stays what it always was.

## Briefings

Each mission's briefing uses one of three layouts. It can name its speakers, caption its voiceover and say which side the player has and who they face. What the player sees is in [Read the briefing](../players/campaigns-and-scenarios.md#read-the-briefing).

### Choose a layout

| Layout | What it shows | Suits |
| --- | --- | --- |
| Dossier | A card with the title, the briefing text, the voiceover, the objectives and the facts, with the side graphic beside it | Most missions. It is the default. |
| Tactical | The briefing text, the objectives and a Forces list, beside the mission's minimap with its start areas | Missions where the ground and the sides matter |
| Transmission | One line at a time, large, beside the speaker's portrait and name, with the title and objectives in a small panel | Missions told by characters. It needs a [script](#write-a-script). |

To set the layout for the whole campaign, open it in Campaign builder and choose one under **Briefings** > **Layout**.

To give one mission another layout, open its editor, expand **Presentation** and set **Briefing layout**. **Same as the campaign** follows the campaign's choice.

Tactical draws start areas only when the mission's start positions are chosen in game and it has start boxes. It never draws scenario zones, units or triggers, because they would give the mission away. It does not draw the side graphic, because the map takes its place.

Transmission does not draw the side graphic or the briefing text. It reads the voiceover's script instead. A Transmission mission whose script has no line with text is drawn as a Dossier, and its **Presentation** group shows a **Shown as Dossier** warning.

![The Cast section with two members, each with a portrait, name and colour, and the Briefings section below with Layout set to Tactical and four facts ticked.](/screenshots/builder-briefings.png)

### The facts

A briefing can state four facts about the mission. Each one is a checkbox under **Briefings** > **Facts**:

| Checkbox | What the briefing says | Left out when |
| --- | --- | --- |
| **Your side** | "You play Aven" | The player's side is empty or random |
| **The opponents** | "Against Gear and Claw", or "Against 2 opponents" when no opponent has a side set | There are no opponents |
| **The map** | The map's name | Never |
| **Withheld units** | "3 units withheld", from [Restricted Units](#unit-restrictions) | No unit is restricted |

A new campaign states none of them. Turn on only what you want players to know. Leaving the opponents off keeps the enemy a surprise, and some stories need that. An empty side means the engine picks the game's first side, which the briefing does not look up. If you want the side named, set it on the mission.

To choose differently for one mission, set **Briefing facts** in its **Presentation** group to **Choose for this mission** and tick the ones it states. Ticking none states nothing for that mission.

Dossier shows the facts under the objectives. Tactical shows only **Withheld units**, because its Forces list and map already say the rest. If you want to hide the enemy in one mission of a Tactical campaign, give that mission another layout. Transmission shows no facts.

### The cast

The cast is the campaign's list of speakers. A script line names one of them, and the briefing shows their portrait and name beside the line.

1. Open the campaign in Campaign builder.
2. Under **Cast**, select **Add cast member**.
3. Give them a **Name**, a **Portrait** and a **Colour**.

The name is always written out in the normal text colour. The colour is a bar beside the name and a ring around the portrait, so players can tell speakers apart without relying on colour. A member with no portrait gets their initials on their colour. Portraits are cropped square.

Removing a member that script lines still name asks first and says how many lines. Those lines keep their text and lose their speaker.

### Write a script

A script is the words of the voiceover or the cutscene, a line at a time. Each line has a speaker, its text and a start time. Captions, the transcript and the Transmission layout all come from it.

In the mission's editor, expand **Presentation**. **Voiceover script** is under **Briefing voiceover**, and **Cutscene script** is under **Intro cutscene**. For each line:

1. Select **Add line**.
2. Pick the speaker, or leave it on **No speaker**.
3. Type the text. It is plain text, not Markdown.
4. Type the start time as minutes and seconds to a tenth, such as `1:04.5`, or as seconds, such as `64.5`.

The arrows beside a line move it up or down.

A script is timed when every line with text has a start time and the times never go back. A voiceover with a script that is not timed shows a **No captions** warning on the **Presentation** group.

In Dossier and Tactical, a mission with a voiceover script and no briefing text shows the script's lines in its place.

![The Voiceover script editor with three lines, each with a speaker, start time, Use current time button and text, and the Add line and Import captions buttons underneath.](/screenshots/builder-script.png)

### Import a caption file

Select **Import captions** to fill the script from a WebVTT (`.vtt`) or SubRip (`.srt`) file. Coilbox says how many lines it will add, which new speakers it will add to the cast, and how many lines it will replace if the script has some already. Select **Import** to go ahead.

- Each WebVTT cue becomes a line with the cue's start and end. A voice tag such as `<v Fleet Control>` names the speaker. Other tags are removed.
- Each SubRip block becomes a line. SubRip has no speakers, so pick them afterwards.
- A speaker is matched to the cast by name, without regard to case. A name that is not in the cast is added to it, with no portrait or colour.

A file with no cues is refused, and the script stays as it was.

### Time lines by listening

You do not need a caption tool to time a script.

1. Play the voiceover or cutscene in the mission editor.
2. When a line starts, select **Use current time** on it.

The start time is set from where the player is, to a tenth of a second. **Use current time** appears once the mission has the voiceover or cutscene the script belongs to.

### What players get

| Voiceover | Script | Dossier and Tactical | Transmission |
| --- | --- | --- | --- |
| Yes | Timed | A caption for each line as it is spoken, and **Transcript** | Each line appears as it is spoken |
| Yes | Not timed | **Transcript** only | Every line at once in a list, with the voice playing |
| No | Any | **Transcript** only | The player moves on with **Next**, Space or Enter |
| Any | None | Nothing new | Drawn as Dossier |

Coilbox never reads text aloud itself. All sound comes from a file you supply. A Transmission briefing with no voiceover is silent, and the player reads it at their own pace.

Captions are on until a player turns them off with **Captions**. Their choice applies to every campaign. A line with no end time stays up until the next line starts. A line with an end time leaves a gap before the next one, so a pause in the voice shows no caption.

### The cutscene

Under **Intro cutscene** in the mission's **Presentation** group, **Autoplay** makes the cutscene open by itself when the briefing does. It opens only when all of these are true:

- the player has not completed the mission in their current playthrough
- it has not already opened since coilbox started

So a retry after a defeat goes straight to the briefing. Without **Autoplay**, the cutscene opens only from **Watch cutscene** in the briefing's bottom bar. Players can skip it at any point.

The **Cutscene script** captions the cutscene when it is timed. When a cutscene opened by itself and the voiceover also has **Autoplay** on, the voiceover starts once the cutscene ends or is skipped.

### The debrief

**Debrief**, at the end of the mission's **Presentation** group, is Markdown shown on the victory screen between the heading and the buttons. It does not show after a defeat.

### Briefing fields in the file

Export writes these for you. If you edit `campaign.json` by hand, the campaign holds the cast and the campaign's defaults:

```json
{
  "cast": [
    {
      "id": "fleet-control",
      "name": "Fleet Control",
      "portrait": { "kind": "local", "path": "portraits/fleet-control.png" },
      "colour": "200 70% 50%"
    }
  ],
  "briefingLayout": "transmission",
  "briefingFacts": ["side", "map"]
}
```

A mission holds its own choices and scripts:

```json
{
  "title": "Aqua Regis",
  "briefingLayout": "tactical",
  "briefingFacts": [],
  "script": [
    { "id": "l1", "speaker": "fleet-control", "text": "Establish a base.", "start": 0, "end": 2.5 }
  ],
  "cutsceneScript": [],
  "debrief": "The coast is ours."
}
```

| Key | Where | What it holds |
| --- | --- | --- |
| `cast` | Campaign | Speakers, each with an `id`, a `name`, an optional `portrait` and an optional `colour` written like the [accent](#give-a-campaign-its-own-colour) |
| `briefingLayout` | Campaign or mission | `"dossier"`, `"tactical"` or `"transmission"`. Leave it out of the campaign for Dossier, and out of a mission to follow the campaign. |
| `briefingFacts` | Campaign or mission | Any of `"side"`, `"opponents"`, `"map"` and `"restrictions"`. Leave it out of the campaign for none, and out of a mission to follow the campaign. `[]` on a mission states none. |
| `script` | Mission | The voiceover's lines |
| `cutsceneScript` | Mission | The cutscene's lines |
| `debrief` | Mission | Markdown shown on victory |

A line has an `id`, its `text`, and optionally a `speaker`, which is a cast member's `id`, a `start` and an `end`, in seconds. Coilbox drops a `start` or `end` that is negative, and an `end` at or before its `start`. A `speaker` that names nobody in the cast shows the line with no speaker. A layout or fact coilbox does not know is dropped, so a mission from a newer coilbox falls back to Dossier.

A portrait path works the way other [media](#mission-media) does: in a bundled campaign it is relative to the `.coilbox/` folder.

## Release missions over time

You can share a campaign before all its missions are finished. Each mission has a **Status**, at the top of **Content** in the mission editor:

- **Ready** is a mission players can play. Every mission starts as Ready, apart from a blank one and one made from a scenario that is not Ready.
- **Draft** is for a mission you are still working on.
- **Coming soon** is for a mission you have planned and want players to know about.

When you pick Draft or Coming soon, **What players see** appears beside it:

- **Locked** lists the mission with its title and its Draft or Coming soon label. Players cannot open it.
- **Hidden** leaves the mission out of the list and off the campaign's map.

Draft starts on Hidden and Coming soon starts on Locked. You can change either.

![The Status field set to Draft, with What players see beside it set to Hidden.](/screenshots/release-status.jpg)

The mission's row in the campaign editor shows its label, with **Hidden** beside it when players do not see the mission.

Only Ready missions count. Players unlock the Ready missions in order, past any that are not Ready. They finish the campaign by winning the Ready ones. "3 of 5 missions" means 5 Ready missions.

Releasing a campaign with unfinished missions does not put their scenarios among the player's standalone scenarios. The Campaigns page leaves out every scenario there that one of the player's campaigns uses, whatever its status. Players reach those through the campaign.

### Release a campaign one mission at a time

1. Add your missions in order. For one you have not built, select **Blank mission** beside From preset and From scenario. It has no game or map, and it starts as Coming soon and Locked.
2. Give each blank mission a title, because players see it in the list.
3. Build and [playtest](#playtest-a-mission-before-you-release-it) the first mission, and set it to **Ready**.
4. Share the campaign. Players can play the first mission and see what is coming.
5. When the next mission is finished, set it to Ready and share the campaign again.

To fill in a blank mission, open its editor and use **Attach scenario**. That gives it the scenario's game and map and leaves its status alone. To give it a preset's setup instead, [use a preset](#give-a-mission-the-setup-from-a-preset).

A campaign with no Ready missions cannot be played. Neither can one where a Ready mission has no game or no map. Both are marked **Draft** in Campaign builder's list and on the Campaigns page. This is not the same as the Draft status, which belongs to one mission and does not stop players playing the rest.

### What players get when you release a mission

- In a [campaign inside your game](#ship-a-campaign-inside-your-game) or [bundled in a distribution](#bundle-a-campaign-in-a-distribution), players get the new mission with the update and keep their progress. This needs the campaign's `id` to stay the same, so export it from the same campaign in Campaign builder each time. A copy you duplicated or imported has another `id`.
- From a file you send them, importing the new version asks whether to update the copy they already have. Updating keeps their progress. The new mission opens once the player has won the mission before it. Coilbox only offers this for a copy that was itself imported. A campaign you made and exported yourself is never replaced, so importing your own export adds a second campaign. If the player changed their copy after importing it, the drawer says so and adding the file as a separate campaign is the main button. It is also the main button when the file is older than the copy or the same version, because updating would give the player nothing new. Adding it separately gives a second campaign with no missions completed, and leaves the first copy and its progress as they were.

In both cases, campaigns they had already unlocked by finishing this one stay unlocked, even though it now has a mission they have not won.

### Playtest a mission before you release it

Select **Preview** on the mission's row in the campaign editor, then **Start mission** on its briefing. The mission needs a game and a map, but it does not have to be Ready.

You can also start it from the campaign's own page. While **Mission builders** is on in Settings > General, that page lists your own campaigns' Hidden missions too, with their labels. Turn Mission builders off to see the page as a player does.

Nothing about the attempt is saved to your campaign progress while the mission is not Ready. If you win, the result screen says so. The mission is therefore not already won when you release it.

Missions that are not Ready in a bundled campaign or a game's campaign cannot be opened, even with Mission builders on. Playtest them in your own copy in Campaign builder.

### A Hidden mission is still in the file

Hidden keeps a mission out of a player's view in coilbox. It does not take the mission out of the file you share.

- Anyone can read the whole mission, with its title and briefing, by opening the file in a text editor.
- Anyone who imports the file sees the Hidden missions while Mission builders is on, and can play them. Importing a campaign needs Mission builders, so this is likely.
- Versions of coilbox from before this setting do not know about it. They show every mission as an ordinary one, whether it is Locked or Hidden. If one of them has no game or map, as a blank mission has, those versions mark the whole campaign as a draft and it cannot be started there.

When you export a campaign with missions that are not Ready, coilbox tells you how many there are before it asks where to save the file. If a mission has to stay secret, keep it out of the campaign until you release it.

### Set the status in the file

Export writes the status for you. If you edit `campaign.json` by hand, it is the mission's `release`:

```json
{
  "title": "The crossing",
  "release": { "status": "soon", "players": "locked" }
}
```

| Key | What it holds |
| --- | --- |
| `status` | `"draft"` or `"soon"` |
| `players` | `"locked"` or `"hidden"`. Leave it out to get Hidden for a draft and Locked for coming soon. |

A mission with no `release` is Ready. If `status` is any other word, the mission is a Hidden draft.

## Missions that play a scenario

A mission wraps a scenario and adds presentation. The scenario is everything in the game (spawns, zones, triggers, objectives, dialogue), and the mission is everything the player sees before the engine starts (briefing, panorama, side graphic, voiceover, cutscene). A mission with no scenario is the kind campaigns have always had, and still plays as an ordinary skirmish. Nothing needed migrating.

Author the scenario first, in the [Scenario builder](scenarios.md), then attach it. Two ways:

- **From scenario** beside the Missions header builds a whole new mission around a scenario, titled after it. The mission starts with the scenario's [status](#release-missions-over-time).
- The **Scenario** field in a mission's editor attaches one to a mission you already have, with **Attach scenario** or **Change scenario**.

Attaching **copies the whole scenario document into the mission** and sets the mission's game and map from it, the same way attaching a preset snapshots its setup. Editing the source scenario afterwards does not reach a mission that already attached it. The mission editor says so: it shows **Matches the stored scenario**, or the date the attached copy was taken and the date the stored one was last edited, with an **Update to latest** button. **Detach** takes it off and leaves the mission a plain skirmish.

A campaign only uses the mission's own status. Changing the scenario's status later does not change the mission's, and neither does **Update to latest**.

A scenario's dialogue clips stay in coilbox's own store rather than inside the mission, so deleting a scenario a campaign mission uses keeps its clips behind for that mission. The builder says which of the two it is doing when you press delete.

An export carries every attached scenario and its dialogue clips, and import writes the clips back. See [Export / import](#export-and-import). **Bundling is the gap**: a bundled campaign carries its scenarios but not their portraits and voice clips, so its radio messages play silent ([issue #877](https://github.com/tomjn/coilbox/issues/877)).

A scenario can vary by difficulty, and then the player picks a level on the mission's briefing. The choice is the campaign run's, not the mission's: it holds for every mission after it until the player changes it, and it is saved with their progress, so a bundled campaign nobody can edit is still playable at every level. See [Difficulty](scenarios.md#difficulty).

Which game can play a scenario mission, and what a game has to do to play one itself, is [the mission runtime's](mission-runtime.md) business rather than the campaign's.

## Units from the unit builder

A campaign can bring its own units, made in the [unit builder](lego-builder.md). Under **Units** in the campaign editor, press **Attach unit** and pick one of your saved units. Every mission in the campaign then launches with it.

Attaching takes a copy, the same way attaching a preset snapshots its setup. The copy is the unit already built: its model, unit definition, script and the rest of what a game folder holds for it, plus the unit's own document. Coilbox stores it under `campaign/units/<campaign id>/` in its data folder. Editing the unit in the builder afterwards does not change the campaign. The row says **Changed in the library** when the builder's copy is newer, and **Update from library** takes a fresh copy. Nothing else ever does.

The copy carries the unit's atlas, and its second texture if it has one, only when they come from an atlas pack. The bundled atlas ships with coilbox, so a unit built on it carries none. An imported unit, or one that mixes parts with lifted pieces, always carries its own textures.

When a mission starts, coilbox writes a game of its own, `coilbox-lego-campaign-<campaign id>.sdd`, that depends on the mission's game and holds the campaign's units. It is written against the exact game the mission names, so it is rewritten when that changes, and left alone when nothing has. The mission launches as that game. A mission that plays a scenario plays it on top of the same game. The replay records that game's name rather than the base game's.

A unit enters play through the builders picked for it under [Built by](lego-builder.md#built-by). Some games never read that list. Beyond All Reason and Zero-K are two. The briefing names what was left out after **Start Mission**, the same lines the Test drawer shows.

The mission editor's **Restricted Units** lists the campaign's units with the game's own, under the builders that build them, so a mission can hold one back like any other unit.

This is singleplayer only. A game coilbox writes on one machine cannot be synced to a lobby.

Export and import carry the copies. The bundled atlas is never put in the file, because it ships with coilbox. A copy built on an atlas pack carries its atlas and the second texture of that, and if a copy arrives without one of them, the install gate asks for that pack. A [bundled campaign](#bundle-a-campaign-in-a-distribution) and a [campaign inside a game](#ship-a-campaign-inside-your-game) play the copies their file holds, with no import.

## Put a campaign on a map

A campaign can have a map. The player then sees the map as the campaign's page, with each mission on a location and a route drawn between them, and the map behind each briefing. A campaign without a map is a list, as it always was.

The map is either generated from a few settings, or a [hand-made map](hand-made-maps.md). Choose it in the **Map** section of the campaign editor, between **Units** and **Missions**.

![The Map section of the campaign editor. It has the Map style and Shape pictures, the Map size steps, the Reroll and Remove map buttons, and a generated map with the five missions placed and listed beside it.](/screenshots/campaign-builder-map.png)

### Give a campaign a generated map

1. Open the campaign in Campaign builder and expand **Map**.
2. Select **Generate a map**. You get a Galaxy map with a random seed.
3. Pick a style, a shape and a size until you like the map. Each change draws it again.
4. Select **Reroll** for another map with the same settings.

The fields are the ones New operation has for a conquest.

| Field | What it does |
| --- | --- |
| **Map style** | Galaxy is a starfield, Theatre a flat chart, Cities has roads across generated land, and Territories has provinces on generated land. |
| **Planet** | The world the land is built on. Cities and Territories only. **Surprise me** picks one from the seed. |
| **Shape** | How the locations are laid out. The choices depend on the style and the planet. **Surprise me** picks one from the seed. |
| **Map size** | How many locations the map has. Every size is on offer, whatever the author has unlocked in Conquest. |
| **Radius from Sol** | Takes the place of Map size when the shape is Real stars. Every star system inside the radius is on the map. |

The same settings always build the same map, so every player sees the map you see. A planet or a shape left on Surprise me is picked from the seed, so it is the same for every player too.

The campaign file holds the settings, not the map, under `map.source`.

| Key | What it holds |
| --- | --- |
| `source` | `"generated"` |
| `style` | `"galaxy"`, `"theatre"`, `"cities"` or `"territories"` |
| `seed` | The number Reroll changes. |
| `nodeCount` | The number of locations. |
| `layout` | The shape, such as `"spiral"`, `"coast"` or `"realstars"`. `"random"` is Surprise me. |
| `planet` | The planet, for Cities and Territories. Left out for Surprise me. |
| `radiusLy` | The radius in light years, for Real stars only. |

### Use a hand-made map

1. Expand **Map** and select **Use a hand-made map**. A drawer lists every hand-made map coilbox has, each marked Imported, Bundled or From the game.
2. Select a map. To use one you have as a zip, select **Import map**, pick the zip, then select **Use this map**.

**Change** opens the same drawer to pick another map.

The campaign names the map by its `id`, with `"source": "handmade"`. It also keeps the map's title, so a player without the map can be told what to look for.

A campaign uses only the map's land and locations. It ignores the map's factions, owners, battles, scenarios and Warpath markings. Each mission decides what is played there, and the route colours come from the campaign. So one map can serve Conquest, Warpath and a campaign.

### Make a map for a campaign

The Map section can make a map in the [map editor](map-editor.md).

- **Custom map** makes a new map. It shows when the campaign has no map yet, and in the **Use a hand-made map** drawer. It asks for a name, the game, the kind and, for a land map, a picture. The game starts on the campaign's game. Once the map is made, it becomes the campaign's map and the editor opens on it. If missions are placed on the old map, coilbox asks first, as it does for **Change**.
- **Edit map** opens the campaign's map in the editor. It shows when the map is one you made or imported. A bundled map or a map a game carries cannot be edited.

In the editor, **Back to campaign** returns to the campaign builder.

### Place missions

Below the fields, the Map section shows the map with **Missions to place** beside it. Each mission shows its location, or Not placed.

1. Select a mission in the list.
2. Select a location on the map. The mission is placed there and the route is drawn again.
3. Select the same location again to take the mission off the map.

You can also place a mission without the map. Open the mission's editor and pick a location in its **Location** field, under **Subtitle**. It lists every location by name, and **Not placed** takes the mission off. This is the way to place missions with the keyboard, and the only way when the map cannot be drawn.

The mission cards under **Missions** show each mission's location, or a Not placed mark.

A mission's location is stored in the mission as `location`, the location's id on the map. A `location` the map does not have counts as not placed. That can happen when a hand-made map changes under a campaign, and the campaign still loads.

### Rename a location

1. Make sure no mission is selected in Missions to place. Selecting the selected mission again clears it.
2. Select a location on the map. A **Location name** field appears below the map.
3. Type the name and press Enter, or leave the field.

Clear the field to go back to the map's own name. Names are stored in `map.names`, keyed by location id. They work on generated and hand-made maps alike.

### How the route is drawn

Coilbox works the route out each time. Nothing about it is stored.

- Missions are taken in the order of the mission list. Missions that are not placed are skipped.
- Between one placed mission and the next, the route follows the shortest path along the map's links.
- Two missions can share a location. Selecting it opens the first Ready mission there that is not complete, or the last one when all are complete.
- A Hidden mission is not on the player's map. A Locked one is faded, like a mission the player has not reached.
- If no links join two locations, nothing is drawn between them. Both missions still play.

The player sees the route drawn only as far as their last completed mission.

### Changing or rerolling the map

Locations belong to one map. Another map has other locations, even with the same names. So any change to the map clears every mission's location and every name you gave. That covers:

- changing any field
- Reroll
- Change, for a hand-made map
- Remove map

When at least one mission is placed, coilbox asks first and says how many placements will be lost. Select **Change map** or **Remove map** to go ahead, or **Cancel**. This cannot be undone.

### Behind the briefing

A placed mission's briefing shows the campaign's map behind it, with the camera on the mission's location. The mission's own backdrop wins. The briefing uses the first of these the mission has:

1. the mission's map as a 3D preview
2. a unit from the mission's game
3. a panorama image or video
4. the campaign's map
5. a plain dark background

In the mission's editor, the **Panorama** picker says **Campaign map** in place of Image when the mission has no image and the campaign map will show.

The briefing does not draw the map while it is asking the player to install something, or while it says the mission is unfinished.

### How the map travels

A generated map is part of the campaign file. Export, import, Duplicate, a bundled campaign and a campaign inside a game all carry it with nothing extra to do.

A hand-made map you made in the [map editor](map-editor.md) or imported travels in the campaign's export. See [Export and import](#export-and-import). Duplicate keeps the same map and copies nothing.

A bundled map or a map a game carries is not in the export. Ship it beside the campaign in one of these ways:

- In the same game archive, under `coilbox/maps/`. See [Inside a game archive](hand-made-maps.md#inside-a-game-archive). The map's `game.shortname` must be that game's.
- In the same distribution, under `.coilbox/galaxies/`. See [Bundled with a distribution](hand-made-maps.md#bundled-with-a-distribution).
- As a zip the player imports on Operations, with Import and then Import a map zip. See [As a zip](hand-made-maps.md#as-a-zip).

A player without the map gets the campaign as a list. A notice above the missions names the map and links to Operations, where the player imports it. The campaign plays as normal, and the map appears once the player has it.

A generated map with a style the player's coilbox cannot build is shown the same way, with a notice that this version of coilbox cannot draw the map.

## How a campaign looks on the Campaigns page

Players choose a campaign on the **Campaigns** page. The selected campaign's picture fills the page, and a row of portrait cards along the bottom shows the campaigns for one game. [Find your way around the Campaigns page](../players/campaigns-and-scenarios.md#find-your-way-around-the-campaigns-page) describes what the player sees there.

### Give a campaign a cover

The cover is the picture on the campaign's card.

1. Open the campaign in Campaign builder and expand **Presentation**.
2. Under **Cover**, select **Choose image** and pick a file. The preview shows how the card crops it.

Cards are three units wide and four tall. A picture of another shape is cropped evenly from both sides, or from the top and bottom. Coilbox scales a cover down to fit 2560 by 1440 pixels when you choose it, so 1080 by 1440 is the largest portrait cover that keeps its size. The campaign's title covers the bottom of the card, so keep faces and lettering away from there. A cover is a still image. A video does not work.

A campaign with no cover still gets a picture. Coilbox uses the first of these it finds:

| | On the card | Filling the page |
| --- | --- | --- |
| 1 | the cover | the background, image or video |
| 2 | the background, if it is an image | the cover |
| 3 | the first Ready mission's panorama, if it is an image | the first Ready mission's panorama, if it is an image |
| 4 | the picture of the first Ready mission's map | the picture of the first Ready mission's map |
| 5 | the game's banner | the game's banner |
| 6 | a pattern coilbox draws | a pattern coilbox draws |

If no mission is Ready, coilbox uses the first Locked one. It skips the panorama when that mission shows its map or a unit there in 3D. It skips the map's picture when the player does not have the map, and the banner when the campaign is [listed under Other](#which-game-a-campaign-is-listed-under).

The icon is not used on this page. The player sees it on the campaign's own page.

### Give a campaign its own colour

A campaign can have an accent colour. Coilbox uses it for the campaign's progress bars on the Campaigns page, for the main buttons and the links on the campaign's own page and its briefings, and for the pattern it draws when there is no picture.

1. Open the campaign in Campaign builder and expand **Presentation**.
2. Under **Accent colour**, pick a colour.

A campaign without one uses the player's own theme colour. To go back to that, press the reset button beside the colour.

The exported file stores the colour as the campaign's `accent`, a hue, a saturation and a lightness such as `"accent": "28 90% 55%"`. Coilbox ignores a value written any other way, and the field says it is not a colour.

### Which game a campaign is listed under

When a player has campaigns for more than one game, the Campaigns page has a button for each game. You do not choose the game. Coilbox works it out.

- A campaign [shipped inside a game](#ship-a-campaign-inside-your-game) is listed under that game, whatever its missions use.
- Any other campaign is listed under the game that all its Ready missions use. Two versions of one game count as the same game.
- A campaign whose Ready missions are on different games, or with a Ready mission that has no game chosen, is listed under **Other**.
- If no mission is Ready, coilbox goes by the missions that have a game chosen. With none of those, the campaign is listed under Other.

Within a game, a campaign comes after the ones it requires. Apart from that, the player's own campaigns come first, then bundled ones, then the game's. Each of those has the most recently edited first, by the `updatedAt` date in its file.

## Require other campaigns first

You can keep a campaign locked until the player has finished others, such as the first part of a story.

1. Open the campaign in Campaign builder and expand **Presentation**.
2. Under **Requires**, select **Add campaign**. A drawer lists your other campaigns, the bundled ones and those inside your installed games.
3. Select the campaign the player must finish first.

Add as many as you need. The player has to finish all of them. A campaign counts as finished when the player has won every Ready mission that is not skippable, in any one playthrough. Releasing another mission later does not lock anything the player had unlocked.

The drawer leaves out any campaign that already requires this one, because two campaigns cannot each wait for the other. If you write such a loop into the files by hand, coilbox ignores it and both are open. In Campaign builder's list, a padlock marks each campaign that starts locked.

### What the player sees

A locked campaign has a grey card with a padlock. Selecting it shows "Finish these campaigns to unlock this one:" with the title of each campaign still to finish. The campaign has no Start button, and its missions and briefings cannot be opened from anywhere else in coilbox.

If the player does not have a required campaign, its title is shown with "(not installed)" and the campaign stays locked. So ship both campaigns together, or tell players where to get the first one.

Once the player has finished a campaign, coilbox remembers it. Deleting the playthrough, or the campaign itself, does not lock anything again.

### Test a campaign that is locked

You do not have to finish the first campaign to test the second. While **Mission builders** is on in Settings > General, your own locked campaigns have an **Open anyway** button. Their missions and briefings open as normal.

![The Campaigns page with the locked campaign Last Light selected. It names two campaigns to finish, The Long Coast and Embers of Arcadia, and the second is marked not installed. The Open anyway button is underneath.](/screenshots/campaigns-page-open-anyway.jpg)

The button is only on campaigns you made or imported. Bundled campaigns and those inside a game have to be unlocked by playing. To test one of those, use your own copy in Campaign builder.

### How a requirement finds its campaign

A requirement names the other campaign by its lineage id, which is the `id` it had when it was first made. Its title can change without breaking anything.

- Export and import keep the lineage id. Import gives the campaign a new `id`, and stores the first one as `lineageId`. So a player can import both of your campaigns, and finishing the first unlocks the second.
- Duplicate does not keep it. A copy is a new campaign with a lineage id of its own, so finishing the copy does not unlock anything that requires the original. The copy still has the original's own requirements.

If you replace the first part of a story with a duplicate you have edited, open the second part and add the new one under Requires in its place.

In the campaign's file, the requirements look like this:

```json
"requires": [
  { "id": "act-one", "title": "The landing" }
]
```

`id` is the required campaign's `lineageId`, or its `id` if it has no `lineageId`. `title` is what a player sees when they do not have that campaign.

## Export and import

A campaign can be exported to a single `.json` file (Campaign builder > a campaign > Export) for sharing. The export format:

```json
{
  "format": "coilbox-campaign",
  "formatVersion": 1,
  "campaign": { "...": "the full Campaign document" }
}
```

Any campaign **images** are inlined as base64 `data:` URIs, so the file is self-contained — no separate images to send along. Each [unit copy](#units-from-the-unit-builder) is carried the same way: export puts its `unit.json` and textures into the file, and import writes them back. Import (Campaign builder > Import) reads the same file back and validates it before adding it as an editable local campaign; a malformed or unrecognised file is rejected with an inline error rather than crashing anything.

An import records when it happened and which version the file held, in the campaign's `imported` field, and keeps the file's `lineageId`. A later import of the same campaign uses them to offer an update. Coilbox compares the copy's `updatedAt` with `imported.at` to tell whether the player edited it, and the file's `updatedAt` (or its `imported.version`, if it was itself imported and not edited) with the copy's version to tell whether the file is newer. Updating stores the file under a new `id`, gives it the old copy's progress and replay links, then removes the old copy. If anything fails before the new copy is saved, the old copy is untouched. A copy imported before coilbox recorded this reads as possibly edited.

A [campaign inside a game](#ship-a-campaign-inside-your-game) can name files in its Markdown briefings. Export puts those pictures into the file under `briefingFiles`, keyed by the name the briefing uses. It names the files it left out, including the campaign's audio and video. Duplicate copies all of them, audio and video included.

A campaign on a [hand-made map](#use-a-hand-made-map) you made or imported carries that map. Export puts the map's `map.json` and every file it uses into the file under `mapFiles`. A bundled map or a map a game carries is not put in, because it reaches the player with the distribution or the game. A map the reader reports an error on, or one larger than a map zip import takes, is left out, and the export says so.

Import installs the carried map before it adds the campaign. If the player already has a map with the same id:

- When it is the same version, the installed map is kept and nothing is asked.
- When it is a different version, the player is asked "Replace the map?", with **Replace the map** and **Keep the installed map**. A conquest in progress on the map is kept and carries on with the new map.
- When it is a bundled map or a map a game carries, the installed map is kept and nothing is asked.

A map that cannot be installed never stops the campaign. The campaign is imported and shows its missing map notice, and a message says why the map was not installed. An older coilbox ignores `mapFiles`, so it imports the campaign without its map.

**Audio and video are not inlined** (they'd be far too large, and can't be streamed from a data URI). A single-file export of a campaign that uses imported audio/video therefore keeps references that only resolve on the machine that authored it. To distribute a campaign with audio/video, bundle it (below) and ship the media files alongside it, referenced by relative path.

**A campaign carrying a scenario is written in a different shape.** Export writes a coilbox container, `"kind": "campaign"`, and a campaign whose missions have scenarios attached is written at `"kindVersion": 2`, with each scenario's dialogue clips inlined beside the document rather than inside it. Clips are named by bare file name because that is how the engine loads them, so inlining one into the document would change what the compile step emits.

The version is bumped only for a campaign that has a scenario. That is exactly the file an older coilbox would misread: it would parse the document, drop the scenario field it has never heard of, and offer a mission that plays as a bare skirmish with none of the triggers the author wrote. A campaign with no scenarios has no such problem, so it stays at the version older builds can open. The pre-container wrapper shown above is still read on import, and is no longer what export writes.

## Bundle a campaign in a distribution

A [distribution profile](distribution-profile.md) can ship one or more campaigns as **read-only** content, so players get them out of the box without importing anything. Bundled campaigns live under the profile's [`.coilbox`](../players/portable-mode.md) folder:

```
<YourGameFolder>/
  .coilbox/
    profile.json
    campaigns/
      my-campaign.json
    images/            # media referenced by relative "local" paths
    briefings/
```

Each file in `campaigns/` is an exported campaign, dropped in as-is: export from Campaign builder and save the resulting `.json` as `.coilbox/campaigns/<any-name>.json`. (A bare campaign document — the inner `campaign` object without the export wrapper — is also accepted.) Images are embedded in the export, so a still-image campaign is a single self-contained file.

To ship **audio or video** (which can't be embedded), reference the files by relative path from `.coilbox/` — a `"local"` media reference such as `{ "kind": "local", "path": "briefings/intro.mp4" }` for a panorama, voiceover or cutscene, or `![](images/art.jpg)` inline in a Markdown briefing — and place the files under `.coilbox/` alongside the campaign. These paths resolve the same way as [distribution-profile](distribution-profile.md) welcome-screen media. If a name in a Markdown briefing has a space in it, wrap it in angle brackets, as in `![](<images/my art.jpg>)`.

Bundled campaigns are on the Campaigns page with a Bundled label. They are read-only (no edit/delete in the builder) but otherwise play exactly like local ones, and their progress is tracked the same way. To ship one with missions still to come, see [Release missions over time](#release-missions-over-time).

A profile can name a bundled campaign as where a new player starts, which puts a card for it on the home page. See [`start`](distribution-profile.md#start-object). [Teaching your game](teaching-your-game.md) walks through the whole route.

One exception: a bundled campaign whose missions carry a [scenario](scenarios.md) brings the scenario but not its dialogue portraits and voice clips, so those lines play silent. Import the campaign rather than bundling it until [issue #877](https://github.com/tomjn/coilbox/issues/877) is done.

## Ship a campaign inside your game

A game can carry its own campaigns. Anyone who installs the game and opens coilbox finds them on the Campaigns page under that game, with no distribution and no import. This works for a loose `.sdd` folder, a packaged `.sdz` or `.sd7`, and a rapid install.

Put each campaign in its own folder under `campaigns/` at the root of the game:

```
<your game>/
  modinfo.lua
  campaigns/
    act-one/
      campaign.json
      landing.jpg
      intro-voice.ogg
      intro.mp4
```

`campaign.json` is the file Campaign builder exports, saved under that name. A folder without `campaign.json` is not listed.

Media goes beside `campaign.json`. A `"file"` reference in the document, such as `{ "kind": "file", "file": "intro-voice.ogg" }`, names a file in the same folder. This is how a game ships audio and video, which an export cannot carry. Images embedded in the export work too, so a still-image campaign can be the export file on its own.

A Markdown briefing can use the same files inline. `![](landing.jpg)` shows `landing.jpg` from the campaign's folder, and an audio or video file name shows a player. Give the bare file name. Coilbox does not read folders inside the campaign folder, so `![](briefings/landing.jpg)` does not load. If a name has a space in it, wrap it in angle brackets, as in `![](<first landing.jpg>)`.

### A cover and required campaigns in a game

If you set these in Campaign builder, the export already holds them. You can also write them in `campaign.json` yourself. Here the second part of a story requires the first:

```
<your game>/
  campaigns/
    act-one/
      campaign.json    # "id": "act-one"
      cover.jpg
    act-two/
      campaign.json    # "id": "act-two", requires "act-one"
      cover.jpg
```

In `act-two/campaign.json`, beside the `title` and `missions`:

```json
"id": "act-two",
"cover": { "kind": "file", "file": "cover.jpg" },
"requires": [
  { "id": "act-one", "title": "The landing" }
]
```

`cover` names an image in the same folder. See [Give a campaign a cover](#give-a-campaign-a-cover) for the shape, and for what players see without one.

Each entry in `requires` gives the `id` in the required campaign's own `campaign.json`. That is the `id` field in the file, not the folder's name. If the file also has a `lineageId`, either one works. This is only so for a campaign inside a game. To require a bundled campaign or a player's own, use its `lineageId` when it has one.

On the Campaigns page, a campaign comes after the ones it requires, so act one is before act two. Campaigns that do not require each other are in order of `updatedAt`, the newest first.

### Units from the unit builder in a game

A game's campaign can bring [units from the unit builder](#units-from-the-unit-builder). There is nothing extra to ship. Attach the units in Campaign builder, export the campaign and save the file as `campaign.json`. The export holds each unit's `unit.json` and textures inside it, so the game needs no unit folders, and coilbox does not read loose unit files from the campaign's folder.

To change a unit in your game's campaign, edit a local copy of the campaign, press **Update from library** on the unit, and export the file again.

Coilbox stores the copies under `campaign/units/<campaign id>/` in its data folder when the player opens a mission, and replaces one when your game ships a different `unit.json` for it. If the file names a unit and holds no copy of it, the mission does not start and the message names the unit.

A campaign in a game is read-only. Coilbox never writes into the game, and the campaign has no Edit or Delete in Campaign builder. Players can still Duplicate it to get an editable copy, and Export it.

Progress is kept in coilbox's own data folder, keyed by the campaign's `id`, the same as any other campaign. Nothing is written to the game. Keep the `id` the same between releases of your game, or players lose their place and what finishing it had unlocked.

A game can ship a campaign with missions still to come, and release them in later versions of the game. Nobody can open one that is not Ready in the game's own copy, and that includes you. See [Release missions over time](#release-missions-over-time).

If a distribution bundles a campaign with the same `id`, coilbox lists that one and not the game's. A copy the player imports gets a new `id`, so it is listed as well as the game's. If two installed games ship a campaign with the same `id`, only the first is listed.

## How coilbox detects a win or a loss

After a mission's game exits (and wasn't cancelled), Coilbox tries to work out the result automatically instead of asking:

1. It snapshots the replay files present before launch, then diffs against the list after exit to find the new replay this run wrote (retrying briefly if the filesystem hasn't flushed it yet).
2. It decodes that replay and looks up your player entry by name.
3. If the demo has a known winner and you're in it as a non-spectator, the result (Victory/Defeat) is applied automatically — you land straight on the result screen with a small "Result detected from the replay" note, no confirmation needed.

If any step fails — no new replay found, the winner isn't known, or you're not found in the decoded players — Coilbox falls back to asking directly with the familiar **Victory** / **Defeat** buttons. This manual path is always available; automatic detection is a convenience layered on top of it, never a requirement.

### Scenario missions use the same path

A [scenario](scenarios.md) mission ends when the mission runtime calls the engine's own game over with the winning ally teams. That lands in the replay, and the three steps above read it. There is no separate channel and nothing extra to keep in step.

What the reader asks is whether **your ally team is among the winners**, which has two consequences worth knowing:

- A scenario's `victory` action that names a participant you are not playing records a **defeat** for you. Authors should leave the participant unnamed unless they mean it. See [Win and loss](scenarios.md#win-and-loss).
- A mission you quit before it ends asks you for the result. The replay has no game over, so it names no winner, and Coilbox shows the "How did it go?" prompt with Victory and Defeat buttons. A mission the runtime ended with nobody winning still records a game over, so it reads as a defeat. Cancelling the launch from Coilbox itself is different: nothing is detected and you go back to the briefing.
