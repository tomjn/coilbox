import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, buttonVariants, cn, useDrawer } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { Orbit, Plus } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { GameSwitcher } from "@/components/GameSwitcher";
import { notify } from "@/notify/notify";
import { BUTTON_CLASS } from "../../campaign/pages/components/CampaignStage";
import { StageBackdrop } from "../../campaign/pages/components/StageBackdrop";
import { challengeMode } from "../../challenge/challengeMode";
import { NewMapForm } from "../../conquest/mapEditor/NewMapForm";
import { ConquestImportChallengeForm } from "../../conquest/pages/components/ConquestImportChallengeForm";
import { GenerateGalaxyForm } from "../../conquest/pages/components/GenerateGalaxyForm";
import { ImportMapForm } from "../../conquest/pages/components/ImportMapForm";
import {
  MapExportFailureBanner,
  useMapExport,
} from "../../conquest/pages/components/MapExport";
import {
  Diagnostics,
  ErrorBanner,
  ScanFailed,
  SkeletonList,
} from "../../content/pages/components/states";
import { useGamePresetParam } from "../../content/useGamePresetParam";
import { useImportParam } from "../../deeplink/useImportParam";
import { nextDrawerKey } from "../../general/drawerKey";
import { useRecordHubImport } from "../../hub/imports";
import { usePlayReadiness } from "../../play/config";
import { offerableGames } from "../../play/gameOffer";
import { DownloadGameButton } from "../../play/pages/components/DownloadGameButton";
import { useGameCatalog } from "../../play/useGameCatalog";
import { isProfileHidden } from "../../profile/hidden";
import { ImportChallengeForm as WarpathImportChallengeForm } from "../../runlite/pages/components/ImportChallengeForm";
import { RunSetupForm } from "../../runlite/pages/components/RunSetupForm";
import { useAwardFinishedRuns } from "../../runlite/useAwardFinishedRuns";
import type { ModeFilter } from "../filter";
import { type Operation, type OperationGroup, phaseOf } from "../operations";
import {
  openingOperation,
  readMode,
  readOpKey,
  writeMode,
  writeOpKey,
} from "../selection";
import { useOperationArt } from "../useOperationArt";
import {
  offeredModes,
  useOperationSources,
  useShownOperations,
} from "../useOperations";
import { ImportMenu } from "./components/ImportMenu";
import {
  MapsNotListedNotice,
  SearchingGames,
} from "./components/MapsNotListed";
import {
  NewOperationCard,
  type NewOperationChoices,
  NewOperationMenu,
} from "./components/NewOperationMenu";
import { OperationShelf } from "./components/OperationShelf";
import { EmptyStage, OperationStage } from "./components/OperationStage";

/**
 * The Operations page (issue #6364): the selected operation fills it, with what
 * the player can do next, and the other operations for its game are a shelf of
 * picture cards along the foot. It replaces the Conquest and Warpath lists.
 *
 * `op` in the address is the selected card and `mode` the filter, so Back from a
 * map returns to the same card. A challenge link, a game page's Start buttons
 * and the old `/conquest` and `/warpath` addresses all land here.
 */
