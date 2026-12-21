import { plural, t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, buttonVariants, cn, useDrawer } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Astroid,
  ChevronRight,
  Dices,
  Download,
  FolderArchive,
  Loader2,
  Map as MapIcon,
  MapPlus,
  Orbit,
  PencilRuler,
  Share2,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { ConfirmPopover } from "@/components/ConfirmPopover";
import { ContinueBadge } from "@/components/ContinueBadge";
import { GameIcon } from "@/components/GameIcon";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { describeError } from "@/i18n/uiError";
import { mostRecentOpen } from "@/lib/recency";
import { useUnitsyncScan } from "../../content/config";
import {
  Diagnostics,
  EmptyState,
  ErrorBanner,
  ScanFailed,
  SkeletonList,
} from "../../content/pages/components/states";
import { useGamePresetParam } from "../../content/useGamePresetParam";
import { useImportParam } from "../../deeplink/useImportParam";
import { nextDrawerKey } from "../../general/drawerKey";
import { useRecordHubImport } from "../../hub/imports";
import { usePlayReadiness, usePreferredTarget } from "../../play/config";
import { offerableGames } from "../../play/gameOffer";
import { resolveGameByShortname } from "../../play/installedGames";
import { DownloadGameButton } from "../../play/pages/components/DownloadGameButton";
import { useGameCatalog } from "../../play/useGameCatalog";
import { isProfileHidden } from "../../profile/hidden";
import { conquestDelete } from "../bindings";
import { encodeConquestChallenge } from "../challenge";
import { refreshGalaxies, useConquestState, useGalaxies } from "../conquests";
import { ARCHIVE_MAPS_DIR } from "../handmade/archive";
import { readHandmadeRun } from "../handmade/conquest";
import {
  type HandmadeMapSummary,
  removeHandmadeMap,
} from "../handmade/library";
import {
  refreshHandmadeMaps,
  useHandmadeMaps,
} from "../handmade/useHandmadeMaps";
import { NewMapForm } from "../mapEditor/NewMapForm";
import type { ConquestState, GalaxyDoc } from "../model";
import { planetOf } from "../planets";
import { conquestTitle } from "../rules";
import { generatedPlanet } from "../territories";
import { ConquestImportChallengeForm } from "./components/ConquestImportChallengeForm";
import {
  GalaxyChallengeShare,
  HandmadeChallengeShare,
} from "./components/ConquestShare";
import {
  abandonDescription,
  heldPercent,
  locationCount,
  statusClass,
  statusLabelFor,
  territoryPercent,
} from "./components/conquestFacts";
import { GenerateGalaxyForm } from "./components/GenerateGalaxyForm";
import { ImportMapForm } from "./components/ImportMapForm";
import { MapErrorList } from "./components/MapErrorList";
import { MapExportFailureBanner, useMapExport } from "./components/MapExport";
import { PlanetSwatch } from "./components/PlanetSwatch";

/**
 * The Conquest hub: in-progress runs first, then maps ready to start
 * (bundled and generated), plus the "Generate a map" drawer, the
 * procedural fallback for games that ship no authored map. Faction/side
 * choice happens on the galaxy page itself, over a live preview of the map.
 */
