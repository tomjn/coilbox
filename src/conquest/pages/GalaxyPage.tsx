import { plural, select } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input, useHideSidebar } from "@picoframe/frame";
import {
  ArrowLeft,
  Dices,
  Hourglass,
  Loader2,
  ShieldAlert,
  Swords,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { Switch } from "@/components/ui/switch";
import { FactionLogo } from "@/factions/FactionLogo";
import type { FactionLogoSrc } from "@/factions/fallback";
import { useFactionLogos } from "@/factions/logos";
import { describeError } from "@/i18n/uiError";
import { StartingUnits } from "../../campaign/pages/components/StartingUnits";
import { carryUnits } from "../../campaign/units";
import { ChallengeRecordLine } from "../../challenge/ChallengeRecordLine";
import { galaxyIdentity } from "../../challenge/identity";
import { conquestRunResult } from "../../challenge/result";
import { SubstitutedMapNote } from "../../challenge/SubstitutedMapNote";
import { useRecordChallengeRun } from "../../challenge/useChallengeRecords";
import { resolveBranding, useBrandingCatalog } from "../../content/branding";
import { useUnitsyncGameInfo, useUnitsyncScan } from "../../content/config";
import { useKnownSpaceMaps } from "../../content/mapAppearanceCache";
import { useMapEligibility } from "../../content/mapEligibility";
import { ReplayHistoryList } from "../../content/pages/components/ReplayHistoryList";
import {
  EmptyState,
  ErrorBanner,
  ScanFailed,
  SkeletonList,
} from "../../content/pages/components/states";
import {
  useEffectsEnabled,
  usePerformanceMode,
  useReduceMotion,
} from "../../general/display";
import type { LegoProject } from "../../lego/model";
import { assetUrl } from "../../lib/assetUrl";
import { playableMediaUrl } from "../../lib/mediaStream";
import { discardOperationPictures } from "../../operations/pictures";
import { useRememberOpenedOperation } from "../../operations/returnTo";
import { useOperationPictureCapture } from "../../operations/useOperationPictureCapture";
import { usePreferredTarget } from "../../play/config";
import { resolveGameByShortname } from "../../play/installedGames";
import { useYieldToGame } from "../../play/useYieldToGame";
import { getProfile } from "../../profile/profile";
import { conquestSave } from "../bindings";
import { refreshGalaxies, useConquestState, useGalaxies } from "../conquests";
import { factionFocusNode } from "../focusTarget";
import { FOG_RANGE, withinJumps } from "../fog";
import { isVoidNode, type VoidBody, voidBodiesFor } from "../galaxy3d/bodies";
import { factionSides } from "../galaxy3d/factionShape";
import {
  type GalaxyCapture,
  GalaxyView,
  nodeBodyLabel,
} from "../galaxy3d/GalaxyView";
import { MapLoading } from "../galaxy3d/MapLoading";
import { galaxyPalette } from "../galaxy3d/palette";
import { usePlacedModelSources } from "../galaxy3d/usePlacedModelSources";
import { restoreChallengeMap, substituteExcludedMaps } from "../generate";
import type { HandmadeConquestChallengeSettings } from "../handmade/challenge";
import {
  blankLocations,
  challengeBattles,
  type HandmadeConquestOptions,
  handmadeConquestDoc,
  newHandmadeConquest,
  pickBlankBattles,
  readHandmadeRun,
} from "../handmade/conquest";
import {
  heldHandmadeChallenge,
  releaseHandmadeChallenge,
} from "../handmade/heldChallenge";
import { useHandmadeMap, useHandmadeMaps } from "../handmade/useHandmadeMaps";
import { regenerateOffThread } from "../landJobs";
import { drawsAsGalaxy } from "../mapStyle";
import type { ConquestState, GalaxyDoc, GalaxyNode, TurnEvent } from "../model";
import { NEUTRAL, newConquestState, playableFactions } from "../model";
import { mergeConquestNames } from "../names";
import { advanceTurn, attackableNodes, conquestTitle } from "../rules";
import { territoryCounts } from "../territoryCounts";
import { readThreatLevel } from "../threat";
import { finishedConquest, unlockedLevel } from "../unlocks";
import { useGeneratedTerrainPixels } from "../useGeneratedTerrainPixels";
import { useAwardFinishedConquest, useConquestUnlocks } from "../useUnlocks";
import { BattleOverlay } from "./components/BattleOverlay";
import {
  BracketFrame,
  HUD_ACCENT_INK,
  MAP_BAND_CLASS,
  MAP_DIM_INK_CLASS,
  MAP_INK_CLASS,
} from "./components/hudChrome";
import { MapErrorList } from "./components/MapErrorList";
import { FactionDot, SidePicker } from "./components/RunSetup";
import { ThreatLevelSelect } from "./components/ThreatLevelSelect";

/**
 * The strategic map page: the full-bleed 3D galaxy with HTML overlays — a
 * status bar (turn, territory tallies, incursion warning), a right-hand
 * selection panel with the Attack/Defend call-to-action, and the run-start
 * panel (faction + side choice over a live preview) when this galaxy has no
 * run yet.
 */
export default function GalaxyPage() {
  const { t } = useLingui();
  // The galaxy is full-bleed. The nav stays reachable from the top bar.
  useHideSidebar();
  const { id } = useParams();
  const { galaxies, loading, error } = useGalaxies();
  const loaded = galaxies.find((g) => g.galaxy.id === id);
  // A saved galaxy can outlive the map rules it was generated under, so nodes
  // sitting on a now-excluded map are re-pointed on the way in (issue #696).
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const { isExcluded } = useMapEligibility();
  const galaxy = useMemo(
    () =>
      loaded &&
      substituteExcludedMaps(loaded.galaxy, scan.data?.maps ?? [], isExcluded),
    [loaded, scan.data, isExcluded],
  );

  if (loading) {
    return (
      <div className="p-4">
        <SkeletonList />
      </div>
    );
  }
  if (!loaded || !galaxy) {
    // Not a stored galaxy, so it may be a hand-made map.
    if (id) return <HandmadeGalaxy id={id} listError={error} />;
    return <NotOpened error={error} label={t`Map not found.`} />;
  }
  return <GalaxyScreen key={galaxy.id} galaxy={galaxy} />;
}

/** The page in place of a map that cannot be shown, with the way back. */
function NotOpened({
  error,
  label,
  children,
}: {
  error?: string | null;
  label: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 p-4">
      {error && <ErrorBanner message={error} />}
      <EmptyState label={label} />
      {children}
      <Link to="/operations" className="text-sm text-primary hover:underline">
        <Trans>Back to Conquest</Trans>
      </Link>
    </div>
  );
}

function PageLoading() {
  return (
    <div className="p-4">
      <SkeletonList />
    </div>
  );
}

/** A seed for a new conquest. It drives the enemy turns. */
const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

/** What a hand-made map adds to the screen while a conquest is set up. */
interface HandmadeSetup {
  /** The fog, threat level and seed fields for the setup panel. */
  fields: ReactNode;
  /** The conquest to save when the player starts. */
  newState: (
    playerFactionId: string,
    playerSide: string | undefined,
  ) => ConquestState;
  /** Called when a finished conquest is started again. */
  onRestart: () => void;
}

/**
 * A conquest on a hand-made map. The map is read from its folder on every
 * visit and the conquest's own choices are put back on it, so nothing about
 * the map is saved with the conquest (see `../handmade/conquest`).
 */
function HandmadeGalaxy({
  id,
  listError,
}: {
  id: string;
  listError: string | null;
}) {
  const { t } = useLingui();
  const { loading, result, failure } = useHandmadeMap(id);
  const listed = useHandmadeMaps();
  const { file, loading: stateLoading, saveFor } = useConquestState();
  const saved = file.conquests[id];
  const run = useMemo(() => (saved ? readHandmadeRun(saved) : null), [saved]);

  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const {
    run: runScan,
    data: scanData,
    loading: scanLoading,
    error: scanError,
  } = scan;
  useEffect(() => {
    if (!scanData && !scanLoading && !scanError) runScan();
  }, [scanData, scanLoading, scanError, runScan]);
  const { eligible, isExcluded } = useMapEligibility();
  const maps = useMemo(
    () => eligible(scanData?.maps ?? []),
    [scanData, eligible],
  );

  const [options, setOptions] = useState<HandmadeConquestOptions>(() => ({
    seed: randomSeed(),
    fogOfWar: false,
    threatLevel: 0,
  }));
  const map = result?.ok ? result.doc : undefined;
  const { unlocks } = useConquestUnlocks();
  const ceiling = map ? unlockedLevel(unlocks, map.game.shortname) : 0;

  // A challenge imported for this map sets the choices in place of the player
  // (see `../handmade/heldChallenge`). It applies only before a conquest
  // exists, and only to the version of the map it was made on. The import
  // checked that, and it is checked again here because the map can be replaced
  // between the import and this visit.
  const [held, setHeld] = useState(() => heldHandmadeChallenge(id));
  const heldFits =
    !held?.map.fingerprint ||
    held.map.fingerprint === map?.handmade?.fingerprint;
  const challenge = held && !saved && map && heldFits ? held : undefined;
  const staleChallenge = Boolean(held && !saved && map && !heldFits);
  const dropChallenge = () => {
    releaseHandmadeChallenge(id);
    setHeld(undefined);
  };
  // A challenge plays at its own level whatever the player has unlocked, so
  // two players with one code face the same thing.
  const threatLevel = challenge
    ? readThreatLevel(challenge.threatLevel)
    : Math.min(options.threatLevel, ceiling);
  const chosen: HandmadeConquestOptions = challenge
    ? {
        seed: options.seed,
        fogOfWar: challenge.fogOfWar === true,
        threatLevel,
        named: challenge.nodeMaps,
      }
    : { ...options, threatLevel };

  // A saved conquest keeps the battles it was given. Only a blank location it
  // has no map for, one added to the map since, draws one now. Before a
  // conquest exists, a challenge's named battles are kept the same way, and
  // the ones this install lacks are marked as stand-ins.
  const seed = saved?.seed ?? options.seed;
  const named = challenge?.nodeMaps;
  const fromChallenge = useMemo(
    () => (map ? challengeBattles(map, maps, named) : undefined),
    [map, maps, named],
  );
  const battles = useMemo(
    () =>
      map
        ? pickBlankBattles(map, maps, seed, run?.battles ?? fromChallenge?.kept)
        : {},
    [map, maps, seed, run, fromChallenge],
  );
  const fogOfWar = saved ? run?.fogOfWar : chosen.fogOfWar;
  const level = saved ? run?.threatLevel : threatLevel;
  const substituted = saved ? run?.substituted : fromChallenge?.missing;
  const allMaps = scanData?.maps;
  const galaxy = useMemo(() => {
    if (!map) return undefined;
    return substituteExcludedMaps(
      handmadeConquestDoc(map, {
        fogOfWar,
        threatLevel: level,
        battles,
        substituted,
      }),
      allMaps ?? [],
      isExcluded,
    );
  }, [map, fogOfWar, level, battles, substituted, allMaps, isExcluded]);

  // Save a battle drawn on this visit, so the location keeps it.
  const drawn = run
    ? Object.keys(battles)
        .filter((nodeId) => !run.battles[nodeId])
        .join("\0")
    : "";
  useEffect(() => {
    if (!saved || !run || drawn === "") return;
    // A refused save changes nothing: the battles still apply on this visit.
    saveFor(id, { ...saved, handmade: { ...run, battles } }).catch(() => {});
  }, [id, saved, run, battles, drawn, saveFor]);

  if (loading || stateLoading || listed.loading) return <PageLoading />;
  if (failure) {
    return (
      <NotOpened
        error={t`The map folders could not be read. ${failure}`}
        label={t`This map could not be opened.`}
      />
    );
  }
  if (!map) {
    const known = listed.maps.some((m) => m.id === id);
    if (!run && !known) {
      return <NotOpened error={listError} label={t`Map not found.`} />;
    }
    const carriedBy = run?.carriedBy ?? "";
    const savedTitle = run?.title ?? id;
    return (
      <NotOpened
        label={
          known
            ? t`This map could not be read.`
            : run?.carriedBy
              ? t`The game ${carriedBy} no longer carries the map "${savedTitle}". A game update may have removed it.`
              : t`The map "${savedTitle}" is no longer installed.`
        }
      >
        {known && result && !result.ok && (
          <MapErrorList errors={result.errors} />
        )}
        {run && (
          <p className="text-sm text-muted-foreground">
            <Trans>
              Your conquest on it is saved and nothing has been changed.
            </Trans>{" "}
            {known
              ? t`It carries on once the map can be read again.`
              : run.carriedBy
                ? t`It carries on if a game carries the map again.`
                : t`Import the map again from the Conquest page to carry on.`}
          </p>
        )}
      </NotOpened>
    );
  }
  const blank = blankLocations(map, battles);
  const blankCount = blank.length;
  const reason = scanError;
  if (blank.length > 0) {
    // Until the scan answers there are no maps to pick from yet.
    if (target && !scanData && !scanError) return <PageLoading />;
    return (
      <NotOpened
        error={
          scanError
            ? t`The content scan failed, so installed maps are not listed: ${reason}`
            : null
        }
        label={t`This map leaves ${blankCount} of its battles for coilbox to choose, and there are no maps installed to choose from. Install at least one map in Content > Maps, then open it again.`}
      />
    );
  }
  if (!galaxy) return <PageLoading />;

  return (
    <GalaxyScreen
      key={galaxy.id}
      galaxy={galaxy}
      handmade={{
        fields: challenge ? (
          <ChallengeSetupNote challenge={challenge} onDrop={dropChallenge} />
        ) : (
          <>
            {result?.ok && result.warnings && (
              <MapErrorList errors={result.warnings} />
            )}
            {staleChallenge && (
              <p className="text-sm text-muted-foreground">
                <Trans>
                  The challenge you imported was made on a different version of
                  this map, so its settings are not used here.
                </Trans>
              </p>
            )}
            <HandmadeOptionFields
              options={chosen}
              ceiling={ceiling}
              onChange={setOptions}
            />
          </>
        ),
        newState: (playerFactionId, playerSide) => {
          // The conquest holds the challenge's choices from here on.
          releaseHandmadeChallenge(id);
          return newHandmadeConquest(
            map,
            { ...chosen, playerFactionId, playerSide },
            maps,
          );
        },
        onRestart: () => setOptions((o) => ({ ...o, seed: randomSeed() })),
      }}
    />
  );
}

/**
 * What the setup panel shows in place of the fields when an imported
 * challenge has already made the choices.
 */
function ChallengeSetupNote({
  challenge,
  onDrop,
}: {
  challenge: HandmadeConquestChallengeSettings;
  onDrop: () => void;
}) {
  const level = readThreatLevel(challenge.threatLevel);
  return (
    <div className="flex flex-col gap-2 text-sm">
      <span className="font-medium">
        <Trans>Imported challenge</Trans>
      </span>
      <p className="text-xs text-muted-foreground">
        {challenge.fogOfWar ? (
          <Trans>
            The challenge code sets this conquest up: fog of war is on and the
            threat level is {level}. Pick a faction and start.
          </Trans>
        ) : (
          <Trans>
            The challenge code sets this conquest up: fog of war is off and the
            threat level is {level}. Pick a faction and start.
          </Trans>
        )}
      </p>
      <Button variant="outline" onClick={onDrop}>
        <Trans>Choose my own settings</Trans>
      </Button>
    </div>
  );
}

/**
 * The choices a hand-made map still leaves: fog of war, threat level and a
 * seed. Size, shape and style are the map's own, so they are not offered.
 */
function HandmadeOptionFields({
  options,
  ceiling,
  onChange,
}: {
  options: HandmadeConquestOptions;
  /** The highest threat level the player has unlocked for the map's game. */
  ceiling: number;
  onChange: (next: HandmadeConquestOptions) => void;
}) {
  const { t } = useLingui();
  return (
    <>
      <div className="flex items-center justify-between gap-3 text-sm">
        <label htmlFor="handmade-fog" className="flex flex-col gap-0.5">
          <span className="font-medium">
            <Trans>Fog of war</Trans>
          </span>
          <span className="text-xs text-muted-foreground">
            <Trans>
              Hide locations more than two jumps from your territory.
            </Trans>
          </span>
        </label>
        <Switch
          id="handmade-fog"
          checked={options.fogOfWar}
          onCheckedChange={(fogOfWar) => onChange({ ...options, fogOfWar })}
        />
      </div>
      <ThreatLevelSelect
        value={options.threatLevel}
        ceiling={ceiling}
        onChange={(threatLevel) => onChange({ ...options, threatLevel })}
      />
      <div className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">
          <Trans>Seed</Trans>
        </span>
        <div className="flex gap-2">
          <Input
            value={String(options.seed)}
            onChange={(e) =>
              onChange({
                ...options,
                seed: Number(e.target.value.replace(/\D/g, "")) || 0,
              })
            }
            inputMode="numeric"
            aria-label={t`Conquest seed`}
          />
          <Button
            variant="outline"
            onClick={() => onChange({ ...options, seed: randomSeed() })}
          >
            <Dices className="size-4" aria-hidden />
            <span className="sr-only">
              <Trans>Reroll seed</Trans>
            </span>
          </Button>
        </div>
        <span className="text-xs text-muted-foreground">
          <Trans>
            The map never changes. The seed sets how your enemies move and which
            battlefield each location the map leaves open is fought on.
          </Trans>
        </span>
      </div>
    </>
  );
}

function GalaxyScreen({
  galaxy,
  handmade,
}: {
  galaxy: GalaxyDoc;
  /** Present while the galaxy is a hand-made map. */
  handmade?: HandmadeSetup;
}) {
  const { t } = useLingui();
  const yieldToGame = useYieldToGame();
  // Null until the land is built and the map is shown.
  const [mapPicture, setMapPicture] = useState<GalaxyCapture | null>(null);
  const {
    loading,
    error: stateError,
    stateFor,
    saveFor: writeState,
  } = useConquestState();
  const state = stateFor(galaxy);
  // The operation's picture: one when the map opens without one, and another
  // each time the conquest or the map changes. Nothing is taken until the saved
  // conquest has loaded, or the first look would be at a conquest that is not
  // there yet.
  const operationKey = loading
    ? null
    : handmade
      ? `map:${galaxy.id}`
      : `conquest:${galaxy.id}`;
  // The Operations crumb above this page lands on this card.
  useRememberOpenedOperation(operationKey);
  useOperationPictureCapture(
    operationKey,
    mapPicture,
    `${galaxy.updatedAt}|${state?.updatedAt ?? ""}|${state?.status ?? ""}`,
  );
  // A save the store refuses (the saved runs did not load) changes nothing, so
  // the player is told here instead of the press doing nothing.
  const [saveError, setSaveError] = useState<string | null>(null);
  const saveFor = useCallback(
    async (galaxyId: string, next: ConquestState | undefined) => {
      setSaveError(null);
      try {
        await writeState(galaxyId, next);
      } catch (e) {
        const reason = describeError(e);
        setSaveError(t`Nothing was changed. ${reason}`);
      }
    },
    [writeState, t],
  );
  // A finished run counts toward its challenge's best result, once.
  const challengeId = galaxyIdentity(galaxy);
  useRecordChallengeRun(state ? conquestRunResult(galaxy, state) : null);
  // ...and toward the threat levels it unlocks, once.
  useAwardFinishedConquest(state ? finishedConquest(galaxy, state) : null);
  // A replay's "back to node" link deep-links here as `?node=<id>`, honoured
  // once on mount so the selection panel opens straight to it. A stale id (the
  // node no longer exists) just finds nothing and the panel stays closed.
  const [searchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    searchParams.get("node"),
  );
  // Faction preview while setting up a run (before any state exists).
  const [setupFaction, setSetupFaction] = useState(galaxy.playerFactionId);
  const reduceMotion = useReduceMotion();
  const effects = useEffectsEnabled();
  const performanceMode = usePerformanceMode();
  // Space maps (voidwater) render as asteroid/comet nodes. This machine's own
  // answer for the maps it has, and the hub's catalog for the rest, so a galaxy
  // of maps nobody here has installed still draws asteroids (issue #1739).
  const nodeMaps = useMemo(
    () => galaxy.nodes.map((n) => n.battle.mapName).filter(Boolean),
    [galaxy.nodes],
  );
  const spaceMaps = useKnownSpaceMaps(nodeMaps);
  // Galaxy-wide void bodies (guarantees a comet when any node is a space map);
  // used for the selection-panel label so it matches the rendered body.
  const voidBodies = useMemo(
    () =>
      voidBodiesFor(
        galaxy.nodes.filter((n) => isVoidNode(n, spaceMaps)).map((n) => n.id),
      ),
    [galaxy, spaceMaps],
  );

  const playerFactionId = state?.playerFactionId ?? setupFaction;
  const owners = useMemo(
    () =>
      state?.owners ??
      Object.fromEntries(galaxy.nodes.map((n) => [n.id, n.owner])),
    [state, galaxy],
  );
  const attackable = useMemo(() => {
    if (state?.status !== "active") return new Set<string>();
    return new Set(attackableNodes(galaxy, state).map((n) => n.id));
  }, [galaxy, state]);

  // Faction emblems for the header cards: resolve each side's logo from the
  // installed game (archive Sidepics / catalog / bundled vector), tinted per
  // faction so two factions on the same game side stay distinct. Served from
  // the shared scan cache, so this doesn't re-scan when the setup panel already
  // did (see useUnitsyncScan).
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const installedGame = resolveGameByShortname(
    galaxy.game,
    scan.data?.games ?? [],
  );
  const factionLogos = useFactionLogos({
    game: installedGame ?? undefined,
    enginePath: target?.enginePath,
    dataDir: target?.dataDir,
    gameArchive: installedGame?.primaryArchive.name,
    sideNames: galaxy.factions.map((f) => f.side ?? "").filter(Boolean),
    size: 20,
  });

  // A faction header card flies the camera to that faction's territory; another
  // map interaction (selecting a node / clicking empty space) releases it.
  const [factionFocus, setFactionFocus] = useState<string | null>(null);

  // Put a system standing in for a challenge's map back on that map, once this
  // install has it (issue #1834). Written to the document rather than the run
  // state, because the map a system fights on is part of the galaxy. A bundled
  // galaxy never carries a substitution, so the identity check keeps this from
  // ever writing a local copy of a read-only one.
  const restoreMap = async (nodeId: string) => {
    const doc = restoreChallengeMap(galaxy, nodeId);
    if (doc === galaxy) return;
    await conquestSave({ id: doc.id, json: JSON.stringify(doc) });
    await refreshGalaxies();
  };

  // Fog of war: the systems the player can see. Undefined = no fog (show all),
  // which is also how a finished run reveals the whole map. During setup (no
  // state) preview visibility around the faction being previewed.
  const visibleIds = useMemo(() => {
    if (!galaxy.rules?.fogOfWar) return undefined;
    if (state) {
      if (state.status !== "active") return undefined;
      return new Set(state.revealed ?? []);
    }
    const owned = galaxy.nodes
      .filter((n) => owners[n.id] === playerFactionId)
      .map((n) => n.id);
    return withinJumps(galaxy, owned, FOG_RANGE);
  }, [galaxy, state, owners, playerFactionId]);

  // Give each space galaxy its own backdrop palette (varied nebula + starfield
  // tints) unless its theme already sets one — so a fresh galaxy reads as its
  // own place instead of the single restrained default. Only the render doc is
  // themed; all strategic logic keeps using `galaxy` (identical nodes/links).
  const space = drawsAsGalaxy(galaxy);
  const themedGalaxy = useMemo<GalaxyDoc>(() => {
    if (!drawsAsGalaxy(galaxy)) return galaxy;
    if (galaxy.theme?.starPalette || galaxy.theme?.nebulaColors) return galaxy;
    const p = galaxyPalette(galaxy.id);
    return {
      ...galaxy,
      theme: { ...galaxy.theme, starPalette: p.stars, nebulaColors: p.nebula },
    };
  }, [galaxy]);

  // A generated land map stores no pixels, so its land is built again from the
  // document here and handed to the view.
  const terrain = useGeneratedTerrainPixels(galaxy);

  // Where the map's placed models are read from: the installed game, and the
  // map's own folder for a hand-made map.
  const modelSources = usePlacedModelSources(galaxy, {
    enginePath: target?.enginePath,
    dataDir: target?.dataDir,
    gameArchive: installedGame?.primaryArchive.name,
    pending: Boolean(target) && !scan.data && !scan.error,
  });

  const selected = galaxy.nodes.find((n) => n.id === selectedId);

  // The battle briefing now lives on the map (no separate screen): opening it
  // focuses the camera on the node; closing eases back to the overview.
  const [battleNodeId, setBattleNodeId] = useState<string | null>(null);
  const battleNode = battleNodeId
    ? galaxy.nodes.find((n) => n.id === battleNodeId)
    : undefined;
  const battleMode: "attack" | "defend" = state?.incursions.some(
    (i) => i.nodeId === battleNodeId,
  )
    ? "defend"
    : "attack";
  // The soonest-expiring incursion drives the single 3D warning marker; the
  // header lists them all.
  const primaryIncursion = state?.incursions
    .slice()
    .sort((a, b) => a.expiresOnTurn - b.expiresOnTurn)[0];

  // Space skins get a soft two-tone nebula wash behind the (transparent) GL
  // canvas. Every other style keeps the flat backdrop.
  const backdrop = !space
    ? undefined
    : {
        background:
          "radial-gradient(60% 55% at 22% 18%, rgba(24,48,90,0.55) 0%, transparent 60%)," +
          "radial-gradient(55% 55% at 82% 88%, rgba(58,20,52,0.5) 0%, transparent 62%)," +
          "#05070f",
      };

  const terrainError = terrain.error;
  // Wait for the saved run to load before building the map: otherwise the first
  // build frames the *default* faction (state not yet known) and recentres with
  // a jump once the played faction resolves.
  if (loading) {
    return <MapLoading label={t`Loading your campaign…`} />;
  }

  return (
    <div
      className="relative h-full overflow-hidden bg-[#05070f]"
      style={backdrop}
    >
      {(stateError || saveError) && (
        <div className="pointer-events-auto absolute left-1/2 top-4 z-50 w-[28rem] max-w-[90%] -translate-x-1/2">
          {stateError ? (
            <ErrorBanner
              message={t`Your conquest progress could not be read. Nothing has been changed. ${stateError}`}
            />
          ) : (
            <ErrorBanner message={saveError ?? ""} />
          )}
        </div>
      )}
      {terrain.error && (
        <div className="pointer-events-auto absolute left-1/2 top-4 z-50 w-[28rem] max-w-[90%] -translate-x-1/2">
          <ErrorBanner
            message={t`The land of this map could not be built. ${terrainError}`}
          />
        </div>
      )}
      {terrain.pending ? (
        <MapLoading
          label={t`Building the land…`}
          className="absolute inset-0"
        />
      ) : terrain.error ? null : (
        <GalaxyView
          galaxy={themedGalaxy}
          captureRef={setMapPicture}
          owners={owners}
          playerFactionId={playerFactionId}
          selectedId={selectedId}
          incursion={primaryIncursion}
          attackableIds={attackable}
          onSelect={(id) => {
            setSelectedId(id);
            setFactionFocus(null);
          }}
          visibleIds={visibleIds}
          spaceMaps={spaceMaps}
          focusNodeId={battleNodeId ?? factionFocus}
          focusBiasX={state ? 0 : 0.13}
          paused={yieldToGame}
          modelSources={modelSources}
          terrainPixels={terrain.pixels}
          display={{ reduceMotion, effects, performanceMode }}
          className="absolute inset-0"
        />
      )}
      {effects && <AmbienceAudio galaxy={galaxy} />}

      {/* Legibility scrim so the transparent top bar reads over a bright field */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 z-[9] h-28 bg-gradient-to-b from-background/85 via-background/25 to-transparent"
      />

      {/* Top status bar: a row of separate console cards. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-4 p-3">
        <div className="flex flex-wrap items-stretch gap-2">
          {/* Back to Conquest — arrow only, its own card. */}
          <BracketFrame className="pointer-events-auto flex items-stretch">
            <Link
              to="/operations"
              aria-label={t`Conquest`}
              className="flex items-center justify-center px-3 text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft className="size-5" aria-hidden />
            </Link>
          </BracketFrame>
          {/* Turn — its own card with a large number, sized to content. */}
          {state && (
            <BracketFrame className="pointer-events-auto flex flex-col justify-center px-3 py-1.5">
              <span className="font-display text-[10px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
                <Trans context="Conquest turn">Turn</Trans>
              </span>
              <span className="font-display text-xl font-semibold uppercase leading-none tracking-wide tabular-nums text-foreground">
                {state.turn}
              </span>
            </BracketFrame>
          )}
          {challengeId && (
            <ChallengeRecordLine
              identity={challengeId}
              className={`pointer-events-auto px-2 py-1 ${MAP_BAND_CLASS} ${MAP_DIM_INK_CLASS}`}
            />
          )}
          {/* One clickable card per faction — click flies the camera to their
              territory (capital, or nearest system they still hold). */}
          {state && (
            <TerritoryTally
              galaxy={galaxy}
              state={state}
              visible={visibleIds}
              logos={factionLogos}
              onFocusFaction={(fid) => {
                const targetId = factionFocusNode(galaxy, state.owners, fid);
                setSelectedId(null);
                setFactionFocus((cur) =>
                  targetId && cur !== targetId ? targetId : null,
                );
              }}
            />
          )}
          {/* Advance the galaxy a turn without fighting — the world moves while
              you hold. */}
          {state && state.status === "active" && (
            <BracketFrame className="pointer-events-auto flex items-stretch">
              <button
                type="button"
                onClick={() => saveFor(galaxy.id, advanceTurn(galaxy, state))}
                className="flex items-center gap-1.5 px-2.5 py-2 font-display text-[11px] uppercase tracking-wide text-muted-foreground transition-colors hover:text-foreground"
              >
                <Hourglass className="size-3.5" aria-hidden />{" "}
                <Trans>Hold</Trans>
              </button>
            </BracketFrame>
          )}
        </div>
        {state && state.status === "active" && state.incursions.length > 0 && (
          <div className="flex flex-col items-end gap-2">
            {state.incursions
              .slice()
              .sort((a, b) => a.expiresOnTurn - b.expiresOnTurn)
              .map((inc) => {
                const left = Math.max(0, inc.expiresOnTurn - state.turn);
                const incursionName =
                  galaxy.nodes.find((n) => n.id === inc.nodeId)?.name ?? "?";
                return (
                  <BracketFrame
                    key={inc.nodeId}
                    accent="amber"
                    className="pointer-events-auto"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setFactionFocus(null);
                        setSelectedId(inc.nodeId);
                      }}
                      className="flex items-center gap-2 px-3 py-2 text-xs text-amber-200 transition-colors hover:text-amber-100"
                    >
                      <ShieldAlert
                        className="size-4 animate-pulse"
                        aria-hidden
                      />
                      {plural(left, {
                        one: `Incursion at ${incursionName} — falls in # turn`,
                        other: `Incursion at ${incursionName} — falls in # turns`,
                      })}
                    </button>
                  </BracketFrame>
                );
              })}
          </div>
        )}
      </div>

      {/* Right-hand selection panel (hidden while a battle briefing is open).
          Its own close button (and clicking empty space) clears the selection —
          no separate back-arrow control needed. */}
      {state && selected && state.status === "active" && !battleNodeId && (
        <SelectionPanel
          galaxy={galaxy}
          state={state}
          node={selected}
          attackable={attackable.has(selected.id)}
          voidBody={voidBodies.get(selected.id)}
          dataDir={target?.dataDir}
          onBattle={setBattleNodeId}
          onRestoreMap={restoreMap}
          onClose={() => setSelectedId(null)}
        />
      )}

      {/* Battle briefing, over the live (zoomed) map */}
      {state && battleNode && state.status === "active" && (
        <BattleOverlay
          galaxy={galaxy}
          node={battleNode}
          state={state}
          mode={battleMode}
          onRestoreMap={restoreMap}
          onClose={() => setBattleNodeId(null)}
        />
      )}

      {/* Run setup (no state yet) */}
      {!state && !loading && (
        <RunSetupPanel
          galaxy={galaxy}
          faction={setupFaction}
          onFaction={setSetupFaction}
          options={handmade?.fields}
          onStart={async (playerSide, units) => {
            const fresh = handmade
              ? handmade.newState(setupFaction, playerSide)
              : newConquestState(galaxy, {
                  playerFactionId: setupFaction,
                  playerSide,
                  seed: randomSeed(),
                });
            // The builder units are copied first, so a copy that fails
            // starts no conquest (issue #4518).
            const carried =
              units.length > 0
                ? await carryUnits({ scope: "conquest", id: galaxy.id }, units)
                : [];
            await saveFor(
              galaxy.id,
              carried.length > 0 ? { ...fresh, units: carried } : fresh,
            );
          }}
        />
      )}

      {/* Terminal states */}
      {state && state.status !== "active" && (
        <EndScreen
          galaxy={galaxy}
          state={state}
          onRestart={() => {
            handmade?.onRestart();
            return saveFor(galaxy.id, undefined);
          }}
        />
      )}

      {/* What the galaxy did on the last enemy round. */}
      {state &&
        state.status === "active" &&
        !battleNodeId &&
        state.lastRound &&
        state.lastRound.length > 0 && (
          <TurnRecap galaxy={galaxy} events={state.lastRound} />
        )}

      <p
        className={`pointer-events-none absolute bottom-2 left-3 z-10 px-2 py-1 text-[11px] ${MAP_BAND_CLASS} ${MAP_DIM_INK_CLASS}`}
      >
        <Trans>drag to pan · scroll to zoom · right-drag to tilt</Trans>
      </p>
    </div>
  );
}

