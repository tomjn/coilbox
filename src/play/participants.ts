import { isBlackHex, pickTeamColorHex } from "@/lib/teamColor";
import { GRID, type StartRect } from "@/startbox/geometry";
import type { SkirmishAi } from "../content/bindings";
import type { BattleConfig } from "./bindings";
import type { BattleRestrictions } from "./drafts";

/**
 * The pure participant model and its derivation to an engine `BattleConfig`,
 * kept free of hooks and frame imports so consumers (campaign, conquest) and
 * their unit tests can use it without loading the UI stack. The launcher-side
 * hooks live in `./config`, which re-exports everything here.
 */

/**
 * Sentinel `side` value meaning "roll a concrete side at launch". Distinct from
 * `""` (engine default = first side): a Random row shows as Random in the picker
 * and is resolved to an actual side per-AI at the launch boundary by
 * `resolveRandomSides`. Prefixed to never collide with a real faction name.
 */
export const RANDOM_SIDE = "__random__";

/** Encode an AI reference to the persisted key (`kind:shortName`). */
export const aiKey = (a: { kind: string; shortName: string }) =>
  `${a.kind}:${a.shortName}`;

/**
 * A one-line byline for an AI dropdown item — its version and description when
 * present, as `"v1.2 · Balanced macro AI"`. A numeric version gets a `v` prefix;
 * a non-numeric one (e.g. `stable`) is left as-is. Returns undefined when the AI
 * carries neither field (many native AIs have no metadata), so callers can omit
 * the subline entirely. Author isn't a unitsync AI key, so it's never included.
 */
/**
 * Whether a player table has a faction column to draw. Pure.
 *
 * A game with one faction gives a picker holding that one faction, and a game
 * that is not installed gives a picker holding nothing, so both draw a control
 * with no choice in it. Zero-K is the one-faction case and the reason this
 * exists. Used by the skirmish table and the battle room's alike.
 */
export function showsFactionColumn(sides: { name: string }[]): boolean {
  return sides.length > 1;
}

export function aiByline(a: {
  version?: string;
  description?: string;
}): string | undefined {
  const version = a.version?.trim();
  const description = a.description?.trim();
  const v = version
    ? /^\d/.test(version)
      ? `v${version}`
      : version
    : undefined;
  return [v, description].filter(Boolean).join(" · ") || undefined;
}

/** Which of two AI versions the engine prefers, comparing each dotted part as
 *  text as `AILibraryManager::VersionCompare` does, so 0.5.9 beats 0.5.10. */
