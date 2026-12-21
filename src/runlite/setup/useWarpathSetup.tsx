import { useLingui } from "@lingui/react/macro";
import { useSetting } from "@picoframe/frame";
import { useEffect, useMemo, useRef, useState } from "react";
import { carryUnits, discardUnits } from "@/campaign/units";
import { useFactionLogos } from "@/factions/logos";
import { describeError } from "@/i18n/uiError";
import { withBuiltUnits } from "@/lego/buildList";
import type { LegoProject } from "@/lego/model";
import type { HandmadeMapSummary } from "../../conquest/handmade/library";
import { resolveBranding, useBrandingCatalog } from "../../content/branding";
import {
  useUnitsyncGameInfo,
  useUnitsyncUnitDataset,
} from "../../content/config";
import { dependencyBlockReason } from "../../content/gameDependencies";
import { useMapEligibility } from "../../content/mapEligibility";
import type { ScanGame, SetupEnv, SetupFacts } from "../../operations/setupEnv";
import { useSkirmishAis } from "../../play/config";
import { aiForDifficulty, mergeGameAi } from "../../play/gameAi";
import { missingLaunchDependency } from "../../play/launchContent";
import { aiKey } from "../../play/participants";
import { getProfile } from "../../profile/profile";
import type { GenBuildGraph, GenerateRunOpts, GenRunMap } from "../generate";
import { loadHandmadeRunMap } from "../handmadeMap";
import { generateMapRun, generateStyledRun, LAND_RUN_SIZES } from "../mapRun";
import { loadoutById, unlockedLoadouts, unlocksFor } from "../meta";
import type { RogueliteRun, RunSkin } from "../model";
import { useRunMeta, useRuns } from "../runs";
import {
  readSetupChoices,
  SETUP_CHOICES_KEY,
  type SetupChoices,
} from "../setupChoices";
import { buildGraphFor, setupLimitNote, setupLimitWarning } from "../unitLimit";

/**
 * The game the player last picked or started a run in, by its unitsync name. A
 * frame setting like the host form's, so it is kept with the rest of the app's
 * settings. Conquest keeps its own (`conquest.generate.lastGame`).
 */
export const WARPATH_LAST_GAME_KEY = "warpath.setup.lastGame";

/** How long the page waits after the last change before it builds a preview. */
export const RUN_PREVIEW_DELAY_MS = 300;

const newSeed = () => String(Math.floor(Math.random() * 1e9));

/** A preview run and the options it was built from, as text. */
interface KeyedRun {
  key: string;
  /** Null when these options could not be built into a run. */
  run: RogueliteRun | null;
}

/**
 * The rules of setting a warpath run up: what each game offers, what is
 * unlocked, what is remembered, and the options a run is built from. The New
 * operation page renders the fields from it and presses Begin. They were the
 * New warpath drawer's.
 *
 * `game` is the run's game.
 * `handmadeMap` is a hand-made map the player chose to cross in place of a
 * generated one.
 */
