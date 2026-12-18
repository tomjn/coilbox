# Mission briefings design

## Goal

A campaign author picks how their briefings look, and a player can read, hear and follow a briefing in any of them.

- Three layouts. Dossier is today's card, improved, and is the default. Tactical puts the mission's map on stage. Transmission delivers the briefing a line at a time from a named speaker.
- A voiceover can carry a script with timings. When it does, every layout shows the spoken line as a caption.
- Several characters can speak in one briefing. Each line shows who is speaking by name and portrait.
- The facts a briefing states about the mission (your side, the opponents, the map, withheld units) are the author's choice, because a campaign may not want to say them and hiding the enemy can be part of the story.

This is the second of two specs from the campaigns redesign. The first is `2026-12-14-campaigns-page-design.md`, which covered the campaign list. `2026-12-13-campaign-map-design.md` covers the briefing's map backdrop and is not changed here.

### Not in this spec

- Synthesised speech. Sound only ever comes from a file the author supplied. Coilbox never calls the operating system's text to speech, in any layout or fallback.
- Timing for each word. A caption cue is a phrase. See Follow-on work.
- A cast shared with dialogue inside the mission. `ScenarioDialogue` keeps its own `speaker` and `portrait`.
- A briefing for a scenario played on its own. `2026-12-17-standalone-scenarios-design.md` rules that out.
- Translating what the author wrote.

## What exists

- The briefing is one card (`Briefing` in `src/campaign/pages/MissionBriefingPage.tsx`). It holds the campaign title, mission title, subtitle, the briefing text capped at `max-h-40`, the media players, objectives, battle history, errors and the Start button, in that order. On a long briefing the Start button is below the fold of the card.
- Three labels on the card are small uppercase headings (the campaign title, "Objectives", "Battle history"). The project rule is no eyebrow headings.
- `MissionMediaPlayer` (`src/campaign/pages/components/MissionMediaFields.tsx`) draws the voiceover as a slim bar with play and mute, and the cutscene as a small inline video. `CampaignAudio` has no progress bar.
- There are no captions anywhere. Seven places exempt a player from the caption lint, in `MediaPlayer.tsx`, `MissionMediaFields.tsx` and `Briefing.tsx`.
- A mission holds `briefing` (Markdown), `objectives`, `voiceover`, `cutscene` and their `MediaPlayback` settings. It has no script, no speaker and no layout. A campaign has no cast.
- The page never says which mission of the campaign this is, which side the player has, who they face or which map it is. `mission.snapshot` holds all of it (`SkirmishDraft` in `src/play/drafts.ts`, `Participant` in `src/play/participants.ts`).
- `StartBoxOverlay` (`src/startbox/StartBoxOverlay.tsx`) draws start boxes over a map picture, and `useMissionMapAssets` reads a mission map's minimap.
- The page moves through `MissionRunPhase` (`src/campaign/run.ts`): briefing, checking, result, victory, defeat. While a launch is under way the Start button is disabled and reads "Game running…". The victory card has no text from the author.
- `parseCampaignJson` (`src/campaign/model.ts`) lists every field it keeps, so a new field is dropped until it is added there. `slotRefs` and `campaignMediaFiles` (`src/campaign/media.ts`) and `mapCampaignImages` (`src/campaign/images.ts`) each list the media slots, and a slot missing from one of them is not exported or not deleted.

## Approaches

Where the script lives was the main choice.

1. Lines on the mission, cast on the campaign. A script is a list of lines, each with a speaker, text and optional times. A caption file is one way to fill it. Chosen, because the lines can be edited in the builder, a speaker links to a portrait, and a briefing with no voiceover can still use Transmission.
2. Keep the author's caption file as media beside the voiceover and read it when the briefing plays. The author's file stays as they made it. But nothing in it can be edited in the builder, a speaker is only a name with no portrait, and an unvoiced briefing has no lines.
3. Mark speakers and times inside the briefing Markdown. One text to write. But it adds a syntax on top of Markdown, and times mixed into the briefing text are hard to read and easy to break.

The three layouts are three panel components on the one briefing route, sharing the backdrop, the top line, the start bar and the result phases. Three routes would copy all of those.

## Design

### 1. The document