/** A compact "Last turn" panel listing the enemy round's captures, so the
 * living galaxy's moves are legible. Names resolve from the doc; a capture from
 * NEUTRAL reads as a claim, a capture from a faction as a conquest. */
function TurnRecap({
  galaxy,
  events,
}: {
  galaxy: GalaxyDoc;
  events: TurnEvent[];
}) {
  const { t } = useLingui();
  const nodeName = (id: string) =>
    galaxy.nodes.find((n) => n.id === id)?.name ?? "?";
  const factionName = (id: string) =>
    id === NEUTRAL
      ? t`neutral space`
      : (galaxy.factions.find((f) => f.id === id)?.name ?? id);
  const more = events.length - 5;
  return (
    <div
      className={`pointer-events-none absolute bottom-11 left-3 z-10 flex max-w-xs flex-col gap-1 px-2.5 py-2 backdrop-blur-sm ${MAP_BAND_CLASS}`}
    >
      <span
        className={`font-display text-[10px] uppercase tracking-[0.18em] ${MAP_DIM_INK_CLASS}`}
      >
        <Trans>Last turn</Trans>
      </span>
      {events.slice(0, 5).map((e) => {
        const faction = factionName(e.factionId);
        const node = nodeName(e.nodeId);
        const previous = factionName(e.from);
        return (
          <span
            key={`${e.factionId}-${e.nodeId}`}
            className={`text-[11px] ${MAP_INK_CLASS}`}
          >
            {e.from !== NEUTRAL
              ? t`${faction} took ${node} from ${previous}`
              : t`${faction} took ${node}`}
          </span>
        );
      })}
      {events.length > 5 && (
        <span className={`text-[10px] ${MAP_DIM_INK_CLASS}`}>
          <Trans>+{more} more</Trans>
        </span>
      )}
    </div>
  );
}

