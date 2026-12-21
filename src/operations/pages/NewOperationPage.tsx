import { Trans, useLingui } from "@lingui/react/macro";
import { Button, useDrawer } from "@picoframe/frame";
import {
  Compass,
  Dices,
  Loader2,
  Map as MapIcon,
  PencilRuler,
  Rocket,
  Swords,
} from "lucide-react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { describeError } from "@/i18n/uiError";
import { StageBackdrop } from "../../campaign/pages/components/StageBackdrop";
import { useConquestState } from "../../conquest/conquests";
import type { GalaxyCapture } from "../../conquest/galaxy3d/GalaxyView";
import {
  hidesGeneratedStyles,
  mapsForGame,
  profileOnlyOwnMaps,
} from "../../conquest/handmade/ownMapsOnly";
import {
  useGameMapFacts,
  useHandmadeMaps,
} from "../../conquest/handmade/useHandmadeMaps";
import { NewMapForm } from "../../conquest/mapEditor/NewMapForm";
import { ConquestSetupFields } from "../../conquest/setup/ConquestSetupFields";
import { useConquestSetup } from "../../conquest/setup/useConquestSetup";
import { useUnitsyncGameHeaders, useUnitsyncScan } from "../../content/config";
import { ErrorBanner } from "../../content/pages/components/states";
import { nextDrawerKey } from "../../general/drawerKey";
import { usePreferredTarget } from "../../play/config";
import { resolveGameByShortname } from "../../play/installedGames";
import { GamePickerField } from "../../play/pages/components/GamePickerButton";
import { isProfileHidden } from "../../profile/hidden";
import { useWarpathSetup } from "../../runlite/setup/useWarpathSetup";
import { WarpathSetupFields } from "../../runlite/setup/WarpathSetupFields";
import type { SetupEnv } from "../setupEnv";
import { useGameArt } from "../useOperationArt";
import { startOperationPicture } from "../useOperationPictureCapture";
import { type SetupMode, useSetupGames } from "../useSetupGames";
import { ChoiceTiles, type Tile } from "./components/newOperation/ChoiceTiles";
import { ConquestPreview } from "./components/newOperation/ConquestPreview";
import { MapPicker } from "./components/newOperation/MapPicker";
import { WarpathPreview } from "./components/newOperation/WarpathPreview";

type Source = "generate" | "play" | "draw";

const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

/**
 * How long Begin waits for the preview's picture to be saved before it opens
 * the map. A choice, not a measurement: long enough for a normal save, short
 * enough that a slow one never holds the player on the page. The map page
 * takes a picture itself when it opens without one.
 */
const PICTURE_WAIT_MS = 2000;

/** Wait for `saving`, but never for longer than `ms`. It never rejects. */
async function waitUpTo(
  saving: Promise<void> | undefined,
  ms: number,
): Promise<void> {
  if (!saving) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    saving.catch(() => {}),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}

/**
 * New operation (issue #6369): every option of a conquest or a warpath on the
 * left and a 3D preview of the map they make filling the rest. Begin makes the
 * map, starts the conquest or run and opens it, in one step. The Generate a map
 * and New warpath drawers it replaces had a small flat drawing, and a conquest
 * asked for its faction and side again on the map.
 *
 * The address can carry `game` (a game's name), `mode` (`conquest` or
 * `warpath`) and `map` (a hand-made map's id).
 */
