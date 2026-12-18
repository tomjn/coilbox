import { asContainer } from "../container/container";
import type { SkirmishDraft } from "../play/drafts";
import {
  type Difficulty,
  parseScenario,
  parseSetup,
  type Scenario,
} from "../scenario/model";
import { parseRelease, type Release } from "../scenario/release";
import { type CampaignMap, parseCampaignMap } from "./map/source";

/**
 * Campaign schema — the single source of truth for the shape of a campaign
 * document. Rust stores these as opaque JSON, so this file (and
 * {@link parseCampaignJson}) is the only place the shape is defined and validated.
 *
 * A campaign is an authored sequence of skirmish missions. Each mission carries a
 * *snapshot* of a full skirmish setup (copied from a preset at attach time) so the
 * campaign plays identically regardless of later preset edits. A mission may
 * also carry a scenario, snapshotted on exactly the same terms, which is what
 * the mission runtime plays once the engine is up.
 */

/**
 * How a stored media file (image, audio or video) is referenced:
 *
 * - `local` — a path relative to the portable `.coilbox/` folder, served straight to
 *   the webview by the `coilbox://` protocol. The way a *distribution* bundles media
 *   (including audio/video, which can't be a data URI). Only resolves in portable mode.
 * - `file` — a bare filename under the campaign's own app-data folder (`images/<id>/`
 *   for re-encoded images, `media/<id>/` for verbatim AV, picked by extension). How a
 *   *user-authored* campaign stores imported media; works on any install.
 * - `data` — a base64 `data:` URI inlined into the campaign JSON so an exported
 *   campaign travels in a single file. Images only (AV is far too large to inline).
 *
 * Used for every campaign image — panoramas, icons, backgrounds, side graphics — and,
 * via {@link MediaRef}, for mission audio/video.
 */
export type ImageRef =
  | { kind: "local"; path: string }
  | { kind: "file"; file: string }
  | { kind: "data"; dataUri: string };

/**
 * A reference to any campaign media (image, audio or video). Structurally identical
 * to {@link ImageRef} — the alias just documents intent at audio/video fields, which
 * in practice only use `local` (bundled) or `file` (user-imported AV).
 */
export type MediaRef = ImageRef;

/** @deprecated Use {@link ImageRef}; kept so existing panorama imports still type. */
export type PanoramaRef = ImageRef;

/**
 * Author playback config for a media slot. All fields optional; an absent field
 * falls back to a per-slot default at render time (decorative loops autoplay muted;
 * cues start paused and audible), so a campaign with no playback field renders
 * exactly as before this feature. Stored as a sibling of the media ref it configures
 * (mirroring `panoramaMap`/`sideGraphicMap`), so it survives export/import untouched.
 *
 * - `autoplay` / `loop` / `muted` — video and audio. `muted` is the *initial*
 *   mute-button state, and the viewer can toggle it. A decorative slot that
 *   autoplays is always muted. A voiceover that autoplays starts with sound, and
 *   shows a Play button when the webview refuses.
 * - `scroll` — image panorama only: horizontally scroll the backdrop (true) or hold
 *   it static and full-bleed (false). A no-op for video or non-panorama slots.
 *
 * Custom pause/play + mute/unmute controls are always rendered, so there is
 * deliberately no stored `controls` toggle.
 */
export interface MediaPlayback {
  autoplay?: boolean;
  loop?: boolean;
  muted?: boolean;
  scroll?: boolean;
}

/** Render style for a live map-preview slot. */
export type MapPreviewStyle = "textured" | "heightmap";

/**
 * Per-slot live map-preview configuration. When present on a mission's
 * `panoramaMap` / `sideGraphicMap`, that slot renders the mission's map as a
 * spinning 3D preview instead of its still image. The map itself is always the
 * mission `snapshot.mapName`.
 */
export interface MapPreviewConfig {
  style: MapPreviewStyle;
  /** Auto-orbit speed multiplier (1 = default). Clamped to 0.25–4 on read. */
  spinSpeed?: number;
  /** Show the water plane. Undefined = fall back to the map's own water heuristic. */
  water?: boolean;
}