```ts
type BriefingLayout = "dossier" | "tactical" | "transmission"
type BriefingFact = "side" | "opponents" | "map" | "restrictions"

interface CastMember {
  id: string
  name: string
  portrait?: ImageRef
  colour?: string        // "H S% L%", as Campaign.accent is stored
}

interface BriefingLine {
  id: string
  speaker?: string       // a CastMember id
  text: string           // plain text, not Markdown
  start?: number         // seconds into the audio or video
  end?: number
}

interface Campaign {
  // existing fields
  cast?: CastMember[]
  briefingLayout?: BriefingLayout     // absent means dossier
  briefingFacts?: BriefingFact[]      // absent means none
}

interface CampaignMission {
  // existing fields
  briefingLayout?: BriefingLayout     // replaces the campaign's for this mission
  briefingFacts?: BriefingFact[]      // replaces the campaign's, and [] means none
  script?: BriefingLine[]             // what the voiceover says
  cutsceneScript?: BriefingLine[]     // what the cutscene says
  debrief?: string                    // Markdown, shown on victory
}
```

Rules for reading a document:

- A campaign written before this spec has none of these fields and draws as Dossier with no facts row, which is today's card with the changes in section 4.
- `parseCampaignJson` drops a layout or fact it does not know, so a document from a newer coilbox falls back to Dossier.
- A line is kept when `text` is a string, including an empty one, so the editor never deletes a row someone is typing in. The briefing skips lines with no text.
- `start` and `end` are kept when they are finite and not negative. An `end` at or before its `start` is dropped.
- A `speaker` that names no cast member is drawn as no speaker.
- A cast portrait is a media slot. It joins `slotRefs`, `campaignMediaFiles` and `mapCampaignImages`, so export, import, duplicate and delete carry it the way they carry the icon.

Two helpers, in a new `src/campaign/briefing.ts`:

- `missionBriefingLayout(campaign, mission)` returns the mission's layout, else the campaign's, else `dossier`. It returns `dossier` for a Transmission mission whose script has no line with text, because Transmission has nothing to deliver.
- `missionBriefingFacts(campaign, mission)` returns the mission's list when the field is present, else the campaign's, else none.

### 2. Script, captions and timing

A script is timed when every line with text has a `start` and the starts never go down. `scriptIsTimed(script)` says so.

`currentLine(script, time)` returns the last line whose `start` is at or before `time`. That line ends at its `end`, or at the next line's `start`, or never for the last line. Between an `end` and the next `start` it returns nothing, so a pause in the voice shows no caption.

What a player gets, by what the author supplied:

| Voiceover | Script | Dossier and Tactical | Transmission |
| --- | --- | --- | --- |
| Yes | Timed | Caption of the current line, and a Transcript link | Lines arrive in step with the voice |
| Yes | Not timed | Transcript link only | Every line shown at once in a scrolling list, with the voice playing |
| No | Any | Transcript link only | The player moves to the next line themselves |
| Any | None | Nothing new | Drawn as Dossier |

No row guesses a time. An unvoiced Transmission is paced by the player, not by a reading speed, so there is no constant to tune and nobody is rushed.

Captions are on by default. A Captions button on the voiceover player turns them off, and the choice is kept for every campaign in `localStorage` under `coilbox.campaign.captions`, the way `src/content/highlightMe.ts` keeps its switch.

The Transcript link opens a drawer listing every line with its speaker. It is there whenever a script has a line with text, in every layout, so a voiceover with a script can always be read.

In Dossier and Tactical, a mission with a script and an empty `briefing` shows the script lines in its place.

### 3. The voiceover player

A new `useVoiceover(src, playback)` hook owns the audio element and returns `{ playing, muted, time, duration, toggle, restart, seek, setMuted, blocked }`. It reads `currentTime` on each animation frame while playing. All three layouts and the caption strip read from it, so there is one audio element on the page.

The player has play and pause, restart, mute, a progress bar that seeks, the Captions button when the script is timed, and the Transcript link when there is a script. `CampaignAudio` stays for the builder.

Starting the sound: when `voiceoverPlayback.autoplay` is on, the briefing calls `play()` on arrival. If the webview refuses, `blocked` is true and the player shows a Play button. It never starts muted in its place, because a muted voiceover says nothing. Whether each platform's webview allows the first `play()` is not known and needs checking by hand on macOS, Windows and Linux.

