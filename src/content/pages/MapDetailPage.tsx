import { t as coreT, plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, useSetting } from "@picoframe/frame";
import {
  ArrowLeft,
  Calendar,
  Clapperboard,
  Flag,
  ImageOff,
  PackageOpen,
  Play,
  Swords,
  Trophy,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useFeature } from "@/general/features";
import { HubPageButton, HubSendControl } from "@/hub/manualSend/HubSendControl";
import { useMapHubState } from "@/hub/manualSend/status";
import { UploadToHubButton } from "@/hub/upload/UploadToHubButton";
import { formatDate } from "@/lib/format";
import { useMapFeatureSet } from "@/lib/mapFeatures/useMapFeatureSet";
import type { MapScene3D } from "@/lib/mapScene";
import { notify } from "@/notify/notify";
import { isProfileHidden } from "@/profile/hidden";
import { useMetalGrid } from "../../mapconv/metalGrid";
import { MapPreview3D } from "../../mapconv/pages/components/MapPreview3D";
import {
  useMapDetailTexture,
  useMapSplats,
} from "../../mapconv/pages/components/mapDetailTexture";
import { PlayabilityPanel } from "../../mapconv/pages/components/PlayabilityPanel";
import { heightsOf } from "../../mapconv/playability";
import { useHeightGrid } from "../../placement/useHeightGrid";
import {
  MapLayerToggle,
  MapOverlayImage,
  useMapOverlayLayer,
} from "../../play/pages/components/MapOverlay";
import { unitsyncArchiveTree } from "../bindings";
import {
  classifyArchive,
  useContentState,
  useReplayStats,
  useScanTargetSelection,
  useUnitsyncArchiveTree,
  useUnitsyncHeightField,
  useUnitsyncHeightmap,
  useUnitsyncMapInfo,
  useUnitsyncMapMeta,
  useUnitsyncMapSkybox,
  useUnitsyncMetalField,
  useUnitsyncMinimap,
  useUnitsyncScan,
  useUnitsyncThumbnails,
} from "../config";
import { isDeletableArchive } from "../format";
import { useMapEligibility } from "../mapEligibility";
import { mergeMapTiers } from "../mapTiers";
import { type MapSize, sameMapFamily } from "../mapVersions";
import { refightFilenames, useReplayUserState } from "../replayUserState";
import { allPlayers, guessPrimaryPlayer, mapRecordFor } from "../stats";
import { useMapCompatReport } from "../useMapCompatReport";
import { useThumbsWithMap } from "../useMapThumbs";
import { usePlayMap } from "../usePlayMap";
import { useStartNames } from "../useStartNames";
import { ArchiveRow } from "./components/ArchiveRow";
import { FindingList } from "./components/CompatFindings";
import { CopyMapLinkButton } from "./components/CopyMapLinkButton";
import { DeleteArchiveButton } from "./components/DeleteArchiveButton";
import { MapAggregate } from "./components/MapAggregate";
import { MapNotInstalled } from "./components/MapNotInstalled";
import { mapSizeLabel } from "./components/MapThumb";
import { OptionsList } from "./components/OptionsList";
import { StatCard } from "./components/StatWidgets";
import { DetailError, DetailLoading, WarningBanner } from "./components/states";

function playedAt(ms: number): string {
  if (!ms) return coreT`never`;
  return formatDate(new Date(ms), { dateStyle: "medium" });
}

/** Keys shown in the headline; everything else goes in the metadata table. */
const HEADLINE_KEYS = new Set(["name", "description"]);