export default function NewOperationPage() {
  const { t } = useLingui();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const drawer = useDrawer();
  const { saveFor } = useConquestState();

  const hidden = {
    conquest: isProfileHidden("conquest.list"),
    warpath: isProfileHidden("runlite.list"),
  };
  const modes: SetupMode[] = [
    ...(hidden.conquest ? [] : (["conquest"] as const)),
    ...(hidden.warpath ? [] : (["warpath"] as const)),
  ];
  const canEditMaps = !isProfileHidden("conquest.mapEditor");

  // The mode the player pressed wins, then the address, then the only one left.
  const [modeChoice, setModeChoice] = useState<SetupMode | null>(null);
  const modeParam = params.get("mode");
  const mode: SetupMode | null =
    modeChoice ??
    modes.find((m) => m === modeParam) ??
    (modes.length === 1 ? modes[0] : null);

  const { target, loading: targetLoading } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const env: SetupEnv = { target, targetLoading, scan };
  // A map in the address names its game, so Start warpath on a map needs no
  // `game` beside it.
  const mapParam = params.get("map");
  const { maps: everyMap } = useHandmadeMaps();
  const mapOfAddress = mapParam
    ? everyMap.find((m) => m.id === mapParam)
    : undefined;
  const gameOfMap = mapOfAddress
    ? resolveGameByShortname(mapOfAddress.game, scan.data?.games ?? [])?.name
    : undefined;
  const sg = useSetupGames(
    env,
    mode ?? modes[0] ?? "conquest",
    params.get("game") ?? gameOfMap,
  );
  const game = sg.selected;
  const { headers: gameHeaders } = useUnitsyncGameHeaders(
    target?.enginePath,
    target?.dataDir,
  );
  // The address names the game, so a reload or a shared link opens on it.
  const chooseGame = (name: string) => {
    sg.choose(name);
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("game", name);
        return next;
      },
      { replace: true },
    );
  };
  const onlyGameName = sg.games.length === 1 ? sg.games[0].name : undefined;

  const facts = useGameMapFacts(game);
  const handmadeError = facts.error;
  const gameMaps = game ? mapsForGame(game, facts.facts.maps) : [];
  const playMaps =
    mode === "warpath" ? gameMaps.filter((m) => m.warpath) : gameMaps;
  const hidesStyles =
    !!game &&
    !facts.loading &&
    hidesGeneratedStyles(game, playMaps, facts.facts, profileOnlyOwnMaps());

  // The ids the map and the run are saved under are made once, so a preview
  // coloured from one is the map that opens (a galaxy map's colours come from
  // its id).
  const [conquestId] = useState(() => `generated-${crypto.randomUUID()}`);
  const [runId] = useState(() => `run-${crypto.randomUUID()}`);

  // Map. With one source left there is nothing to ask.
  const sources: Source[] = [
    ...(mode && game && !facts.loading && !hidesStyles
      ? (["generate"] as const)
      : []),
    ...(mode && game && !facts.loading && playMaps.length > 0
      ? (["play"] as const)
      : []),
    ...(canEditMaps ? (["draw"] as const) : []),
  ];
  const [sourceChoice, setSourceChoice] = useState<Source | null>(null);
  const [mapId, setMapId] = useState<string | null>(mapParam);
  const chosenMap = playMaps.find((m) => m.id === mapId);
  const source: Source | null =
    sourceChoice && sourceChoice !== "draw" && sources.includes(sourceChoice)
      ? sourceChoice
      : chosenMap && sources.includes("play")
        ? "play"
        : sources.length === 1 && sources[0] !== "draw"
          ? sources[0]
          : null;

  const generating = source === "generate";
  const conquest = useConquestSetup({
    env,
    game,
    games: sg.games,
    previewId: conquestId,
    facts,
    hidesStyles,
    active: mode === "conquest" && generating,
  });
  const warpath = useWarpathSetup({
    env,
    game: game ?? null,
    facts,
    handmadeMap: source === "play" ? chosenMap : undefined,
    active:
      mode === "warpath" && (generating || (source === "play" && !!chosenMap)),
  });

  const [capture, setCapture] = useState<GalaxyCapture | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openNewMap = () =>
    drawer.open({
      title: t`Custom map`,
      width: "26rem",
      content: (
        <NewMapForm
          key={nextDrawerKey()}
          onCreated={(id) => {
            drawer.close();
            navigate(`/map-editor/${encodeURIComponent(id)}`);
          }}
        />
      ),
    });

  const beginConquest = async () => {
    if (!game) return;
    setBusy(true);
    setError(null);
    // Drawn now, while the preview is still on the page. Begin is off while the
    // preview is stale, so this is a picture of the map being made.
    const keep = capture ? startOperationPicture(capture) : null;
    let doc: Awaited<ReturnType<typeof conquest.createMap>>;
    try {
      doc = await conquest.createMap(conquestId);
    } catch (e) {
      setError(describeError(e));
      setBusy(false);
      return;
    }
    sg.remember(game);
    try {
      await saveFor(doc.id, await conquest.startingState(doc, randomSeed()));
    } catch (e) {
      // The map is saved and shows on Operations as not started, and the map
      // page still asks to start it.
      const reason = describeError(e);
      setError(
        t`The map was saved, but the conquest was not started. ${reason}`,
      );
      void keep?.(`conquest:${doc.id}`);
      setBusy(false);
      return;
    }
    // Saved before the map page opens, so its own first-open read finds this
    // picture and does not race the save.
    await waitUpTo(keep?.(`conquest:${doc.id}`), PICTURE_WAIT_MS);
    navigate(`/operations/conquest/${encodeURIComponent(doc.id)}`);
  };

  const beginWarpath = async () => {
    if (!game) return;
    setBusy(true);
    setError(null);
    // The run is made from the options, but the picture is the preview's, so a
    // preview that is behind the options is not kept.
    const keep =
      capture && !warpath.previewStale ? startOperationPicture(capture) : null;
    const started = await warpath.startRun(runId);
    if (!started) {
      setBusy(false);
      return;
    }
    sg.remember(game);
    await waitUpTo(keep?.(`warpath:${runId}`), PICTURE_WAIT_MS);
    navigate(`/operations/warpath/${encodeURIComponent(runId)}`);
  };

  const modeTiles: Tile<SetupMode>[] = modes.map((m) =>
    m === "conquest"
      ? {
          key: m,
          icon: Compass,
          title: t`Conquest`,
          line: t`Hold the map. Take every capital.`,
        }
      : {
          key: m,
          icon: Rocket,
          title: t`Warpath`,
          line: t`Cross it once. No way back.`,
        },
  );
  const sourceTiles: Tile<Source>[] = sources.map((s) =>
    s === "generate"
      ? { key: s, icon: Dices, title: t`Generate a world` }
      : s === "play"
        ? { key: s, icon: MapIcon, title: t`Play a map` }
        : { key: s, icon: PencilRuler, title: t`Draw a map` },
  );

  const begin = mode === "conquest" ? beginConquest : beginWarpath;
  // The faction and the picture both come from the preview, so Begin waits for
  // one that matches the options, and is off when they cannot be built.
  const conquestReady =
    generating &&
    conquest.ready &&
    !conquest.previewStale &&
    !conquest.previewFailed;
  const warpathReady = warpath.canGenerate && !warpath.gameLoading;
  const canBegin =
    !busy &&
    (mode === "conquest"
      ? generating
        ? conquestReady
        : source === "play" && !!chosenMap?.conquest
      : (generating || (source === "play" && !!chosenMap)) && warpathReady);

  const pressBegin = () => {
    if (mode === "conquest" && source === "play" && chosenMap) {
      navigate(`/operations/conquest/${encodeURIComponent(chosenMap.id)}`);
      return;
    }
    void begin();
  };

  // Nothing can be set up with no engine, no game or no map, and the reason
  // is the whole page.
  const blocked =
    conquest.blocked ?? (mode === "conquest" ? conquest.needsMaps : null);
  const showOptions =
    (mode === "conquest" && generating) ||
    (mode === "warpath" && (generating || (source === "play" && !!chosenMap)));

  return (
    <div className="relative isolate flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <h1 className="sr-only">
        <Trans>New operation</Trans>
      </h1>
      {/* The game's picture fills the page until a preview covers its half. */}
      <GameBackdrop game={game?.name} />
      <div className="relative z-10 flex min-h-0 flex-1">
        <div className="flex w-[28rem] max-w-[45%] shrink-0 flex-col gap-5 overflow-y-auto px-6 pb-6 pt-4">
          {blocked && (
            <p className="text-sm text-muted-foreground">{blocked}</p>
          )}
          {!blocked && game && sg.games.length > 1 && (
            <div className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">
                <Trans>Game</Trans>
              </span>
              <GamePickerField
                value={game.name}
                onValueChange={chooseGame}
                games={sg.games}
                headers={gameHeaders}
                placeholder={t`Select a game`}
                gamesLoading={scan.loading}
                scanError={scan.error}
              />
            </div>
          )}
          {!blocked && onlyGameName && (
            <p className="text-sm text-muted-foreground">
              <Trans>
                Game: <span className="text-foreground">{onlyGameName}</span>
              </Trans>
            </p>
          )}
          {!blocked && modes.length > 1 && (
            <ChoiceTiles
              legend={t`Mode`}
              tiles={modeTiles}
              value={mode}
              onChoose={setModeChoice}
            />
          )}
          {!blocked && facts.error && (
            <ErrorBanner
              message={t`The hand-made maps could not be listed, so none is offered here. ${handmadeError}`}
            />
          )}
          {!blocked && mode && game && facts.loading && (
            <div
              className="flex items-center gap-2 text-sm text-muted-foreground"
              role="status"
            >
              <Loader2 className="size-4 animate-spin" aria-hidden />
              <Trans>Checking which maps this game carries…</Trans>
            </div>
          )}
          {!blocked && mode && sources.length > 1 && (
            <ChoiceTiles
              legend={t`Map`}
              tiles={sourceTiles}
              value={source}
              onChoose={(s) => {
                if (s === "draw") openNewMap();
                else setSourceChoice(s);
              }}
            />
          )}
          {!blocked &&
            mode &&
            sources.length === 1 &&
            sources[0] === "draw" && (
              <ChoiceTiles
                legend={t`Map`}
                tiles={sourceTiles}
                value={null}
                onChoose={openNewMap}
              />
            )}
          {!blocked && source === "play" && (
            <MapPicker
              legend={t`Maps`}
              maps={playMaps}
              value={chosenMap?.id ?? null}
              onChoose={setMapId}
              playable={(m) => mode !== "conquest" || m.conquest}
            />
          )}
          {!blocked && mode === "conquest" && generating && (
            <ConquestSetupFields setup={conquest} busy={busy} />
          )}
          {!blocked && mode === "warpath" && showOptions && (
            <WarpathSetupFields setup={warpath} busy={busy} />
          )}
          {error && <ErrorBanner message={error} />}
          {warpath.startError && mode === "warpath" && (
            <ErrorBanner message={warpath.startError} />
          )}
          {!blocked &&
            (showOptions ||
              (mode === "conquest" && source === "play" && chosenMap)) && (
              <div className="sticky -bottom-6 -mx-6 -mb-6 mt-auto flex flex-col gap-2 bg-background px-6 py-3">
                <Button
                  onClick={pressBegin}
                  disabled={!canBegin}
                  className="w-full"
                >
                  {busy ? (
                    <Loader2
                      className="mr-1.5 size-4 motion-safe:animate-spin"
                      aria-hidden
                    />
                  ) : (
                    <Swords className="mr-1.5 size-4" aria-hidden />
                  )}
                  {busy
                    ? t`Starting…`
                    : mode === "warpath" && warpath.gameLoading
                      ? t`Loading game data…`
                      : mode === "conquest" &&
                          generating &&
                          conquest.canPreview &&
                          conquest.previewStale
                        ? t`Building the map…`
                        : mode === "conquest"
                          ? source === "play"
                            ? t`Open map`
                            : t`Begin conquest`
                          : t`Begin warpath`}
                </Button>
              </div>
            )}
        </div>
        <div className="relative min-w-0 flex-1">
          {!blocked && mode === "conquest" && generating && (
            <ConquestPreview setup={conquest} captureRef={setCapture} />
          )}
          {!blocked && mode === "warpath" && showOptions && (
            <WarpathPreview setup={warpath} captureRef={setCapture} />
          )}
          {mode === "conquest" &&
            source === "play" &&
            chosenMap?.pictureUrl && (
              <img
                src={chosenMap.pictureUrl}
                alt={chosenMap.title}
                className="absolute inset-0 size-full object-contain"
              />
            )}
        </div>
      </div>
    </div>
  );
}

/** The picture behind the page, the chosen game's own. */
function GameBackdrop({ game }: { game: string | undefined }) {
  const art = useGameArt(game ?? "");
  return (
    <StageBackdrop
      picture={{ key: game ?? "none", art, onError: art?.onError }}
    />
  );
}