The voiceover pauses when the player presses Start, opens the cutscene or leaves the page. It does not start again by itself after a cutscene the player opened.

The other `MediaPlayback` fields keep their meaning. With `loop` on, the time returns to the start and the captions run again with it. With `muted` on, the voiceover starts muted and captions still show, because they follow the time and not the volume. `scroll` does not apply.

### 4. The shared frame

Every layout sits in the same frame. The backdrop and its order are unchanged.

```
← Test Campaign                              Mission 2 of 8  [progress]
 
  (layout panel)
 
[Easy|Normal|Hard]  Battle history  Watch cutscene        ▶ Start mission
```

- Top line: the back link carrying the campaign's title, and "Mission N of M" counted over `shownMissions(campaign)`, beside the existing `CampaignProgressBar` for the active playthrough. This replaces the uppercase campaign title.
- Start bar: pinned to the bottom of the page in every layout. It holds `RunDifficulty` when the mission varies by difficulty, a Battle history link, a Watch cutscene button when the mission has one, and Start. Start is never held back until a briefing has been heard.
- Battle history opens a drawer holding the existing `ReplayHistoryList`. It leaves the card.
- Errors and the "Left out" lines sit directly above the start bar, so they are next to the button they explain.
- The headings "Objectives" and "Forces" are sentence case headings, not uppercase labels.

"Mission N of M" is left out when the mission is not in `shownMissions`, which happens when an author opens a hidden mission. `CampaignProgressBar` is reused, with a size prop added if its size on the shelf does not suit one line.

While a launch is under way (`run.launching` or `run.running`), the layout panel is replaced by a launching panel with the mission title and one line saying how far the launch has got. `LaunchStage` in `src/campaign/run.ts` is `"preparing" | "engine" | "finishing"` and is private today. `useMissionRun` returns it as `stage`, and the panel says:

| Stage | Line |
| --- | --- |
| `preparing` | Preparing the mission |
| `engine`, before the game is running | Starting the game |
| `engine`, with `run.running` | Game running |
| `finishing` | Saving the result |

The start bar's controls are disabled.

### 5. Dossier

Today's card with the frame above.

```
┌──────────────────────────────┐
│ Aqua Regis                   │        (side graphic,
│ A damp start                 │         as today)
│ The lone surviving commander │
│ ...                          │
│ ▶ ↺ 🔇 ━━━━━───── CC         │
│ [portrait] Fleet Control     │
│ Establish a base and secure. │
│ Objectives                   │
│ ○ Destroy the enemy          │
│ You play Aven · Against Gear │
└──────────────────────────────┘
```

- The briefing text is no longer capped at `max-h-40`. The panel scrolls inside itself and the start bar stays put.
- The voiceover player sits under the briefing text, with the caption strip under it.
- The facts row is last, and is drawn only for the facts `missionBriefingFacts` returns.
- The side graphic is drawn as it is today.

The facts:

| Fact | Says | Left out when |
| --- | --- | --- |
| `side` | "You play Aven", from the player's `side` | The side is empty or random |
| `opponents` | "Against Gear and Claw", the distinct sides on other ally teams. "Against 2 opponents" when none of them names a side | There are no opponents |
| `map` | The map's name | Never |
| `restrictions` | "3 units withheld", from `disabledUnits` | The count is 0 |

An empty `side` means the engine picks the game's first side, and the briefing does not look that up. So an empty side is left out on purpose, here and in Tactical's forces list. An author who wants the side named sets it on the mission.

### 6. Tactical

```
┌───────────────┐ ┌────────────────────────────┐
│ Aqua Regis    │ │            ┌ ─ ─ ┐         │
│ A damp start  │ │            │Gear │         │
│ text...       │ │            └ ─ ─ ┘         │
│ Objectives    │ │ ┌ ─ ─ ┐                    │
│ ○ Destroy...  │ │ │ You │                    │
│ Forces        │ │ └ ─ ─ ┘                    │
│ ■ You · Aven  │ │ [portrait] Fleet Control   │
│ ■ Gear · AI   │ │ Establish a base...        │
└───────────────┘ └────────────────────────────┘
```