/** A single map: a minimap preview, its metadata, and the archives it's from. */
export default function MapDetailPage() {
  const { t } = useLingui();
  const { name } = useParams();
  const decoded = name ?? "";
  const navigate = useNavigate();
  const playMap = usePlayMap();
  const mapping = useFeature("mapping");
  const [decompiling, setDecompiling] = useState(false);
  const [tab, setTab] = useState("overview");
  // The 3D preview's scene, which the picture of every match drapes over.
  const [scene, setScene] = useState<MapScene3D | null>(null);
  const { selected } = useScanTargetSelection();
  const { data, loading, error, run } = useUnitsyncScan(
    selected?.enginePath,
    selected?.rootPath,
  );
  const batch = useUnitsyncThumbnails(selected?.enginePath, selected?.rootPath);
  const thumbs = useThumbsWithMap(
    batch.thumbs,
    selected?.enginePath,
    selected?.rootPath,
    decoded,
  );
  const { meta } = useUnitsyncMapMeta(selected?.enginePath, selected?.rootPath);
  const minimap = useUnitsyncMinimap(
    selected?.enginePath,
    selected?.rootPath,
    decoded,
  );
  const heightmap = useUnitsyncHeightmap(
    selected?.enginePath,
    selected?.rootPath,
    decoded,
  );
  const mapInfo = useUnitsyncMapInfo(
    selected?.enginePath,
    selected?.rootPath,
    decoded,
  );
  const skybox = useUnitsyncMapSkybox(
    selected?.enginePath,
    selected?.rootPath,
    decoded,
  );
  const detailSrc = useMapDetailTexture({
    enginePath: selected?.enginePath,
    dataDir: selected?.rootPath,
    mapName: decoded,
  });
  const splats = useMapSplats({
    enginePath: selected?.enginePath,
    dataDir: selected?.rootPath,
    mapName: decoded,
  });
  // The map's trees and rocks on the 3D preview (issue #5838), with the
  // feature types of the player's last skirmish game, since a map shown on its
  // own has none.
  const features = useMapFeatureSet(
    selected?.enginePath,
    selected?.rootPath,
    decoded,
  );
  const overlay = useMapOverlayLayer(
    selected?.enginePath,
    selected?.rootPath,
    decoded,
  );

  // The scan reports map archives by a versioned display name and no path, so
  // the backing `.sd7`/`.sdz`/`.sdd` file comes from the archive tree. The delete
  // button needs it to know whether this map is a deletable download.
  const archiveName = data?.maps.find((m) => m.name === decoded)?.archives[0]
    ?.name;
  const { tree: archiveTree } = useUnitsyncArchiveTree(
    selected?.enginePath,
    selected?.rootPath,
    archiveName,
  );
  const archivePath = archiveTree?.archivePath;
  const compatFindings = useMapCompatReport(
    selected?.enginePath,
    selected?.rootPath,
    archiveName,
  );

  // Per-map record (#460): a distribution profile can hide stats entirely, in
  // which case the roots stay empty so `useReplayStats` never ingests.
  const statsHidden = isProfileHidden("multiplayer.stats");
  // The picture of every match on this map (#1161). It is built from the same
  // records, so hiding the stats hides it too.
  const insightShown = !statsHidden && !isProfileHidden("analytics.mapInsight");
  const { state: contentState } = useContentState();
  const statsRoots = useMemo(
    () => (statsHidden ? [] : (contentState?.roots ?? []).map((r) => r.path)),
    [contentState, statsHidden],
  );
  const { records: statRecords, ingesting: statsIngesting } = useReplayStats(
    statsRoots,
    selected?.enginePath,
  );
  // The player's names for this map's start positions, which the markers on
  // the preview use for the positions the map declares.
  const { stored: startNames } = useStartNames(decoded);
  const { state: replayUserState } = useReplayUserState();
  const refights = useMemo(
    () => refightFilenames(replayUserState),
    [replayUserState],
  );
  const [storedStatsPlayer] = useSetting("content.statsPlayer", "");
  const statsPlayer = useMemo(() => {
    const players = allPlayers(statRecords, refights);
    return (
      players.find((p) => p.name === storedStatsPlayer)?.name ??
      guessPrimaryPlayer(statRecords, refights) ??
      ""
    );
  }, [statRecords, refights, storedStatsPlayer]);
  const mapRecord = useMemo(
    () => mapRecordFor(statRecords, decoded, statsPlayer, refights),
    [statRecords, decoded, statsPlayer, refights],
  );
  const hubState = useMapHubState(
    data?.maps.some((m) => m.name === decoded) ? decoded : null,
  );
  const hubPresence = hubState.presence;

  if (error && !data)
    return (
      <DetailError
        backTo="/library/maps"
        message={error}
        onRetry={() => run(true)}
      />
    );
  if (!data || loading) return <DetailLoading backTo="/library/maps" />;
  const scanned = data.maps.find((m) => m.name === decoded);
  // A shared link can name a map this machine has not got (issue #286).
  if (!scanned) {
    return <MapNotInstalled mapName={decoded} onDownloaded={() => run(true)} />;
  }
  // Proportions and mapinfo arrive after the scan now, so fold in whichever of
  // those tiers has landed.
  const [map] = mergeMapTiers([scanned], thumbs, meta);

  // The size of every installed version of this map, so the section can leave
  // out one whose coordinates would not fit this map. Not installed means no size.
  const mapSizes: Record<string, MapSize> = {};
  for (const m of mergeMapTiers(
    data.maps.filter((x) => sameMapFamily(x.name, decoded)),
    thumbs,
    meta,
  ))
    if (m.width && m.height)
      mapSizes[m.name] = { width: m.width, height: m.height };

  const otherInfo = Object.entries(map.info).filter(
    ([k]) => !HEADLINE_KEYS.has(k),
  );
  const hasDetails =
    otherInfo.length > 0 || (mapInfo.info?.options.length ?? 0) > 0;
  const size = mapSizeLabel(map.width, map.height);
  const checksum = mapInfo.info?.checksum;
  const mapTitle = map.name;
  const archiveCount = map.archives.length;
  const startCount = minimap.startPositions.length;
  const wins = mapRecord.wins;
  const losses = mapRecord.losses;
  const factionWins = mapRecord.favouriteFaction?.wins;
  const factionGames = mapRecord.favouriteFaction?.games;

  // Start positions are in world coords; the map's world size is its metal-map
  // dimension * 16, so normalise to 0..1 for overlaying on the (object-fill,
  // aspect-correct) minimap.
  const worldW = (map.width ?? 0) * 16;
  const worldH = (map.height ?? 0) * 16;
  const markers =
    worldW > 0 && worldH > 0
      ? minimap.startPositions.map((p) => ({
          key: `${p.x},${p.z}`,
          left: (p.x / worldW) * 100,
          top: (p.z / worldH) * 100,
        }))
      : [];

  // The size the 3D preview gives the map: the heightmap has one sample more
  // than it has squares, and a square is 8 elmos.
  const world = {
    worldWidth: heightmap.data?.width
      ? (heightmap.data.width - 1) * 8
      : (map.width ?? 0) * 16,
    worldHeight: heightmap.data?.height
      ? (heightmap.data.height - 1) * 8
      : (map.height ?? 0) * 16,
  };

  // Aspect ratio of the map (unitsync minimaps are square, so the box carries the
  // true shape and `object-fill` stretches the square source back into it).
  const ratio = map.width && map.height ? map.width / map.height : 1;

  // While the full minimap renders, show the list's thumbnail in the same box.
  const previewUrl =
    minimap.url ?? (minimap.loading ? thumbs.get(decoded)?.url : undefined);

  // The 3D preview, on the overview and again on the gameplay tab, where the
  // picture of every match drapes over it. Up as soon as the map's size is
  // known, with the relief and the colour put on it as each arrives.
  const preview3D = (onScene?: (scene: MapScene3D | null) => void) =>
    world.worldWidth > 0 &&
    world.worldHeight > 0 && (
      <MapPreview3D
        className="w-full min-w-0 lg:flex-1"
        heightSrc={(heightmap.data && heightmap.url) || undefined}
        heightRange={heightmap.range}
        textureSrc={minimap.url ?? undefined}
        appearance={minimap.appearance}
        skyboxSrc={skybox.dataUrl}
        detailSrc={detailSrc}
        splats={splats}
        minHeight={heightmap.data?.minHeight ?? 0}
        maxHeight={heightmap.data?.maxHeight ?? 0}
        worldWidth={world.worldWidth || 16}
        worldHeight={world.worldHeight || 16}
        onScene={onScene}
        features={features.set}
      />
    );

  // Resolve the map's backing archive to its on-disk path and hand it to mapconv
  // decompile. The scan reports map archives by a versioned display name (no path),
  // so ask the archive-tree command — it turns that name into the real `.sd7`/
  // `.sdz`/`.sdd` file the decompiler opens.
  const openInDecompile = async () => {
    if (!selected || !archiveName) return;
    setDecompiling(true);
    try {
      const tree = await unitsyncArchiveTree({
        enginePath: selected.enginePath,
        dataDir: selected.rootPath,
        archive: archiveName,
      });
      if (tree.archivePath) {
        navigate("/mapconv/decompile", {
          state: { inputPath: tree.archivePath },
        });
      } else {
        void notify({
          title: t`Couldn't locate this map's archive on disk.`,
          level: "error",
        });
      }
    } catch {
      void notify({
        title: t`Couldn't open this map in mapconv.`,
        level: "error",
      });
    } finally {
      setDecompiling(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 p-4">
      <header className="flex flex-col gap-1">
        <Link
          to="/library/maps"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
        >
          <ArrowLeft className="size-3.5" /> <Trans>Maps</Trans>
        </Link>
        <h1 className="break-words text-lg font-semibold">{map.name}</h1>
        <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground">
          {size && <span>{size}</span>}
          {map.fileName && <span className="break-all">{map.fileName}</span>}
          {mapInfo.info?.checksum && <span>{t`checksum ${checksum}`}</span>}
        </div>
        {map.info.description && (
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            {map.info.description}
          </p>
        )}
      </header>

      <section className="flex flex-wrap items-center gap-2">
        <Button size="sm" className="gap-1.5" onClick={() => playMap(map.name)}>
          <Play className="size-4" /> <Trans>Play this map</Trans>
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() => navigate("/battles", { state: { hostMap: map.name } })}
        >
          <Swords className="size-4" /> <Trans>Host a battle here</Trans>
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() =>
            navigate(`/play/replays?map=${encodeURIComponent(map.name)}`)
          }
        >
          <Clapperboard className="size-4" /> <Trans>Replays</Trans>
        </Button>
        <CopyMapLinkButton mapName={map.name} labelled />
        <HubSendControl
          subject={{ kind: "map", map_name: map.name }}
          label={map.name}
          presence={hubPresence}
          enginePath={selected?.enginePath}
          dataDir={selected?.rootPath}
        />
        <UploadToHubButton
          target={{ kind: "map", mapName: map.name }}
          label={map.name}
          enginePath={selected?.enginePath}
          dataDir={selected?.rootPath}
          archivePath={archivePath}
          fileName={map.fileName}
          hub={hubState}
          pageUrl={
            hubPresence.state === "present" ||
            hubPresence.state === "incomplete"
              ? hubPresence.url
              : null
          }
          sendSubject={{ kind: "map", map_name: map.name }}
        />
        {(hubPresence.state === "present" ||
          hubPresence.state === "incomplete") && (
          <HubPageButton url={hubPresence.url} label={t`Show on hub`} />
        )}
        {mapping && archiveName && (
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={openInDecompile}
            disabled={decompiling}
          >
            <PackageOpen className="size-4" />
            {decompiling ? t`Opening…` : t`Decompile`}
          </Button>
        )}
        {archivePath && isDeletableArchive(archivePath) && (
          <DeleteArchiveButton
            path={archivePath}
            name={archiveName ?? map.name}
            onDeleted={() => navigate("/library/maps")}
          />
        )}
      </section>

      {mapInfo.info?.warnings?.length ? (
        <WarningBanner warnings={mapInfo.info.warnings} noun={t`map`} />
      ) : null}

      <Tabs
        className="gap-4"
        value={
          (tab === "compat" && compatFindings.length === 0) ||
          (tab === "details" && !hasDetails)
            ? "overview"
            : tab
        }
        onValueChange={setTab}
      >
        <TabsList>
          <TabsTrigger value="overview">
            <Trans>Overview</Trans>
          </TabsTrigger>
          {hasDetails && (
            <TabsTrigger value="details">
              <Trans>Details</Trans>
            </TabsTrigger>
          )}
          <TabsTrigger value="gameplay">
            <Trans>Gameplay</Trans>
          </TabsTrigger>
          <TabsTrigger value="playability">
            <Trans>Passability</Trans>
          </TabsTrigger>
          {compatFindings.length > 0 && (
            <TabsTrigger value="compat">
              <Trans>Compatibility</Trans>
            </TabsTrigger>
          )}
          <TabsTrigger value="archives">
            <Trans>Archives</Trans>
          </TabsTrigger>
          <TabsTrigger value="settings">
            <Trans>Settings</Trans>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="flex flex-col gap-5">
          <section className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium">
                {startCount > 0
                  ? plural(startCount, {
                      one: "Preview · # start position",
                      other: "Preview · # start positions",
                    })
                  : t`Preview`}
              </h2>
              {minimap.url && (
                <MapLayerToggle
                  layer={overlay.layer}
                  onChange={overlay.setLayer}
                />
              )}
            </div>
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
              <div className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/50 bg-card">
                {minimap.loading && !previewUrl ? (
                  <div className="flex size-64 max-w-full items-center justify-center">
                    <Skeleton className="size-32 rounded bg-muted" />
                  </div>
                ) : previewUrl ? (
                  // Give the box a definite width derived from the 32rem height cap
                  // (`width = ratio * 32rem` ⇒ `height = 32rem`), capped by `max-w-sm`
                  // for wide maps (then `max-w` binds and the height shrinks instead —
                  // aspect stays correct). The `shrink-0` card collapses to this width,
                  // so a tall map yields a narrow card and the `flex-1` 3D preview grows
                  // to fill the freed space. `object-fill` stretches the square source
                  // back to the true shape.
                  <div
                    className="relative max-h-[32rem] max-w-sm"
                    style={{
                      aspectRatio: `${ratio}`,
                      width: `calc(${ratio} * 32rem)`,
                    }}
                  >
                    <img
                      src={previewUrl}
                      alt={t`Minimap of ${mapTitle}`}
                      className={`absolute inset-0 size-full object-fill${
                        overlay.overlayUrl ? " brightness-[0.55]" : ""
                      }`}
                    />
                    {overlay.overlayUrl && (
                      <MapOverlayImage src={overlay.overlayUrl} />
                    )}
                    {markers.map((m, i) => (
                      <span
                        key={m.key}
                        className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white bg-primary shadow"
                        style={{ left: `${m.left}%`, top: `${m.top}%` }}
                        title={
                          startNames.find((e) => e.key === `d${i + 1}`)?.name ??
                          t`Start position ${i + 1}`
                        }
                      />
                    ))}
                  </div>
                ) : (
                  <div className="flex size-64 max-w-full flex-col items-center justify-center gap-1 text-muted-foreground">
                    <ImageOff className="size-6" />
                    <span className="text-xs">
                      <Trans>No minimap</Trans>
                    </span>
                  </div>
                )}
              </div>

              {preview3D()}
            </div>
          </section>
        </TabsContent>
        <TabsContent value="playability">
          <MapPlayabilityTab
            key={map.name}
            enginePath={selected?.enginePath}
            rootPath={selected?.rootPath}
            mapName={map.name}
            starts={minimap.startPositions}
            part="movement"
          />
        </TabsContent>
        <TabsContent value="gameplay" className="flex flex-col gap-5">
          {!statsHidden && (
            <section className="rounded-lg border border-border/60 bg-card p-4">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-medium">
                <Trophy className="size-4 text-muted-foreground" />
                <Trans>Your record on this map</Trans>
              </h2>
              {statsIngesting && statRecords.length === 0 ? (
                <Skeleton className="h-16 rounded bg-muted" />
              ) : mapRecord.games === 0 ? (
                <p className="text-sm text-muted-foreground">
                  <Trans>No replays recorded on this map yet.</Trans>
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <StatCard
                    icon={<Swords className="size-3.5" />}
                    label={t`Games`}
                    value={String(mapRecord.games)}
                  />
                  <StatCard
                    icon={<Trophy className="size-3.5" />}
                    label={t`Win rate`}
                    value={
                      mapRecord.winRate == null
                        ? "—"
                        : `${Math.round(mapRecord.winRate * 100)}%`
                    }
                    sub={
                      mapRecord.decided > 0
                        ? t`${wins}W · ${losses}L`
                        : t`outcome unknown`
                    }
                  />
                  <StatCard
                    icon={<Calendar className="size-3.5" />}
                    label={t`Last played`}
                    value={playedAt(mapRecord.lastPlayedMs)}
                  />
                  <StatCard
                    icon={<Flag className="size-3.5" />}
                    label={t`Top faction`}
                    value={mapRecord.favouriteFaction?.key ?? "—"}
                    sub={
                      mapRecord.favouriteFaction
                        ? t`${factionWins}W of ${factionGames}`
                        : undefined
                    }
                  />
                </div>
              )}
            </section>
          )}
          {insightShown && (
            <>
              {preview3D(setScene)}
              <MapAggregate
                // Keyed, so the filters and the layer of one map do not carry to
                // the next when the route changes under the same page.
                key={map.name}
                mapName={map.name}
                world={world}
                minimapUrl={minimap.url ?? undefined}
                records={statRecords}
                ingesting={statsIngesting}
                scene={scene}
                declared={minimap.startPositions}
                refights={refights}
                mapSizes={mapSizes}
              />
            </>
          )}
          <MapPlayabilityTab
            key={map.name}
            enginePath={selected?.enginePath}
            rootPath={selected?.rootPath}
            mapName={map.name}
            starts={minimap.startPositions}
            part="economy"
          />
        </TabsContent>
        <TabsContent value="details" className="flex flex-col gap-5">
          {otherInfo.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-medium">
                <Trans>Metadata</Trans>
              </h2>
              <dl className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-4 gap-y-1 rounded-lg border border-border/50 bg-card p-3 text-sm">
                {otherInfo.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="font-mono text-xs text-muted-foreground">
                      {k}
                    </dt>
                    <dd className="break-words">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          <OptionsList
            options={mapInfo.info?.options ?? []}
            title={t`Map options`}
          />
        </TabsContent>
        <TabsContent value="compat">
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">
              <Trans>Compatibility</Trans>
            </h2>
            <FindingList findings={compatFindings} />
          </section>
        </TabsContent>
        <TabsContent value="archives">
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">
              <Trans>Archives ({archiveCount})</Trans>
            </h2>
            {map.archives.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <Trans>No archives reported for this map.</Trans>
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {map.archives.map((a, i) => (
                  <ArchiveRow
                    key={a.name}
                    archive={a}
                    // Skip the self-classification on the map's own archive (i === 0)
                    // so it doesn't render a redundant "View map" back to this page.
                    classification={
                      i === 0 ? undefined : classifyArchive(data, a.name)
                    }
                  />
                ))}
              </ul>
            )}
          </section>
        </TabsContent>
        <TabsContent value="settings">
          <MapEligibilitySection mapName={map.name} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/**
 * The playability tab. The height and metal reads live here rather than on the
 * page, so nothing is decoded or measured until the tab is opened.
 */
function MapPlayabilityTab({
  enginePath,
  rootPath,
  mapName,
  starts,
  part,
}: {
  enginePath?: string;
  rootPath?: string;
  mapName: string;
  starts: { x: number; z: number }[];
  part: "movement" | "economy";
}) {
  // The raw heights, for the playability panel to measure at the depth the
  // engine holds them (issue #2169).
  const heightField = useUnitsyncHeightField(enginePath, rootPath, mapName);
  const { grid: heightGrid, error: heightGridError } = useHeightGrid(
    heightField.url ?? undefined,
    heightField.data?.width,
    heightField.data?.height,
  );
  const fieldMin = heightField.data?.minHeight;
  const fieldMax = heightField.data?.maxHeight;
  const playHeights = useMemo(
    () =>
      heightGrid && fieldMin != null && fieldMax != null
        ? heightsOf(heightGrid, fieldMin, fieldMax)
        : null,
    [heightGrid, fieldMin, fieldMax],
  );
  // The raw metal map and the map's extractor radius, for the playability
  // panel's metal figures (issue #5098).
  // Only the economy half shows metal, so the movement half reads none.
  const metalField = useUnitsyncMetalField(
    enginePath,
    rootPath,
    part === "economy" ? mapName : undefined,
  );
  const metalGrid = useMetalGrid(
    metalField.url ?? undefined,
    metalField.data?.width,
    metalField.data?.height,
  );
  const playMetal = {
    grid: metalGrid.grid,
    error:
      metalField.error ??
      metalGrid.error ??
      // An answer with no file and no error is a map with no metal map.
      (metalField.data && !metalField.url
        ? "the map has no metal map to read"
        : null),
    extractorRadius: metalField.data?.extractorRadius,
  };
  return (
    <PlayabilityPanel
      heights={playHeights}
      heightsError={heightField.error ?? heightGridError}
      starts={starts}
      metal={part === "economy" ? playMetal : undefined}
      part={part}
    />
  );
}

/**
 * Opt this map out of the two modes that pick maps for the player (issue #696).
 * The switch is the player's own layer: when the branding catalog or the
 * distribution profile has already excluded the map, it shows that state and
 * why, and stays off. Exclusion is additive, so there is nothing to re-enable.
 */
function MapEligibilitySection({ mapName }: { mapName: string }) {
  const { t } = useLingui();
  const { verdictFor, setPlayerExcluded } = useMapEligibility();
  const verdict = verdictFor(mapName);
  const curated = verdict !== null && verdict.source !== "player";
  const hiddenBy = (catalog: boolean, reason: string | undefined) => {
    if (catalog) {
      return reason
        ? t`Hidden by the branding catalog: ${reason}`
        : t`Hidden by the branding catalog.`;
    }
    return reason
      ? t`Hidden by the distribution profile: ${reason}`
      : t`Hidden by the distribution profile.`;
  };

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">
        <Trans>Warpath and Galactic Conquest</Trans>
      </h2>
      <label
        htmlFor="map-mode-eligibility"
        className="flex items-center justify-between gap-4 rounded-lg border border-border/50 bg-card p-3"
      >
        <span className="flex flex-col">
          <span className="text-sm font-medium">
            <Trans>Hide this map</Trans>
          </span>
          <span className="text-xs text-muted-foreground">
            {curated
              ? hiddenBy(verdict.source === "catalog", verdict.reason)
              : t`Keep this map out of generated warpaths and conquests. It stays playable in skirmish and multiplayer.`}
          </span>
        </span>
        <Switch
          id="map-mode-eligibility"
          checked={verdict !== null}
          disabled={curated}
          onCheckedChange={(on) => setPlayerExcluded(mapName, on)}
        />
      </label>
    </section>
  );
}