function compareAiVersions(a: string, b: string): number {
  const as = a.split(".");
  const bs = b.split(".");
  for (let i = 0; i < Math.max(as.length, bs.length); i++) {
    const x = as[i] ?? "0";
    const y = bs[i] ?? "0";
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/**
 * One entry per AI. Unitsync lists every version folder of a native AI, and
 * every copy across data folders, under one `shortName`. A start script and a
 * lobby name an AI by `shortName` alone, so the engine runs its highest version
 * whichever entry was picked, and that is the one kept.
 */
export function latestAiVersions<
  T extends { kind: string; shortName: string; version?: string },
>(ais: T[]): T[] {
  const latest = new Map<string, T>();
  for (const ai of ais) {
    const key = aiKey(ai);
    const kept = latest.get(key);
    if (!kept || compareAiVersions(ai.version ?? "", kept.version ?? "") > 0) {
      latest.set(key, ai);
    }
  }
  return [...latest.values()];
}

/** Narrow a full `SkirmishAi` to the reference stored on a participant. */
const toAiRef = (a?: SkirmishAi): Participant["ai"] | undefined =>
  a ? { kind: a.kind, shortName: a.shortName, name: a.name } : undefined;

/** Resolve a persisted `aiKey` against the current AI list, if still available. */
export function resolveAi(
  key: string,
  ais: SkirmishAi[],
): Participant["ai"] | undefined {
  if (!key) return undefined;
  const [kind, shortName] = key.split(/:(.*)/s);
  return toAiRef(ais.find((a) => a.kind === kind && a.shortName === shortName));
}

/**
 * The AI a new opponent should default to: the last one the user picked, or the
 * first available AI when nothing's been picked yet (or the last pick is gone).
 */
export function defaultAi(
  lastAi: string,
  ais: SkirmishAi[],
): Participant["ai"] | undefined {
  return resolveAi(lastAi, ais) ?? toAiRef(ais[0]);
}

export type Rgb = [number, number, number];

/** Distinct default team colours (0..1), cycled as participants are added. */
export const PALETTE: Rgb[] = [
  [0.9, 0.24, 0.2], // red
  [0.31, 0.55, 1.0], // blue
  [0.32, 0.79, 0.54], // green
  [0.96, 0.7, 0.26], // amber
  [0.7, 0.4, 0.9], // purple
  [0.36, 0.8, 0.85], // teal
  [0.95, 0.5, 0.7], // pink
  [0.6, 0.63, 0.7], // grey
];

/** One participant in the UI model. Index 0 is always "you". */
export interface Participant {
  id: string;
  kind: "you" | "ai";
  name: string;
  /** The player typed `name`, so it is kept when the bot's AI changes, even
   *  when it is shaped like a name Coilbox gives (see `isAutoAiName`). */
  namedByPlayer?: boolean;
  /** Selected AI (for `kind === "ai"`); absent = an empty/open slot. */
  ai?: { shortName: string; kind: "native" | "lua"; name?: string };
  /**
   * Faction/side name. Empty means "engine default (first side)";
   * `RANDOM_SIDE` means "roll a concrete side at launch" (see `resolveRandomSides`).
   */
  side: string;
  color: Rgb;
  allyTeam: number;
  /** Only meaningful on the "you" row. */
  spectator: boolean;
  /** Team handicap % (resource/damage bonus). Undefined = 0 (not emitted). */
  handicap?: number;
  /**
   * Chosen team slot (0-based). Rows sharing a slot form one engine team with
   * shared unit control; team-level attributes (ally, colour, side, handicap)
   * come from the slot's first row. Undefined = own slot by row order (the
   * pre-existing behaviour, so old drafts need no migration). Slots are
   * compacted to contiguous 0..k-1 indices by `effectiveTeams`, which also
   * decides which fixed map start position each team gets (StartPosType 0 keys
   * mapinfo positions by team index).
   */
  team?: number;
}

/**
 * An id no row in `taken` has. Drawn at random and checked against the roster
 * it is joining, because a roster is saved and comes back in a later session:
 * a counter starts again from nothing there and hands out ids the saved rows
 * already hold. Kept to a letter and hex digits, the shape ids have always had,
 * since a scenario writes them into its Lua as team keys.
 */
function freshId(taken: ReadonlySet<string>): string {
  for (;;) {
    const id = `p${crypto.randomUUID().slice(0, 8)}`;
    if (!taken.has(id)) return id;
  }
}

/**
 * Give every row that repeats an earlier row's id an id of its own, for a
 * roster saved while ids could still collide. The first row keeps the id, so
 * whatever refers to it by id still finds a row. Returns the same array
 * reference when no id repeats.
 */
export function uniqueParticipantIds(
  participants: Participant[],
): Participant[] {
  const taken = new Set(participants.map((p) => p.id));
  if (taken.size === participants.length) return participants;
  const seen = new Set<string>();
  return participants.map((p) => {
    if (!seen.has(p.id)) {
      seen.add(p.id);
      return p;
    }
    const id = freshId(taken);
    taken.add(id);
    return { ...p, id };
  });
}

/** The initial two-participant setup: you (ally 0) vs one AI (ally 1). */
export function initialParticipants(): Participant[] {
  const youId = freshId(new Set());
  return [
    {
      id: youId,
      kind: "you",
      name: "You",
      side: "",
      color: PALETTE[0],
      allyTeam: 0,
      spectator: false,
    },
    {
      id: freshId(new Set([youId])),
      kind: "ai",
      name: "AI 1",
      side: "",
      color: PALETTE[1],
      allyTeam: 1,
      spectator: false,
    },
  ];
}

/** The name an AI's bots are called by: its short name. */
const aiNameBase = (ai: { shortName: string }) => ai.shortName.trim() || "AI";

/**
 * A name for a bot playing `ai` that no other row in `participants` has: the
 * AI's short name, then a number when that is taken (`BARb`, `BARb 2`). The
 * engine hands this name to the game, which shows it as the player, so two
 * bots never share one. `selfId` is the row being named, whose own name does
 * not count as taken.
 */
export function aiName(
  ai: NonNullable<Participant["ai"]>,
  participants: Participant[],
  selfId?: string,
): string {
  const taken = new Set(
    participants.filter((p) => p.id !== selfId).map((p) => p.name),
  );
  const base = aiNameBase(ai);
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
  return name;
}

/** A bot name from before bots were named after their AI. */
const NUMBERED_AI = /^AI ?\d+$/;

/**
 * Whether a bot's name is one Coilbox gave it rather than one a preset or
 * another client chose: a numbered "AI 1", or `aiShortName`, the AI it runs now,
 * with or without a number. A multiplayer room takes the spaces out of both.
 */
export function isAutoAiName(name: string, aiShortName?: string): boolean {
  if (NUMBERED_AI.test(name)) return true;
  if (aiShortName === undefined) return false;
  const base = aiNameBase({ shortName: aiShortName });
  return [base, base.replace(/\s+/g, "")].some(
    (b) => name.startsWith(b) && /^( ?\d+)?$/.test(name.slice(b.length)),
  );
}

/**
 * The patch that gives row `p` the AI `ai`, renaming it after that AI when its
 * name is one Coilbox gave it. A typed name or one from a preset is kept.
 */
export function aiPatch(
  p: Participant,
  ai: NonNullable<Participant["ai"]>,
  participants: Participant[],
): Pick<Participant, "ai" | "name"> {
  return {
    ai,
    name:
      !p.namedByPlayer && isAutoAiName(p.name, p.ai?.shortName)
        ? aiName(ai, participants, p.id)
        : p.name,
  };
}

/**
 * Rename every bot still called "AI 1" and so on that has an AI, after that
 * AI. Covers drafts and presets saved before bots were named this way, and a
 * slot the default AI has just filled. Returns the same array reference when
 * no row needed a new name.
 */
export function nameNumberedAis(participants: Participant[]): Participant[] {
  const numbered = (p: Participant) =>
    !!p.ai && !p.namedByPlayer && NUMBERED_AI.test(p.name);
  if (!participants.some(numbered)) return participants;
  const next = [...participants];
  next.forEach((p, i) => {
    if (p.ai && numbered(p)) next[i] = { ...p, name: aiName(p.ai, next, p.id) };
  });
  return next;
}

/**
 * Build a fresh AI opponent, cycling the colour palette. It is named after its
 * AI, or "AI" and the lowest free number while it has none yet.
 * `defaultSide` defaults to `RANDOM_SIDE` so a newly added bot rolls a faction at
 * launch rather than always taking the game's first side (issue #332).
 */
export function makeAiParticipant(
  existing: Participant[],
  defaultSide: string = RANDOM_SIDE,
  ai?: Participant["ai"],
): Participant {
  const taken = new Set(existing.map((p) => p.name));
  let n = 1;
  while (taken.has(`AI ${n}`)) n++;
  return {
    id: freshId(new Set(existing.map((p) => p.id))),
    kind: "ai",
    name: ai ? aiName(ai, existing) : `AI ${n}`,
    ai,
    side: defaultSide,
    // Prefer the palette, but skip colours already taken (and never black), then
    // bridge hex -> play's float RGB (never the lobby's 0xBBGGRR int).
    color: hexToRgb(
      pickTeamColorHex({
        used: existing.map((p) => rgbToHex(p.color)),
        palette: PALETTE.map(rgbToHex),
      }),
    ),
    allyTeam: 1,
    spectator: false,
  };
}

/**
 * Replace any black/invalid participant colour with a distinct, non-black pick,
 * so a stale persisted draft (or older seeding) never shows a player as black.
 * The "you" row is seeded from the `remembered` colour when its own colour is
 * black/invalid; a valid draft colour is kept untouched. Colours already valid on
 * other rows are preserved and count as taken so heals stay distinct. Returns the
 * same array reference when nothing needed healing. Hex core -> play float RGB.
 */
export function sanitizeColors(
  participants: Participant[],
  remembered?: string,
): Participant[] {
  const palette = PALETTE.map(rgbToHex);
  const used: string[] = [];
  let changed = false;
  const next = participants.map((p) => {
    const hex = rgbToHex(p.color);
    if (!isBlackHex(hex)) {
      used.push(hex);
      return p;
    }
    const pick = pickTeamColorHex({
      remembered: p.kind === "you" ? remembered : undefined,
      used,
      palette,
    });
    used.push(pick);
    changed = true;
    return { ...p, color: hexToRgb(pick) };
  });
  return changed ? next : participants;
}

/**
 * The game's own side named Random, as BAR has, or undefined. The game rolls
 * that side itself, so it stands in for `RANDOM_SIDE` rather than appearing
 * beside it as a second Random.
 */
export function gameRandomSide(sides: { name: string }[]): string | undefined {
  return sides.find((s) => s.name.toLowerCase() === "random")?.name;
}

/**
 * Resolve every `RANDOM_SIDE` participant to a concrete side, rolling
 * independently per row so a table of Random bots gets varied factions. Kept pure
 * by injecting `roll` (a 0..1 source, `Math.random` by default); the launch path
 * supplies the randomness, so the participant model itself stays deterministic.
 *
 * A game with its own Random side gets that side, and rolls it at start.
 * Rows on a concrete side or on `""` (engine default) are left untouched. A single
 * side always resolves to that one; an empty sides list falls back to `""` (engine
 * default) so the sentinel never leaks into the start script and nothing crashes
 * before a game has scanned. Returns the same array reference when no row rolled.
 */
export function resolveRandomSides(
  participants: Participant[],
  sides: { name: string }[],
  roll: () => number = Math.random,
): Participant[] {
  const own = gameRandomSide(sides);
  let changed = false;
  const next = participants.map((p) => {
    if (p.side !== RANDOM_SIDE) return p;
    changed = true;
    if (own) return { ...p, side: own };
    if (sides.length === 0) return { ...p, side: "" };
    const idx = Math.min(sides.length - 1, Math.floor(roll() * sides.length));
    return { ...p, side: sides[idx].name };
  });
  return changed ? next : participants;
}

/**
 * Resolve the effective team grouping: each active (non-spectator) participant's
 * contiguous 0-based team index, and the leader (first row) of each team.
 *
 * Rows with the same valid `team` slot share one engine team; rows without one
 * (old drafts) each get their own slot by row position, preserving the historic
 * row-order teams. Groups are ordered by slot value then first appearance and
 * compacted to 0..k-1 — gaps self-heal (picks 1,1,3 become teams 0,0,1), so the
 * start script's `[TEAMn]` blocks stay contiguous and, under StartPosType 0,
 * team index i lands on the map's start position i.
 */
export function effectiveTeams(participants: Participant[]): {
  teamIndexById: Map<string, number>;
  leaderIdByTeam: string[];
} {
  const active = participants.filter((p) => !(p.kind === "you" && p.spectator));
  const groups = new Map<string, { sort: number; ids: string[] }>();
  active.forEach((p, i) => {
    const valid =
      p.team !== undefined && Number.isInteger(p.team) && p.team >= 0;
    const key = valid ? `t${p.team}` : `u${i}`;
    const g = groups.get(key);
    if (g) g.ids.push(p.id);
    else groups.set(key, { sort: valid ? (p.team as number) : i, ids: [p.id] });
  });
  // Stable sort: equal slot values keep first-appearance (row) order.
  const ordered = [...groups.values()].sort((a, b) => a.sort - b.sort);
  const teamIndexById = new Map<string, number>();
  const leaderIdByTeam: string[] = [];
  ordered.forEach((g, idx) => {
    leaderIdByTeam.push(g.ids[0]);
    for (const id of g.ids) teamIndexById.set(id, idx);
  });
  return { teamIndexById, leaderIdByTeam };
}

/**
 * Assign participant `id` to team slot `team` (0-based). Duplicates are legal —
 * rows sharing a slot get shared control of one team. Before applying the pick,
 * the current *effective* indices are materialised onto every active row, so the
 * change is anchored against what the user sees (compacted numbers), not
 * whatever stale slot values a draft carried.
 */
export function setParticipantTeam(
  participants: Participant[],
  id: string,
  team: number,
): Participant[] {
  const { teamIndexById } = effectiveTeams(participants);
  return participants.map((p) => {
    if (p.id === id) return { ...p, team };
    const eff = teamIndexById.get(p.id);
    return eff !== undefined && p.team !== eff ? { ...p, team: eff } : p;
  });
}

/**
 * A bonus as stored on a participant: whole percent, 0 to 100, with 0 as
 * undefined so an unset bonus writes no `Advantage` (see `toBattleConfig`).
 */
function bonusValue(percent: number): number | undefined {
  const whole = Math.max(0, Math.min(100, Math.round(percent)));
  return whole === 0 ? undefined : whole;
}

/** Set one AI's resource bonus. The human row never takes one. */
export function setAiBonus(
  participants: Participant[],
  id: string,
  percent: number,
): Participant[] {
  return participants.map((p) =>
    p.id === id && p.kind === "ai"
      ? { ...p, handicap: bonusValue(percent) }
      : p,
  );
}

/** Set the same resource bonus on every AI. The human row never takes one. */
export function setAllAiBonus(
  participants: Participant[],
  percent: number,
): Participant[] {
  return participants.map((p) =>
    p.kind === "ai" ? { ...p, handicap: bonusValue(percent) } : p,
  );
}

/** `#rrggbb` -> RGB in 0..1. */
export function hexToRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** RGB in 0..1 -> `#rrggbb`. */
export function rgbToHex([r, g, b]: Rgb): string {
  const to = (v: number) =>
    Math.round(Math.max(0, Math.min(1, v)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

/**
 * Derive the engine-shaped `BattleConfig` from the UI model. Spectators are
 * dropped from the team list; non-spectator participants get team indices from
 * `effectiveTeams` (chosen slots, compacted; row order when nothing was chosen),
 * so rows sharing a slot become one shared-control team whose attributes come
 * from its leader; ally-team values are remapped to a contiguous 0..k range. Every AI —
 * native or game Lua — becomes an `[AI]` block: `LoadSkirmishAIs` is the engine's
 * only route into the script, and it decides Lua-ness itself by matching the
 * shortname against the game's `LuaAI.lua`.
 *
 * Mod and map options are written as the setup holds them, with nothing added
 * for an option it left alone. A start script only needs what was changed, which
 * is how the engine team says a lobby should write one.
 */
/**
 * One start box from the editor's 0..200 grid to the start script's
 * `[top, left, bottom, right]` in 0..1. The engine reads the four `StartRect*`
 * keys as map fractions, which is the one place the two coordinate systems meet.
 */
function rectToScript(r: StartRect): [number, number, number, number] {
  return [r.top / GRID, r.left / GRID, r.bottom / GRID, r.right / GRID];
}

export function toBattleConfig(opts: {
  participants: Participant[];
  mapName: string;
  gameType: string;
  startPosType: number;
  /** Only the options the setup actually chose. The script holds nothing else. */
  modOptions: Record<string, string>;
  /**
   * Map options the setup chose. Singleplayer has no editor for these, so they
   * only ever arrive from a preset captured off a battle whose host had set some.
   */
  mapOptions?: Record<string, string>;
  /**
   * Ally start boxes on the 0..200 grid, keyed by the ally number the
   * participants carry. Written only under `startPosType` 2, the mode that draws
   * boxes: any other mode ignores whatever the setup happens to be holding, so a
   * saved layout can survive a change of mind without leaking into the script.
   */
  startRects?: Record<string, StartRect>;
  /** Units to disable entirely (rendered as `[RESTRICT]` limit 0). */
  disabledUnits?: string[];
  /**
   * The game the player picked, when `gameType` is its compatibility mode
   * mutator (issue #4562). Written as the `coilbox_compat_base` mod option so
   * the mutator's prelude can report the base game's name.
   */
  compatBase?: string;
}): BattleConfig {
  const {
    participants,
    mapName,
    gameType,
    startPosType,
    startRects,
    disabledUnits,
  } = opts;
  const modOptions = {
    ...opts.modOptions,
    ...(opts.compatBase ? { coilbox_compat_base: opts.compatBase } : {}),
  };
  const mapOptions = opts.mapOptions ?? {};
  const you = participants[0];
  const active = participants.filter((p) => !(p.kind === "you" && p.spectator));

  const { teamIndexById, leaderIdByTeam } = effectiveTeams(participants);
  const byId = new Map(active.map((p) => [p.id, p] as const));
  // One team per distinct slot; its attributes come from the leader (first row).
  const leaders = leaderIdByTeam.flatMap((id) => byId.get(id) ?? []);

  const allyValues = [...new Set(leaders.map((p) => p.allyTeam))].sort(
    (a, b) => a - b,
  );
  const allyIndexByValue = new Map(allyValues.map((v, i) => [v, i] as const));

  const teams = leaders.map((p) => {
    const team: BattleConfig["teams"][number] = {
      teamLeader: 0,
      allyTeam: allyIndexByValue.get(p.allyTeam) ?? 0,
      rgbColor: p.color,
      side: p.side || undefined,
    };
    // Handicap % maps onto the engine's `Advantage` (a resource-income bonus
    // fraction — the modern spelling of the legacy `Handicap` field), which
    // the play crate already emits per team.
    if (p.handicap) team.advantage = p.handicap / 100;
    return team;
  });

  const ais = active
    .filter((p) => p.ai)
    .map((p) => ({
      name: p.name,
      shortName: p.ai?.shortName ?? "",
      // A game Lua AI has no library version; the engine resolves it from the
      // game itself, so mark it as such rather than leaving the field blank.
      version: p.ai?.kind === "lua" ? "<game>" : undefined,
      team: teamIndexById.get(p.id) ?? 0,
      host: 0,
    }));

  return {
    mapName,
    gameType,
    myPlayerName: you.name,
    startPosType,
    players: [
      {
        name: you.name,
        spectator: you.spectator,
        team: you.spectator ? undefined : teamIndexById.get(you.id),
      },
    ],
    ais,
    teams,
    // An ally's box is keyed by the ally number the setup shows, which is not
    // its index here: `allyValues` drops the ally numbers nobody picked and
    // renumbers the rest from 0. Look the box up by the original number so a
    // roster on allies A and C still writes two boxes rather than one.
    allyTeams: allyValues.map((value) => {
      const rect = startPosType === 2 ? startRects?.[String(value)] : undefined;
      return rect
        ? { numAllies: 0, startRect: rectToScript(rect) }
        : { numAllies: 0 };
    }),
    modOptions: Object.keys(modOptions).length > 0 ? modOptions : undefined,
    mapOptions: Object.keys(mapOptions).length > 0 ? mapOptions : undefined,
    restrictedUnits:
      disabledUnits && disabledUnits.length > 0
        ? Object.fromEntries(disabledUnits.map((name) => [name, 0]))
        : undefined,
  };
}

/**
 * Re-apply a captured battle's personal levers onto a built config's player team
 * (the team `players[0]` — "you" — sits on, which is no longer always team 0 now
 * that team slots are assignable). Mirrors warpath's `applyPerks`: `advantage` adds to the team's
 * `Advantage` fraction (default 0), `incomeMultiplier` to its `IncomeMultiplier`
 * (default 1). Disabled units are handled by `toBattleConfig`'s own param, so this
 * only touches the two team levers a preset can't express through participants.
 * Mutates and returns `config` for chaining; a config with no teams — or a
 * spectating player, who has no team — is untouched.
 */
export function applyRestrictions(
  config: BattleConfig,
  restrictions?: BattleRestrictions,
): BattleConfig {
  const team = config.teams[config.players[0]?.team ?? -1];
  if (!restrictions || !team) return config;
  if (restrictions.advantage)
    team.advantage = (team.advantage ?? 0) + restrictions.advantage;
  if (restrictions.incomeMultiplier)
    team.incomeMultiplier =
      (team.incomeMultiplier ?? 1) + restrictions.incomeMultiplier;
  return config;
}