/**
 * Per-slot spinning-unit configuration. When present on a mission's
 * `panoramaUnit` / `sideGraphicUnit`, that slot renders one of the game's units
 * as a slowly turning 3D model instead of its still image, so a briefing can
 * show the unit the mission is about. The game is always the mission's
 * `snapshot.gameName`, the way the map preview always uses `snapshot.mapName`.
 */
export interface UnitPreviewConfig {
  /** The unit's internal def name, as the game's unit dataset lists it. */
  unitDef: string;
  /** Auto-orbit speed multiplier (1 = default, negative = reversed). Clamped to
   *  0.25–4 on read. */
  spinSpeed?: number;
}

/**
 * Optional author override for downloading a mission's map through the install
 * gate. Absent = best-effort by `snapshot.mapName` (works for most rapid /
 * springfiles / BAR maps); set these when the map's springname or search URL
 * differs from its name.
 */
export interface MapDownloadHint {
  springName?: string;
  searchUrl?: string;
}

/** How a mission's briefing screen is laid out. Absent means `dossier`. */
export const BRIEFING_LAYOUTS = [
  "dossier",
  "tactical",
  "transmission",
] as const;
export type BriefingLayout = (typeof BRIEFING_LAYOUTS)[number];

/** A fact a briefing can list beside the text. Absent means none. */
export const BRIEFING_FACTS = [
  "side",
  "opponents",
  "map",
  "restrictions",
] as const;
export type BriefingFact = (typeof BRIEFING_FACTS)[number];

/** A character who speaks in a campaign's briefings. */
export interface CastMember {
  /** Stable id a {@link BriefingLine}'s `speaker` names. */
  id: string;
  name: string;
  portrait?: ImageRef;
  /** `H S% L%`, as {@link Campaign.accent} is stored. */
  colour?: string;
}

/** One spoken line of a briefing voiceover or cutscene. */
export interface BriefingLine {
  id: string;
  /** A {@link CastMember} id. Whether it names one is checked where the line is drawn. */
  speaker?: string;
  /** Plain text, not Markdown. */
  text: string;
  /** Seconds into the audio or video. */
  start?: number;
  end?: number;
}

export interface CampaignMission {
  /** UUID — a stable node id, so a future DAG progression can reference missions. */
  id: string;
  title: string;
  /** Location line shown under the title on the briefing screen. */
  subtitle?: string;
  briefing: string;
  objectives: string[];
  /** Scrolling briefing backdrop — a still image or a looping muted video. */
  panorama?: ImageRef;
  /** Playback config for `panorama` (scroll for images; autoplay/loop/muted for video). */
  panoramaPlayback?: MediaPlayback;
  /** Graphic beside the mission briefing card — a still image or a looping muted video. */
  sideGraphic?: ImageRef;
  /** Playback config for `sideGraphic` when it's a video. */
  sideGraphicPlayback?: MediaPlayback;
  /** Optional briefing voiceover (audio) played on the briefing screen. */
  voiceover?: MediaRef;
  /** Playback config for `voiceover` (autoplay/loop/muted). */
  voiceoverPlayback?: MediaPlayback;
  /** Optional intro cutscene (video) offered on the briefing screen. */
  cutscene?: MediaRef;
  /** Playback config for `cutscene`. */
  cutscenePlayback?: MediaPlayback;
  /** When set, the panorama slot renders a live 3D map preview instead of `panorama`. */
  panoramaMap?: MapPreviewConfig;
  /** When set, the side-graphic slot renders a live 3D map preview instead of `sideGraphic`. */
  sideGraphicMap?: MapPreviewConfig;
  /**
   * When set, the panorama slot renders a spinning 3D unit instead of `panorama`.
   * Never set alongside `panoramaMap`: a slot has one source.
   */
  panoramaUnit?: UnitPreviewConfig;
  /** When set, the side-graphic slot renders a spinning 3D unit instead of `sideGraphic`. */
  sideGraphicUnit?: UnitPreviewConfig;
  /** Optional install-gate download override for the mission's map. */
  mapDownload?: MapDownloadHint;
  /**
   * A full skirmish setup copied from a preset when the mission was attached. It is
   * a snapshot, never a live reference — editing the source preset never changes an
   * already-attached mission.
   */
  snapshot: SkirmishDraft;
  /**
   * A whole scenario document copied in when it was attached, on the same terms
   * as `snapshot`: a copy, never a live reference, so editing the source
   * scenario never changes an already-attached mission. Absent on a
   * preset-only mission, which plays as an ordinary skirmish.
   *
   * The mission keeps only out-of-engine presentation. Everything the runtime
   * plays (spawns, zones, triggers, objectives, dialogue) is in here.
   */
  scenario?: Scenario;
  /** Internal unit names to forbid, applied as `[RESTRICT] Limit=0` at launch. */
  disabledUnits: string[];
  /** Playable even if the previous mission is incomplete. */
  skippable: boolean;
  /** The id of a location on the campaign's map. */
  location?: string;
  /** Absent when Ready. */
  release?: Release;
  /** Replaces the campaign's layout for this mission. */
  briefingLayout?: BriefingLayout;
  /** Replaces the campaign's facts for this mission, and `[]` means none. */
  briefingFacts?: BriefingFact[];
  /** What the voiceover says. */
  script?: BriefingLine[];
  /** What the cutscene says. */
  cutsceneScript?: BriefingLine[];
  /** Markdown, shown on victory. */
  debrief?: string;
}