export function useWarpathSetup({
  env,
  game,
  facts: mapFacts,
  handmadeMap,
  active,
}: {
  env: SetupEnv;
  game: ScanGame | null;
  facts: SetupFacts;
  handmadeMap: HandmadeMapSummary | undefined;
  /** False while another mode is on the page, so no preview is built. */
  active: boolean;
}) {
  const { t } = useLingui();
  const { target, scan } = env;
  const { saveRun } = useRuns();
  const { meta, loading: metaLoading, error: metaError } = useRunMeta();
  const scanned = scan.data?.games;
  const maps = scan.data?.maps ?? [];

  // What the page remembers from the last run started. What the player changes
  // in this session is in `picked`, because the stored setting only reaches the
  // page again the next time it opens.
  const [remembered, setRemembered] = useSetting<unknown>(
    SETUP_CHOICES_KEY,
    {},
  );
  const saved = readSetupChoices(remembered);
  const [picked, setPicked] = useState<Partial<SetupChoices>>({});
  const choices = { ...saved, ...picked };
  const choose = (patch: Partial<SetupChoices>) => {
    setPicked((p) => ({ ...p, ...patch }));
    setRemembered({ ...saved, ...picked, ...patch });
  };
  const [sideName, setSideName] = useState("");
  const length = choices.length ?? "standard";
  const difficulty = choices.difficulty ?? 2;
  const skin: RunSkin = choices.skin ?? "galaxy";
  const planet = choices.planet ?? "random";
  const world = choices.world ?? "flat";
  const sideTrips = choices.sideTrips ?? true;
  const pickedLoadoutId = choices.loadout ?? "standard";
  const [seed, setSeed] = useState(newSeed);
  const rerollSeed = () => setSeed(newSeed());

  // What this game offers: the legacy unlocks plus its own. The key is the one a
  // run records for the game, so a finished run lands in the record shown here.
  const gameShortname = game ? (game.info.shortname ?? game.name) : "";
  const unlocks = unlocksFor(meta, gameShortname);
  const loadouts = unlockedLoadouts(unlocks);
  // A choice made for another game falls back when this game does not offer it.
  const loadoutId = loadouts.some((l) => l.id === pickedLoadoutId)
    ? pickedLoadoutId
    : "standard";
  const ascensionTier = unlocks.ascensionTier;
  // A tier this game has not reached goes back to none.
  const rememberedAscension = choices.ascension ?? 0;
  const ascension =
    rememberedAscension <= ascensionTier ? rememberedAscension : 0;

  const stylesLoading = mapFacts.loading;
  const archive = game?.primaryArchive.name;
  // Starting a run is not a launch, so this does not stop the page. The player
  // is told here, because every battle of the run would stop on it (issue #3489).
  const dependency = game
    ? missingLaunchDependency(game.name, scanned ?? [])
    : null;
  const dependencyBlock = dependency?.gameName
    ? dependencyBlockReason(dependency.label, dependency.gameName)
    : null;
  // The same branding catalog art game detail shows (issue #372).
  const brandingEntries = useBrandingCatalog();
  const brandingEntry = game ? resolveBranding(brandingEntries, game) : null;
  const { info, loading: infoLoading } = useUnitsyncGameInfo(
    target?.enginePath,
    target?.dataDir,
    archive,
  );
  const {
    dataset,
    status: datasetStatus,
    loading: datasetLoading,
  } = useUnitsyncUnitDataset(target?.enginePath, target?.dataDir, archive);
  const gameLoading = !!archive && (infoLoading || datasetLoading);
  const { ais } = useSkirmishAis(target?.enginePath, target?.dataDir, archive);

  const sides = info?.sides ?? [];
  const factionLogos = useFactionLogos({
    game: game ?? undefined,
    enginePath: target?.enginePath,
    dataDir: target?.dataDir,
    gameArchive: archive,
    sideNames: sides.map((s) => s.name),
  });
  useEffect(() => {
    if (sides.length > 0 && !sides.some((s) => s.name === sideName)) {
      // The remembered side, when this game has one of that name.
      setSideName((sides.find((s) => s.name === saved.side) ?? sides[0]).name);
    }
  }, [sides, sideName, saved.side]);

  const side = sides.find((s) => s.name === sideName);

  // Units from the unit builder the run begins with (issue #4518). They join
  // the build graph on their builders' lists, as the mutator puts them there,
  // so the rewards can unlock them like any other unit.
  const [units, setUnits] = useState<LegoProject[]>([]);
  const build: GenBuildGraph | undefined = useMemo(
    () =>
      dataset
        ? buildGraphFor(
            side?.startUnit,
            withBuiltUnits(
              dataset.units,
              units.map((u) => ({
                unitName: u.unitName,
                builtBy: u.builtBy ?? [],
                fullName: u.name,
              })),
            ),
          )
        : undefined,
    [dataset, side?.startUnit, units],
  );

  // Said before the run starts, so the player knows when no unit limit applies.
  const limitInput = {
    gameName: game?.name ?? "",
    sideName: sideName || t`this game`,
    startUnit: side?.startUnit,
    status: datasetStatus,
    units: dataset?.units,
  };
  const limitWarning =
    game && !gameLoading ? setupLimitWarning(limitInput) : null;
  const limitNote = game && !gameLoading ? setupLimitNote(limitInput) : null;

  // Excluded maps never enter the pool, so a generated run cannot put the player
  // on one (see `content/mapEligibility`).
  const { eligible } = useMapEligibility();
  const genMaps: GenRunMap[] = useMemo(
    () =>
      eligible(maps).map((m) => ({
        name: m.name,
        size: (m.width ?? 8) * (m.height ?? 8),
      })),
    [maps, eligible],
  );

  // The opponent this run fields: the AI its difficulty calls for, from the
  // game's ranking rather than whatever unitsync listed first.
  const aiConfig = mergeGameAi(getProfile().ai, brandingEntry?.ai);
  const enemyAi = aiForDifficulty(difficulty, ais, aiConfig);
  const enemyAiKey = enemyAi ? aiKey(enemyAi) : undefined;
  const canGenerate =
    !!game && genMaps.length > 0 && !gameLoading && !stylesLoading;

  // Set for the two styles that cross a generated land map.
  const landSizes =
    !handmadeMap && (skin === "cities" || skin === "territories")
      ? LAND_RUN_SIZES[skin]
      : null;

  const buildOpts = (): GenerateRunOpts => ({
    seed: Number(seed) || 1,
    length,
    difficulty,
    ascension,
    // The archive the player picked, by its full name, so every battle
    // launches it and not another archive sharing the shortname (#3465).
    game: {
      shortname: gameShortname,
      pinnedName: game?.name,
    },
    factionId: "player",
    side: sideName || undefined,
    skin,
    ...(landSizes ? { planet: planet as GenerateRunOpts["planet"] } : {}),
    ...(landSizes && world === "globe" ? { projection: world } : {}),
    ...(landSizes || handmadeMap ? { sideTrips } : {}),
    maps: genMaps,
    build,
    enemyAiKey,
    loadoutBranch: loadoutById(loadoutId).branchIndex,
  });

  /** The run the options make. A hand-made map is read now, so a map changed since it was listed is the one played. */
  const makeRun = async (opts: GenerateRunOpts): Promise<RogueliteRun> => {
    if (handmadeMap) {
      const loaded = await loadHandmadeRunMap(handmadeMap.id);
      if (!loaded.ok) throw new Error(loaded.message);
      return generateMapRun({ ...opts, skin: "theatre", ...loaded.source });
    }
    return generateStyledRun(opts);
  };

  // The preview run, built once the options have been still for a moment. It
  // is keyed on the options that decide the run, as text, so it is built again
  // when one changes and never because an equal object was made again.
  const previewKey =
    active && canGenerate
      ? JSON.stringify([
          Number(seed) || 1,
          length,
          difficulty,
          ascension,
          game?.name,
          sideName,
          skin,
          landSizes ? planet : null,
          landSizes && world === "globe" ? world : null,
          landSizes || handmadeMap ? sideTrips : null,
          handmadeMap?.id ?? null,
          loadoutId,
          enemyAiKey ?? null,
          genMaps.length,
          // The units a run starts with change its rewards, so the run follows.
          units.map((u) => u.id),
        ])
      : null;
  const [previewRun, setPreviewRun] = useState<KeyedRun | null>(null);
  // The latest options, for the timer to build from when it fires.
  const latest = useRef({ buildOpts, makeRun });
  latest.current = { buildOpts, makeRun };
  useEffect(() => {
    if (previewKey === null) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const { buildOpts, makeRun } = latest.current;
      makeRun(buildOpts()).then(
        (run) => {
          if (!cancelled) setPreviewRun({ key: previewKey, run });
        },
        () => {
          if (!cancelled) setPreviewRun({ key: previewKey, run: null });
        },
      );
    }, RUN_PREVIEW_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [previewKey]);
  const preview = previewRun?.run ?? null;
  const previewStale = previewKey !== null && previewRun?.key !== previewKey;
  const previewFailed =
    previewKey !== null && !previewStale && previewRun?.run === null;

  // Why the last Begin did not start a run, so the player is told where they
  // pressed rather than sent to a run that was never saved.
  const [startError, setStartError] = useState<string | null>(null);
  /**
   * Make the run under `id`, copy the units and save it. Resolves true when the
   * run is saved, and false after saying why it was not.
   */
  const startRun = async (id: string): Promise<boolean> => {
    if (!game) return false;
    setStartError(null);
    setRemembered({
      skin,
      planet,
      world,
      mapId: handmadeMap?.id ?? null,
      side: sideName || undefined,
      length,
      difficulty,
      ascension,
      loadout: loadoutId,
      sideTrips,
    });
    try {
      const run = await makeRun(buildOpts());
      const ref = { scope: "warpath", id } as const;
      const carried = units.length > 0 ? await carryUnits(ref, units) : [];
      try {
        await saveRun(
          id,
          carried.length > 0 ? { ...run, units: carried } : run,
        );
      } catch (e) {
        if (carried.length > 0) await discardUnits(ref).catch(() => {});
        throw e;
      }
    } catch (e) {
      const reason = describeError(e);
      setStartError(t`The warpath was not started. ${reason}`);
      return false;
    }
    return true;
  };

  return {
    env,
    game,
    brandingEntry,
    // The run's own fields.
    choose,
    sides,
    sideName,
    setSideName,
    factionLogos,
    loadouts,
    loadoutId,
    length,
    difficulty,
    skin,
    planet,
    world,
    sideTrips,
    ascension,
    ascensionTier,
    landSizes,
    seed,
    setSeed,
    rerollSeed,
    units,
    setUnits,
    handmadeMap,
    // The run the options make.
    preview,
    previewStale,
    previewFailed,
    canGenerate,
    // What stops or warns.
    stylesLoading,
    gameLoading,
    metaLoading,
    metaError,
    dependencyBlock,
    limitNote,
    limitWarning,
    startError,
    // Begin.
    startRun,
  };
}

export type WarpathSetup = ReturnType<typeof useWarpathSetup>;
