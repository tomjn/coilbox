import { useSetting } from "@picoframe/frame";

/**
 * Which mode produced a replay. Conquest/warpath/campaign tag it at the exact
 * moment they read back their fresh replay for result detection (see
 * `play/detect.ts` call sites in `conquest/run.ts`, `runlite/runlite-run.ts`
 * and `campaign/run.ts`); skirmish and multiplayer don't read a replay back
 * for anything, so they tag it best-effort right after their launch exits
 * (see `play/tagReplayProvenance.ts`, used by `SkirmishPage.tsx` and
 * `multiplayer/battle/useBattleLaunch.ts`).
 */
export type ReplayMode =
  | "conquest"
  | "warpath"
  | "campaign"
  | "skirmish"
  | "multiplayer"
  /**
   * A synthetic rerun of a decoded replay's setup (issue #368's "refight this
   * setup") — every seated player from the source replay refought as an AI.
   * Not a genuine match: #466 uses this marker to exclude refights from player
   * stats. Tagged the same best-effort way as skirmish/multiplayer, right
   * after the launch exits (see `tagFreshReplay`, called from `RefightPanel`).
   */
  | "refight";

/**
 * Where a replay came from: the mode plus enough ids to link back to the
 * originating node/run/mission. Absent entirely on replays predating this
 * feature, or when the best-effort tagging attempt found nothing.
 */
export interface ReplayProvenance {
  mode: ReplayMode;
  /** Conquest: the galaxy document id. */
  galaxyId?: string;
  /** Warpath: the run's opaque id in `RunStateFile.runs`. */
  runId?: string;
  /** Campaign: the campaign document id. */
  campaignId?: string;
  /** Conquest/warpath: the node id fought at. */
  nodeId?: string;
  /** Campaign: the mission id played. */
  missionId?: string;
  /** Campaign: the playthrough it was played in. Absent on replays recorded
   * before campaigns had playthroughs. */
  playthroughId?: string;
  /** Refight: the filename of the replay the setup was refought from, so the
   * new replay's detail page can link back to it. */
  sourceReplayFilename?: string;
  /** Multiplayer: the lobby server Coilbox was connected to as the match
   * finished, sent to the hub with the replay (issue #5576). Absent for a
   * room this client hosted or joined directly. */
  lobbyServer?: ReplayLobbyServer;
}

/** A lobby server's address. The host is as it was dialled, without the
 * brackets an IPv6 address is shown in. */
export interface ReplayLobbyServer {
  host: string;
  port: number;
}

/**
 * Per-replay user state — a watched flag, favourite star, written note,
 * free-form tags, and provenance — persisted through the frame settings store (like the skirmish presets), keyed
 * by the replay's filename (stable within a content root, and available in the
 * cheap list summary where the demo's game-id isn't). Kept out of the Rust
 * store so it needs no new commands.
 */
export interface ReplayUserState {
  watched?: boolean;
  favourite?: boolean;
  note?: string;
  tags?: string[];
  provenance?: ReplayProvenance;
}

/**
 * The map as last read or written. A launch holds on to its setter for a whole
 * game, so the `state` that setter closed over can be older than a note or
 * favourite added meanwhile, and the settings store has no functional update.
 */
let latest: Record<string, ReplayUserState> = {};

export function useReplayUserState() {
  const [state, setState] = useSetting<Record<string, ReplayUserState>>(
    "content.replayState",
    {},
  );

  latest = state;

  const update = (key: string, patch: ReplayUserState) => {
    latest = { ...latest, [key]: { ...latest[key], ...patch } };
    setState(latest);
  };

  const get = (key: string): ReplayUserState => state[key] ?? {};

  const setWatched = (key: string, watched: boolean) => {
    update(key, { watched });
  };

  const setFavourite = (key: string, favourite: boolean) => {
    update(key, { favourite });
  };

  /** A blank note removes it. */
  const setNote = (key: string, note: string) => {
    update(key, { note: note.trim() ? note : undefined });
  };

  const setTags = (key: string, tags: string[]) => {
    update(key, { tags });
  };

  /** Record where a replay came from — set once, when the mode first reads it
   * back for result detection. A no-op re-set (same filename fought twice
   * over, unlikely) just overwrites with the latest provenance. */
  const setProvenance = (key: string, provenance: ReplayProvenance) => {
    update(key, { provenance });
  };

  /** Link every replay of campaign `fromId` to `toId`, in one write. */
  const moveCampaign = (fromId: string, toId: string) => {
    const next = moveReplayCampaign(latest, fromId, toId);
    if (next === latest) return;
    latest = next;
    setState(latest);
  };

  /** Every tag in use, sorted, for the filter dropdown. */
  const allTags = (): string[] => {
    const set = new Set<string>();
    for (const s of Object.values(state)) {
      for (const t of s.tags ?? []) set.add(t);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  };

  return {
    state,
    get,
    setWatched,
    setFavourite,
    setNote,
    setTags,
    setProvenance,
    moveCampaign,
    allTags,
  };
}

/**
 * The replay state with every campaign replay of `fromId` linked to `toId`
 * instead, for a campaign replaced by a newer copy under a new id. Only the
 * link changes, so notes, tags, stars and the rest stay. Returns `state` itself
 * when no replay links to `fromId`.
 */
export function moveReplayCampaign(
  state: Record<string, ReplayUserState>,
  fromId: string,
  toId: string,
): Record<string, ReplayUserState> {
  let moved = false;
  const next: Record<string, ReplayUserState> = {};
  for (const [filename, s] of Object.entries(state)) {
    if (
      s.provenance?.mode === "campaign" &&
      s.provenance.campaignId === fromId
    ) {
      moved = true;
      next[filename] = {
        ...s,
        provenance: { ...s.provenance, campaignId: toId },
      };
    } else {
      next[filename] = s;
    }
  }
  return moved ? next : state;
}

/**
 * Filenames tagged as a "refight this setup" rerun (#368's `mode: "refight"`
 * provenance) — the fallback marker #466 uses to exclude refights from stats
 * when the Rust-side `remixed` flag doesn't apply. Best-effort: a refight
 * whose tagging attempt failed (see `tagFreshReplay`) won't appear here.
 */
export function refightFilenames(
  state: Record<string, ReplayUserState>,
): Set<string> {
  const set = new Set<string>();
  for (const [filename, s] of Object.entries(state)) {
    if (s.provenance?.mode === "refight") set.add(filename);
  }
  return set;
}

/**
 * Filenames of replays from a scripted mode (campaign, Conquest, Warpath). Their
 * AIs carry handicaps and mission scripts, so the record against AI leaves them
 * out. Best-effort, like `refightFilenames`: a replay whose tagging failed counts
 * as a skirmish.
 */
export function scriptedModeFilenames(
  state: Record<string, ReplayUserState>,
): Set<string> {
  const set = new Set<string>();
  for (const [filename, s] of Object.entries(state)) {
    const mode = s.provenance?.mode;
    if (mode === "campaign" || mode === "conquest" || mode === "warpath") {
      set.add(filename);
    }
  }
  return set;
}