/**
 * A unit made in the unit builder and attached to the campaign (issue #4516).
 *
 * Attaching takes a copy, the way a mission snapshots its preset, so editing
 * the unit in the builder never changes the campaign. The copy itself (the
 * built model, unit definition, script and source document) is stored on disk
 * under `units/<campaignId>/<unitName>/`. This entry is what the document says
 * about it, which is enough to list it and to restrict it without reading the
 * copy.
 */
export interface CampaignUnit {
  /** The unit's internal name, which restrictions and build lists use. */
  unitName: string;
  /** The builder document it was copied from, for an update from the library. */
  projectId: string;
  /** The unit's name when it was copied. */
  name: string;
  /** The base game units that build it, as the copy has them. */
  builtBy: string[];
  /** When the copy was taken. */
  copiedAt: string;
  /**
   * The files of the copy, by name, while the campaign is an export file
   * (issue #4517): `unit.json` and each texture, as `data` refs. Never set on a
   * stored campaign. Import writes them into the copy's folder and removes the
   * field.
   */
  files?: Record<string, ImageRef>;
}

/** The file in a unit copy's folder that holds the unit itself. */
export const UNIT_FILE = "unit.json";

/** Whether a name is a bare file name, never a path. The plugin checks again. */
function isUnitFileName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= 128 &&
    !/[/\\]/.test(name) &&
    name !== "." &&
    name !== ".."
  );
}

/**
 * A campaign that must be finished before this one opens. `id` is the required
 * campaign's lineage (see {@link campaignLineage}), so the link survives that
 * campaign being exported and imported under a new id. `title` is what it was
 * called when the author picked it, so a lock can name a campaign the player
 * does not have.
 */
export interface CampaignRequirement {
  id: string;
  title: string;
}

/** When a campaign was imported, and the version the file held. */
export interface CampaignImported {
  /** The time of the import, which is also the `updatedAt` it saved with. */
  at: string;
  /** The `updatedAt` of the version in the file, as written by its author. */
  version: string;
}