export default function OperationsPage() {
  const { t } = useLingui();
  const data = useOperationSources();
  const { hidden } = data;
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const drawer = useDrawer();
  const recordHubImport = useRecordHubImport();

  const offered = offeredModes(hidden);
  const mode = readMode(params, offered);
  const { groups, latest } = useShownOperations(data.all, mode);

  // A run that ended while its page was closed is counted when the list shows it.
  useAwardFinishedRuns(data.runs.runs, data.runs.loading);

  const {
    target,
    state,
    scanErrors,
    scanFailure,
    refresh: refreshGames,
  } = usePlayReadiness();
  // "scanning" and "finding-engine" are deliberately absent: a scan that has
  // not answered yet leaves the page up rather than flashing an empty state.
  const needsGame =
    state === "no-engine" || state === "empty" || state === "unreadable";
  const gameCatalog = useGameCatalog();
  const gameOffers = useMemo(
    () =>
      target
        ? offerableGames(
            data.galaxies.galaxies.map((g) => g.galaxy.game),
            gameCatalog,
          )
        : [],
    [target, data.galaxies.galaxies, gameCatalog],
  );

  const [actionError, setActionError] = useState<string | null>(null);
  const mapExport = useMapExport();
  const canEditMaps = !isProfileHidden("conquest.mapEditor");

  // The drawers. Each succeeds by opening the map, as on the old pages.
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

  const openSetup = (initialGameName?: string) =>
    drawer.open({
      title: t`New warpath`,
      width: "30rem",
      content: (
        <RunSetupForm
          initialGameName={initialGameName}
          onStarted={(id) => {
            drawer.close();
            navigate(`/warpath/${encodeURIComponent(id)}`);
          }}
        />
      ),
    });

  const openImportChallenge = (
    kind: "conquest" | "warpath",
    initialCode?: string,
    hubItemId?: string,
  ) =>
    drawer.open({
      title: t`Import challenge`,
      width: "26rem",
      content:
        // A fresh form every time, because the last one may still be mounted
        // and would keep the code it already ran (issue #1395).
        kind === "conquest" ? (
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
        ) : (
          <WarpathImportChallengeForm
            key={nextDrawerKey()}
            initialCode={initialCode}
            onImported={(id) => {
              const route = `/warpath/${encodeURIComponent(id)}`;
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
            // Opened on this page, which is there whichever mode is hidden.
            navigate(
              `/operations?${writeOpKey(new URLSearchParams(), `map:${id}`)}`,
            );
          }}
        />
      ),
    });
  };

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

  // The game a game page's Start button chose, kept for the New buttons.
  const presetGame = useGamePresetParam();
  const [menuOpen, setMenuOpen] = useState(false);
  const newChoices = {
    onNewConquest: hidden.conquest ? undefined : () => openGenerate(presetGame),
    onNewWarpath: hidden.warpath ? undefined : () => openSetup(presetGame),
    onDrawMap: canEditMaps ? openNewMap : undefined,
  };
  const startMode = params.get("mode");
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once when the game arrives, not on every drawer identity change
  useEffect(() => {
    if (!presetGame) return;
    if (startMode === "conquest" && !hidden.conquest) openGenerate(presetGame);
    else if (startMode === "warpath" && !hidden.warpath) openSetup(presetGame);
    else setMenuOpen(true);
  }, [presetGame]);

  // A confirmed `coilbox://import` link lands here with the code in the
  // address, and with the hub item it came from when the hub screen started it.
  const { code: importCode, hubItemId } = useImportParam();
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once when the code arrives, not on every drawer identity change
  useEffect(() => {
    if (!importCode) return;
    const kind = challengeMode(importCode);
    // A code that names no mode goes to an importer that says why it cannot
    // read it. A code for a mode this distribution hides is refused here.
    if (kind && hidden[kind]) {
      void notify({
        title:
          kind === "conquest"
            ? t`This challenge is for Conquest, which is not available here.`
            : t`This challenge is for Warpath, which is not available here.`,
        level: "warning",
      });
      return;
    }
    const importer = kind ?? (hidden.conquest ? "warpath" : "conquest");
    openImportChallenge(importer, importCode, hubItemId);
  }, [importCode]);

  const newOperation = (
    <NewOperationMenu
      {...newChoices}
      open={menuOpen}
      onOpenChange={setMenuOpen}
    >
      <Button className={BUTTON_CLASS}>
        <Plus className="mr-1.5 size-4" aria-hidden />
        <Trans>New operation</Trans>
      </Button>
    </NewOperationMenu>
  );

  const hasImportCode = !!params.get("import");
  const keepAddress = hasImportCode || !!params.get("game");
  const waiting = data.loading || state === "finding-engine";

  const stateError = data.conquests.error;
  const runsError = data.runs.error;
  const unreadableCount = data.runs.unreadableCount;
  const handmadeError = data.handmade.error;
  const archiveError = data.handmade.archiveError;

  const banners = (
    <>
      {!hidden.conquest && data.galaxies.error && (
        <ErrorBanner message={data.galaxies.error} />
      )}
      {!hidden.conquest && data.conquests.error && (
        <ErrorBanner
          message={t`Your conquest progress could not be read. Nothing has been changed. ${stateError}`}
        />
      )}
      {!hidden.warpath && !data.runs.loading && data.runs.error && (
        <ErrorBanner
          message={t`Your warpath runs could not be read. Nothing has been changed. ${runsError}`}
        />
      )}
      {!hidden.warpath && !data.runs.loading && unreadableCount > 0 && (
        <ErrorBanner
          message={plural(unreadableCount, {
            one: "# warpath run could not be read. It is kept in the file and has not been changed.",
            other:
              "# warpath runs could not be read. They are kept in the file and have not been changed.",
          })}
        />
      )}
      {data.handmade.error && (
        <ErrorBanner
          message={t`The hand-made maps could not be listed. ${handmadeError}`}
        />
      )}
      {data.handmade.archiveError && (
        <ErrorBanner
          message={t`The installed games could not be searched for maps they carry, so none is listed. ${archiveError}`}
        />
      )}
      {actionError && <ErrorBanner message={actionError} />}
      {mapExport.failure && (
        <MapExportFailureBanner failure={mapExport.failure} />
      )}
      {!hidden.conquest && (
        <MapsNotListedNotice
          unreadable={data.handmade.unreadable}
          shadowed={data.built.shadowed}
        />
      )}
    </>
  );

  return (
    <div className="relative isolate flex min-h-full flex-col">
      <h1 className="sr-only">
        <Trans>Operations</Trans>
      </h1>
      <div className="relative z-10 flex flex-col gap-2 px-4 pt-4 empty:hidden">
        {banners}
      </div>
      {needsGame ? (
        <div className="flex flex-col gap-3 p-4">
          <NeedsGame
            state={state}
            hasTarget={!!target}
            offers={gameOffers}
            onReady={refreshGames}
          />
          {state === "unreadable" && scanFailure && (
            <ScanFailed noun={t`games`} reason={scanFailure} />
          )}
          {state === "unreadable" && <Diagnostics errors={scanErrors} />}
        </div>
      ) : waiting ? (
        <div className="p-4">
          <SkeletonList />
        </div>
      ) : (
        <Operations
          all={data.all}
          groups={groups}
          latest={latest}
          mode={mode}
          offered={offered}
          hidden={hidden}
          keepAddress={keepAddress}
          searching={data.handmade.loading}
          newChoices={newChoices}
          newOperation={newOperation}
          menuOpen={menuOpen}
          onMenuOpen={setMenuOpen}
          services={{ report: setActionError, mapExport, canEditMaps, hidden }}
          onImportConquest={
            hidden.conquest ? undefined : () => openImportChallenge("conquest")
          }
          onImportWarpath={
            hidden.warpath ? undefined : () => openImportChallenge("warpath")
          }
          onImportMap={
            hidden.conquest && hidden.warpath
              ? undefined
              : () => void importMap()
          }
          setParams={setParams}
          params={params}
        />
      )}
    </div>
  );
}