export default function ConquestListPage() {
  const { galaxies, loading, error } = useGalaxies();
  const { file, error: stateError, saveFor } = useConquestState();
  const { t } = useLingui();
  const [abandonError, setAbandonError] = useState<string | null>(null);
  const abandon = async (galaxyId: string) => {
    setAbandonError(null);
    try {
      await saveFor(galaxyId, undefined);
    } catch (e) {
      const reason = describeError(e);
      setAbandonError(t`The conquest was not abandoned. ${reason}`);
    }
  };
  const drawer = useDrawer();
  const navigate = useNavigate();

  // unitsync is the source of truth for "is a game available", not a file count:
  // rapid installs (BAR et al.) live in packages/pool, not games/*.sd7. Shared
  // with the sidebar nav badge (issue #419) via `usePlayReadiness`, so the two
  // never disagree.
  const { target, state, scanErrors, scanFailure, refresh } =
    usePlayReadiness();
  // The games the galaxies on this machine are made for, with the download of
  // each one a download can be named for (issue #3368). Needs an engine: the
  // check cannot read what is installed without one.
  const gameCatalog = useGameCatalog();
  const gameOffers = useMemo(
    () =>
      target
        ? offerableGames(
            galaxies.map((g) => g.galaxy.game),
            gameCatalog,
          )
        : [],
    [target, galaxies, gameCatalog],
  );
  // "scanning" and "finding-engine" are deliberately absent: a scan or an engine
  // lookup that has not answered yet leaves the list up rather than flashing an
  // empty state that is about to be wrong.
  const needsGame =
    state === "no-engine" || state === "empty" || state === "unreadable";

  const runs = galaxies.filter((g) => file.conquests[g.galaxy.id]);
  const unstarted = galaxies.filter((g) => !file.conquests[g.galaxy.id]);

  // Hand-made maps (issue #3509). A map is listed beside the galaxies, and a
  // conquest on one is saved under the map's id like any other. A galaxy with
  // the same id is opened first, so a map it hides is said to be hidden.
  const handmade = useHandmadeMaps();
  const galaxyIds = new Set(galaxies.map((g) => g.galaxy.id));
  const maps = handmade.maps.filter((m) => !galaxyIds.has(m.id));
  const hiddenMaps = handmade.maps.filter((m) => galaxyIds.has(m.id));
  const mapRuns = maps.filter((m) => file.conquests[m.id]);
  const mapsUnstarted = maps.filter((m) => !file.conquests[m.id]);
  // A conquest whose map is gone is still a save, and is shown as one. Only
  // once the list has answered, or every conquest would look lost.
  // A failed search of the game archives says nothing about a map a game
  // carries, so no conquest is called lost then either.
  const lostRuns =
    loading || handmade.loading || handmade.error || handmade.archiveError
      ? []
      : Object.entries(file.conquests).flatMap(([id, state]) => {
          const run = readHandmadeRun(state);
          const gone =
            run && !galaxyIds.has(id) && !maps.some((m) => m.id === id);
          return gone
            ? [{ id, title: run.title, carriedBy: run.carriedBy, state }]
            : [];
        });
  const handmadeError = handmade.error;
  const archiveError = handmade.archiveError;
  const [mapError, setMapError] = useState<string | null>(null);
  const removeMap = async (map: HandmadeMapSummary) => {
    setMapError(null);
    try {
      await removeHandmadeMap(map.id);
      await refreshHandmadeMaps();
    } catch (e) {
      const title = map.title;
      const reason = describeError(e);
      setMapError(t`"${title}" was not removed. ${reason}`);
    }
  };
  const mapExport = useMapExport();
  const exportMap = (map: HandmadeMapSummary) =>
    map.source === "imported" ? () => mapExport.run(map) : undefined;
  const nothingListed =
    galaxies.length === 0 &&
    handmade.maps.length === 0 &&
    handmade.unreadable.length === 0 &&
    lostRuns.length === 0;

  // The single most recently updated run still in progress (issue #374's
  // "continue playing" affordance). Badged below, not a separate button,
  // since each run's card already links straight to it.
  const runIds = [...runs.map((g) => g.galaxy.id), ...mapRuns.map((m) => m.id)];
  const resumeGalaxyId = mostRecentOpen(
    runIds,
    (id) => file.conquests[id]?.status === "active",
    (id) => Date.parse(file.conquests[id]?.updatedAt ?? ""),
  );

  // A confirmed `coilbox://import` deep link (issue #388) lands here with the
  // challenge code in the query string, and with the hub item it came from
  // alongside it when the hub browse screen started it (issue #1368).
  const { code: importCode, hubItemId } = useImportParam();
  const recordHubImport = useRecordHubImport();

  const openGenerate = (initialGameName?: string) =>
    drawer.open({
      title: t`Generate a map`,
      width: "30rem",
      content: (
        <GenerateGalaxyForm
          initialGameName={initialGameName}
          onCreated={(id) => {
            drawer.close();
            navigate(`/conquest/${encodeURIComponent(id)}`);
          }}
        />
      ),
    });

  const openImportChallenge = (initialCode?: string) =>
    drawer.open({
      title: t`Import challenge`,
      width: "26rem",
      content: (
        // A fresh form every time, because the last one may still be mounted
        // and would keep the code it already ran (issue #1395).
        <ConquestImportChallengeForm
          key={nextDrawerKey()}
          initialCode={initialCode}
          onImported={(id) => {
            const route = `/conquest/${encodeURIComponent(id)}`;
            recordHubImport(hubItemId, [id], route);
            drawer.close();
            navigate(route);
          }}
        />
      ),
    });

  // Pick a zip, then run the import in a drawer that shows how it went.
  const importMap = async () => {
    const zipPath = await open({
      title: t`Import map`,
      multiple: false,
      filters: [{ name: t`Hand-made map`, extensions: ["zip"] }],
    });
    if (typeof zipPath !== "string") return;
    drawer.open({
      title: t`Import map`,
      width: "26rem",
      content: (
        <ImportMapForm
          key={nextDrawerKey()}
          zipPath={zipPath}
          onClose={() => drawer.close()}
          onOpenMap={(id) => {
            drawer.close();
            navigate(`/conquest/${encodeURIComponent(id)}`);
          }}
        />
      ),
    });
  };

  // A distribution can hide the map editor, and with it both ways in.
  const canEditMaps = !isProfileHidden("conquest.mapEditor");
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

  // Open the import drawer with the deep link's code prefilled, so the same
  // decode plus content-resolution flow runs as a manual paste.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once when the deep-link code arrives, not on every drawer identity change
  useEffect(() => {
    if (importCode) openImportChallenge(importCode);
  }, [importCode]);

  // Game detail's "Start a conquest" action (issue #372) lands here with the
  // game preselected in the query string. Open the generate wizard with it
  // prefilled, the same way an import code opens its own drawer above.
  const presetGame = useGamePresetParam();
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once when the preset arrives, not on every drawer identity change
  useEffect(() => {
    if (presetGame) openGenerate(presetGame);
  }, [presetGame]);

  return (
    <div className="flex flex-col gap-4 p-4">
      <PageHeader
        title={t`Conquest`}
        description={t`Wage a campaign across a map of territory you take one battle at a time. Win skirmishes to capture territory, defend against counterattacks, and take every enemy capital.`}
        actions={
          !needsGame && (
            <>
              {canEditMaps && (
                <Button variant="outline" onClick={openNewMap}>
                  <PencilRuler className="mr-1.5 size-4" aria-hidden />{" "}
                  <Trans>Custom map</Trans>
                </Button>
              )}
              <Button variant="outline" onClick={importMap}>
                <MapPlus className="mr-1.5 size-4" aria-hidden />{" "}
                <Trans>Import map</Trans>
              </Button>
              <Button variant="outline" onClick={() => openImportChallenge()}>
                <Download className="mr-1.5 size-4" aria-hidden />{" "}
                <Trans>Import challenge</Trans>
              </Button>
              <Button onClick={() => openGenerate()}>
                <Dices className="mr-1.5 size-4" aria-hidden />{" "}
                <Trans>Generate a map</Trans>
              </Button>
            </>
          )
        }
      />

      {error && <ErrorBanner message={error} />}
      {stateError && (
        <ErrorBanner
          message={t`Your conquest progress could not be read. Nothing has been changed. ${stateError}`}
        />
      )}
      {abandonError && <ErrorBanner message={abandonError} />}
      {handmade.error && (
        <ErrorBanner
          message={t`The hand-made maps could not be listed. ${handmadeError}`}
        />
      )}
      {handmade.archiveError && (
        <ErrorBanner
          message={t`The installed games could not be searched for maps they carry, so none is listed. ${archiveError}`}
        />
      )}
      {mapError && <ErrorBanner message={mapError} />}
      {mapExport.failure && (
        <MapExportFailureBanner failure={mapExport.failure} />
      )}

      {needsGame ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-10 text-center">
            <Orbit className="size-6 text-muted-foreground" aria-hidden />
            <div className="space-y-1">
              <p className="text-sm font-medium">
                {state === "unreadable"
                  ? t`This engine could not read your games`
                  : target
                    ? t`Conquest needs a game installed`
                    : t`Conquest needs an engine and a game`}
              </p>
              <p className="max-w-md text-sm text-muted-foreground">
                {state === "unreadable"
                  ? t`The scan finished but the engine reported problems and listed no games, so this is not a sign that you own none. Try another engine, or open Content > Games to see what it did find.`
                  : target
                    ? t`Conquest generates a map for any installed game with skirmish AIs. Download a game to get started, and it will appear here automatically.`
                    : t`Install an engine and at least one game, then return here to generate a map for it.`}
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {state !== "unreadable" &&
                gameOffers.map(({ game, download }) => (
                  <DownloadGameButton
                    key={`${game.shortname}|${game.pinnedName ?? ""}`}
                    game={game}
                    download={download}
                    onReady={refresh}
                  />
                ))}
              {(!target || state === "unreadable") && (
                <Link
                  to="/settings/engines"
                  className={cn(buttonVariants({ variant: "outline" }))}
                >
                  {state === "unreadable"
                    ? t`Pick another engine`
                    : t`Install an engine`}
                </Link>
              )}
              {state === "unreadable" ? (
                <Link
                  to="/library/games"
                  className={cn(buttonVariants({ variant: "outline" }))}
                >
                  <Trans>Open Content &gt; Games</Trans>
                </Link>
              ) : (
                <Button
                  variant="outline"
                  onClick={() => navigate("/library/games")}
                >
                  <Trans>Browse games to download</Trans>
                </Button>
              )}
            </div>
          </div>
          {state === "unreadable" && scanFailure && (
            <ScanFailed noun={t`games`} reason={scanFailure} />
          )}
          {state === "unreadable" && <Diagnostics errors={scanErrors} />}
        </div>
      ) : loading || handmade.savedLoading || state === "finding-engine" ? (
        <SkeletonList />
      ) : nothingListed && handmade.loading ? (
        <SearchingGames />
      ) : nothingListed ? (
        <EmptyState
          label={t`No conquest maps yet. Generate one for any installed game, or import a map or a challenge.`}
        />
      ) : (
        <>
          {runIds.length + lostRuns.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-medium text-muted-foreground">
                <Trans>In progress</Trans>
              </h2>
              <ul className="flex flex-col gap-2">
                {runs.map(({ galaxy, source }) => (
                  <li key={galaxy.id}>
                    <GalaxyCard
                      galaxy={galaxy}
                      bundled={source === "bundled"}
                      state={file.conquests[galaxy.id]}
                      resume={galaxy.id === resumeGalaxyId}
                      onAbandon={() => abandon(galaxy.id)}
                    />
                  </li>
                ))}
                {mapRuns.map((map) => (
                  <li key={map.id}>
                    <HandmadeMapCard
                      map={map}
                      state={file.conquests[map.id]}
                      resume={map.id === resumeGalaxyId}
                      onAbandon={() => abandon(map.id)}
                      onExport={exportMap(map)}
                      exporting={mapExport.busy}
                    />
                  </li>
                ))}
                {lostRuns.map(({ id, title, carriedBy, state }) => (
                  <li key={id}>
                    <LostMapCard
                      title={title}
                      carriedBy={carriedBy}
                      state={state}
                      onAbandon={() => abandon(id)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {unstarted.length + mapsUnstarted.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-medium text-muted-foreground">
                <Trans>Ready to start</Trans>
              </h2>
              <ul className="flex flex-col gap-2">
                {unstarted.map(({ galaxy, source }) => (
                  <li key={galaxy.id}>
                    <GalaxyCard
                      galaxy={galaxy}
                      bundled={source === "bundled"}
                      state={undefined}
                    />
                  </li>
                ))}
                {mapsUnstarted.map((map) => (
                  <li key={map.id}>
                    <HandmadeMapCard
                      map={map}
                      state={undefined}
                      onExport={exportMap(map)}
                      exporting={mapExport.busy}
                      onRemove={
                        map.source === "imported"
                          ? () => removeMap(map)
                          : undefined
                      }
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {handmade.unreadable.length + hiddenMaps.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-medium text-muted-foreground">
                <Trans>Maps that could not be listed</Trans>
              </h2>
              <ul className="flex flex-col gap-2">
                {handmade.unreadable.map((u) => (
                  <li key={`${u.source}/${u.carriedBy ?? ""}/${u.folder}`}>
                    <Card className="gap-2 rounded-lg border-border/50 p-3 shadow-none">
                      <span className="text-sm font-medium">
                        {unreadableMapTitle(u)}
                      </span>
                      <MapErrorList errors={u.errors} />
                    </Card>
                  </li>
                ))}
                {hiddenMaps.map((m) => {
                  const mapId = m.id;
                  return (
                    <li key={m.id}>
                      <Card className="gap-2 rounded-lg border-border/50 p-3 shadow-none">
                        <span className="text-sm font-medium">{m.title}</span>
                        <p className="text-sm text-muted-foreground">
                          <Trans>
                            This map has the id "{mapId}", which a map in the
                            list above already uses, so the map is not listed.
                            Change the id in its map.json and import it again.
                          </Trans>
                        </p>
                      </Card>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {handmade.loading && <SearchingGames />}
        </>
      )}
    </div>
  );
}

/** How an unreadable map folder is named above the reasons it was refused. */
function unreadableMapTitle(u: {
  source: string;
  folder: string;
  carriedBy?: string;
}): string {
  const folder = u.folder;
  if (u.source === "game") {
    const mapsDir = ARCHIVE_MAPS_DIR;
    const game = u.carriedBy ?? "";
    return t`"${mapsDir}/${folder}" in ${game}`;
  }
  return u.source === "bundled"
    ? t`Bundled map folder "${folder}"`
    : t`Map folder "${folder}"`;
}

/**
 * Said while the installed games are searched for maps they carry, which takes
 * one unitsync run a game. The rest of the list is already up (issue #3616).
 */
function SearchingGames() {
  return (
    <p
      role="status"
      className="flex items-center gap-2 text-sm text-muted-foreground"
    >
      <Loader2 className="size-4 animate-spin" aria-hidden />
      <Trans>Searching your installed games for maps they carry.</Trans>
    </p>
  );
}

/**
 * A hand-made map in the list: its picture, title and description, and the
 * conquest on it when there is one. The list is drawn from each map's
 * manifest alone. The map itself is read when it is opened.
 */
function HandmadeMapCard({
  map,
  state,
  resume,
  onAbandon,
  onExport,
  exporting,
  onRemove,
}: {
  map: HandmadeMapSummary;
  state: ConquestState | undefined;
  resume?: boolean;
  /** Present for a conquest in progress: clears it, keeping the map. */
  onAbandon?: () => void | Promise<void>;
  /** Present for an imported map. */
  onExport?: () => void;
  /** An export is running, so another cannot start. */
  exporting?: boolean;
  /** Present for an imported map with no conquest on it. */
  onRemove?: () => void | Promise<void>;
}) {
  const { t } = useLingui();
  const drawer = useDrawer();
  const openShareChallenge = (conquest: ConquestState) =>
    drawer.open({
      title: t`Share challenge`,
      width: "26rem",
      content: <HandmadeChallengeShare map={map} state={conquest} />,
    });
  const percent = state ? heldPercent(state) : 0;
  const statusLabel = statusLabelFor(state, percent);
  const mapTitle = map.title;
  const carriedBy = map.carriedBy;
  const shortname = map.game.shortname;
  return (
    <Card className="flex-row items-center gap-3 rounded-lg border-border/50 p-3 shadow-none transition-colors hover:border-border hover:bg-accent/50">
      <Link
        to={`/conquest/${encodeURIComponent(map.id)}`}
        className="flex min-w-0 flex-1 items-center gap-3"
      >
        <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
          {map.pictureUrl ? (
            <img
              src={map.pictureUrl}
              alt=""
              className="size-full object-cover"
            />
          ) : (
            <MapIcon className="size-5 text-muted-foreground" aria-hidden />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{map.title}</span>
            {map.source === "bundled" && (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                <Trans>Bundled</Trans>
              </span>
            )}
            {map.source === "game" && (
              <span
                className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
                title={t`The game ${carriedBy} carries this map`}
              >
                <Trans>From the game</Trans>
              </span>
            )}
            {resume && <ContinueBadge />}
          </div>
          <p className="line-clamp-1 text-xs text-muted-foreground">
            {t`${shortname} · Hand-made map`}
            {map.description ? ` · ${map.description}` : ""}
          </p>
          <span className={`text-xs ${statusClass(state)}`}>{statusLabel}</span>
        </div>
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
      </Link>
      {map.source === "imported" && !isProfileHidden("conquest.mapEditor") && (
        <Link
          to={`/map-editor/${encodeURIComponent(map.id)}`}
          aria-label={t`Edit ${mapTitle}`}
          title={t`Edit this map`}
          className={cn(buttonVariants({ variant: "ghost", size: "icon" }))}
        >
          <PencilRuler className="size-4 text-muted-foreground" aria-hidden />
        </Link>
      )}
      {onExport && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t`Export ${mapTitle}`}
          title={t`Export as a zip`}
          disabled={exporting}
          onClick={onExport}
        >
          <FolderArchive className="size-4 text-muted-foreground" aria-hidden />
        </Button>
      )}
      {state && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t`Share ${mapTitle} as a challenge code`}
          title={t`Share challenge`}
          onClick={() => openShareChallenge(state)}
        >
          <Share2 className="size-4 text-muted-foreground" aria-hidden />
        </Button>
      )}
      {state && onAbandon ? (
        <ConfirmPopover
          triggerProps={{
            variant: "ghost",
            size: "icon",
            "aria-label": t`Abandon ${mapTitle}`,
            title: t`Abandon this campaign`,
          }}
          heading={t`Abandon the conquest on ${mapTitle}?`}
          description={abandonDescription(state, percent)}
          confirmLabel={t`Abandon conquest`}
          busyLabel={t`Abandoning…`}
          onConfirm={onAbandon}
        >
          <Trash2 className="size-4 text-muted-foreground" aria-hidden />
        </ConfirmPopover>
      ) : (
        onRemove && (
          <ConfirmPopover
            triggerProps={{
              variant: "ghost",
              size: "icon",
              "aria-label": t`Remove ${mapTitle}`,
              title: t`Remove this map`,
            }}
            heading={t`Remove ${mapTitle}?`}
            description={t`This deletes the imported map from your computer. To play it again you would have to import it again. It cannot be undone.`}
            confirmLabel={t`Remove map`}
            busyLabel={t`Removing…`}
            onConfirm={onRemove}
          >
            <Trash2 className="size-4 text-muted-foreground" aria-hidden />
          </ConfirmPopover>
        )
      )}
    </Card>
  );
}

/** A saved conquest whose hand-made map is no longer installed. */
function LostMapCard({
  title,
  carriedBy,
  state,
  onAbandon,
}: {
  title: string;
  /** The game that carried the map when the conquest started. */
  carriedBy?: string;
  state: ConquestState;
  onAbandon: () => void | Promise<void>;
}) {
  const { t } = useLingui();
  const turn = state.turn;
  const game = carriedBy;
  return (
    <Card className="flex-row items-center gap-3 rounded-lg border-border/50 p-3 shadow-none">
      <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted">
        <MapIcon className="size-5 text-muted-foreground" aria-hidden />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-sm font-medium">{title}</span>
        <p className="text-xs text-muted-foreground">
          {carriedBy
            ? t`The game ${game} no longer carries the map this conquest is played on. A game update may have removed it. Your progress is saved (turn ${turn}), and it carries on if a game carries the map again.`
            : t`The map this conquest is played on is no longer installed. Your progress is saved (turn ${turn}). Import the map again to carry on.`}
        </p>
      </div>
      <ConfirmPopover
        triggerProps={{
          variant: "ghost",
          size: "icon",
          "aria-label": t`Abandon ${title}`,
          title: t`Abandon this campaign`,
        }}
        heading={t`Abandon the conquest on ${title}?`}
        description={t`This deletes the conquest for good, including its progress (turn ${turn}). It cannot be undone, and it cannot carry on if the map comes back.`}
        confirmLabel={t`Abandon conquest`}
        busyLabel={t`Abandoning…`}
        onConfirm={onAbandon}
      >
        <Trash2 className="size-4 text-muted-foreground" aria-hidden />
      </ConfirmPopover>
    </Card>
  );
}

function GalaxyCard({
  galaxy,
  bundled,
  state,
  resume,
  onAbandon,
}: {
  galaxy: GalaxyDoc;
  bundled: boolean;
  state: ConquestState | undefined;
  /** The single most-recently-updated active run (issue #374): badged, not a
   * separate control, since this card's own link already resumes it. */
  resume?: boolean;
  /** Present for in-progress cards: clears the run state, keeping the galaxy. */
  onAbandon?: () => void | Promise<void>;
}) {
  const { t } = useLingui();
  const { refresh } = useGalaxies();
  const drawer = useDrawer();
  const galaxyTitle = conquestTitle(galaxy, state);
  // Only a procedurally generated galaxy carries the seed a challenge code
  // needs (issue #376), so nothing to share for an authored/bundled one.
  const challengeCode = encodeConquestChallenge(galaxy);
  const openShareChallenge = () =>
    drawer.open({
      title: t`Share challenge`,
      width: "26rem",
      content: <GalaxyChallengeShare galaxy={galaxy} title={galaxyTitle} />,
    });
  // The installed game this map is for, so the card shows that game's icon.
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const installedGame = resolveGameByShortname(
    galaxy.game,
    scan.data?.games ?? [],
  );
  const percent = state ? territoryPercent(galaxy, state) : 0;
  const statusLabel = statusLabelFor(state, percent);
  // Set for a generated Cities or Territories map, which is the only kind
  // built on a planet.
  const planet = generatedPlanet(galaxy);
  const factionCount = galaxy.factions.length;
  const galaxyCounts = [
    galaxy.game.shortname,
    locationCount(galaxy.theme?.skin ?? "galaxy", galaxy.nodes.length),
    plural(factionCount, { one: "# faction", other: "# factions" }),
    ...(planet ? [planetOf(planet).label] : []),
  ].join(" · ");

  return (
    <Card className="flex-row items-center gap-3 rounded-lg border-border/50 p-3 shadow-none transition-colors hover:border-border hover:bg-accent/50">
      <Link
        to={`/conquest/${encodeURIComponent(galaxy.id)}`}
        className="flex min-w-0 flex-1 items-center gap-3"
      >
        <GameIcon
          name={
            galaxy.game.pinnedName ??
            installedGame?.name ??
            galaxy.game.shortname
          }
          size={40}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{galaxyTitle}</span>
            {bundled && (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                <Trans>Bundled</Trans>
              </span>
            )}
            {galaxy.importedChallenge && (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                <Trans>Imported challenge</Trans>
              </span>
            )}
            {resume && <ContinueBadge />}
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="truncate">{galaxyCounts}</span>
            {planet ? (
              <PlanetSwatch planet={planet} />
            ) : (
              <Astroid
                className="size-4 shrink-0"
                fill="currentColor"
                aria-hidden
              />
            )}
          </p>
          <span
            className={`text-xs ${
              state?.status === "won"
                ? "text-emerald-400"
                : state?.status === "lost"
                  ? "text-red-400"
                  : "text-muted-foreground"
            }`}
          >
            {statusLabel}
          </span>
        </div>
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
      </Link>
      {challengeCode && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t`Share ${galaxyTitle} as a challenge code`}
          title={t`Share challenge`}
          onClick={openShareChallenge}
        >
          <Share2 className="size-4 text-muted-foreground" aria-hidden />
        </Button>
      )}
      {state && onAbandon ? (
        <ConfirmPopover
          triggerProps={{
            variant: "ghost",
            size: "icon",
            "aria-label": t`Abandon ${galaxyTitle}`,
            title: t`Abandon this campaign`,
          }}
          heading={t`Abandon the conquest on ${galaxyTitle}?`}
          description={abandonDescription(state, percent)}
          confirmLabel={t`Abandon conquest`}
          busyLabel={t`Abandoning…`}
          onConfirm={onAbandon}
        >
          <Trash2 className="size-4 text-muted-foreground" aria-hidden />
        </ConfirmPopover>
      ) : (
        !bundled &&
        !state && (
          <ConfirmPopover
            triggerProps={{
              variant: "ghost",
              size: "icon",
              "aria-label": t`Delete ${galaxyTitle}`,
            }}
            heading={t`Delete ${galaxyTitle}?`}
            description={t`This deletes the map from your computer. It cannot be undone.`}
            confirmLabel={t`Delete map`}
            busyLabel={t`Deleting…`}
            onConfirm={async () => {
              await conquestDelete({ id: galaxy.id });
              await refreshGalaxies();
              refresh();
            }}
          >
            <Trash2 className="size-4 text-muted-foreground" aria-hidden />
          </ConfirmPopover>
        )
      )}
    </Card>
  );
}