/** One console card per faction — emblem (tinted to the faction colour), name
 * and node count — plus a neutral card. Clicking a faction card flies the camera
 * to their territory. Under fog only revealed systems are counted, so the tally
 * never leaks enemy positions. Emitted as siblings into the status-bar row. */
function TerritoryTally({
  galaxy,
  state,
  visible,
  logos,
  onFocusFaction,
}: {
  galaxy: GalaxyDoc;
  state: ConquestState;
  visible?: Set<string>;
  logos: Record<string, FactionLogoSrc>;
  onFocusFaction: (factionId: string) => void;
}) {
  const counts = territoryCounts(galaxy, state, visible);
  return (
    <>
      {galaxy.factions.map((f) => {
        const isPlayer = f.id === state.playerFactionId;
        const logo = f.side ? logos[f.side.toLowerCase()] : undefined;
        return (
          <BracketFrame
            key={f.id}
            accent={isPlayer ? "teal" : "neutral"}
            className="pointer-events-auto flex items-stretch"
          >
            <button
              type="button"
              onClick={() => onFocusFaction(f.id)}
              className="flex items-center gap-1.5 px-2.5 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              {logo ? (
                <FactionLogo
                  logo={logo}
                  sideName={f.side}
                  tint={f.color}
                  size={18}
                />
              ) : (
                <FactionDot
                  color={f.color}
                  sides={factionSides(galaxy, f.id)}
                />
              )}
              <span
                className={`font-display text-[11px] uppercase tracking-wide ${
                  isPlayer ? "text-foreground" : ""
                }`}
              >
                {f.name}
              </span>
              {isPlayer && (
                <span
                  className={`font-display text-[9px] uppercase tracking-[0.18em] ${HUD_ACCENT_INK.teal}`}
                >
                  <Trans>You</Trans>
                </span>
              )}
              <span className="font-mono tabular-nums text-foreground">
                {counts.get(f.id) ?? 0}
              </span>
            </button>
          </BracketFrame>
        );
      })}
      {(counts.get(NEUTRAL) ?? 0) > 0 && (
        <BracketFrame className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-2 text-xs text-muted-foreground">
          <FactionDot color="#6b7280" />
          <span className="font-display text-[11px] uppercase tracking-wide">
            <Trans>Neutral</Trans>
          </span>
          <span className="font-mono tabular-nums text-foreground">
            {counts.get(NEUTRAL)}
          </span>
        </BracketFrame>
      )}
    </>
  );
}

