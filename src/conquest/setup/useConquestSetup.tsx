import { plural, select, t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useSetting } from "@picoframe/frame";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { carryUnits } from "@/campaign/units";
import { useFactionLogos } from "@/factions/logos";
import type { LegoProject } from "@/lego/model";
import { resolveBranding, useBrandingCatalog } from "../../content/branding";
import { useUnitsyncGameInfo } from "../../content/config";
import { dependencyBlockReason } from "../../content/gameDependencies";
import { useMapEligibility } from "../../content/mapEligibility";
import type { ScanGame, SetupEnv, SetupFacts } from "../../operations/setupEnv";
import { useSkirmishAis } from "../../play/config";
import { missingLaunchDependency } from "../../play/launchContent";
import { getProfile } from "../../profile/profile";
import { conquestSave } from "../bindings";
import { refreshGalaxies } from "../conquests";
import type { GenerateOptions } from "../generate";
import {
  GENERATE_CHOICES_KEY,
  type GenerateChoices,
  offeredOr,
  readGenerateChoices,
} from "../generateChoices";
import type { LandPicture } from "../landJob";
import { generateMapOffThread, landPreviewOffThread } from "../landJobs";
import { generateMap } from "../mapStyle";
import {
  type GalaxyDoc,
  isLandSkin,
  type MapSkin,
  newConquestState,
  playableFactions,
} from "../model";
import { mergeConquestNames } from "../names";
import {
  type MapShapeValue,
  offeredMapShape,
  option,
} from "../pages/components/mapShapeOptions";
import { isPlanetId } from "../planets";
import { startPositionUnlocked, unlockedLevel } from "../unlocks";
import { useConquestUnlocks } from "../useUnlocks";

/** Said under the preview when the map has fewer locations than were asked for. */
export function cappedMessage(style: string, count: number): string {
  return select(style, {
    galaxy: plural(count, {
      one: "Capped at # named system.",
      other: "Capped at # named systems.",
    }),
    theatre: plural(count, {
      one: "Capped at # named location.",
      other: "Capped at # named locations.",
    }),
    cities: plural(count, {
      one: "Capped at # named city.",
      other: "Capped at # named cities.",
    }),
    territories: plural(count, {
      one: "Capped at # named province.",
      other: "Capped at # named provinces.",
    }),
    other: plural(count, {
      one: "Capped at # named location.",
      other: "Capped at # named locations.",
    }),
  });
}

export const FACTION_OPTIONS = [
  option("1", () => t`One enemy faction`),
  option("2", () => t`Two enemy factions`),
  option("3", () => t`Three enemy factions`),
];
/** How long the page waits after the last change before it builds a land
 * preview. A choice, not a measurement: long enough that typing a seed builds
 * one map and not one per digit. */
export const LAND_PREVIEW_DELAY_MS = 300;
/** Sentinel for "let the generator decide" (the classic full-frontier start for
 * procedural maps, capital-only for real stars). An empty string cannot be
 * used: Radix Select reads it as no selection and falls back to the
 * placeholder, leaving the row looking blank. */
export const STARTING_DEFAULT = "auto";
/** The starting territory choices, counted in the style's own locations. */
export function startingOptions(style: MapSkin, realStars: boolean) {
  return [
    option(STARTING_DEFAULT, () =>
      realStars ? t`Capital only (default)` : t`Full frontier (default)`,
    ),
    option("1", () => t`Capital only`),
    option("2", () =>
      select(style, {
        galaxy: "Capital + 1 system",
        theatre: "Capital + 1 location",
        cities: "Capital + 1 city",
        territories: "Capital + 1 province",
        other: "Capital + 1 location",
      }),
    ),
    option("3", () =>
      select(style, {
        galaxy: "Capital + 2 systems",
        theatre: "Capital + 2 locations",
        cities: "Capital + 2 cities",
        territories: "Capital + 2 provinces",
        other: "Capital + 2 locations",
      }),
    ),
    option("4", () =>
      select(style, {
        galaxy: "Capital + 3 systems",
        theatre: "Capital + 3 locations",
        cities: "Capital + 3 cities",
        territories: "Capital + 3 provinces",
        other: "Capital + 3 locations",
      }),
    ),
  ];
}

/** A land preview, and the options it was built from, as text. */
interface KeyedLandPreview {
  key: string;
  /** Null when these options could not be built into a map. */
  doc: GalaxyDoc | null;
  picture: LandPicture | null;
}

/** Where the page keeps the game a conquest was last set up with. */
export const CONQUEST_LAST_GAME_KEY = "conquest.generate.lastGame";