/** Said when there is no engine, no game, or no way to read them. */
function NeedsGame({
  state,
  hasTarget,
  offers,
  onReady,
}: {
  state: string;
  hasTarget: boolean;
  offers: ReturnType<typeof offerableGames>;
  onReady: () => Promise<void>;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-10 text-center">
      <Orbit className="size-6 text-muted-foreground" aria-hidden />
      <div className="space-y-1">
        <p className="text-sm font-medium">
          {state === "unreadable"
            ? t`This engine could not read your games`
            : hasTarget
              ? t`Operations need a game installed`
              : t`Operations need an engine and a game`}
        </p>
        <p className="max-w-md text-sm text-muted-foreground">
          {state === "unreadable"
            ? t`The scan finished but the engine reported problems and listed no games, so this is not a sign that you own none. Try another engine, or open Content > Games to see what it did find.`
            : hasTarget
              ? t`Download a game to get started, and it will appear here automatically.`
              : t`Install an engine and at least one game, then return here to generate a map for it.`}
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {state !== "unreadable" &&
          offers.map(({ game, download }) => (
            <DownloadGameButton
              key={`${game.shortname}|${game.pinnedName ?? ""}`}
              game={game}
              download={download}
              onReady={onReady}
            />
          ))}
        {(!hasTarget || state === "unreadable") && (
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
          <Button variant="outline" onClick={() => navigate("/library/games")}>
            <Trans>Browse games to download</Trans>
          </Button>
        )}
      </div>
    </div>
  );
}