export interface Campaign {
  schemaVersion: 1;
  id: string;
  /**
   * The id this campaign was first created with. Set on import, which gives the
   * campaign a new id, and cleared on duplicate, because a copy is a new
   * campaign. Absent means the campaign still has its first id.
   */
  lineageId?: string;
  /**
   * Set only by an import, and removed by a duplicate. Says when this copy was
   * imported and which version of the campaign the file held, so a later import
   * of the same campaign can tell whether the copy was edited since (its
   * `updatedAt` is no longer `at`) and whether the file is older.
   */
  imported?: CampaignImported;
  type: "ta";
  title: string;
  description: string;
  /** Author accent colour (`H S% L%` HSL triple, like the theme tokens),
   * applied as a scoped `--primary` on the campaign's own pages. */
  accent?: string;
  /** Small emblem shown on the campaign in lists. */
  icon?: ImageRef;
  /** Still backdrop shown behind the campaign detail page — image or looping video. */
  background?: ImageRef;
  /** Playback config for `background` when it's a video. */
  backgroundPlayback?: MediaPlayback;
  /** Portrait picture for the campaign's card. */
  cover?: ImageRef;
  /** Campaigns the player must finish before this one opens. */
  requires?: CampaignRequirement[];
  /** The characters who speak in the briefings. */
  cast?: CastMember[];
  /** Absent means `dossier`. */
  briefingLayout?: BriefingLayout;
  /** Absent means none. */
  briefingFacts?: BriefingFact[];
  /** Array order IS the linear play order. */
  missions: CampaignMission[];
  /**
   * Units from the unit builder every mission launches with, through a mutator
   * generated at launch. Absent on a campaign with none.
   */
  units?: CampaignUnit[];
  /**
   * Files the mission briefings show or play, under the name the Markdown uses.
   * Set on a copy or an export of a game's campaign, which has left the folder
   * those names pointed into (issue #5484).
   */
  briefingFiles?: Record<string, ImageRef>;
  /** The map the missions are placed on. Absent on a campaign that is a list. */
  map?: CampaignMap;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignProgress {
  completedMissionIds: string[];
  lastPlayedMissionId?: string;
  /**
   * How hard this run of the campaign is being played (issue #2220).
   *
   * On the run rather than on the mission because a campaign is one playthrough:
   * the player picks a difficulty once and every mission after it is played at
   * that level, which is what a campaign author means by "hard" and what a
   * player means when they say a campaign was too hard. It sits in progress
   * rather than in the campaign document so a bundled, read-only campaign can
   * still be played at a level of the player's choosing.
   *
   * Absent means nobody chose, which is every run recorded before this existed.
   * The launch then says nothing about difficulty and the runtime plays at its
   * own default, exactly as those runs already did.
   */
  difficulty?: Difficulty;
  /**
   * The persistent vars this run has carried so far, by name (issue #5294).
   * Written when a mission is won, from what the mission ended with, and handed
   * to every later mission that marks a var of the same name persistent. Keyed
   * by name rather than by mission, because the name is how one mission's var
   * is the next one's.
   *
   * Here rather than in the campaign document for the reason difficulty is: a
   * bundled campaign and a game's own campaign are read only, and their
   * progress lives in coilbox's progress file all the same.
   */
  vars?: Record<string, number>;
  updatedAt: string;
}

/** One run through a campaign. */
export interface Playthrough extends CampaignProgress {
  id: string;
  startedAt: string;
}

/** A campaign's playthroughs, of which `activeId` names the one being played. */
export interface CampaignRuns {
  activeId: string;
  playthroughs: Playthrough[];
}

/** Read with `readProgressFile` in `progress.ts`, which upgrades version 1. */
export interface ProgressFile {
  schemaVersion: 2;
  /** Keyed by campaign id. */
  campaigns: Record<string, CampaignRuns>;
  /**
   * When each campaign was first finished, by lineage id. Written once and
   * never removed, so a campaign a player finished keeps what it unlocked even
   * after the campaign is deleted.
   */
  finished: Record<string, string>;
}

/**
 * The id a campaign was first created with, which stays the same through
 * export and import. Every bundled and game campaign keeps the id in its file,
 * so for those it is the id.
 */
export function campaignLineage(campaign: Campaign): string {
  return campaign.lineageId ?? campaign.id;
}

/**
 * The date of a campaign's version: when its author last saved it. An imported
 * copy that has not been edited reports the version its file held, because the
 * day it was imported says nothing about the campaign. Without that, a player
 * who imports a campaign and passes it on would stamp it with the day they
 * imported it, and the author's next release would look older than it.
 *
 * "Edited" is `updatedAt` differing from the time of the import, not being later
 * than it, so a computer clock that was put back does not hide an edit.
 */
export function campaignVersion(campaign: Campaign): string {
  const { imported } = campaign;
  return imported && campaign.updatedAt === imported.at
    ? imported.version
    : campaign.updatedAt;
}

/** The `imported` field of a document, or none when either part is no string. */
function parseImported(value: unknown): { imported: CampaignImported } | null {
  if (typeof value !== "object" || value === null) return null;
  const { at, version } = value as Record<string, unknown>;
  if (typeof at !== "string" || typeof version !== "string") return null;
  return { imported: { at, version } };
}

/** The on-disk / shared shape produced by export and consumed by import. */
export interface CampaignExportFile {
  format: "coilbox-campaign";
  formatVersion: 1;
  campaign: Campaign;
}

/** Narrow an unknown to a {@link MediaRef}, or drop it (returns undefined). */
export function parseImageRef(value: unknown): MediaRef | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const p = value as Record<string, unknown>;
  if (p.kind === "local" && typeof p.path === "string") {
    return { kind: "local", path: p.path };
  }
  if (p.kind === "file" && typeof p.file === "string") {
    return { kind: "file", file: p.file };
  }
  if (p.kind === "data" && typeof p.dataUri === "string") {
    return { kind: "data", dataUri: p.dataUri };
  }
  return undefined;
}