- The map is the mission map's minimap, at the picture's own proportions. `useMissionMapAssets` reads the minimap along with the heights and other layers a 3D backdrop needs, and Tactical needs the minimap alone, so read it with `useUnitsyncMinimap` as that hook does. While it loads the box shows a spinner. If it cannot be read the box shows the map's name.
- Start areas are drawn with `StartBoxOverlay` when `snapshot.startPosType` is 2 and `snapshot.startRects` has boxes. With any other start mode the map is drawn with no boxes. Scenario zones, units and triggers are never drawn, because they give the mission away.
- Forces lists every participant that is not a spectator or an empty slot, the player's ally team first. A row has the participant's colour, its name ("You" for the player), its side when it has one, and the AI's name.
- The forces list and the map already say the side, the opponents and the map, so those three facts are not repeated. The `restrictions` fact follows `missionBriefingFacts`. An author who wants the enemy hidden for one mission gives that mission another layout.
- The caption strip runs along the bottom of the map. The voiceover player sits under the briefing text.
- The side graphic is not drawn. The map has its place.
- Below the `lg` width the panel and the map stack, and the page scrolls above the start bar.

### 7. Transmission

```
                                        ┌────────────────┐
                                        │ Aqua Regis     │
                                        │ Objectives     │
                                        │ ○ Destroy...   │
                                        └────────────────┘
 
┌────────┐ Fleet Control
│portrait│ The lone surviving commander, you've escaped
└────────┘ to a wet humid world.
           ▶ ↺ 🔇 ━━━━━━───────────  CC  Transcript
```

- The backdrop fills the page. The current line is large, beside its speaker's portrait and under their name.
- The mission title and objectives sit in a small panel at the top right, in view the whole time.
- Transmission has three states, picked by the table in section 2. With a voiceover and a timed script, the line changes with `currentLine`. With a voiceover and a script that is not timed, the single line is replaced by every line in a scrolling list, each with its speaker, and nothing advances. With no voiceover, a Next button, Space and Enter move to the next line, and Back returns to the one before. The last line stays on screen.
- "Skip briefing" in the start bar stops the voiceover and jumps to the last line. Start works at any point.
- The side graphic and the `briefing` Markdown are not drawn. A Transmission author writes the script. The `briefing` field is kept, and is what Dossier would show if the script were removed.
- The line region is `aria-live="polite"` when the player paces it, and off when a voice is playing, so a screen reader does not talk over the recording.
- A change of line or speaker cross-fades, and is instant under reduced motion.

### 8. Speakers

A line with a speaker shows the cast member's portrait and name wherever the line is drawn: the caption strip, the Transmission line and the transcript.

- The name is always written out in the normal text colour. The cast colour is a bar beside the name and a ring on the portrait, so colour is never the only thing telling two speakers apart and the name keeps its contrast on any colour.
- A cast member with no portrait gets their initials on their colour.
- A line with no speaker shows text only, with no blank portrait.
- Portraits are cropped square with `object-fit: cover`.

### 9. Cutscene and debrief

The cutscene plays full window inside the briefing page, over everything but its own controls: play and pause, mute, a progress bar, Captions, and Skip (also Esc). When it ends or is skipped the briefing shows. `cutsceneScript` is drawn as captions along the bottom when it is timed.

It opens by itself on arrival only when the author turned on `cutscenePlayback.autoplay`, the mission is not complete in the active playthrough, and it has not already opened since coilbox started. So a retry after a defeat goes straight to the briefing. Otherwise the player opens it with Watch cutscene. If the webview refuses to start the sound, the cutscene shows a Play button over its first frame.

The cutscene comes first. When it opened by itself and the voiceover is also set to autoplay, the voiceover starts when the cutscene ends or is skipped.

The small inline cutscene player in the card is removed.

`debrief` is drawn with `BriefingProse` on the victory card, between the heading and the buttons. It is not shown on a defeat.

### 10. The builder

On the campaign edit page:

- A Cast section, a list like `CampaignRequires`. Each row has a portrait picker, a name and a colour (`CampaignAccentField`'s picker). Removing a member that lines still name asks first and says how many lines. Those lines keep their text and lose their speaker.
- A Briefings section with the campaign's layout and its facts, as four checkboxes.

In the mission editor's Presentation group:

- Layout: "Same as the campaign", or one of the three.
- Facts: "Same as the campaign", or the four checkboxes.
- A script editor under the voiceover field, and the same component under the cutscene field. Each line has a speaker select, the text and a start time. Lines can be added, removed and reordered.
- A start time is shown and typed as minutes and seconds to a tenth, such as `1:04.5`, and stored as seconds. An imported time keeps the precision its file had until the author edits that field.
- "Import captions" reads a WebVTT or SubRip file and fills the script. It asks first when the script already has lines.
- "Use current time" on a line sets its start from where the editor's audio preview is, rounded to a tenth of a second, so an author with no caption tool can time a script by listening.
- Debrief, a Markdown field like the briefing.
- Two warnings, drawn the way the stale scenario warning is: a voiceover with a script that is not timed, and a Transmission mission with no script.

Reading a caption file, in a new `src/campaign/captions.ts` with no new dependency. `parseCaptions(text)` returns a list of `{ text, start, end, speakerName? }`, or nothing for a file with no cue. It knows nothing about the cast.

- WebVTT: each cue becomes a line with the cue's start and end. Tags are removed and the cue's lines are joined with a space. A voice tag (`<v Fleet Control>`) names the speaker. A cue with several voice tags becomes one line under the first.
- SubRip: each numbered block becomes a line. It has no speakers.

The mission editor turns that list into script lines:

- A speaker name is trimmed and matched to the cast without regard to case. A name not in the cast is added to it with a new id from `crypto.randomUUID()`, and no portrait or colour. One name in one file is one cast member.
- The import says how many lines and which new speakers it will add before it does.
- A file that holds no cue is refused with a message, and the script is left as it was.

## Testing

- Unit tests for `captions.ts`: a WebVTT file with voice tags, tags inside text and a multi-line cue, a SubRip file with comma decimals, an empty file and a file that is neither.
- Unit tests for `briefing.ts`: `scriptIsTimed`, `currentLine` at a start, inside a gap and after the last line, and both `missionBriefing*` helpers with the mission field absent, present and empty.
- `parseCampaignJson` round trips every new field, drops an unknown layout and fact, and keeps a line with empty text.
- Export, import and duplicate carry a cast portrait, and removing a cast member deletes its file.
- DOM tests for each layout: the frame, the facts each setting shows, a caption appearing at its time with a stubbed audio clock, the transcript drawer, Transmission paced by the player, and Transmission falling back to Dossier with no script.
- DOM tests for the cutscene opening rules and for the debrief on victory.
- DOM tests for the builder: the cast list, the removal confirm, the script editor and a caption import that adds a speaker.
- By hand on macOS, Windows and Linux: whether a voiceover and a cutscene start with sound on arrival, and that the Play button shows when they do not.

## Issues

Every PR is based on `main`. Three can start at once: 1, 2 and 4.

1. Store the cast, layout, facts, scripts and debrief in the campaign document. Parse rules, the media slot lists and `briefing.ts`. Size M.
2. Read WebVTT and SubRip caption files into script lines. `captions.ts` and its tests. Size S.
3. Voiceover player with captions and a transcript. `useVoiceover`, the caption strip with speakers, the transcript drawer and the Captions switch, shown in Dossier. Size M. Needs 1 and 4.
4. Give the briefing a shared frame. The top line, the pinned start bar, the battle history drawer, errors above the bar, sentence case headings and the uncapped briefing text. Size M.
5. Facts row on the briefing. Size S. Needs 1 and 4.
6. Tactical layout. Size M. Needs 3.
7. Transmission layout. Size L. Needs 3.
8. Cast, layout and facts on the campaign edit page. Size M. Needs 1.
9. Script editor, caption import, layout and facts for a mission, debrief field and the two warnings in the mission editor. Size L. Needs 1, 2 and 8.
10. Full window cutscene with captions. Size M. Needs 3.
11. Launching panel, and the debrief on victory. Size S. Needs 1 and 4.
12. Document briefing layouts, cast, scripts and captions in `docs/developers/campaigns.md` and `docs/players/campaigns-and-scenarios.md`. Size S. Needs 6, 7, 9 and 10.

## Follow-on work

- Timing for each word. WebVTT can carry a time inside a cue, and Transmission could brighten words as they are spoken. Until then an author gets finer steps by writing shorter cues.
- One cast for briefings and for dialogue inside the mission.
- A voiced debrief with its own script.
- Tabs for a long briefing. The pinned start bar and the scrolling panel remove the reason they were proposed, so they wait until a briefing shows the need.
- Exporting a script back to a caption file.
