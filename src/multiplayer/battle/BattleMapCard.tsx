import { useLingui } from "@lingui/react/macro";
import type { GameItem, MapItem } from "@/content/bindings";
import {
  useUnitsyncMapMeta,
  useUnitsyncMinimap,
  useUnitsyncThumbnails,
} from "@/content/config";
import { mergeMapTiers } from "@/content/mapTiers";
import { useThumbsWithMap } from "@/content/useMapThumbs";
import { useMapPictureLadder } from "@/hub/assets/useMapPicture";
import { mapSampleExtent } from "@/hub/maps/facts";
import { useMapFacts } from "@/hub/maps/useMapFacts";
import { MapCard } from "@/play/pages/components/MapCard";
import {
  MapLayerToggle,
  MapOverlayImage,
  useMapOverlayLayer,
} from "@/play/pages/components/MapOverlay";
import { arrangementAreas } from "@/startbox/barBoxes";
import type { StartRect } from "@/startbox/geometry";
import { StartBoxEditor } from "@/startbox/StartBoxEditor";
import { StartBoxOverlay } from "@/startbox/StartBoxOverlay";
import { StartPolygonOverlay } from "@/startbox/StartPolygonOverlay";
import { useBarStartBoxes } from "@/startbox/useBarStartBoxes";
import { useZerokStartBoxes } from "@/startbox/useZerokStartBoxes";
import { areasFromConfig, mapExtent, roomShape } from "@/startbox/zerok";
import type { Battle } from "../bindings";
import type { MemberRow } from "./config";
import { MissingMapBox } from "./MissingMapBox";
import type { ContentPresence } from "./useBattleRoom";
import { useMapChangeQueue } from "./useMapChangeQueue";

/**
 * The battle's map, rendered through the shared singleplayer `MapCard` so it
 * carries the same minimap + name + info tags. Adds an ally start-box overlay for
 * "choose in-game" battles (hiding the fixed-position dots, which don't apply
 * then). When we host the battle ourselves the picker changes the map directly
 * (`onChangeMap` → UPDATEBATTLEINFO); otherwise it's a *suggestion* to the
 * autohost (`!map`) — a suggestion never changes the local view, the host's does.
 */