const newSeed = () => String(Math.floor(Math.random() * 100000));

/**
 * The rules of setting a conquest up on a generated map: what it offers, what
 * is locked, what is remembered, the options the map is built from and the
 * preview of it. The New operation page renders the fields from it and presses
 * Begin. They were the Generate a map drawer's, and the map they build from a
 * seed and a set of options is the one that drawer built.
 *
 * `game` is the conquest's game, one entry per game as `conquestGameChoices`
 * lists them, and `games` is that list. `previewId` is the id the map will be
 * saved under, because a galaxy map's colours come from it.
 */
export function useConquestSetup({
  env,
  game: selected,
  games: gameChoices,
  previewId,
  facts: mapFacts,
  hidesStyles,
  active,
}: {
  env: SetupEnv;
  game: ScanGame | undefined;
  games: readonly ScanGame[];
  previewId: string;
  facts: SetupFacts;
  /** The game asks for its own maps only, so no generated style is offered. */
  hidesStyles: boolean;
  /** False while another mode is on the page, so no preview is built. */
  active: boolean;
}) {
  const { t } = useLingui();
  const { target, targetLoading, scan } = env;
  const brandingEntries = useBrandingCatalog();
  const factsLoading = mapFacts.loading;

  const effectiveShort = selected
    ? (selected.info.shortname ?? selected.name).trim()
    : "";

  const {
    ais,
    loaded: aisLoaded,
    failed: aisFailed,
  } = useSkirmishAis(
    target?.enginePath,
    target?.dataDir,
    selected?.primaryArchive.name,
  );

  // Naming pools / faction presets: the matched game's catalog defaults, with
  // a distribution's profile.json overriding on top.
  const brandingEntry = selected
    ? resolveBranding(brandingEntries, selected)
    : null;
  const names = useMemo(
    () => mergeConquestNames(getProfile().conquest, brandingEntry?.conquest),
    [brandingEntry],
  );

  // What the page remembers from the last map made, apart from the seed. What
  // the player changes in this session is in `picked`, because the stored
  // setting only reaches the page again the next time it opens.
  const [remembered, setRemembered] = useSetting<unknown>(
    GENERATE_CHOICES_KEY,
    {},
  );
  const saved = readGenerateChoices(remembered);
  const [picked, setPicked] = useState<Partial<GenerateChoices>>({});
  const choices = { ...saved, ...picked };
  const choose = (patch: Partial<GenerateChoices>) => {
    setPicked((p) => ({ ...p, ...patch }));
    setRemembered({ ...saved, ...picked, ...patch });
  };
  // Unlocks are per game, so a level chosen for one game never carries to a
  // game that has not unlocked it.
  const { unlocks } = useConquestUnlocks();
  const ceiling = unlockedLevel(unlocks, effectiveShort);
  // A remembered choice the page does not offer now, such as a size or level
  // this game has not unlocked, goes back to the default.
  const shape = offeredMapShape(
    {
      style: choices.style ?? "galaxy",
      nodeCount: Number(choices.size),
      layout: choices.layout,
      planet: isPlanetId(choices.planet) ? choices.planet : undefined,
      world: choices.world,
      radiusLy: Number(choices.radius),
    },
    ceiling,
  );
  const { style, layout, nodeCount, world } = shape;
  const planet = shape.planet ?? "random";
  const size = String(nodeCount);
  const radius = String(shape.radiusLy);
  const realStars = layout === "realstars";
  const land = isLandSkin(style);
  // Each of the map's own fields is remembered under the form's name for it.
  const chooseShape = (patch: Partial<MapShapeValue>) =>
    choose({
      ...(patch.style && { style: patch.style }),
      ...(patch.layout && { layout: patch.layout }),
      ...("planet" in patch && { planet: patch.planet ?? "random" }),
      ...(patch.world && { world: patch.world }),
      ...(patch.nodeCount && { size: String(patch.nodeCount) }),
      ...(patch.radiusLy && { radius: String(patch.radiusLy) }),
    });
  const starting = offeredOr(
    choices.starting,
    startingOptions(style, realStars),
    STARTING_DEFAULT,
  );
  const factions = offeredOr(choices.factions, FACTION_OPTIONS, "2");
  const fog = choices.fog ?? false;
  const threat = (choices.threat ?? 0) <= ceiling ? (choices.threat ?? 0) : 0;
  const startUnlocked = startPositionUnlocked(unlocks, effectiveShort);
  const startPosition: "centre" | undefined =
    choices.start === "centre" && startUnlocked ? "centre" : undefined;
  const [seed, setSeed] = useState(newSeed);
  const rerollSeed = () => setSeed(newSeed());

  const {
    run: runScan,
    data: scanData,
    loading: scanLoading,
    error: scanError,
  } = scan;
  useEffect(() => {
    if (!scanData && !scanLoading && !scanError) runScan();
  }, [scanData, scanLoading, scanError, runScan]);

  // Excluded maps never enter the pool, so a generated galaxy cannot put the
  // player on one (see `content/mapEligibility`).
  const { eligible } = useMapEligibility();
  const maps = useMemo(
    () => eligible(scan.data?.maps ?? []),
    [scan.data, eligible],
  );

  // One options builder shared by the live preview and the create action, so
  // the map the player saw is exactly the map that gets saved.
  const genOptions = useCallback(
    (id: string): GenerateOptions => ({
      seed: Number(seed) || 1,
      game: { shortname: effectiveShort, pinnedName: selected?.name },
      maps,
      nodeCount,
      factionCount: Number(factions),
      layout: layout as GenerateOptions["layout"],
      ...(land ? { planet: planet as GenerateOptions["planet"] } : {}),
      ...(land && world === "globe" ? { projection: world } : {}),
      radiusLy: Number(radius),
      skin: style,
      startingSystems:
        starting === STARTING_DEFAULT ? undefined : Number(starting),
      fogOfWar: fog,
      threatLevel: threat,
      startPosition: realStars ? undefined : startPosition,
      names,
      id,
    }),
    [
      seed,
      effectiveShort,
      selected?.name,
      maps,
      nodeCount,
      factions,
      layout,
      land,
      planet,
      world,
      radius,
      realStars,
      style,
      starting,
      fog,
      threat,
      startPosition,
      names,
    ],
  );

  const canPreview =
    active &&
    Boolean(selected) &&
    maps.length > 0 &&
    !factsLoading &&
    !hidesStyles;
  // A galaxy or a theatre builds in a few milliseconds, so its preview is
  // built as the page renders.
  const pointPreview = useMemo(() => {
    if (land || !canPreview) return null;
    try {
      return generateMap(genOptions(previewId));
    } catch {
      return null;
    }
  }, [genOptions, land, canPreview, previewId]);
  // Land is slower to build, so it is built off the main thread once the page
  // has been still for a moment. The last preview stays up until the new one
  // replaces it.
  // Keyed on the options as text, so a preview is rebuilt when a value
  // changes and never because an equal object was made again.
  const [landPreview, setLandPreview] = useState<KeyedLandPreview | null>(null);
  const landKey = useMemo(
    () => (land && canPreview ? JSON.stringify(genOptions(previewId)) : null),
    [genOptions, land, canPreview, previewId],
  );
  useEffect(() => {
    if (landKey === null) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      landPreviewOffThread(JSON.parse(landKey) as GenerateOptions).then(
        (built) => {
          if (!cancelled) setLandPreview({ key: landKey, ...built });
        },
        () => {
          if (!cancelled) {
            setLandPreview({ key: landKey, doc: null, picture: null });
          }
        },
      );
    }, LAND_PREVIEW_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [landKey]);
  const preview = land ? (landPreview?.doc ?? null) : pointPreview;
  const previewStale = land && landPreview?.key !== landKey;
  const previewFailed = land && !previewStale && landPreview?.doc === null;

  // Not knowing yet is not the same as having none: while the installed engines
  // are being read, the page waits rather than telling the player to install one.
  const reason = scan.error;
  const blocked: ReactNode =
    !target && targetLoading ? (
      t`Looking for an engine…`
    ) : !target ? (
      <Trans>
        Install an engine first (
        <Link className="underline underline-offset-4" to="/settings/engines">
          Settings → Engines
        </Link>
        ).
      </Trans>
    ) : scan.error ? (
      t`The content scan failed, so installed games are not listed: ${reason}`
    ) : scan.data &&
      (scan.data.games.length === 0 || gameChoices.length === 0) ? (
      <Trans>
        Install a game first (
        <Link className="underline underline-offset-4" to="/library/games">
          Content → Games
        </Link>
        ).
      </Trans>
    ) : null;

  // A conquest needs a map to put its battles on, which a warpath run reports
  // by leaving Begin off, so this is kept apart from `blocked`.
  const needsMaps: ReactNode =
    maps.length === 0 && scan.data ? (
      <Trans>
        Install at least one map first (
        <Link className="underline underline-offset-4" to="/library/maps">
          Content → Maps
        </Link>
        ).
      </Trans>
    ) : null;

  // The opponents are fought with the game's skirmish AIs, so a map cannot be
  // made until the list is in, but the rest of the page can be filled in.
  const aiNote =
    !selected || hidesStyles
      ? null
      : aisFailed
        ? t`The skirmish AIs for this game could not be listed.`
        : !aisLoaded
          ? t`Loading this game's skirmish AIs.`
          : ais.length === 0
            ? t`This game has no skirmish AIs to fight against.`
            : null;

  // Creating a map is not a launch, so this does not stop the page. The
  // player is told here, because every battle of it would stop on it (issue
  // #3489).
  const dependency = selected
    ? missingLaunchDependency(selected.name, scan.data?.games ?? [])
    : null;
  const dependencyBlock = dependency?.gameName
    ? dependencyBlockReason(dependency.label, dependency.gameName)
    : null;

  // Who the player is, which is asked on the map today (issue #6369). The
  // factions come from the map the options make, so they are known once its
  // preview is in.
  const [faction, setFaction] = useState("");
  const [sideChoice, setSideChoice] = useState("");
  const [units, setUnits] = useState<LegoProject[]>([]);
  const factionChoices = preview ? playableFactions(preview) : [];
  const factionId = factionChoices.some((f) => f.id === faction)
    ? faction
    : (preview?.playerFactionId ?? "");
  const installedGame = selected ?? null;
  const { info: gameInfo } = useUnitsyncGameInfo(
    target?.enginePath,
    target?.dataDir,
    installedGame?.primaryArchive.name,
  );
  const factionLogos = useFactionLogos({
    game: installedGame ?? undefined,
    enginePath: target?.enginePath,
    dataDir: target?.dataDir,
    gameArchive: installedGame?.primaryArchive.name,
    sideNames: factionChoices.map((f) => f.side ?? "").filter(Boolean),
  });
  // The player plays the side their chosen faction is, canonicalised to the
  // game's own side name. A faction with no side falls back to the picker.
  const chosenFaction = factionChoices.find((f) => f.id === factionId);
  const chosenSide = chosenFaction?.side
    ? ((gameInfo?.sides ?? []).find(
        (s) => s.name.toLowerCase() === chosenFaction.side?.toLowerCase(),
      )?.name ?? chosenFaction.side)
    : undefined;
  const effectiveSide = chosenSide || sideChoice || undefined;

  const ready = Boolean(selected) && !factsLoading && aiNote === null;

  /**
   * Build the map under `id`, save it and remember the choices that made it.
   * Resolves with the saved map. The map is on Operations as not started once
   * this resolves, so a failure after it leaves a map and no conquest.
   */
  const createMap = async (id: string): Promise<GalaxyDoc> => {
    if (!selected) throw new Error("no game");
    const doc = await generateMapOffThread(genOptions(id));
    await conquestSave({ id, json: JSON.stringify(doc) });
    setRemembered({
      style,
      layout,
      planet,
      world,
      size,
      radius,
      factions,
      starting,
      fog,
      threat,
      start: startPosition ?? "edge",
    } satisfies GenerateChoices);
    await refreshGalaxies();
    return doc;
  };

  /**
   * The conquest's first state on a map `createMap` made, with the units the
   * player picked copied first so a copy that fails starts no conquest.
   */
  const startingState = async (doc: GalaxyDoc, seedOfState: number) => {
    const fresh = newConquestState(doc, {
      playerFactionId: factionId || doc.playerFactionId,
      playerSide: effectiveSide,
      seed: seedOfState,
    });
    const carried =
      units.length > 0
        ? await carryUnits({ scope: "conquest", id: doc.id }, units)
        : [];
    return carried.length > 0 ? { ...fresh, units: carried } : fresh;
  };

  return {
    env,
    selected,
    brandingEntry,
    // The map's own fields.
    shape,
    chooseShape,
    style,
    nodeCount,
    realStars,
    land,
    factions,
    threat,
    ceiling,
    starting,
    startPosition,
    startUnlocked,
    fog,
    choose,
    seed,
    setSeed,
    rerollSeed,
    // The map the options make.
    genOptions,
    preview,
    previewStale,
    previewFailed,
    canPreview,
    // What stops or warns.
    factsLoading,
    blocked,
    needsMaps,
    aiNote,
    dependencyBlock,
    ready,
    // The player.
    factionChoices,
    factionId,
    setFaction,
    chosenFaction,
    chosenSide,
    sideChoice,
    setSideChoice,
    effectiveSide,
    factionLogos,
    installedGame,
    units,
    setUnits,
    // Begin.
    createMap,
    startingState,
  };
}

export type ConquestSetup = ReturnType<typeof useConquestSetup>;
