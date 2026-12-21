import { plural, select, t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input, useSetting } from "@picoframe/frame";
import { Dices, Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { OptionSelect } from "@/components/OptionSelect";
import { Switch } from "@/components/ui/switch";
import { describeError } from "@/i18n/uiError";
import { resolveBranding, useBrandingCatalog } from "../../../content/branding";
import {
  useUnitsyncGameHeaders,
  useUnitsyncScan,
} from "../../../content/config";
import { dependencyBlockReason } from "../../../content/gameDependencies";
import { useMapEligibility } from "../../../content/mapEligibility";
import { BrandingLinks } from "../../../content/pages/components/BrandingLinks";
import { BrandingScreenshots } from "../../../content/pages/components/BrandingScreenshots";
import {
  DependencyBlocked,
  ErrorBanner,
} from "../../../content/pages/components/states";
import { usePreferredTarget, useSkirmishAis } from "../../../play/config";
import { missingLaunchDependency } from "../../../play/launchContent";
import { GamePickerButton } from "../../../play/pages/components/GamePickerButton";
import { GamePickerPanel } from "../../../play/pages/components/GamePickerPanel";
import { getProfile } from "../../../profile/profile";
import { conquestSave } from "../../bindings";
import { refreshGalaxies } from "../../conquests";
import { conquestGameChoices, gameChoiceKey } from "../../gameChoices";
import type { GenerateOptions } from "../../generate";
import {
  GENERATE_CHOICES_KEY,
  type GenerateChoices,
  offeredOr,
  readGenerateChoices,
} from "../../generateChoices";
import {
  hidesGeneratedStyles,
  mapsForGame,
  profileOnlyOwnMaps,
} from "../../handmade/ownMapsOnly";
import { useGameMapFacts } from "../../handmade/useHandmadeMaps";
import type { LandPicture } from "../../landJob";
import { generateMapOffThread, landPreviewOffThread } from "../../landJobs";
import { generateMap } from "../../mapStyle";
import { type GalaxyDoc, isLandSkin, type MapSkin } from "../../model";
import { mergeConquestNames } from "../../names";
import { isPlanetId } from "../../planets";
import { startPositionUnlocked, unlockedLevel } from "../../unlocks";
import { useConquestUnlocks } from "../../useUnlocks";
import { GalaxyPreview2D } from "./GalaxyPreview2D";
import { MapShapeFields } from "./MapShapeFields";
import { type MapShapeValue, offeredMapShape, option } from "./mapShapeOptions";
import { StartPositionSelect } from "./StartPositionSelect";
import { ThreatLevelSelect } from "./ThreatLevelSelect";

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

const FACTION_OPTIONS = [
  option("1", () => t`One enemy faction`),
  option("2", () => t`Two enemy factions`),
  option("3", () => t`Three enemy factions`),
];
/** How long the form waits after the last change before it builds a land
 * preview. A choice, not a measurement: long enough that typing a seed builds
 * one map and not one per digit. */
const LAND_PREVIEW_DELAY_MS = 300;
/** Sentinel for "let the generator decide" (the classic full-frontier start for
 * procedural maps, capital-only for real stars). An empty string cannot be
 * used: Radix Select reads it as no selection and falls back to the
 * placeholder, leaving the row looking blank. */
const STARTING_DEFAULT = "auto";
/** The starting territory choices, counted in the style's own locations. */
function startingOptions(style: MapSkin, realStars: boolean) {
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

/** Where the wizard keeps the game it was last used with. */
const LAST_GAME_KEY = "conquest.generate.lastGame";

/**
 * The procedural wizard: pick a game (one entry per game, newest
 * installed version, narrowed by the profile's game filter — auto-selected
 * when only one qualifies), size, enemy count and seed, then save the
 * generated document so the run is stable across sessions and content changes.
 */
export function GenerateGalaxyForm({
  onCreated,
  initialGameName,
}: {
  onCreated: (id: string) => void;
  /**
   * Preselect this game (its unitsync name) from game detail's "Start a
   * conquest" action (issue #372). Falls back to the wizard's own default
   * pick when the name doesn't match any available game, e.g. it's since
   * been removed.
   */
  initialGameName?: string;
}) {
  const { t } = useLingui();
  const { target, loading: targetLoading } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const brandingEntries = useBrandingCatalog();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // One wizard entry per game, see `conquestGameChoices`. The entry's full
  // name is saved on the galaxy.
  // Every game is offered. Whether a game asks for its own maps only is read
  // for the selected game alone (issue #3674), since finding it out for every
  // game takes one archive read each.
  const gameChoices = useMemo(
    () => conquestGameChoices(scan.data?.games ?? []),
    [scan.data],
  );

  const [gameShort, setGameShort] = useState("");
  // The game this form was last used with, as a `gameChoiceKey`. A frame
  // setting like the host form's, kept apart from Warpath's own.
  const [lastGame, setLastGame] = useSetting(LAST_GAME_KEY, "");
  // Default to the preselected game (if it matches one on offer), else the
  // last game used (if it is still on offer), else the first game, so the
  // create button is never a silent dead-end. The user can still switch games
  // via the select.
  const selected =
    gameChoices.find((g) => gameChoiceKey(g) === gameShort) ??
    (initialGameName
      ? gameChoices.find((g) => g.name === initialGameName)
      : undefined) ??
    gameChoices.find((g) => gameChoiceKey(g) === lastGame) ??
    gameChoices[0];
  const chooseGame = (key: string) => {
    setGameShort(key);
    setLastGame(key);
  };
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

  // Whether this game asks for its own maps only, read for this game alone.
  // The map style field waits on it, so a game that hides the generated styles
  // is never offered them and then has them taken away.
  const { loading: factsLoading, facts } = useGameMapFacts(selected);
  const hidesStyles =
    !!selected &&
    !factsLoading &&
    hidesGeneratedStyles(
      selected,
      mapsForGame(selected, facts.maps),
      facts,
      profileOnlyOwnMaps(),
    );
  const { headers: gameHeaders } = useUnitsyncGameHeaders(
    target?.enginePath,
    target?.dataDir,
  );
  const [pickingGame, setPickingGame] = useState(false);

  // Naming pools / faction presets: the matched game's catalog defaults, with
  // a distribution's profile.json overriding on top.
  const brandingEntry = selected
    ? resolveBranding(brandingEntries, selected)
    : null;
  const names = useMemo(
    () => mergeConquestNames(getProfile().conquest, brandingEntry?.conquest),
    [brandingEntry],
  );

  // What the form remembers from the last map made, apart from the seed. What
  // the player changes in this session is in `picked`, because the stored
  // setting only reaches the form again the next time it opens.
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
  // A remembered choice the form does not offer now, such as a size or level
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
  const startPosition =
    choices.start === "centre" && startUnlocked ? "centre" : undefined;
  const [seed, setSeed] = useState(() =>
    String(Math.floor(Math.random() * 100000)),
  );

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
  // the map the user saw is exactly the map that gets saved. The create action
  // alone adds the globe, since the preview draws the flat land either way.
  const genOptions = useCallback(
    (id: string): GenerateOptions => ({
      seed: Number(seed) || 1,
      game: { shortname: effectiveShort, pinnedName: selected?.name },
      maps,
      nodeCount,
      factionCount: Number(factions),
      layout: layout as GenerateOptions["layout"],
      ...(land ? { planet: planet as GenerateOptions["planet"] } : {}),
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
    Boolean(selected) && maps.length > 0 && !factsLoading && !hidesStyles;
  // A galaxy or a theatre builds in a few milliseconds, so its preview is
  // built as the form renders.
  const pointPreview = useMemo(() => {
    if (land || !canPreview) return null;
    try {
      return generateMap(genOptions("preview"));
    } catch {
      return null;
    }
  }, [genOptions, land, canPreview]);
  // Land is slower to build, so it is built off the main thread once the form
  // has been still for a moment. The last preview stays up, dimmed, until the
  // new one replaces it.
  // Keyed on the options as text, so a preview is rebuilt when a value
  // changes and never because an equal object was made again.
  const [landPreview, setLandPreview] = useState<KeyedLandPreview | null>(null);
  const landKey = useMemo(
    () => (land && canPreview ? JSON.stringify(genOptions("preview")) : null),
    [genOptions, land, canPreview],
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
  // are being read, the form waits rather than telling the player to install one.
  const reason = scan.error;
  const onlyGameName = gameChoices[0]?.name;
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
    ) : maps.length === 0 && scan.data ? (
      <Trans>
        Install at least one map first (
        <Link className="underline underline-offset-4" to="/library/maps">
          Content → Maps
        </Link>
        ).
      </Trans>
    ) : null;

  // Said under the picker, which stays usable so another game can be chosen.
  const selectedName = selected?.name;
  const stylesBlock = hidesStyles
    ? t`${selectedName} plays Conquest only on the maps the game carries. Pick one from the Conquest list.`
    : null;
  // The opponents are fought with the game's skirmish AIs, so a map cannot be
  // made until the list is in, but the rest of the form can be filled in.
  const aiNote =
    !selected || stylesBlock
      ? null
      : aisFailed
        ? t`The skirmish AIs for this game could not be listed.`
        : !aisLoaded
          ? t`Loading this game's skirmish AIs.`
          : ais.length === 0
            ? t`This game has no skirmish AIs to fight against.`
            : null;

  // Creating a map is not a launch, so this does not stop the form. The
  // player is told here, because every battle of it would stop on it (issue
  // #3489).
  const dependency = selected
    ? missingLaunchDependency(selected.name, scan.data?.games ?? [])
    : null;
  const dependencyBlock = dependency?.gameName
    ? dependencyBlockReason(dependency.label, dependency.gameName)
    : null;

  const create = async () => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const id = `generated-${crypto.randomUUID()}`;
      const doc = await generateMapOffThread({
        ...genOptions(id),
        ...(land && world === "globe" ? { projection: world } : {}),
      });
      await conquestSave({ id, json: JSON.stringify(doc) });
      // A game reached from game detail is remembered too, not only one picked
      // in the select.
      setLastGame(gameChoiceKey(selected));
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
      onCreated(id);
    } catch (e) {
      setError(describeError(e));
      setBusy(false);
    }
  };

  // The game picker takes over the drawer rather than opening a second one on
  // top of it, as the host forms do (issue #2995). The form's state stays.
  if (pickingGame) {
    return (
      <div className="p-4">
        <GamePickerPanel
          games={gameChoices}
          headers={gameHeaders}
          selectedName={selected?.name ?? ""}
          onSelect={(name) => {
            const picked = gameChoices.find((g) => g.name === name);
            if (picked) chooseGame(gameChoiceKey(picked));
          }}
          onBack={() => setPickingGame(false)}
          backLabel={t`Back to the map form`}
          gamesLoading={scan.loading}
          scanError={scan.error}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 p-4">
      {blocked ? (
        <p className="text-sm text-muted-foreground">{blocked}</p>
      ) : (
        <>
          {gameChoices.length > 1 && (
            <div className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">
                <Trans>Game</Trans>
              </span>
              <GamePickerButton
                value={selected?.name ?? ""}
                games={gameChoices}
                headers={gameHeaders}
                placeholder={scan.loading ? t`Scanning…` : t`Select a game`}
                onClick={() => setPickingGame(true)}
              />
            </div>
          )}
          {gameChoices.length === 1 && (
            <p className="text-sm text-muted-foreground">
              <Trans>
                Game: <span className="text-foreground">{onlyGameName}</span>
              </Trans>
            </p>
          )}
          {/* Reuse the same branding catalog art shown on game detail (issue
              #372), so the conquest setup feels like part of the game's world. */}
          {brandingEntry && <BrandingLinks entry={brandingEntry} />}
          {brandingEntry?.screenshots?.length ? (
            <BrandingScreenshots shots={brandingEntry.screenshots} />
          ) : null}
          {stylesBlock ? (
            <p className="text-sm text-muted-foreground">{stylesBlock}</p>
          ) : (
            <>
              <MapShapeFields
                value={shape}
                onChange={chooseShape}
                ceiling={ceiling}
                styleStatus={
                  factsLoading ? (
                    // Which styles this game offers is not known yet, and one
                    // shown now could be taken away when it is (issues #3616
                    // and #3674).
                    <div
                      className="flex items-center gap-2 text-sm text-muted-foreground"
                      role="status"
                    >
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                      <Trans>Checking which maps this game carries…</Trans>
                    </div>
                  ) : undefined
                }
                realStarsHint={
                  <Trans>
                    Every real system within the radius, at its true position.
                    You start at Sol, in the middle.
                  </Trans>
                }
              />
              <div className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">
                  <Trans>Opposition</Trans>
                </span>
                <OptionSelect
                  value={factions}
                  onValueChange={(factions) => choose({ factions })}
                  options={FACTION_OPTIONS}
                />
              </div>
              <ThreatLevelSelect
                value={threat}
                ceiling={ceiling}
                onChange={(threat) => choose({ threat })}
              />
              {!realStars && (
                <StartPositionSelect
                  value={startPosition ?? "edge"}
                  unlocked={startUnlocked}
                  onChange={(start) => choose({ start })}
                />
              )}
              <div className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">
                  <Trans>Starting territory</Trans>
                </span>
                <OptionSelect
                  value={starting}
                  onValueChange={(starting) => choose({ starting })}
                  options={startingOptions(style, realStars)}
                />
              </div>
              <div className="flex items-center justify-between gap-3 text-sm">
                <label htmlFor="conquest-fog" className="flex flex-col gap-0.5">
                  <span className="font-medium">
                    <Trans>Fog of war</Trans>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {select(style, {
                      galaxy:
                        "Hide systems more than two jumps from your territory.",
                      theatre:
                        "Hide locations more than two moves from your territory.",
                      cities:
                        "Hide cities more than two moves from your territory.",
                      territories:
                        "Hide provinces more than two moves from your territory.",
                      other:
                        "Hide locations more than two moves from your territory.",
                    })}
                  </span>
                </label>
                <Switch
                  id="conquest-fog"
                  checked={fog}
                  onCheckedChange={(fog) => choose({ fog })}
                />
              </div>
              <div className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">
                  <Trans>Seed</Trans>
                </span>
                <div className="flex gap-2">
                  <Input
                    value={seed}
                    onChange={(e) => setSeed(e.target.value.replace(/\D/g, ""))}
                    inputMode="numeric"
                    aria-label={t`Map seed`}
                  />
                  <Button
                    variant="outline"
                    onClick={() =>
                      setSeed(String(Math.floor(Math.random() * 100000)))
                    }
                  >
                    <Dices className="size-4" aria-hidden />
                    <span className="sr-only">
                      <Trans>Reroll seed</Trans>
                    </span>
                  </Button>
                </div>
                <span className="text-xs text-muted-foreground">
                  {realStars
                    ? t`The stars never change. The seed sets the factions, where your enemies start, and which maps each system is fought on.`
                    : t`The same seed always builds the same map.`}
                </span>
              </div>
              {!realStars && (preview || (land && canPreview)) && (
                <div className="flex flex-col gap-1.5 text-sm">
                  <span className="font-medium">
                    <Trans>Preview</Trans>
                  </span>
                  {preview ? (
                    <div className={previewStale ? "opacity-50" : undefined}>
                      <GalaxyPreview2D
                        galaxy={preview}
                        picture={land ? landPreview?.picture : undefined}
                      />
                    </div>
                  ) : null}
                  {previewFailed ? (
                    <span className="text-xs text-muted-foreground">
                      <Trans>
                        These choices could not be built into a map. Try another
                        seed.
                      </Trans>
                    </span>
                  ) : (
                    land &&
                    (previewStale || !preview) && (
                      <span
                        className="flex items-center gap-1.5 text-xs text-muted-foreground"
                        role="status"
                      >
                        <Loader2
                          className="size-3.5 motion-safe:animate-spin"
                          aria-hidden
                        />
                        <Trans>Building the preview…</Trans>
                      </span>
                    )
                  )}
                  {preview &&
                    !previewStale &&
                    preview.nodes.length < nodeCount && (
                      <span className="text-xs text-muted-foreground">
                        {cappedMessage(style, preview.nodes.length)}
                      </span>
                    )}
                </div>
              )}
              {dependencyBlock && (
                <DependencyBlocked reason={dependencyBlock} />
              )}
              {aiNote && (
                <p className="text-sm text-muted-foreground">{aiNote}</p>
              )}
              {error && <ErrorBanner message={error} />}
              <Button
                onClick={create}
                disabled={busy || !selected || factsLoading || aiNote !== null}
              >
                {busy && (
                  <Loader2
                    className="mr-1.5 size-4 motion-safe:animate-spin"
                    aria-hidden
                  />
                )}
                {busy ? t`Generating…` : t`Create map`}
              </Button>
            </>
          )}
        </>
      )}
    </div>
  );
}