/**
 * Narrow an unknown to a {@link MediaPlayback}, or drop it (returns undefined).
 * Only known boolean keys are kept, and undefined keys are *omitted* (not set to
 * `undefined`) so a render-side `playback.autoplay ?? default` never sees an
 * explicit undefined overwriting the default.
 */
function parsePlayback(value: unknown): MediaPlayback | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const p = value as Record<string, unknown>;
  const out: MediaPlayback = {};
  if (typeof p.autoplay === "boolean") out.autoplay = p.autoplay;
  if (typeof p.loop === "boolean") out.loop = p.loop;
  if (typeof p.muted === "boolean") out.muted = p.muted;
  if (typeof p.scroll === "boolean") out.scroll = p.scroll;
  return Object.keys(out).length ? out : undefined;
}

/** Narrow an unknown to a {@link MapPreviewConfig}, or drop it (returns undefined). */
function parseMapPreview(value: unknown): MapPreviewConfig | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const p = value as Record<string, unknown>;
  if (p.style !== "textured" && p.style !== "heightmap") return undefined;
  return {
    style: p.style,
    spinSpeed: typeof p.spinSpeed === "number" ? p.spinSpeed : undefined,
    water: typeof p.water === "boolean" ? p.water : undefined,
  };
}

/**
 * Narrow an unknown to a {@link UnitPreviewConfig}, or drop it (returns
 * undefined). A config naming no unit is dropped: the editor holds that state
 * while an author is still picking, but there is nothing to draw for it, so it
 * is not worth storing.
 *
 * A campaign that carries one of these still exports at the plain container
 * version (`transfer.ts`). An older build drops the field and renders the slot's
 * image, or the gradient, which is what this campaign looked like before the
 * author set a unit: a cosmetic loss, not a mission that plays differently.
 */
function parseUnitPreview(value: unknown): UnitPreviewConfig | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const p = value as Record<string, unknown>;
  if (typeof p.unitDef !== "string" || p.unitDef.trim() === "")
    return undefined;
  return {
    unitDef: p.unitDef,
    spinSpeed: typeof p.spinSpeed === "number" ? p.spinSpeed : undefined,
  };
}

/** Narrow an unknown to a {@link MapDownloadHint}, or drop it (returns undefined). */
export function parseMapDownload(value: unknown): MapDownloadHint | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const p = value as Record<string, unknown>;
  const springName =
    typeof p.springName === "string" ? p.springName : undefined;
  const searchUrl = typeof p.searchUrl === "string" ? p.searchUrl : undefined;
  if (!springName && !searchUrl) return undefined;
  return { springName, searchUrl };
}