function Operations({
  all,
  groups,
  latest,
  mode,
  offered,
  hidden,
  keepAddress,
  searching,
  newChoices,
  newOperation,
  menuOpen,
  onMenuOpen,
  services,
  onImportConquest,
  onImportWarpath,
  onImportMap,
  setParams,
  params,
}: {
  all: readonly Operation[];
  groups: readonly OperationGroup[];
  latest: Operation | undefined;
  mode: ModeFilter | undefined;
  offered: readonly ModeFilter[];
  hidden: { conquest: boolean; warpath: boolean };
  keepAddress: boolean;
  searching: boolean;
  newChoices: NewOperationChoices;
  newOperation: ReactNode;
  menuOpen: boolean;
  onMenuOpen: (open: boolean) => void;
  services: Parameters<typeof OperationStage>[0]["services"];
  onImportConquest?: () => void;
  onImportWarpath?: () => void;
  onImportMap?: () => void;
  setParams: ReturnType<typeof useSearchParams>[1];
  params: URLSearchParams;
}) {
  const selected = openingOperation(groups, latest, params);
  const group = groups.find((g) => selected && g.operations.includes(selected));
  const shelf = group?.operations ?? [];

  // The address replaces itself, so Back leaves the page rather than stepping
  // through everything looked at.
  const select = useCallback(
    (key: string) =>
      setParams((prev) => writeOpKey(prev, key), { replace: true }),
    [setParams],
  );
  const selectedKey = selected?.key;
  const named = readOpKey(params) === selectedKey;
  // The address names what the page opened on too, so coming back to it finds
  // the same one after a play has changed which was played last.
  useEffect(() => {
    if (selectedKey && !named && !keepAddress) select(selectedKey);
  }, [selectedKey, named, keepAddress, select]);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);

  /** Press the stage's first button, which is what there is to do next. */
  const pressStage = () =>
    stageRef.current?.querySelector<HTMLElement>("a, button")?.click();

  // On the window, because nothing has focus when the page opens. Any other
  // control that has focus keeps its own keys.
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
      return;
    const from = e.target as Node;
    if (from !== document.body && !shelfRef.current?.contains(from)) return;
    if (e.key === "Enter") {
      e.preventDefault();
      pressStage();
      return;
    }
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step || !selected) return;
    e.preventDefault();
    const at = shelf.indexOf(selected) + step;
    const next = shelf[at];
    if (!next) return;
    select(next.key);
    shelfRef.current
      ?.querySelectorAll<HTMLElement>("li[data-card] > button")
      [at]?.focus({ preventScroll: true });
  };
  const latestKey = useRef(onKey);
  latestKey.current = onKey;
  useEffect(() => {
    const listen = (e: KeyboardEvent) => latestKey.current(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  return (
    <div ref={rootRef} className="flex flex-1 flex-col">
      {/* Lifted over the backdrop, which is drawn after it. */}
      <div className="relative z-10">
        <GameSwitcher
          chips={groups.map((g) => ({
            key: g.game ?? "",
            game: g.game,
            inProgress: g.operations.some((op) => phaseOf(op) === "active"),
          }))}
          selectedKey={group ? (group.game ?? "") : undefined}
          onSelect={(key) => {
            const first = groups.find((g) => (g.game ?? "") === key)
              ?.operations[0];
            if (first) select(first.key);
          }}
        />
      </div>
      {selected ? (
        <SelectedBackdrop op={selected} />
      ) : (
        <StageBackdrop picture={{ key: "none", art: undefined }} />
      )}
      {selected ? (
        <OperationStage ref={stageRef} op={selected} services={services} />
      ) : (
        <EmptyStage
          conquest={!hidden.conquest}
          warpath={!hidden.warpath}
          // With cards on the shelf, New operation is its first card.
          newOperation={all.length === 0 ? newOperation : null}
        />
      )}
      <div className="relative z-10 flex flex-wrap items-center gap-2 px-6 pb-2">
        <FilterChips mode={mode} offered={offered} setParams={setParams} />
        <div className="ml-auto">
          <ImportMenu
            onConquestChallenge={onImportConquest}
            onWarpathChallenge={onImportWarpath}
            onMap={onImportMap}
          />
        </div>
      </div>
      {searching && (
        <div className="relative z-10 px-6 pb-2">
          <SearchingGames />
        </div>
      )}
      {(all.length > 0 || selected) && (
        <OperationShelf
          // A new row per game, so it does not slide between two games' cards.
          key={`shelf:${group?.game ?? ""}`}
          ref={shelfRef}
          operations={shelf}
          selectedKey={selectedKey ?? ""}
          onSelect={select}
          newOperation={
            <NewOperationCard
              {...newChoices}
              open={menuOpen}
              onOpenChange={onMenuOpen}
            />
          }
        />
      )}
    </div>
  );
}

/** The backdrop for a selected operation, which reads its own picture. */
function SelectedBackdrop({ op }: { op: Operation }) {
  const art = useOperationArt(op);
  return (
    <StageBackdrop picture={{ key: op.key, art, onError: art?.onError }} />
  );
}

/** All, Conquest, Warpath and Your maps, narrowing the shelf. */
function FilterChips({
  mode,
  offered,
  setParams,
}: {
  mode: ModeFilter | undefined;
  offered: readonly ModeFilter[];
  setParams: ReturnType<typeof useSearchParams>[1];
}) {
  const { t } = useLingui();
  const choose = (next: ModeFilter | undefined) =>
    setParams((prev) => writeMode(prev, next), { replace: true });
  const chips: { mode: ModeFilter | undefined; label: string }[] = [
    { mode: undefined, label: t`All` },
    ...(offered.includes("conquest")
      ? [{ mode: "conquest" as const, label: t`Conquest` }]
      : []),
    ...(offered.includes("warpath")
      ? [{ mode: "warpath" as const, label: t`Warpath` }]
      : []),
    { mode: "maps", label: t`Your maps` },
  ];
  return (
    <fieldset aria-label={t`Show`} className="flex flex-wrap gap-2">
      {chips.map((chip) => (
        <button
          key={chip.mode ?? "all"}
          type="button"
          aria-pressed={chip.mode === mode}
          onClick={() => choose(chip.mode)}
          className={cn(
            "h-9 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            chip.mode === mode
              ? "border-foreground bg-background/85"
              : "border-foreground/20 bg-background/65 text-foreground/85 hover:border-foreground/50 hover:text-foreground",
          )}
        >
          {chip.label}
        </button>
      ))}
    </fieldset>
  );
}