export function BattleMapCard({
  battle,
  serverKey,
  rows,
  enginePath,
  dataDir,
  game,
  maps,
  mapsLoading,
  localMap,
  mapMissing,
  startPosType,
  canChangeMap,
  canEditBoxes,
  activeAlly,
  onSetBox,
  onClearBox,
  onSuggestMap,
  onChangeMap,
  onRescan,
}: {
  battle: Battle;
  /** The connection the battle is on, for the server's own map service. */
  serverKey: string | null;
  rows: MemberRow[];
  enginePath: string | undefined;
  dataDir: string | undefined;
  /** The battle's game as installed here, which says whether the game reads
   *  its start boxes from a file rather than the lobby. */
  game: GameItem | undefined;
  maps: MapItem[];
  /** The map list is still being scanned, so no maps are available yet. */
  mapsLoading: boolean;
  localMap: MapItem | undefined;
  mapMissing: boolean;
  startPosType: number;
  /** We may change the map directly, rather than only suggesting it: the
   *  founder, or a boss of a Tachyon lobby. */
  canChangeMap: boolean;
  /** Host may draw/clear boxes (host privilege AND choose-in-game mode). */
  canEditBoxes: boolean;
  /** The ally (0-based) the next drawn box belongs to (`useStartBoxAllies`). */
  activeAlly: number;
  /** Commit one ally's box (0-based) on drag release. */
  onSetBox: (ally: number, rect: StartRect) => void;
  /** Delete one ally's box, from the cross on the box itself. */
  onClearBox: (ally: number) => void;
  onSuggestMap: (name: string) => void;
  onChangeMap: (name: string, maphash: number) => void;
  onRescan: () => Promise<ContentPresence>;
}) {
  const { t } = useLingui();
  const minimap = useUnitsyncMinimap(enginePath, dataDir, battle.map);
  const batch = useUnitsyncThumbnails(enginePath, dataDir);
  const thumbs = useThumbsWithMap(
    batch.thumbs,
    enginePath,
    dataDir,
    battle.map,
  );
  const { meta } = useUnitsyncMapMeta(enginePath, dataDir);

  // When the map isn't installed, unitsync can't render a minimap, so the remote
  // rungs of the picture ladder (`@/hub/assets/picture`) go behind the download
  // controls instead of a blank box. Only asked for while the map is missing.
  const remoteLadder = useMapPictureLadder(
    mapMissing ? battle.map : undefined,
    null,
  );

  // Terrain overlay toggle: reuse the content-side metal/height infomap renders on
  // the battle minimap so hosts/players can read terrain when placing start boxes.
  // Each render is fetched lazily (only when its layer is active) and cached, so the
  // common minimap-only view stays as cheap as before.
  const { layer, setLayer, overlayUrl } = useMapOverlayLayer(
    enginePath,
    dataDir,
    battle.map,
  );
  // Overlays only make sense once the map is installed and its minimap resolves.
  const canOverlay = !!localMap && !mapMissing && !!minimap.url;

  // As host, changing the map needs the new map's CRC for UPDATEBATTLEINFO so
  // joiners can sync - shared with the chat "Accept" button on a `!map`
  // suggestion (issue #2795), which waits on the same checksum this way.
  const { pendingMap, requestMapChange } = useMapChangeQueue(
    enginePath,
    dataDir,
    onChangeMap,
  );

  const players = rows
    .filter((r) => !r.spectator)
    .sort((a, b) => a.teamId - b.teamId);
  const markerColors = players.map((r) => r.colorHex);

  const boxMode = startPosType === 2;
  const showBoxes = boxMode && Object.keys(battle.startRects).length > 0;
  const startPositions = boxMode ? [] : minimap.startPositions;

  // What the hub knows about the map, asked for only while it is missing: an
  // installed one is extracted locally and that answer is better (issue #1738).
  const remoteFacts = useMapFacts(mapMissing ? battle.map : undefined);
  const remoteExtent = mapSampleExtent(remoteFacts);
  const remoteEnv = remoteFacts
    ? {
        ...(remoteFacts.min_wind !== null
          ? { minWind: remoteFacts.min_wind }
          : {}),
        ...(remoteFacts.max_wind !== null
          ? { maxWind: remoteFacts.max_wind }
          : {}),
        ...(remoteFacts.tidal_strength !== null
          ? { tidalStrength: remoteFacts.tidal_strength }
          : {}),
      }
    : undefined;

  // Synthesize a bare map so the card still shows the battle's map name when it
  // isn't installed locally (the minimap then falls back to "No minimap"). The
  // hub's proportions and description go on it where it has them, so a map
  // nobody here has still says how big it is rather than only what it is called.
  const bare: MapItem = localMap ?? {
    name: battle.map,
    archives: [],
    info: remoteFacts?.description
      ? { description: remoteFacts.description }
      : {},
    ...(remoteExtent ?? {}),
  };
  // Proportions and mapinfo come from the thumbnail and metadata passes rather
  // than the scan, so fold in whichever has landed for this map.
  const [displayMap] = mergeMapTiers([bare], thumbs, meta);

  // Zero-K takes its boxes from the game or the map when either defines them,
  // and then ignores the lobby's, so those are what the preview shows and
  // nobody is offered the editor (issue #4194).
  const extent = mapExtent(displayMap);
  const { config: fileBoxes } = useZerokStartBoxes({
    enginePath,
    dataDir,
    game,
    mapName: mapMissing ? undefined : battle.map,
    extent,
    room: roomShape(
      players.map((r) => ({ ally: r.ally, bot: r.kind === "bot" })),
    ),
  });
  const fileAreas = fileBoxes ? areasFromConfig(fileBoxes) : null;
  const editBoxes = canEditBoxes && !fileAreas;

  // BAR sends the shapes its game will use in two hidden options, because the
  // lobby protocol only carries rectangles (issue #343). They are drawn in place
  // of the rectangles, which need the map's size to place, so a map that is not
  // installed keeps its rectangles.
  const barBoxes = useBarStartBoxes(
    battle.scriptTags,
    roomShape(players.map((r) => ({ ally: r.ally, bot: r.kind === "bot" })))
      .length,
  );
  const barAreas =
    boxMode && !fileAreas && barBoxes && extent
      ? arrangementAreas(barBoxes.arrangement, extent)
      : null;
  // A set is not the lobby's rectangles, so the editor starts empty over it. An
  // override is, because editing sends both together.
  const editorRects =
    barAreas && barBoxes?.source === "set" ? {} : battle.startRects;

  return (
    <div className="space-y-2">
      <MapCard
        map={displayMap}
        maps={maps}
        mapsLoading={mapsLoading}
        thumbs={thumbs}
        minimapUrl={minimap.url}
        startPositions={fileAreas ? [] : startPositions}
        minimapLoading={minimap.loading}
        markerColors={markerColors}
        // Wind and tidal come off the local render for an installed map, and
        // off the hub for one that is not here. The local one is an object
        // either way, empty until a render lands, so this asks whether it says
        // anything rather than whether it exists.
        env={
          saysAnything(minimap.env) ? minimap.env : (remoteEnv ?? minimap.env)
        }
        // Dim the base minimap while a terrain overlay is shown so the metal /
        // height layer reads clearly over it.
        dimBase={!!overlayUrl}
        onSelectMap={canChangeMap ? requestMapChange : onSuggestMap}
        selectLabel={
          canChangeMap
            ? pendingMap
              ? t`Changing map…`
              : t`Change map`
            : t`Suggest map`
        }
        overlayInteractive={editBoxes}
        overlay={
          <>
            {overlayUrl && (
              // Under the start boxes and pointer-transparent, so the editor's
              // drag surface and the picker button are unaffected.
              <MapOverlayImage src={overlayUrl} />
            )}
            {fileAreas ? (
              <StartPolygonOverlay areas={fileAreas} extent={extent} />
            ) : (
              <>
                {barAreas && (
                  <StartPolygonOverlay areas={barAreas} extent={extent} />
                )}
                {editBoxes ? (
                  <StartBoxEditor
                    rects={editorRects}
                    activeAlly={activeAlly}
                    onCommit={onSetBox}
                    onClear={onClearBox}
                  />
                ) : barAreas ? null : showBoxes ? (
                  <StartBoxOverlay rects={battle.startRects} />
                ) : null}
              </>
            )}
          </>
        }
        placeholder={
          mapMissing ? (
            <MissingMapBox
              battleId={battle.id}
              serverKey={serverKey}
              mapName={battle.map}
              onRescan={onRescan}
              picture={remoteLadder}
            />
          ) : undefined
        }
      />

      {canOverlay && <MapLayerToggle layer={layer} onChange={setLayer} />}
    </div>
  );
}

/** Whether a wind and tidal reading has any of the three numbers in it. */
function saysAnything(env: {
  minWind?: number;
  maxWind?: number;
  tidalStrength?: number;
}): boolean {
  return (
    env.minWind !== undefined ||
    env.maxWind !== undefined ||
    env.tidalStrength !== undefined
  );
}