/**
 * Narrow an unknown to a unit's carried files. Only inline `data` refs under a
 * name that cannot leave the copy's folder are kept.
 */
function parseUnitFiles(value: unknown): Record<string, ImageRef> | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const files: Record<string, ImageRef> = {};
  for (const [name, raw] of Object.entries(value)) {
    const ref = parseImageRef(raw);
    if (ref?.kind === "data" && isUnitFileName(name)) {
      files[name] = ref;
    }
  }
  return Object.keys(files).length > 0 ? files : undefined;
}

/** Narrow an unknown to the briefings' carried files, by the name used. */
function parseBriefingFiles(
  value: unknown,
): Record<string, ImageRef> | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const files: [string, ImageRef][] = [];
  for (const [name, raw] of Object.entries(value)) {
    const ref = parseImageRef(raw);
    if (ref) files.push([name, ref]);
  }
  return files.length > 0 ? Object.fromEntries(files) : undefined;
}

/**
 * Narrow an unknown to the campaign's attached units, or undefined when there
 * are none. An entry without a unit name or a source is dropped, and so is a
 * second entry with a name already seen, since one unit name is one unit in
 * the game.
 */
export function parseUnits(value: unknown): CampaignUnit[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const units: CampaignUnit[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const u = raw as Record<string, unknown>;
    if (typeof u.unitName !== "string" || !/^[a-z0-9_]{1,64}$/.test(u.unitName))
      continue;
    if (typeof u.projectId !== "string" || u.projectId === "") continue;
    if (units.some((seen) => seen.unitName === u.unitName)) continue;
    const files = parseUnitFiles(u.files);
    units.push({
      unitName: u.unitName,
      projectId: u.projectId,
      name: typeof u.name === "string" ? u.name : u.unitName,
      builtBy: stringArray(u.builtBy),
      copiedAt: typeof u.copiedAt === "string" ? u.copiedAt : "",
      ...(files ? { files } : {}),
    });
  }
  return units.length > 0 ? units : undefined;
}

/**
 * Narrow an unknown to a campaign's requirements, or undefined when there are
 * none. An entry without a text id is dropped, and a missing title becomes the
 * empty string.
 */
function parseRequires(value: unknown): CampaignRequirement[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const requires: CampaignRequirement[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || r.id === "") continue;
    requires.push({
      id: r.id,
      title: typeof r.title === "string" ? r.title : "",
    });
  }
  return requires.length > 0 ? requires : undefined;
}

/** A layout this version knows, or undefined, so a newer one falls back to the default. */
function parseLayout(value: unknown): BriefingLayout | undefined {
  return BRIEFING_LAYOUTS.find((layout) => layout === value);
}

/**
 * The facts this version knows, once each and in the order they were written.
 * Undefined only when the value is not a list. A list of nothing known is `[]`,
 * because on a mission `[]` means none and replaces the campaign's list, and a
 * newer coilbox wrote that list on purpose.
 */
function parseFacts(value: unknown): BriefingFact[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const facts: BriefingFact[] = [];
  for (const raw of value) {
    const fact = BRIEFING_FACTS.find((f) => f === raw);
    if (fact && !facts.includes(fact)) facts.push(fact);
  }
  return facts;
}

/**
 * Narrow an unknown to a campaign's cast, or undefined when nothing survives.
 * A member needs a text id and a string name, and the name may be empty so a
 * row being typed in is kept. A second member with an id already seen is
 * dropped, because a line's `speaker` names one id.
 */
function parseCast(value: unknown): CastMember[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const cast: CastMember[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const c = raw as Record<string, unknown>;
    if (typeof c.id !== "string" || c.id === "") continue;
    if (typeof c.name !== "string" || seen.has(c.id)) continue;
    seen.add(c.id);
    const portrait = parseImageRef(c.portrait);
    cast.push({
      id: c.id,
      name: c.name,
      ...(portrait ? { portrait } : {}),
      ...(typeof c.colour === "string" && c.colour !== ""
        ? { colour: c.colour }
        : {}),
    });
  }
  return cast.length > 0 ? cast : undefined;
}

