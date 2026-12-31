import { plural, t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { open, save } from "@tauri-apps/plugin-dialog";
import { Bookmark, Play, Swords } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { summarizeSubstitutions } from "@/conquest/ai";
import {
  encodeContainerCode,
  encodeContainerJson,
  identify,
} from "@/container/container";
import { rememberCarriedShortname } from "@/container/shortnames";
import { useCompatSettings } from "@/content/compatSettings";
import {
  useReplays,
  useUnitsyncGameHeaders,
  useUnitsyncGameInfo,
  useUnitsyncMapInfo,
  useUnitsyncMapMeta,
  useUnitsyncMinimap,
  useUnitsyncScan,
  useUnitsyncThumbnails,
} from "@/content/config";
import { dependencyBlockReason } from "@/content/gameDependencies";
import { mergeMapTiers } from "@/content/mapTiers";
import { ResolveContentGate } from "@/content/pages/components/ResolveContentDrawer";
import {
  DependencyBlocked,
  ScanFailed,
} from "@/content/pages/components/states";
import {
  exactGameRequirement,
  exactMapRequirement,
} from "@/content/resolveContent";
import { useThumbsWithMap } from "@/content/useMapThumbs";
import { hostBlockedReason, NEW_ROOM_TARGET } from "@/direct/room";
import { useFactionLogos } from "@/factions/logos";
import { describeError } from "@/i18n/uiError";
import { withoutGeneratedGames } from "@/lib/generatedGames";
import { useMyTeamColor } from "@/lib/useMyTeamColor";
import { liveRoomKey } from "@/multiplayer/connections";
import { liveHostableKeys } from "@/multiplayer/protocol";
import {
  serverNameFor,
  useMultiplayer,
  useProtocolServers,
  usernameFromKey,
} from "@/multiplayer/store";
import { notify } from "@/notify/notify";
import { dedupePresetName } from "@/packs/manifest";
import {
  launchRequirements,
  missingLaunchDependency,
} from "@/play/launchContent";
import { withinGameFilter } from "@/profile/gameScope";
import type { StartRect } from "@/startbox/geometry";
import { isBoxMode, startPosNote } from "@/startbox/mode";
import {
  StartBoxControls,
  useStartBoxAllies,
} from "@/startbox/StartBoxControls";
import { StartBoxEditor } from "@/startbox/StartBoxEditor";
import { StartBoxOverlay } from "@/startbox/StartBoxOverlay";
import { StartPolygonOverlay } from "@/startbox/StartPolygonOverlay";
import { StartPosCard } from "@/startbox/StartPosCard";
import { useZerokStartBoxes } from "@/startbox/useZerokStartBoxes";
import { areasFromConfig, mapExtent, roomShape } from "@/startbox/zerok";
import { useBrandingEntry } from "../../content/branding";
import { loadReplays } from "../../content/replayList";
import { useReplayUserState } from "../../content/replayUserState";
import { buildImportCodeLink } from "../../deeplink/build";
import { copyDeepLink } from "../../deeplink/copyLink";
import { useImportParam } from "../../deeplink/useImportParam";
import { useOneShotParam } from "../../deeplink/useOneShotParam";
import { useRecordHubImport } from "../../hub/imports";
import { getProfile } from "../../profile/profile";
import { useResultRecords } from "../../records/useResultRecords";
import type { ModProject } from "../../workshop/project";
import { applyTweakMutatorRoute } from "../applyTweakMutatorRoute";
import type { BattleConfig } from "../bindings";
import { playExportPreset, playImportPreset } from "../bindings";
import { type CompatTarget, resolveCompatTarget } from "../compatTarget";
import {
  aiKey,
  applyRestrictions,
  defaultAi,
  effectiveTeams,
  initialParticipants,
  makeAiParticipant,
  nameNumberedAis,
  type Participant,
  RANDOM_SIDE,
  resolveRandomSides,
  rgbToHex,
  sanitizeColors,
  setAiBonus,
  setAllAiBonus,
  setParticipantTeam,
  toBattleConfig,
  uniqueParticipantIds,
  useLastAi,
  usePreferredTarget,
  useSkirmishAis,
} from "../config";
import { isAbnormal } from "../crash";
import { bumpAiHandicap } from "../debrief";
import {
  type BattleRestrictions,
  type SkirmishDraft,
  useSkirmishDraft,
  useSkirmishEngine,
} from "../drafts";
import { mergeGameAi } from "../gameAi";
import {
  hasPlacementOption,
  mapMetalAtLaunch,
  withMapMetalDefault,
} from "../mapMetal";
import { withOption } from "../modOptions";
import { usePlay } from "../PlayProvider";
import { type PendingLoad, PresetLoadGate } from "../PresetLoadGate";
import { named, undeclaredOptions } from "../presetFit";
import { missingForLoad, takenOptionKeys, withoutGame } from "../presetLoad";
import {
  ALL_PARTS,
  applySelection,
  type PresetSelection,
} from "../presetParts";
import {
  launchedPreset,
  PRESET_RECORDS_KEY,
  presetRecordKey,
} from "../presetRecord";
import {
  PRESET_KIND_VERSION,
  parsePresetJson,
  presetPayload,
  presetRoute,
  type SkirmishPreset,
  useSkirmishPresets,
} from "../presets";
import { reconcileParticipantAis } from "../reconcileAi";
import { useAiBonusSuggestions } from "../useAiBonusSuggestions";
import { startPositionCount } from "../usePresetFitFacts";
import { coilboxWidgetInstalled, withUserWidgets } from "../userWidgets";
import { useSkirmishDebrief } from "../useSkirmishDebrief";
import { DebriefDrawer } from "./components/DebriefDrawer";
import {
  EngineOverrideField,
  engineLabel,
} from "./components/EngineOverrideField";
import { GameOptionsPanel } from "./components/GameOptionsPanel";
import { GameSelectCard } from "./components/GameSelectCard";
import { MapCard } from "./components/MapCard";
import {
  MapLayerToggle,
  MapOverlayImage,
  useMapOverlayLayer,
} from "./components/MapOverlay";
import { NoEngineNotice } from "./components/NoEngineNotice";
import { ParticipantsTable } from "./components/ParticipantsTable";
import { PresetsDrawer } from "./components/PresetsDrawer";

/** A human summary of a loaded preset's faithful-replay restrictions, for the
 * banner that makes an otherwise-invisible disabled-unit/perk set visible. */
function restrictionSummary(r: BattleRestrictions): string {
  const parts: string[] = [];
  const units = r.disabledUnits?.length ?? 0;
  if (units > 0)
    parts.push(
      plural(units, { one: "# unit disabled", other: "# units disabled" }),
    );
  if (r.advantage) {
    const advantagePercent = Math.round(r.advantage * 100);
    parts.push(t`+${advantagePercent}% advantage`);
  }
  if (r.incomeMultiplier) {
    const incomePercent = Math.round(r.incomeMultiplier * 100);
    parts.push(t`+${incomePercent}% income`);
  }
  const summary = parts.join(" · ");
  return parts.length > 0
    ? t`Restricted battle — ${summary}`
    : t`Restricted battle`;
}

/** Basic singleplayer (skirmish) launcher: pick a game, map and opponents, then
 * launch the engine. Uses the preferred engine silently (no picker). */
export default function SkirmishPage() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const {
    target: preferredTarget,
    targets,
    loading: targetLoading,
    refresh: refreshTarget,
  } = usePreferredTarget();
  // An engine picked for Singleplayer only. One that has since been removed
  // falls back to the preferred engine.
  const [enginePick, setEnginePick] = useSkirmishEngine();
  const pickedTarget = targets.find((o) => o.enginePath === enginePick);
  const target = pickedTarget ?? preferredTarget;
  const enginePath = target?.enginePath;
  const dataDir = target?.dataDir;
  const { running, relayed, launch, cancel } = usePlay();
  const { setProvenance } = useReplayUserState();
  const {
    debrief,
    open: debriefOpen,
    checking: checkingResult,
    setOpen: setDebriefOpen,
    resolve: resolveDebrief,
    markUndetectable,
    reset: resetDebrief,
  } = useSkirmishDebrief();

  const scan = useUnitsyncScan(enginePath, dataDir);
  const { thumbs: batchThumbs } = useUnitsyncThumbnails(enginePath, dataDir);
  const { meta } = useUnitsyncMapMeta(enginePath, dataDir);
  const { headers: gameHeaders } = useUnitsyncGameHeaders(enginePath, dataDir);

  // Seed from the persisted draft so the setup (game, map, opponents, options)
  // survives navigation and restarts. The debounced effect below writes it back.
  const [draft, setDraft] = useSkirmishDraft();
  const [participants, setParticipants] = useState<Participant[]>(() =>
    draft.participants.length > 0
      ? uniqueParticipantIds(draft.participants)
      : initialParticipants(),
  );
  const [gameName, setGameName] = useState(() => draft.gameName);
  const bonusSuggestions = useAiBonusSuggestions(participants, gameName);
  const [mapName, setMapName] = useState(() => draft.mapName);
  const thumbs = useThumbsWithMap(batchThumbs, enginePath, dataDir, mapName);
  const [startPosType, setStartPosType] = useState(() => draft.startPosType);
  // Ally start boxes for choose-in-game, on the same 0..200 grid the battle room
  // draws on. Kept while another start-position mode is picked so switching back
  // returns the layout you drew. Only mode 2 reaches the start script.
  const [startRects, setStartRects] = useState<Record<string, StartRect>>(
    () => draft.startRects ?? {},
  );
  const [modOptionValues, setModOptionValues] = useState<
    Record<string, string>
  >(() => draft.modOptionValues);
  // Map options a captured battle brought with it. Singleplayer has no editor
  // for these: they are carried so a preset saved off a room replays with the map
  // set up the way the host had it. Another map drops them, because two maps can
  // use one key for different things (see `applySelection`).
  const [mapOptionValues, setMapOptionValues] = useState<
    Record<string, string> | undefined
  >(() => draft.mapOptionValues);
  const chooseMap = useCallback(
    (name: string) => {
      if (name !== mapName) setMapOptionValues(undefined);
      setMapName(name);
    },
    [mapName],
  );
  // Faithful-replay restrictions carried by a loaded conquest/warpath/MP preset
  // (disabled units + team-0 perks). Undefined for a hand-built skirmish. Held here
  // so `buildConfig` re-applies them on launch and the banner can show/clear them.
  const [restrictions, setRestrictions] = useState<
    BattleRestrictions | undefined
  >(() => draft.restrictions);
  const [error, setError] = useState<string | null>(null);
  const [compatSettings] = useCompatSettings();
  // A one-line notice when applying a preset/draft into a game that doesn't
  // offer one of its AIs, so the remap to a valid default isn't silent (#501).
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  const [presetsOpen, setPresetsOpen] = useState(false);
  const { presets, savePreset, touchPreset, removePreset } =
    useSkirmishPresets();
  // Best results sit under a key of their own, so sharing a preset never carries
  // them. The replay list tells a row whether its best replay still exists, and
  // is read again each time the sheet opens, because a game just played adds one.
  const {
    records: presetRecords,
    record: recordPresetResult,
    clear: clearPresetRecord,
  } = useResultRecords(PRESET_RECORDS_KEY);
  const { replays, refresh: refreshReplays } = useReplays(dataDir);
  const replayFilenames = useMemo(
    () => new Set(replays.map((r) => r.filename)),
    [replays],
  );
  useEffect(() => {
    if (presetsOpen) void refreshReplays();
  }, [presetsOpen, refreshReplays]);

  // Hosting is always offered, because a room on this computer needs no login at
  // all. A lobby server is one more place to host it, and only a live connection
  // that can host counts (issue #514, #2847): `hostableKeys` is every live lobby
  // login that is not Tachyon, focused first. Under Tachyon the server allocates a
  // dedicated autohost from its own pool and a client cannot host at all (see
  // `docs/internal/tachyon-protocol.md`). A room is a connection too once it is up, but
  // hosting on one that is already open opens nothing, so it is left out.
  const { connections, activeKey } = useMultiplayer();
  const hostServers = useProtocolServers();
  const hostableKeys = useMemo(
    () =>
      liveHostableKeys(connections, hostServers, activeKey).filter(
        (key) => !connections[key]?.direct,
      ),
    [connections, hostServers, activeKey],
  );
  // Why a room cannot be started now, or null. Coilbox is in one room at a time.
  const roomBlocked = hostBlockedReason(liveRoomKey(connections));

  // The team colour remembered across surfaces (shared with the MP lobby via the
  // same setting key). Empty = never picked.
  const [myColor, setMyColor] = useMyTeamColor();

  // One-shot heal on mount: a stale persisted draft (or older seeding) can leave
  // a participant — usually "you" — as black. Replace any black/invalid colour
  // with the remembered/non-black pick so the setup never opens showing black.
  const sanitized = useRef(false);
  useEffect(() => {
    if (sanitized.current) return;
    sanitized.current = true;
    setParticipants((ps) => sanitizeColors(ps, myColor));
  }, [myColor]);

  // Coilbox's own generated games are scanned like any other, but a skirmish in
  // one is never what a player meant, and the auto-pick below would otherwise
  // land on one on an install that has little else. One a draft already names
  // stays, so the draft is not silently moved off it.
  const games = useMemo(
    () => withoutGeneratedGames(scan.data?.games ?? [], gameName),
    [scan.data, gameName],
  );
  // What the setup may be on. `games` is everything installed, which the
  // dependency check and preset export still need.
  const offered = useMemo(() => withinGameFilter(games), [games]);
  const maps = mergeMapTiers(scan.data?.maps ?? [], thumbs, meta);
  const selectedGame = offered.find((g) => g.name === gameName) ?? null;
  // Fall back to the first map so a map is shown the instant maps load, without
  // waiting for the auto-pick effect below to commit `mapName`.
  const selectedMap = maps.find((m) => m.name === mapName) ?? maps[0] ?? null;
  const gameArchive = selectedGame?.primaryArchive.name;
  // A game that lacks an archive it depends on stops in the engine, so the page
  // stops first and names the archive (issue #3489).
  const dependency = selectedGame
    ? missingLaunchDependency(selectedGame.name, games)
    : null;
  const dependencyBlock = dependency?.gameName
    ? dependencyBlockReason(dependency.label, dependency.gameName)
    : null;
  // The selected game's AI catalogue, for the AI picker's difficulty pips.
  const brandingAi = useBrandingEntry(selectedGame ?? undefined)?.ai;
  const aiConfig = mergeGameAi(getProfile().ai, brandingAi);
  // Still scanning and nothing to show yet — the map card shows a spinner.
  const mapsLoading = scan.loading && maps.length === 0;
  const gamesLoading = scan.loading && games.length === 0;

  const gameInfo = useUnitsyncGameInfo(enginePath, dataDir, gameArchive);
  const { ais, loaded: aisLoaded } = useSkirmishAis(
    enginePath,
    dataDir,
    gameArchive,
  );
  // Whether `ais` is the selected game's own settled list. A query with no game
  // yet (the scan still loading) returns the engine's natives, which lack the
  // game's Lua AIs, so both the fill and reconcile passes below wait for this.
  // Mirrors `addableAisReady` in `useBattleRoom` (#531).
  const aisReady = !!gameArchive && aisLoaded;
  const [lastAi, setLastAi] = useLastAi();
  const minimap = useUnitsyncMinimap(enginePath, dataDir, selectedMap?.name);
  const overlay = useMapOverlayLayer(enginePath, dataDir, selectedMap?.name);
  // Overlays only make sense once a map is selected and its minimap resolves.
  const canOverlay = !!selectedMap && !!minimap.url;
  const sides = gameInfo.info?.sides ?? [];
  const factionLogos = useFactionLogos({
    game: selectedGame ?? undefined,
    enginePath,
    dataDir,
    gameArchive,
    sideNames: sides.map((s) => s.name),
  });
  const modOptions = gameInfo.info?.options ?? [];
  // Read only for a game that can take the map's own metal spots, because the
  // first read of a map hashes its archive.
  const mapInfo = useUnitsyncMapInfo(
    enginePath,
    dataDir,
    hasPlacementOption(modOptions) ? selectedMap?.name : undefined,
  );

  // Default the game/map selections to the first available once a scan lands.
  useEffect(() => {
    if (offered.length === 0 || offered.some((g) => g.name === gameName))
      return;
    // An installed game the filter excludes leaves behind options and unit
    // restrictions that mean nothing to the game the setup moves to.
    if (games.some((g) => g.name === gameName)) {
      setModOptionValues({});
      setRestrictions(undefined);
    }
    setGameName(offered[0].name);
  }, [offered, games, gameName]);
  useEffect(() => {
    if (maps.length > 0 && !maps.some((m) => m.name === mapName))
      chooseMap(maps[0].name);
  }, [maps, mapName, chooseMap]);

  // Mod options are per-game; reset entered values when the user switches game.
  // Guard against the initial undefined -> defined transition as the scan lands,
  // which is hydration (game restored from the draft), not a real switch — that
  // would otherwise wipe the mod options we just restored.
  const prevArchive = useRef(gameArchive);
  useEffect(() => {
    const prev = prevArchive.current;
    prevArchive.current = gameArchive;
    if (prev !== undefined && gameArchive !== undefined && prev !== gameArchive)
      setModOptionValues({});
  }, [gameArchive]);

  // Normalise participant factions to a valid side once the game's sides load.
  useEffect(() => {
    if (sides.length === 0) return;
    const valid = new Set(sides.map((s) => s.name));
    setParticipants((ps) => {
      let changed = false;
      const next = ps.map((p) => {
        // Keep the Random sentinel — it resolves to a real side at launch.
        if (p.side === RANDOM_SIDE) return p;
        if (!valid.has(p.side)) {
          changed = true;
          return { ...p, side: sides[0].name };
        }
        return p;
      });
      return changed ? next : ps;
    });
  }, [sides]);

  // Auto-select the last AI the user picked for any still-empty AI slot (the
  // default opponent, or one added before the AI list had loaded). Restored
  // participants already carry their `ai`, so this only fills genuine blanks.
  // Waits for the game's own list: filling from the natives fallback writes an
  // AI the game may not offer, which the pass below then flags as a
  // substitution the user never made.
  useEffect(() => {
    if (!aisReady) return;
    const preset = defaultAi(lastAi, ais);
    if (!preset) return;
    setParticipants((ps) => {
      let changed = false;
      const next = ps.map((p) => {
        if (p.kind === "ai" && !p.ai) {
          changed = true;
          return { ...p, ai: preset };
        }
        return p;
      });
      return changed ? next : ps;
    });
  }, [lastAi, ais, aisReady]);

  // Name each bot after its AI once it has one, so the game shows "BARb" over
  // its commander rather than "AI 3". Covers drafts and presets saved with
  // numbered names and a slot the pass above has just filled.
  useEffect(() => {
    const named = nameNumberedAis(participants);
    if (named !== participants) setParticipants(named);
  }, [participants]);

  // Reconcile every AI slot against the selected game's actual AI list (#501).
  // Presets and drafts are reused across games and versions, so switching the
  // game (or loading a preset for a different one) can leave a slot pointing at
  // an AI this game doesn't offer, which showed as a blank dropdown. Runs when
  // the AI list changes. Reads the current participants via a ref so an edit
  // doesn't re-trigger it. Remaps present-but-unavailable AIs to a valid default
  // and surfaces the swap, leaving genuine blanks to the fill pass above.
  //
  // Gated on `aisReady`: running while the game is still loading reconciled
  // against the engine's natives, swapping a valid Lua pick out and back again
  // once the real list landed, so the notice returned on every visit and no
  // pick ever stuck. While not ready the notice is left alone rather than
  // cleared, so a game switch doesn't blank it mid-flight.
  const participantsRef = useRef(participants);
  participantsRef.current = participants;
  useEffect(() => {
    if (!aisReady || ais.length === 0) return;
    const res = reconcileParticipantAis(participantsRef.current, ais, aisReady);
    if (res.changed) setParticipants(res.participants);
    // Clear a stale notice too, so switching to a game that offers every AI
    // doesn't leave the previous game's substitution message on screen.
    setAiNotice(summarizeSubstitutions(res.substitutions) ?? null);
  }, [ais, aisReady]);

  // Persist the working draft (debounced — one write after edits settle, not per
  // keystroke). Transient run state (running/error) is intentionally excluded.
  //
  // The write stamps `touchedAt` so the welcome screen's Continue zone can rank
  // the setup you were actually building against a Warpath run or a campaign
  // mission (#1011). Without it the collector could only offer whichever preset
  // you last loaded, which is a different setup from the one on screen.
  useEffect(() => {
    const id = setTimeout(() => {
      setDraft({
        participants,
        gameName,
        mapName,
        startPosType,
        startRects,
        modOptionValues,
        mapOptionValues,
        restrictions,
        touchedAt: Date.now(),
      });
    }, 400);
    return () => clearTimeout(id);
  }, [
    participants,
    gameName,
    mapName,
    startPosType,
    startRects,
    modOptionValues,
    mapOptionValues,
    restrictions,
    setDraft,
  ]);

  // Minimap marker colours in *team* order (leader colour per team), so under
  // fixed start positions marker N shows who actually spawns at position N.
  const activeColors = useMemo(() => {
    const byId = new Map(participants.map((p) => [p.id, p]));
    const { leaderIdByTeam } = effectiveTeams(participants);
    return leaderIdByTeam.flatMap((id) => {
      const p = byId.get(id);
      return p ? rgbToHex(p.color) : [];
    });
  }, [participants]);

  // The ally teams the roster actually has a participant on. A spectating
  // "you" holds no ally, so it contributes none. Start-box colour itself no
  // longer comes from the roster (issue #2797) - see `@/lib/allyPalette`.
  const alliesInPlay = useMemo(() => {
    const out = new Set<number>();
    for (const p of participants) {
      if (p.kind === "you" && p.spectator) continue;
      out.add(p.allyTeam);
    }
    return out;
  }, [participants]);
  // Ally state shared between the minimap's drag editor and the controls under
  // the start-position dropdown, exactly as the battle room shares it.
  const boxAllies = useStartBoxAllies(alliesInPlay, startRects);
  const boxMode = isBoxMode(startPosType);
  // Zero-K takes its boxes from the game or the map when either defines them,
  // and then ignores drawn ones, so those are shown in place of the editor
  // (issue #4194).
  const mapSize = mapExtent(selectedMap);
  const { config: fileBoxes } = useZerokStartBoxes({
    enginePath,
    dataDir,
    game: selectedGame,
    mapName: selectedMap?.name,
    extent: mapSize,
    room: roomShape(
      participants
        .filter((p) => !(p.kind === "you" && p.spectator))
        .map((p) => ({ ally: p.allyTeam, bot: p.kind === "ai" })),
    ),
  });
  const fileAreas = boxMode && fileBoxes ? areasFromConfig(fileBoxes) : null;

  const setStartBox = useCallback((ally: number, rect: StartRect) => {
    setStartRects((r) => ({ ...r, [String(ally)]: rect }));
  }, []);
  const clearStartBox = useCallback((ally: number) => {
    setStartRects((r) => {
      const next = { ...r };
      delete next[String(ally)];
      return next;
    });
  }, []);

  const you = participants.find((p) => p.kind === "you");
  const activeCount = participants.filter(
    (p) => !(p.kind === "you" && p.spectator),
  ).length;
  const aiRowsReady = participants
    .filter((p) => p.kind === "ai")
    .every((p) => !!p.ai);
  const canStart =
    !!target &&
    !!selectedGame &&
    !!selectedMap &&
    activeCount >= 2 &&
    aiRowsReady &&
    !dependencyBlock &&
    !running;

  const updateParticipant = (id: string, patch: Partial<Participant>) => {
    // Remember an explicit AI pick so later opponents default to it.
    if (patch.ai) setLastAi(aiKey(patch.ai));
    // Mirror MP's setColor: when "you" recolours, remember it so the colour stays
    // in sync across both surfaces. patch.color is play float RGB -> hex core.
    if (patch.color && participants.find((p) => p.id === id)?.kind === "you")
      setMyColor(rgbToHex(patch.color));
    setParticipants((ps) =>
      ps.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    );
  };
  const removeParticipant = (id: string) =>
    setParticipants((ps) => ps.filter((p) => p.id !== id));
  const clearAis = () =>
    setParticipants((ps) => ps.filter((p) => p.kind !== "ai"));
  // Added before the game's AI list settles, the slot is left blank for the fill
  // pass rather than seeded from the engine's natives.
  const addAi = () =>
    setParticipants((ps) => [
      ...ps,
      makeAiParticipant(
        ps,
        RANDOM_SIDE,
        aisReady ? defaultAi(lastAi, ais) : undefined,
      ),
    ]);

  // Derive the engine `BattleConfig` from the current setup, or null if a game
  // or map isn't selected yet. Shared by launch and export so they never drift.
  // `parts` defaults to the live participants so callers only need to pass an
  // override when launching a tweaked roster (see "Rematch with a tweak"),
  // where a freshly-computed array must be used instead of stale state.
  async function buildConfig(
    parts: Participant[] = participants,
    compat: CompatTarget = { kind: "off" },
  ): Promise<BattleConfig | null> {
    if (!selectedGame || !selectedMap) return null;
    // Roll each Random-faction bot to a concrete side here, at the impure launch
    // boundary, so the start script gets a real side and each Random AI rolls
    // independently. The participant model stays free of randomness (issue #332).
    const resolved = resolveRandomSides(parts, sides);
    // A coilbox widget in the content root only loads in a game that ships
    // `allowuserwidgets` off if the script turns it on (issue #5190).
    const widgetInstalled = target
      ? await coilboxWidgetInstalled(target.dataDir)
      : false;
    const chosen = target
      ? await mapMetalAtLaunch(modOptionValues, {
          enginePath: target.enginePath,
          dataDir: target.dataDir,
          gameArchive: selectedGame.primaryArchive.name,
          mapName: selectedMap.name,
        })
      : modOptionValues;
    // Disabled units render into `[RESTRICT]` via `toBattleConfig`; the team-0
    // perk levers are re-applied afterwards. Both no-op for a hand-built setup.
    return applyRestrictions(
      toBattleConfig({
        participants: resolved,
        mapName: selectedMap.name,
        gameType: compat.kind === "use" ? compat.gameType : selectedGame.name,
        compatBase: compat.kind === "use" ? compat.baseName : undefined,
        startPosType,
        startRects,
        modOptions: withUserWidgets(chosen, modOptions, widgetInstalled),
        mapOptions: mapOptionValues,
        disabledUnits: restrictions?.disabledUnits,
      }),
      restrictions,
    );
  }

  // The current setup as a launchable/saveable `SkirmishDraft` — shared by
  // "Save current setup", the debrief's "Save as preset", and (implicitly)
  // the persisted draft effect above.
  const currentDraft = (): SkirmishDraft => ({
    participants,
    gameName,
    mapName,
    startPosType,
    startRects,
    modOptionValues,
    mapOptionValues,
    restrictions,
  });

  // "Host as battle" (issue #373): take a skirmish draft (the current setup, or
  // a saved preset from the drawer) online. A draft's game or map might not be
  // installed locally at all (a preset saved on another machine, or an old one
  // whose content moved). `HostBattleForm` only ever offers installed
  // games/maps, so hosting one that isn't would silently open a battle for a
  // different game. Gate on the resolve-content flow (#387) first. Only once
  // both are confirmed installed does this navigate to the Battles hub with
  // the draft to seed (`BattlesPage`/`BattleRoomPage` carry it the rest of the
  // way). With no lobby login the draft goes to a room on this computer
  // (`NEW_ROOM_TARGET`), which needs none.
  const [pendingHost, setPendingHost] = useState<{
    draft: SkirmishDraft;
    title: string;
    serverKey: string | null;
  } | null>(null);
  // A draft/title waiting on which server to host it on (issue #2847), when
  // more than one live connection can. Cleared once the picker answers.
  const [hostPick, setHostPick] = useState<{
    draft: SkirmishDraft;
    title: string;
  } | null>(null);

  function proceedHost(
    draft: SkirmishDraft,
    title: string,
    serverKey: string | null,
  ) {
    const installed =
      games.some((g) => g.name === draft.gameName) &&
      maps.some((m) => m.name === draft.mapName) &&
      !missingLaunchDependency(draft.gameName, games);
    if (installed) {
      navigate("/battles", {
        state: { hostDraft: draft, hostTitle: title, hostServerKey: serverKey },
      });
      return;
    }
    setPendingHost({ draft, title, serverKey });
  }

  // With no lobby login the only place to host is a room on this computer, so it
  // is taken without asking. With one or more, the player is asked, because a
  // room and a server are different things to be hosting on.
  function hostAsBattle(draft: SkirmishDraft, title: string) {
    if (hostableKeys.length > 0) {
      setHostPick({ draft, title });
      return;
    }
    if (roomBlocked) {
      setError(roomBlocked);
      return;
    }
    proceedHost(draft, title, NEW_ROOM_TARGET);
  }

  async function onStart(parts: Participant[] = participants) {
    if (!target || dependencyBlock) return;
    // Only a game whose switch is on is looked at (issue #4562). A stale or
    // missing mutator stops the launch rather than launching without it.
    const compat = selectedGame
      ? await resolveCompatTarget({
          target,
          game: selectedGame,
          settings: compatSettings,
        })
      : ({ kind: "off" } as const);
    if (compat.kind === "blocked") {
      setError(compat.message);
      return;
    }
    const config = await buildConfig(parts, compat);
    if (!config) return;
    // Whether this game counts against a preset is settled now, from the setup
    // as it stands at launch. The sheet is locked while a game runs, so nothing
    // can change between here and the debrief.
    const preset = launchedPreset(presets, {
      ...currentDraft(),
      participants: parts,
    });
    setError(null);
    resetDebrief();
    // Snapshot the replays that exist before the engine runs, so any new file
    // afterwards can be tagged as a skirmish (and, on exit, decoded for the
    // debrief's outcome/duration — see `useSkirmishDebrief`). Best-effort: a
    // failure here just disables tagging/detection, never the launch itself.
    let beforePaths: Set<string> | null = null;
    try {
      const replays = await loadReplays(target.dataDir, true);
      beforePaths = new Set(replays.map((r) => r.path));
    } catch {
      beforePaths = null;
    }
    try {
      const res = await launch("skirmish", {
        about: { screen: "/play/skirmish" },
        config,
        executable: target.executable,
        dataDir: target.dataDir,
      });
      if (res.exitCode && res.exitCode !== 0) {
        const exitCode = res.exitCode;
        setError(t`Engine exited with code ${exitCode}.`);
      }
      // Cancelled before the game started: nothing to debrief.
      if (res.exitCode === null) return;
      // The crash drawer reports this run, so the debrief stays shut rather
      // than opening on top of it. A game can finish and then crash on the way
      // out, so its replay is still read and its result still recorded.
      const crashed = isAbnormal(res);
      if (!beforePaths) {
        if (!crashed) markUndetectable();
        return;
      }
      await resolveDebrief({
        target,
        beforePaths,
        playerName: config.myPlayerName,
        setProvenance,
        preset,
        recordResult: recordPresetResult,
        quiet: crashed,
      });
    } catch (e) {
      setError(describeError(e));
    }
  }

  const onRematch = () => {
    onStart();
  };

  // "Rematch with a tweak" (#370): nudge every AI's handicap by a fixed delta,
  // persist it onto the visible setup (where each AI's bonus control shows it),
  // and relaunch. The tweaked array is threaded through
  // explicitly rather than read back from `participants` — `setParticipants`
  // hasn't committed by the time `onStart` would otherwise read it.
  const onRematchWithTweak = (deltaPercent: number) => {
    const tweaked = bumpAiHandicap(participants, deltaPercent);
    setParticipants(tweaked);
    onStart(tweaked);
  };

  const saveCurrentPreset = (name: string): SkirmishPreset =>
    savePreset(name, currentDraft());

  // "New preset from replay…" (#368): save straight into the presets library,
  // leaving the current setup on the page untouched.
  const saveFromReplay = (name: string, draft: SkirmishDraft) => {
    savePreset(name, draft);
    notify({
      title: t`Saved to Presets`,
      body: t`"${name}" — replay it from Singleplayer → Presets.`,
      level: "success",
    });
  };

  // Every game the scan found, generated ones included. `games` hides those from
  // the picker, but a preset saved on one still has its game here.
  const scannedGameNames = (scan.data?.games ?? []).map((g) => g.name);

  // Installed, but the distribution's game filter leaves it out.
  const isExcludedGame = (name: string) =>
    scannedGameNames.includes(name) &&
    !withinGameFilter(scan.data?.games ?? []).some((g) => g.name === name);

  const notifyGameMissing = (p: SkirmishPreset) => {
    const missingGame = p.gameName;
    const presetName = p.name;
    void notify({
      title: isExcludedGame(missingGame)
        ? t`${missingGame} is not offered here`
        : t`You do not have ${missingGame}`,
      body: isExcludedGame(missingGame)
        ? t`The rest of "${presetName}" was loaded onto ${gameName}.`
        : t`The rest of "${presetName}" was loaded onto ${gameName}. Install the game to load it whole.`,
      level: "warning",
    });
  };

  const loadPreset = (
    p: SkirmishPreset,
    selection: PresetSelection = ALL_PARTS,
  ) => {
    // A preset naming a game this machine does not have cannot bring its game,
    // and must not pretend to. Setting the name anyway hands it to the
    // defaulting effect below, which replaces it with whatever sorts first, so
    // the setup silently ends up on a third game that is neither the preset's
    // nor the one you were on, with the map and roster loaded against it. The
    // game-keyed parts go with it, because their keys belong to the game that
    // is not here.
    let taken = selection;
    if (
      selection.parts.includes("game") &&
      p.gameName !== gameName &&
      (!scannedGameNames.includes(p.gameName) || isExcludedGame(p.gameName))
    ) {
      taken = withoutGame(selection);
      notifyGameMissing(p);
    }
    const next = applySelection(
      {
        participants,
        gameName,
        mapName,
        startPosType,
        startRects,
        modOptionValues,
        mapOptionValues,
        restrictions,
      },
      p,
      taken,
    );
    // The mod-option reset effect wipes values whenever the game archive changes
    // to a different defined value. Pre-seed `prevArchive` to the incoming game's
    // archive so restoring a preset for a different game doesn't discard the
    // options we just worked out (mirrors the initial draft-hydration escape).
    // `applySelection` has already cleared the ones a game change invalidates,
    // so the effect has nothing left to do that would be right.
    prevArchive.current = games.find(
      (g) => g.name === next.gameName,
    )?.primaryArchive.name;
    setParticipants(uniqueParticipantIds(next.participants));
    setGameName(next.gameName);
    setMapName(next.mapName);
    setStartPosType(next.startPosType);
    setStartRects(next.startRects ?? {});
    setModOptionValues(next.modOptionValues);
    setMapOptionValues(next.mapOptionValues);
    setRestrictions(next.restrictions);
    touchPreset(p.id);
  };

  // Loading a saved preset checks its game and map first, as importing one does
  // (issue #1302). Nothing changes until the check passes, so cancelling leaves
  // the setup as it was.
  const [pendingLoad, setPendingLoad] = useState<PendingLoad | null>(null);
  // Options carried onto another version of the preset's game, to be checked
  // against what that version declares once it has been read.
  const [loadedOnto, setLoadedOnto] = useState<{
    game: string;
    presetName: string;
    keys: string[];
  } | null>(null);
  const installedForLoad = {
    games: scannedGameNames,
    maps: maps.map((m) => m.name),
  };
  const requestLoad = (
    p: SkirmishPreset,
    selection: PresetSelection = ALL_PARTS,
    then?: () => void,
  ) => {
    if (missingForLoad(p, selection, installedForLoad).length === 0) {
      loadPreset(p, selection);
      then?.();
      return;
    }
    setPendingLoad({ preset: p, selection, then });
  };

  // Runs the load once the gate has passed and this page's own scan agrees. The
  // gate reads the install through its own hook, which can see a download land
  // a render before this page does, and loading against the older list would
  // put the setup back on whichever game sorts first.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `loadPreset` is rebuilt every render, and clearing `pendingLoad` is what keeps this to one run
  useEffect(() => {
    if (!pendingLoad?.resolved) return;
    const { preset, selection, how, then } = pendingLoad;
    if (
      scan.data &&
      missingForLoad(preset, selection, installedForLoad).length > 0
    )
      return;
    setPendingLoad(null);
    loadPreset(preset, selection);
    if (how?.kind === "without") notifyGameMissing(preset);
    if (how?.kind === "onto") {
      setLoadedOnto({
        game: how.game,
        presetName: preset.name,
        keys: takenOptionKeys(preset.modOptionValues, selection),
      });
    }
    then?.();
  }, [pendingLoad, scan.data]);

  // Say what the version the preset was loaded onto does not declare, once the
  // version has been read (issue #1300 does the same for a battle room).
  useEffect(() => {
    if (!loadedOnto || gameName !== loadedOnto.game) return;
    if (gameInfo.status === "loading" || gameInfo.status === "idle") return;
    const { game, presetName, keys } = loadedOnto;
    setLoadedOnto(null);
    const missing =
      gameInfo.status === "ready"
        ? undeclaredOptions(keys, gameInfo.info?.options)
        : [];
    const names = named(missing);
    void notify({
      title: t`Loaded "${presetName}" onto ${game}`,
      body:
        missing.length > 0 ? t`${game} does not declare ${names}.` : undefined,
      level: missing.length > 0 ? "warning" : "success",
    });
  }, [loadedOnto, gameName, gameInfo.status, gameInfo.info, t]);

  /**
   * Apply a project to a game with no tweak slots, by writing the mutator
   * archive and playing that instead.
   *
   * The mutator depends on the open game and supplies only what the project
   * changes, so the map, roster and options all still mean what they meant: the
   * only thing that moves is which game the setup names. `prevArchive` is
   * pre-seeded for the same reason loading a preset does it, because the game
   * archive changing is what the option-reset effect watches for and the
   * options here are still the ones the setup chose.
   */
  async function applyTweakMutator(project: ModProject) {
    if (!target) throw new Error(t`No engine selected.`);
    const applied = await applyTweakMutatorRoute({
      target,
      gameArchive,
      gameName,
      project,
    });
    prevArchive.current = applied.archiveName;
    setGameName(applied.gameType);
    const projectName = project.name;
    notify({
      title: t`Playing with "${projectName}"`,
      body: [
        t`${gameName} has no tweak slots, so the project is carried by a generated game that depends on it.`,
        applied.typedNote,
      ]
        .filter(Boolean)
        .join(" "),
      level: "success",
    });
  }

  // Share a preset: serialize it and write to a file the user picks. The write
  // goes through the plugin (no frontend fs plugin), mirroring the start-script
  // export above.
  async function onExportPreset(preset: SkirmishPreset) {
    setError(null);
    try {
      const dest = await save({
        title: t`Export preset`,
        defaultPath: `${preset.name || "preset"}.json`,
        filters: [{ name: t`Coilbox preset`, extensions: ["json"] }],
      });
      if (!dest) return;
      await playExportPreset({
        json: encodeContainerJson(
          "preset",
          PRESET_KIND_VERSION,
          presetPayload(preset, games),
        ),
        dest,
      });
    } catch (e) {
      setError(describeError(e));
    }
  }

  // Copy a preset as a coilbox://import?code= link (issue #498), an addition
  // alongside the file-export share action above, not a replacement for it.
  function onCopyPresetLink(preset: SkirmishPreset) {
    const code = encodeContainerCode(
      "preset",
      PRESET_KIND_VERSION,
      presetPayload(preset, games),
    );
    void copyDeepLink(buildImportCodeLink(code));
  }

  // Import a shared preset file: read it, validate the shape, then, once its
  // game and map are confirmed installed (or downloaded, #387) — add it as a
  // new preset (fresh id/timestamps via savePreset) without touching the
  // current setup.
  const [pendingPreset, setPendingPreset] = useState<
    (SkirmishDraft & { name?: string }) | null
  >(null);

  async function onImportPreset() {
    setError(null);
    try {
      const src = await open({
        title: t`Import preset`,
        multiple: false,
        filters: [{ name: t`Coilbox preset`, extensions: ["json"] }],
      });
      if (typeof src !== "string") return;
      const { json } = await playImportPreset({ src });
      const parsed = parsePresetJson(json);
      if (!parsed) {
        setError(t`That file isn't a valid coilbox preset.`);
        return;
      }
      // Take the preset's word for the shortname of the build it pins, so a
      // re-share from here carries it on (issue #1383).
      rememberCarriedShortname(identify(json).game);
      setPendingPreset(parsed);
    } catch (e) {
      setError(describeError(e));
    }
  }

  // A confirmed `coilbox://import` deep link (issue #388) lands here with a
  // preset code in the query string. Decode it with the same validator as a file
  // import, then hand off to the content-resolution gate below.
  const { code: presetImportCode, hubItemId } = useImportParam();
  const recordHubImport = useRecordHubImport();
  useEffect(() => {
    if (!presetImportCode) return;
    const parsed = parsePresetJson(presetImportCode);
    if (!parsed) {
      setError(t`That link isn't a valid coilbox preset.`);
      return;
    }
    rememberCarriedShortname(identify(presetImportCode).game);
    setPendingPreset(parsed);
  }, [presetImportCode, t]);

  // Opening one saved preset by address (issue #1372, `presetRoute`). Loads it
  // into the setup, which is what the drawer's own Load does, so arriving by
  // link and picking the row end in the same place.
  //
  // Waits for the content scan, because the defaulting passes above move the
  // game and map to the first installed one as it lands, and would drag the
  // preset's picks along with them. A preset the link names but this install no
  // longer has is said out loud rather than leaving the page looking untouched.
  const openPresetId = useOneShotParam("preset");
  const openedPreset = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `requestLoad` is rebuilt every render, and the ref guard is what keeps this to one run
  useEffect(() => {
    if (!openPresetId || scan.loading) return;
    if (openedPreset.current === openPresetId) return;
    openedPreset.current = openPresetId;
    const preset = presets.find((p) => p.id === openPresetId);
    if (!preset) {
      void notify({
        title: t`That preset isn't here any more. It may have been deleted.`,
        level: "warning",
      });
      return;
    }
    const loadedName = preset.name;
    requestLoad(
      preset,
      ALL_PARTS,
      () =>
        void notify({
          title: t`Loaded the preset "${loadedName}".`,
          level: "success",
        }),
    );
  }, [openPresetId, scan.loading, presets]);

  const rematchMapName = selectedMap?.name;

  return (
    <div className="mx-auto flex w-full max-w-[120rem] flex-col gap-5 p-4">
      <TooltipProvider>
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h1 className="text-lg font-semibold">
            <Trans>Singleplayer</Trans>
          </h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {you && (
              <label
                htmlFor="spectate-you"
                className="inline-flex cursor-pointer items-center gap-2 text-sm text-muted-foreground"
              >
                <Switch
                  id="spectate-you"
                  checked={you.spectator}
                  disabled={running}
                  onCheckedChange={(v) =>
                    updateParticipant(you.id, { spectator: v === true })
                  }
                />
                <Trans>Spectate</Trans>
              </label>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label={t`Presets`}
                  onClick={() => setPresetsOpen(true)}
                  disabled={running}
                >
                  <Bookmark className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <Trans>Presets</Trans>
              </TooltipContent>
            </Tooltip>
            <Button
              variant="outline"
              onClick={() =>
                hostAsBattle(
                  currentDraft(),
                  `${gameName || "Skirmish"} (hosted)`,
                )
              }
              disabled={
                running || !selectedGame || !selectedMap || !!dependencyBlock
              }
            >
              <Swords className="size-4" />{" "}
              <Trans context="host a battle">Host</Trans>
            </Button>
            <Button onClick={() => onStart()} disabled={!canStart}>
              <Play className="size-4 fill-current" />{" "}
              {running ? t`Game running…` : t`Start game`}
            </Button>
          </div>
        </header>
      </TooltipProvider>

      <PresetsDrawer
        open={presetsOpen}
        onOpenChange={setPresetsOpen}
        presets={presets}
        thumbs={thumbs}
        currentGameName={gameName}
        currentMapName={mapName}
        currentStartPosType={startPosType}
        currentOptions={{ modOptionValues, mapOptionValues }}
        gameArchiveFor={(name) =>
          games.find((g) => g.name === name)?.primaryArchive.name
        }
        modOptionsSchema={modOptions}
        enginePath={enginePath}
        dataDir={dataDir}
        archive={gameArchive}
        scanFailure={scan.error}
        // Over the top of whatever the options already say, which is the point
        // of applying a project after a preset rather than instead of one.
        onApplyTweaks={(slots) =>
          setModOptionValues((current) => ({ ...current, ...slots }))
        }
        onApplyMutator={applyTweakMutator}
        onLoad={requestLoad}
        onSave={saveCurrentPreset}
        onDelete={removePreset}
        onSaveCopy={(p) => {
          const copyName = dedupePresetName(
            presets.map((own) => own.name),
            p.name,
          );
          savePreset(copyName, p);
          void notify({
            title: t`Saved "${copyName}" to your presets.`,
            level: "success",
          });
        }}
        records={presetRecords}
        replayExists={(filename) => replayFilenames.has(filename)}
        onClearRecord={(p) => clearPresetRecord(presetRecordKey(p))}
        onExportPreset={onExportPreset}
        onCopyPresetLink={onCopyPresetLink}
        onImport={onImportPreset}
        onSaveFromReplay={saveFromReplay}
        onBrowseHub={() => {
          setPresetsOpen(false);
          navigate("/hub?kind=preset");
        }}
        onHostAsBattle={(p) => hostAsBattle(p, p.name)}
        disabled={running}
      />

      {pendingLoad && (
        <PresetLoadGate
          pending={pendingLoad}
          installedGames={installedForLoad.games}
          target={target ?? undefined}
          targetLoading={targetLoading}
          onChoose={setPendingLoad}
          onContinue={() =>
            setPendingLoad((cur) => (cur ? { ...cur, resolved: true } : cur))
          }
          onCancel={() => setPendingLoad(null)}
        />
      )}

      {pendingPreset && (
        <ResolveContentGate
          title={t`Set up this preset`}
          requirements={[
            exactGameRequirement(pendingPreset.gameName),
            exactMapRequirement(pendingPreset.mapName),
          ]}
          target={target ?? undefined}
          targetLoading={targetLoading}
          onContinue={() => {
            const saved = savePreset(
              pendingPreset.name?.trim() || t`Imported preset`,
              pendingPreset,
            );
            recordHubImport(hubItemId, [saved.id], presetRoute(saved.id));
            setPendingPreset(null);
          }}
          onCancel={() => setPendingPreset(null)}
        />
      )}

      {pendingHost && (
        <ResolveContentGate
          title={t`Set up this battle for hosting`}
          requirements={launchRequirements({
            game: pendingHost.draft.gameName,
            map: pendingHost.draft.mapName,
          })}
          target={target ?? undefined}
          targetLoading={targetLoading}
          onContinue={() => {
            navigate("/battles", {
              state: {
                hostDraft: pendingHost.draft,
                hostTitle: pendingHost.title,
                hostServerKey: pendingHost.serverKey,
              },
            });
            setPendingHost(null);
          }}
          onCancel={() => setPendingHost(null)}
        />
      )}

      {hostPick && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setHostPick(null);
          }}
        >
          <DialogContent className="sm:max-w-sm" closeLabel={t`Close`}>
            <DialogHeader>
              <DialogTitle>
                <Trans>Where do you want to host this?</Trans>
              </DialogTitle>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              {hostableKeys.map((serverKey) => (
                <Button
                  key={serverKey}
                  variant="outline"
                  className="justify-start"
                  onClick={() => {
                    const picked = hostPick;
                    setHostPick(null);
                    proceedHost(picked.draft, picked.title, serverKey);
                  }}
                >
                  {usernameFromKey(serverKey)} ·{" "}
                  {serverNameFor(serverKey, hostServers)}
                </Button>
              ))}
              <Button
                variant="outline"
                className="justify-start"
                disabled={roomBlocked !== null}
                onClick={() => {
                  const picked = hostPick;
                  setHostPick(null);
                  proceedHost(picked.draft, picked.title, NEW_ROOM_TARGET);
                }}
              >
                <Trans>A room on this computer</Trans>
              </Button>
              {roomBlocked ? (
                <p className="text-xs text-muted-foreground">{roomBlocked}</p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  <Trans>
                    A room needs no server and no account. Friends join with a
                    link or an address.
                  </Trans>
                </p>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}

      <DebriefDrawer
        open={debriefOpen}
        onOpenChange={setDebriefOpen}
        debrief={debrief}
        onRematch={onRematch}
        onRematchWithTweak={onRematchWithTweak}
        getDraft={currentDraft}
        defaultPresetName={
          selectedMap ? t`Rematch: ${rematchMapName}` : t`Rematch`
        }
        disabled={!canStart}
      />

      {!target && (
        <NoEngineNotice targetLoading={targetLoading} refresh={refreshTarget} />
      )}

      {scan.error && <ScanFailed what="both" reason={scan.error} />}

      {dependencyBlock && <DependencyBlocked reason={dependencyBlock} />}

      {error && (
        <Alert variant="destructive" className="p-3">
          <AlertDescription className="text-destructive">
            {error}
          </AlertDescription>
        </Alert>
      )}

      {running && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-border/50 bg-card p-3 text-sm text-muted-foreground">
          <p>
            <Trans>
              Game running — settings are frozen until the engine exits.
            </Trans>
          </p>
          {/* An engine that hangs on the way out never reports ending, and
              the setup stays frozen with it. A relayed game is left to the top
              bar, which asks first because ending it ends it for everybody. */}
          {!relayed && (
            <Button variant="outline" size="sm" onClick={cancel}>
              <Trans>End game</Trans>
            </Button>
          )}
        </div>
      )}

      {checkingResult && (
        <p className="rounded-md border border-border/50 bg-card p-3 text-sm text-muted-foreground">
          <Trans>Checking match result…</Trans>
        </p>
      )}

      {/* The sidebar width the battle room's aside uses (`--battle-sidebar-width`), so the
          map and the start-box editor under it are the same size in both places.
          It still stacks below md, which the battle room's flex row never does. */}
      <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,var(--battle-sidebar-width))]">
        <div className="flex flex-col gap-5">
          {aiNotice && (
            <Alert className="p-3">
              <AlertDescription className="flex items-center justify-between gap-3 text-sm">
                <span>{aiNotice}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setAiNotice(null)}
                >
                  <Trans>Dismiss</Trans>
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {restrictions && (
            <Alert className="p-3">
              <AlertDescription className="flex items-center justify-between gap-3 text-sm">
                <span>{restrictionSummary(restrictions)}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={running}
                  onClick={() => setRestrictions(undefined)}
                >
                  <Trans>Clear</Trans>
                </Button>
              </AlertDescription>
            </Alert>
          )}
          <ParticipantsTable
            participants={participants}
            sides={sides}
            factionLogos={factionLogos}
            ais={ais}
            aiConfig={aiConfig}
            disabled={running}
            startPosType={startPosType}
            startPosCount={startPositionCount(minimap)}
            onUpdate={updateParticipant}
            onSetTeam={(id, team) =>
              setParticipants((ps) => setParticipantTeam(ps, id, team))
            }
            onRemove={removeParticipant}
            onAddAi={addAi}
            onClearAis={clearAis}
            onSetAiBonus={(id, percent) =>
              setParticipants((ps) => setAiBonus(ps, id, percent))
            }
            onSetAllAiBonus={(percent) =>
              setParticipants((ps) => setAllAiBonus(ps, percent))
            }
            bonusSuggestions={bonusSuggestions}
          />
          <GameOptionsPanel
            selectedGame={selectedGame}
            options={withMapMetalDefault(modOptions, mapInfo.info)}
            optionValues={modOptionValues}
            onOptionChange={(key, value) =>
              setModOptionValues((m) => withOption(m, key, value))
            }
            onOptionValuesChange={setModOptionValues}
            disabled={running}
            engineSummary={
              pickedTarget ? engineLabel(pickedTarget, targets) : undefined
            }
            engineField={
              <EngineOverrideField
                value={enginePick}
                preferred={preferredTarget}
                targets={targets}
                onChange={setEnginePick}
                disabled={running}
              />
            }
          />
        </div>

        <div className="flex flex-col gap-5">
          <MapCard
            map={selectedMap}
            maps={maps}
            thumbs={thumbs}
            minimapUrl={minimap.url}
            // The map's own positions are not what a box-mode game spawns from,
            // so the dots go while boxes are in play (as `BattleMapCard` does).
            startPositions={boxMode ? [] : minimap.startPositions}
            minimapLoading={minimap.loading}
            markerColors={activeColors}
            env={minimap.env}
            mapsLoading={mapsLoading}
            scanError={scan.error}
            onSelectMap={chooseMap}
            disabled={running}
            dimBase={!!overlay.overlayUrl}
            overlayInteractive={boxMode && !running && !fileAreas}
            overlay={
              <>
                {overlay.overlayUrl && (
                  <MapOverlayImage src={overlay.overlayUrl} />
                )}
                {fileAreas ? (
                  <StartPolygonOverlay areas={fileAreas} extent={mapSize} />
                ) : (
                  boxMode &&
                  (running ? (
                    <StartBoxOverlay rects={startRects} />
                  ) : (
                    <StartBoxEditor
                      rects={startRects}
                      activeAlly={boxAllies.activeAlly}
                      onCommit={setStartBox}
                      onClear={clearStartBox}
                    />
                  ))
                )}
              </>
            }
          />
          {canOverlay && (
            <MapLayerToggle layer={overlay.layer} onChange={overlay.setLayer} />
          )}
          <StartPosCard
            value={startPosType}
            onChange={setStartPosType}
            disabled={running}
            note={startPosNote({
              startPosType,
              hasBoxes: Object.keys(startRects).length > 0 || !!fileAreas,
              canEditBoxes: !running,
            })}
          >
            {boxMode && !running && !fileAreas && (
              <StartBoxControls
                mapName={mapName}
                rects={startRects}
                allyList={boxAllies.allyList}
                activeAlly={boxAllies.activeAlly}
                onPickAlly={boxAllies.pickAlly}
                onSetBox={setStartBox}
                onClearBox={clearStartBox}
              />
            )}
          </StartPosCard>
          <GameSelectCard
            game={selectedGame}
            games={offered}
            headers={gameHeaders}
            gamesLoading={gamesLoading}
            scanError={scan.error}
            onSelectGame={setGameName}
            disabled={running}
          />
        </div>
      </div>
    </div>
  );
}