function DifficultyPips({ value }: { value: number }) {
  const { t } = useLingui();
  return (
    <span
      className="flex gap-0.5"
      role="img"
      aria-label={t`Difficulty ${value} of 5`}
    >
      {[1, 2, 3, 4, 5].map((i) => (
        <span
          key={i}
          className={`h-1.5 w-3 rounded-sm ${
            i <= value ? "bg-amber-400" : "bg-muted"
          }`}
        />
      ))}
    </span>
  );
}

function SelectionPanel({
  galaxy,
  state,
  node,
  attackable,
  voidBody,
  dataDir,
  onBattle,
  onRestoreMap,
  onClose,
}: {
  galaxy: GalaxyDoc;
  state: ConquestState;
  node: GalaxyNode;
  attackable: boolean;
  voidBody: VoidBody | undefined;
  dataDir: string | undefined;
  onBattle: (nodeId: string) => void;
  /** Put this system back on the map the challenge named for it (issue #1834). */
  onRestoreMap: (nodeId: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const skin = galaxy.theme?.skin ?? "galaxy";
  const owner = state.owners[node.id] ?? NEUTRAL;
  const faction = galaxy.factions.find((f) => f.id === owner);
  const isPlayers = owner === state.playerFactionId;
  const underIncursion = state.incursions.some((i) => i.nodeId === node.id);

  return (
    <BracketFrame
      accentColor={faction?.color}
      className="pointer-events-auto absolute right-3 top-16 z-10 flex w-72 flex-col gap-3 p-4 backdrop-blur-sm"
    >
      <header className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h2 className="font-display text-sm font-semibold uppercase tracking-wide">
            {node.name}
          </h2>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <FactionDot
              color={faction?.color ?? "#6b7280"}
              sides={faction ? factionSides(galaxy, faction.id) : 0}
            />
            {faction?.name ?? t`Unclaimed`}
            {node.kind === "capital" && <> · {t`Capital`}</>}
          </span>
          {drawsAsGalaxy(galaxy) && (
            <span className="text-xs capitalize text-muted-foreground">
              {nodeBodyLabel(
                node.id,
                node.kind === "capital",
                voidBody,
                node.star,
              )}
            </span>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={onClose}
          aria-label={t`Close`}
        >
          ×
        </Button>
      </header>
      <dl className="flex flex-col gap-1.5 text-xs">
        <div className="flex items-center justify-between">
          <dt className="font-display text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
            <Trans>Difficulty</Trans>
          </dt>
          <dd>
            <DifficultyPips value={node.difficulty} />
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="font-display text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
            <Trans>Battlefield</Trans>
          </dt>
          <dd className="min-w-0 text-right">
            <span className="block truncate">{node.battle.mapName}</span>
            <SubstitutedMapNote
              original={node.battle.mapSubstitutedFrom}
              onRestore={() => onRestoreMap(node.id)}
            />
          </dd>
        </div>
      </dl>
      {node.blurb && (
        <p className="text-xs text-muted-foreground">{node.blurb}</p>
      )}
      <div className="flex flex-col gap-1.5">
        <span className="font-display text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
          <Trans>Battle history</Trans>
        </span>
        <ReplayHistoryList
          dataDir={dataDir}
          match={(p) =>
            p.mode === "conquest" &&
            p.galaxyId === galaxy.id &&
            p.nodeId === node.id
          }
          emptyLabel={t`No battles fought here yet.`}
        />
      </div>
      {underIncursion ? (
        <Button className="w-full" onClick={() => onBattle(node.id)}>
          <ShieldAlert className="mr-1.5 size-4" aria-hidden />{" "}
          <Trans>Defend</Trans>
        </Button>
      ) : attackable ? (
        <Button className="w-full" onClick={() => onBattle(node.id)}>
          <Swords className="mr-1.5 size-4" aria-hidden /> <Trans>Attack</Trans>
        </Button>
      ) : isPlayers ? (
        <p className="text-xs text-muted-foreground">
          {node.kind !== "capital"
            ? t`Under your control.`
            : drawsAsGalaxy(galaxy)
              ? t`Under your control — your homeworld.`
              : t`Under your control — your capital.`}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          {select(skin, {
            galaxy: "Out of reach — capture an adjacent system first.",
            theatre: "Out of reach — capture an adjacent location first.",
            cities: "Out of reach — capture an adjacent city first.",
            territories: "Out of reach — capture an adjacent province first.",
            other: "Out of reach — capture an adjacent location first.",
          })}
        </p>
      )}
    </BracketFrame>
  );
}

/** Faction + in-game side choice over the live galaxy preview. */
export function RunSetupPanel({
  galaxy,
  faction,
  onFaction,
  options,
  onStart,
}: {
  galaxy: GalaxyDoc;
  faction: string;
  onFaction: (id: string) => void;
  /** More fields for the panel, shown above its buttons. */
  options?: ReactNode;
  /** Start with this side and these units from the unit builder. */
  onStart: (
    playerSide: string | undefined,
    units: LegoProject[],
  ) => Promise<void>;
}) {
  const { t } = useLingui();
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const {
    run: runScan,
    data: scanData,
    loading: scanLoading,
    error: scanError,
  } = scan;
  useEffect(() => {
    if (!scanData && !scanLoading && !scanError) runScan();
  }, [scanData, scanLoading, scanError, runScan]);
  const [side, setSide] = useState("");
  const [busy, setBusy] = useState(false);
  const [units, setUnits] = useState<LegoProject[]>([]);
  const [startError, setStartError] = useState<string | null>(null);
  const choices = playableFactions(galaxy);
  const installedGame = resolveGameByShortname(
    galaxy.game,
    scan.data?.games ?? [],
  );
  const factionLogos = useFactionLogos({
    game: installedGame ?? undefined,
    enginePath: target?.enginePath,
    dataDir: target?.dataDir,
    gameArchive: installedGame?.primaryArchive.name,
    sideNames: choices.map((f) => f.side ?? "").filter(Boolean),
  });

  // The player plays the side their chosen faction *is*, not a free-floating
  // pick — that let you e.g. play the blue "Arm" faction as Core. Canonicalise
  // the faction's side to the game's actual side name (case-insensitive) so the
  // engine gets a valid side; fall back to the manual picker only when the
  // faction carries no side.
  const { info: gameInfo } = useUnitsyncGameInfo(
    target?.enginePath,
    target?.dataDir,
    installedGame?.primaryArchive.name,
  );
  const chosenFaction = choices.find((f) => f.id === faction);
  const chosenSide = chosenFaction?.side
    ? ((gameInfo?.sides ?? []).find(
        (s) => s.name.toLowerCase() === chosenFaction.side?.toLowerCase(),
      )?.name ?? chosenFaction.side)
    : undefined;
  const chosenSideLogo = chosenSide
    ? factionLogos[chosenSide.toLowerCase()]
    : undefined;
  const effectiveSide = chosenSide || side || undefined;

  // Reroll in place: same knobs (persisted on the doc), fresh seed, content
  // environment (maps/names) re-resolved from what's installed right now.
  const brandingEntries = useBrandingCatalog();
  const { eligible } = useMapEligibility();
  const brandingEntry = installedGame
    ? resolveBranding(brandingEntries, installedGame)
    : null;
  const canRegenerate =
    galaxy.generated?.nodeCount !== undefined &&
    galaxy.generated?.factionCount !== undefined;
  const [regenBusy, setRegenBusy] = useState(false);
  const regenerate = async () => {
    const maps = eligible(scan.data?.maps ?? []);
    if (maps.length === 0) return;
    setRegenBusy(true);
    try {
      const doc = await regenerateOffThread(
        galaxy,
        {
          maps,
          names: mergeConquestNames(
            getProfile().conquest,
            brandingEntry?.conquest,
          ),
        },
        Math.floor(Math.random() * 100000),
      );
      if (!doc) return;
      await conquestSave({ id: doc.id, json: JSON.stringify(doc) });
      // A different map, so the old picture shows nothing. The map page takes a
      // new one once the new map is shown.
      await discardOperationPictures(`conquest:${doc.id}`);
      await refreshGalaxies();
    } finally {
      setRegenBusy(false);
    }
  };

  return (
    <BracketFrame
      accent="teal"
      className="pointer-events-auto absolute right-3 top-16 z-10 flex max-h-[calc(100%-5rem)] w-[22rem] max-w-[90%] flex-col gap-4 overflow-auto p-4 backdrop-blur-sm"
    >
      <header className="flex flex-col gap-1 border-b border-border/40 pb-3">
        <span
          className={`font-display text-[10px] font-medium uppercase tracking-[0.24em] ${HUD_ACCENT_INK.teal}`}
        >
          <Trans>New campaign</Trans>
        </span>
        <h2 className="font-display text-2xl font-bold uppercase leading-none tracking-wide text-foreground">
          <Trans>Begin conquest</Trans>
        </h2>
        <p className="pt-0.5 text-xs text-muted-foreground">
          {galaxy.description}
        </p>
      </header>
      {choices.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <span
            className={`font-display text-[10px] font-medium uppercase tracking-[0.2em] ${HUD_ACCENT_INK.teal}`}
          >
            <Trans>Play as</Trans>
          </span>
          <div className="flex flex-wrap gap-1.5">
            {choices.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => onFaction(f.id)}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-display text-[11px] uppercase tracking-wide transition-colors ${
                  faction === f.id
                    ? "border-cyan-400 bg-cyan-400/10 text-foreground"
                    : "border-border/50 text-muted-foreground hover:border-border hover:text-foreground"
                }`}
              >
                {f.side && factionLogos[f.side.toLowerCase()] ? (
                  <FactionLogo
                    logo={factionLogos[f.side.toLowerCase()]}
                    sideName={f.side}
                    tint={f.color}
                    size={18}
                  />
                ) : (
                  <FactionDot
                    color={f.color}
                    sides={factionSides(galaxy, f.id)}
                  />
                )}
                {f.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {chosenSide ? (
        <div className="flex flex-col gap-1.5">
          <span
            className={`font-display text-[10px] font-medium uppercase tracking-[0.2em] ${HUD_ACCENT_INK.teal}`}
          >
            <Trans>Side</Trans>
          </span>
          <div className="flex items-center gap-2 rounded-md border border-border/50 bg-muted/20 px-2.5 py-2">
            {chosenSideLogo ? (
              <FactionLogo
                logo={chosenSideLogo}
                sideName={chosenSide}
                tint={chosenFaction?.color}
                size={20}
              />
            ) : (
              chosenFaction && (
                <FactionDot
                  color={chosenFaction.color}
                  sides={factionSides(galaxy, chosenFaction.id)}
                />
              )
            )}
            <span className="font-display text-xs uppercase tracking-wide text-foreground">
              {chosenSide}
            </span>
          </div>
        </div>
      ) : (
        <SidePicker
          enginePath={target?.enginePath}
          dataDir={target?.dataDir}
          gameArchive={installedGame?.primaryArchive.name}
          value={side}
          onChange={setSide}
        />
      )}
      {options}
      <StartingUnits
        label={
          <span
            className={`font-display text-[10px] font-medium uppercase tracking-[0.2em] ${HUD_ACCENT_INK.teal}`}
          >
            <Trans>Units from the builder</Trans>
          </span>
        }
        game={installedGame ?? null}
        installed={scan.data?.games ?? []}
        picked={units}
        onChange={setUnits}
        disabled={busy}
      />
      {canRegenerate && (
        <Button
          variant="outline"
          disabled={regenBusy || busy || !scan.data}
          onClick={regenerate}
        >
          {regenBusy ? (
            <Loader2
              className="mr-1.5 size-4 motion-safe:animate-spin"
              aria-hidden
            />
          ) : (
            <Dices className="mr-1.5 size-4" aria-hidden />
          )}
          {regenBusy ? t`Regenerating…` : t`Regenerate map`}
        </Button>
      )}
      {canRegenerate && scanError && (
        <ScanFailed noun={t`maps`} reason={scanError} />
      )}
      <Button
        disabled={busy || regenBusy}
        className="font-display tracking-wide"
        onClick={async () => {
          setBusy(true);
          setStartError(null);
          try {
            await onStart(effectiveSide, units);
          } catch (e) {
            const reason = describeError(e);
            setStartError(t`The conquest was not started. ${reason}`);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? (
          t`Starting…`
        ) : (
          <>
            <Swords className="mr-1.5 size-4" aria-hidden />{" "}
            <Trans>Start conquest</Trans>
          </>
        )}
      </Button>
      {startError && <ErrorBanner message={startError} />}
    </BracketFrame>
  );
}

function EndScreen({
  galaxy,
  state,
  onRestart,
}: {
  galaxy: GalaxyDoc;
  state: ConquestState;
  onRestart: () => void;
}) {
  const { t } = useLingui();
  const won = state.status === "won";
  const battles = state.history.length;
  const victories = state.history.filter((h) => h.outcome === "victory").length;
  const turns = state.turn;
  const galaxyTitle = conquestTitle(galaxy, state);
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/60 backdrop-blur-sm">
      <BracketFrame className="flex w-[26rem] max-w-[90%] flex-col items-center gap-3 p-6 text-center">
        <h2
          className={`font-display text-2xl font-bold uppercase tracking-wide ${won ? "text-emerald-400" : HUD_ACCENT_INK.danger}`}
        >
          {won
            ? drawsAsGalaxy(galaxy)
              ? t`Galaxy conquered`
              : t`Conquest won`
            : t`Conquest lost`}
        </h2>
        <p className="text-sm text-muted-foreground">
          {won
            ? drawsAsGalaxy(galaxy)
              ? t`Every enemy capital has fallen. The galaxy is yours.`
              : t`Every enemy capital has fallen. The map is yours.`
            : t`Your capital has fallen.`}{" "}
          {plural(battles, {
            one: plural(turns, {
              one: `${battles} battle fought over ${turns} turn, ${victories} won.`,
              other: `${battles} battle fought over ${turns} turns, ${victories} won.`,
            }),
            other: plural(turns, {
              one: `${battles} battles fought over ${turns} turn, ${victories} won.`,
              other: `${battles} battles fought over ${turns} turns, ${victories} won.`,
            }),
          })}
        </p>
        <div className="flex gap-2">
          <Button onClick={onRestart}>
            <Trans>Start again</Trans>
          </Button>
          <Link to="/operations">
            <Button variant="outline">
              <Trans>Back to Conquest</Trans>
            </Button>
          </Link>
        </div>
        <p className="text-xs text-muted-foreground">
          <Trans>Starting again resets {galaxyTitle} with a new seed.</Trans>
        </p>
      </BracketFrame>
    </div>
  );
}

/**
 * Author-supplied looping ambience for the galaxy (theme.ambience). Only
 * `local` (portable `.coilbox` media, served by `coilbox://`) and `data` refs
 * resolve — conquest has no per-document media store. Rendered only while
 * ambient effects are enabled; volume kept low so it stays atmosphere.
 */
function AmbienceAudio({ galaxy }: { galaxy: GalaxyDoc }) {
  const ambience = galaxy.theme?.ambience;
  const src =
    ambience?.kind === "local"
      ? assetUrl(ambience.path)
      : ambience?.kind === "data"
        ? ambience.dataUri
        : undefined;
  if (!src) return null;
  return (
    // biome-ignore lint/a11y/useMediaCaption: decorative looping ambience, no speech to caption
    <audio
      aria-hidden
      src={playableMediaUrl(src)}
      autoPlay
      loop
      ref={(el) => {
        if (el) el.volume = 0.3;
      }}
    />
  );
}