/** A time in seconds: finite and not negative. */
function parseSeconds(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

/**
 * Narrow an unknown to a script, or undefined when nothing survives. A line
 * needs a text id and a string `text`, which may be empty. A bad time is
 * dropped and the line kept, and so is an `end` at or before its `start`. A
 * second line with an id already seen is dropped.
 */
function parseScript(value: unknown): BriefingLine[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const script: BriefingLine[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const l = raw as Record<string, unknown>;
    if (typeof l.id !== "string" || l.id === "") continue;
    if (typeof l.text !== "string" || seen.has(l.id)) continue;
    seen.add(l.id);
    const start = parseSeconds(l.start);
    const end = parseSeconds(l.end);
    script.push({
      id: l.id,
      text: l.text,
      ...(typeof l.speaker === "string" ? { speaker: l.speaker } : {}),
      ...(start !== undefined ? { start } : {}),
      ...(end !== undefined && (start === undefined || end > start)
        ? { end }
        : {}),
    });
  }
  return script.length > 0 ? script : undefined;
}

/** Coerce an unknown into a string array, dropping non-string members. */
function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string");
}

/**
 * Parse the raw JSON of a stored or imported campaign into a validated
 * {@link Campaign}, or `null` if the shape doesn't match. This is the single
 * untrusted-input validator (a bundled or imported campaign is untrusted) and the
 * future schema-migration point. Missing optional fields are normalized to
 * defaults (objectives → [], disabledUnits → [], skippable → false). A document
 * is rejected outright if a mission lacks a snapshot, its snapshot has no
 * `mapName` or `gameName` string (see `parseSetup`, issue #2473), or the ids
 * aren't unique.
 */
export function parseCampaignJson(json: string): Campaign | null {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  let d = data as Record<string, unknown>;

  // Accept the canonical coilbox container (issue #479), so a bundled campaign
  // can be the exact file the builder exported, dropped into
  // `.coilbox/campaigns/` as-is.
  const container = asContainer(d);
  if (
    container &&
    container.kind === "campaign" &&
    typeof container.payload === "object" &&
    container.payload !== null
  ) {
    d = container.payload as Record<string, unknown>;
    // An export carrying scenario media puts the document under `campaign`
    // beside the clips (`transfer.ts`, kindVersion 2), so unwrap that too. A
    // campaign document has no `campaign` field of its own, so this is
    // unambiguous.
    if (typeof d.campaign === "object" && d.campaign !== null) {
      d = d.campaign as Record<string, unknown>;
    }
  } else if (
    // Also accept the legacy export/share wrapper (`CampaignExportFile`).
    d.format === "coilbox-campaign" &&
    typeof d.campaign === "object" &&
    d.campaign !== null
  ) {
    d = d.campaign as Record<string, unknown>;
  }

  if (
    d.type !== "ta" ||
    typeof d.id !== "string" ||
    typeof d.title !== "string" ||
    !Array.isArray(d.missions)
  ) {
    return null;
  }

  const missions: CampaignMission[] = [];
  const seen = new Set<string>();
  for (const raw of d.missions) {
    if (typeof raw !== "object" || raw === null) return null;
    const m = raw as Record<string, unknown>;
    if (typeof m.id !== "string" || m.id === "" || seen.has(m.id)) return null;
    if (typeof m.title !== "string") return null;
    // The snapshot is the launch payload. A mission without one is unplayable.
    // run.ts reads snapshot.mapName and snapshot.gameName as plain strings to
    // look up the map and game before launch, so parseSetup rejects the whole
    // campaign when either is missing or the wrong type, the same failure
    // parseScenario reports for its own setup block (issue #2473).
    if (
      typeof m.snapshot !== "object" ||
      m.snapshot === null ||
      Array.isArray(m.snapshot)
    ) {
      return null;
    }
    const snapshot = parseSetup(m.snapshot as Record<string, unknown>);
    if (!snapshot) return null;
    // An attached scenario is optional, but a *present* one that will not parse
    // rejects the campaign rather than being dropped. Dropping it would leave a
    // mission that still launches and quietly plays as a plain skirmish, with
    // none of the triggers the author wrote.
    let scenario: Scenario | undefined;
    if (m.scenario !== undefined && m.scenario !== null) {
      const parsed = parseScenario(m.scenario);
      if (!parsed) return null;
      scenario = parsed;
    }
    seen.add(m.id);
    // A slot has one source, so a hand-edited document that sets both keeps the
    // map preview and drops the unit. Everything downstream can then test the
    // two in any order.
    const panoramaMap = parseMapPreview(m.panoramaMap);
    const sideGraphicMap = parseMapPreview(m.sideGraphicMap);
    const release = parseRelease(m.release);
    const missionLayout = parseLayout(m.briefingLayout);
    const missionFacts = parseFacts(m.briefingFacts);
    const script = parseScript(m.script);
    const cutsceneScript = parseScript(m.cutsceneScript);
    missions.push({
      id: m.id,
      title: m.title,
      subtitle: typeof m.subtitle === "string" ? m.subtitle : undefined,
      briefing: typeof m.briefing === "string" ? m.briefing : "",
      objectives: stringArray(m.objectives),
      panorama: parseImageRef(m.panorama),
      panoramaPlayback: parsePlayback(m.panoramaPlayback),
      sideGraphic: parseImageRef(m.sideGraphic),
      sideGraphicPlayback: parsePlayback(m.sideGraphicPlayback),
      voiceover: parseImageRef(m.voiceover),
      voiceoverPlayback: parsePlayback(m.voiceoverPlayback),
      cutscene: parseImageRef(m.cutscene),
      cutscenePlayback: parsePlayback(m.cutscenePlayback),
      panoramaMap,
      sideGraphicMap,
      panoramaUnit: panoramaMap ? undefined : parseUnitPreview(m.panoramaUnit),
      sideGraphicUnit: sideGraphicMap
        ? undefined
        : parseUnitPreview(m.sideGraphicUnit),
      mapDownload: parseMapDownload(m.mapDownload),
      snapshot,
      scenario,
      disabledUnits: stringArray(m.disabledUnits),
      skippable: m.skippable === true,
      ...(typeof m.location === "string" && m.location.trim() !== ""
        ? { location: m.location }
        : {}),
      ...(release ? { release } : {}),
      ...(missionLayout ? { briefingLayout: missionLayout } : {}),
      ...(missionFacts ? { briefingFacts: missionFacts } : {}),
      ...(script ? { script } : {}),
      ...(cutsceneScript ? { cutsceneScript } : {}),
      ...(typeof m.debrief === "string" && m.debrief !== ""
        ? { debrief: m.debrief }
        : {}),
    });
  }

  const map = parseCampaignMap(d.map);
  const cover = parseImageRef(d.cover);
  const requires = parseRequires(d.requires);
  const cast = parseCast(d.cast);
  const briefingLayout = parseLayout(d.briefingLayout);
  const briefingFacts = parseFacts(d.briefingFacts);
  const imported = parseImported(d.imported);

  return {
    schemaVersion: 1,
    id: d.id,
    ...(typeof d.lineageId === "string" && d.lineageId !== ""
      ? { lineageId: d.lineageId }
      : {}),
    ...imported,
    type: "ta",
    title: d.title,
    description: typeof d.description === "string" ? d.description : "",
    accent:
      typeof d.accent === "string" && d.accent !== "" ? d.accent : undefined,
    icon: parseImageRef(d.icon),
    background: parseImageRef(d.background),
    backgroundPlayback: parsePlayback(d.backgroundPlayback),
    ...(cover ? { cover } : {}),
    ...(requires ? { requires } : {}),
    ...(cast ? { cast } : {}),
    ...(briefingLayout ? { briefingLayout } : {}),
    ...(briefingFacts ? { briefingFacts } : {}),
    missions,
    units: parseUnits(d.units),
    briefingFiles: parseBriefingFiles(d.briefingFiles),
    ...(map ? { map } : {}),
    createdAt: typeof d.createdAt === "string" ? d.createdAt : "",
    updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : "",
  };
}
