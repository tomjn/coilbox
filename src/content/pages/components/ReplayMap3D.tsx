import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Focus } from "lucide-react";
import {
  type ComponentProps,
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { HEAT_KIND_OF_LAYER } from "@/lib/heatRamp";
import type { MapScene3D } from "@/lib/mapScene";
import { useHeatmapLayer } from "@/lib/useHeatmapLayer";
import { fieldFromGrid } from "@/placement/terrain";
import { useHeightGrid } from "@/placement/useHeightGrid";
import { MapPreview3D } from "../../../mapconv/pages/components/MapPreview3D";
import {
  useMapDetailTexture,
  useMapSplats,
} from "../../../mapconv/pages/components/mapDetailTexture";
import type { ExpandBounds } from "../../../mapconv/pages/components/useExpandedFrame";
import type { DemoInfo, ReplayTrackUnitType } from "../../bindings";
import { useUnitsyncHeightField, useUnitsyncMapSkybox } from "../../config";
import type { WorldBox } from "../../replayBoxCount";
import { type GroundMarks, lookAtBox } from "../../replayMapView/groundMarks3d";
import { paramColours } from "../../replayMapView/states";
import type { PickedUnit } from "../../replayMapView/unitDots3d";
import type { ReplayTrackHandle } from "../../replayTrack";
import { useUnitMapBars } from "../../unitMapBars";
import {
  useUnitCircles,
  useUnitMapCloakRadius,
  useUnitMapShields,
} from "../../unitMapCircles";
import { useUnitMapDrawings } from "../../unitMapDrawings";
import { useUnitMapExplosions } from "../../unitMapExplosions";
import { useUnitMapFeatures } from "../../unitMapFeatures";
import { useUnitMapRings } from "../../unitMapRings";
import { useUnitMapStates } from "../../unitMapStates";
import {
  useUnitMapBuilderLines,
  useUnitMapTargetLines,
} from "../../unitMapTargets";
import { useViewAs } from "../../unitMapViewAs";
import { useGroundBox3d } from "../../useGroundBox3d";
import { useMatchClock } from "../../useMatchClock";
import { useReplayBattles } from "../../useReplayBattles";
import { useReplayChat } from "../../useReplayChat";
import { useReplayFeatures3d } from "../../useReplayFeatures3d";
import { useReplayMapLayers } from "../../useReplayMapLayers";
import { useUnitDots3d } from "../../useUnitDots3d";
import { useUnitMapIcons } from "../../useUnitMapIcons";
import { useUnitMapStyles } from "../../useUnitMapStyles";
import { useUnitPicking3d } from "../../useUnitPicking3d";
import { RailSwitch } from "./RailSwitch";
import { BoxCountPanel } from "./ReplayBoxCount";
import { EventLayerNotes } from "./ReplayEventLayers";
import {
  HeatLegends,
  LayerSwitches,
  LayersHelp,
  MAP_VIEW_HEIGHT,
  MapHelp,
  ReadNotes,
  ReplayMapLayout,
  SCENE_LAYERS,
} from "./ReplayMapRail";
import {
  ownerWords,
  placeName,
  RingKey,
  StateKey,
  useChosenRings,
} from "./ReplayMapUnits";
import {
  type ChosenUnit,
  SelectedUnitCard,
  useUnitLife,
} from "./ReplaySelectedUnit";
import { ViewAsChoice } from "./ReplayViewAs";

/** What `MapPreview3D` needs besides the scene hook and the sky. */
export type Preview3D = Omit<
  ComponentProps<typeof MapPreview3D>,
  | "onScene"
  | "worldWidth"
  | "worldHeight"
  | "className"
  | "skyboxSrc"
  | "detailSrc"
  | "splats"
>;

/** Set by `ReplayDetailPage` on its content area and by `ReplayTimelineDock`
 *  on the dock. */
const REPLAY_CONTENT_ATTRIBUTE = "data-replay-content";
const REPLAY_DOCK_ATTRIBUTE = "data-replay-dock";

const NO_TEAMS: ReplayTrackHandle["header"]["teams"] = [];
const NO_UNIT_DEFS: readonly string[] = [];
const NO_PARAMS: readonly string[] = [];
const NO_UNIT_TYPES: readonly ReplayTrackUnitType[] = [];
const NO_BATTLES: GroundMarks["battles"] = [];

/**
 * The 3D mode of the replay's map card: the map as terrain, with the 3D view's
 * own options (water, wireframe, fullscreen) on the view itself. The layers
 * that paint on the ground, the two densities and deaths or damage, have their
 * switches and legends in the rail, and read through the time window.
 *
 * The recorded units stand on the terrain as the game's map icons in their
 * team's colour, at the page's match clock, and as dots where there is none. They are drawn from `track`, the handle the card
 * holds open for the flat map too.
 *
 * Pointing at a unit names it and clicking one chooses it, as on the flat map
 * (#5740). The choice is the card's, so it holds in both modes, and its card
 * is in the rail here too. A drag orbits the camera and chooses nothing.
 *
 * The battle going on is outlined on the ground, and choosing a battle moves
 * the camera to look at its area. What the players drew lies on the ground.
 * Shift and a drag draws the card's box, which the rail counts as the flat
 * map's does. A button takes the camera back to where it opened (#5741).
 *
 * The map's trees and rocks stand on the ground as their models, and a wreck
 * as the dead unit's, each there for as long as the match had it (#5840). A
 * switch in the rail hides the trees and rocks and keeps the wrecks.
 */
export function ReplayMap3D({
  info,
  replayPath,
  mapName,
  enginePath,
  dataDir,
  heightmap,
  preview,
  track,
  chosen = null,
  onChoose,
  box = null,
  onBox,
}: {
  info: DemoInfo;
  replayPath: string | undefined;
  mapName: string;
  enginePath: string | undefined;
  dataDir: string | undefined;
  heightmap: { width?: number; height?: number } | null | undefined;
  preview: Preview3D;
  /** The open track once the match clock has its range, else null and no units
   *  are drawn. */
  track: ReplayTrackHandle | null;
  /** The unit chosen on the Units map, whose range rings stand on the ground
   *  here. */
  chosen?: ChosenUnit | null;
  /** Chooses the unit clicked here, or none for a click on empty ground. */
  onChoose?: (chosen: ChosenUnit | null) => void;
  /** The box drawn with Shift here or on the Units map. */
  box?: WorldBox | null;
  /** Holds the box drawn here, or none when it is cleared. */
  onBox?: (box: WorldBox | null) => void;
}) {
  const { t } = useLingui();
  const { clock } = useMatchClock();
  const layers = useReplayMapLayers({
    info,
    replayPath,
    heightmap,
    shown: SCENE_LAYERS,
  });
  const { ev, field, orderField, world } = layers;
  const skybox = useUnitsyncMapSkybox(enginePath, dataDir, mapName);
  const detailSrc = useMapDetailTexture({ enginePath, dataDir, mapName });
  const splats = useMapSplats({ enginePath, dataDir, mapName });

  const [handle, setHandle] = useState<MapScene3D | null>(null);

  // Maximised, the view fills the page's content area above the timeline dock,
  // so the app's bars stay and the clock can still be played and scrubbed.
  const frameRef = useRef<HTMLDivElement | null>(null);
  const expandBounds = useMemo<ExpandBounds>(() => {
    const content = () =>
      frameRef.current?.closest(`[${REPLAY_CONTENT_ATTRIBUTE}]`) ?? null;
    return {
      content,
      below: () =>
        content()?.querySelector(`[${REPLAY_DOCK_ATTRIBUTE}]`) ?? null,
    };
  }, []);
  // One 3D layer for each density, so two on at once are both on the terrain,
  // each in its own ramp. Layers at one depth are drawn in the order they were
  // made, so orders go first and the sparser buildings sit on top of them.
  useHeatmapLayer(handle, orderField, HEAT_KIND_OF_LAYER.orderDensity);
  useHeatmapLayer(handle, field, HEAT_KIND_OF_LAYER.density);
  useHeatmapLayer(handle, ev.field, HEAT_KIND_OF_LAYER.deaths);
  useHeatmapLayer(handle, ev.damageField, HEAT_KIND_OF_LAYER.damage);

  // The dots stand on the map's own 16 bit heights, which the terrain's
  // displacement picture only approximates. Without them there are no dots,
  // because a dot at a guessed height would sit inside a hill.
  const heightField = useUnitsyncHeightField(enginePath, dataDir, mapName);
  const heights = useHeightGrid(
    heightField.url ?? undefined,
    heightField.data?.width,
    heightField.data?.height,
  );
  const ground = useMemo(
    () =>
      heights.grid && world.worldWidth > 0 && world.worldHeight > 0
        ? {
            field: fieldFromGrid(heights.grid),
            worldWidth: world.worldWidth,
            worldHeight: world.worldHeight,
            minHeight: preview.minHeight,
            maxHeight: preview.maxHeight,
          }
        : null,
    [
      heights.grid,
      world.worldWidth,
      world.worldHeight,
      preview.minHeight,
      preview.maxHeight,
    ],
  );
  const teams = useUnitMapStyles(
    info,
    replayPath,
    track?.header.teams ?? NO_TEAMS,
  );
  const icons = useUnitMapIcons(
    info,
    track?.header.unitDefs ?? NO_UNIT_DEFS,
    track !== null,
  );
  // The flat map's Explosions switch, so a choice there holds here too.
  const [explosions] = useUnitMapExplosions();
  // And its States switch.
  const [statesOn] = useUnitMapStates();
  const [bars] = useUnitMapBars();
  // And its Targets and Builder work switches, and the unit chosen there.
  const [weaponLines] = useUnitMapTargetLines();
  const [builderLines] = useUnitMapBuilderLines();
  const chosenSerial = chosen?.serial ?? null;
  const targets = useMemo(
    () => ({
      weapons: weaponLines,
      builders: builderLines,
      selected: chosenSerial,
    }),
    [weaponLines, builderLines, chosenSerial],
  );
  const params = track?.header.unitParams ?? NO_PARAMS;
  const colours = useMemo(() => paramColours(params), [params]);
  // And its Rings switch, round the unit chosen there.
  const [ringsOn] = useUnitMapRings();
  const rings = useChosenRings(track?.header ?? null, chosen, ringsOn);
  // And its Shields and Cloak radius switches.
  const [shieldsOn] = useUnitMapShields();
  const [cloakOn] = useUnitMapCloakRadius();
  const circles = useUnitCircles(
    track?.header.unitTypes ?? NO_UNIT_TYPES,
    shieldsOn,
    cloakOn,
  );
  // The ring goes round the unit the pointer is on, or the chosen one.
  const [pointed, setPointed] = useState<PickedUnit | null>(null);
  const named = pointed ?? chosen;
  const nameRef = useRef<HTMLParagraphElement | null>(null);
  const onRing = useCallback(
    (ring: Parameters<typeof placeName>[2], overlay: HTMLCanvasElement) =>
      placeName(nameRef.current, overlay, ring),
    [],
  );
  const onHighlightLost = useCallback(() => setPointed(null), []);
  // The flat map's Drawings switch, and the page's battles.
  const [drawingsOn] = useUnitMapDrawings();
  const chat = useReplayChat(replayPath ?? "");
  const drawings = drawingsOn ? chat.drawings : null;
  const battles = useReplayBattles();
  const spans = battles?.spans ?? NO_BATTLES;
  const marks = useMemo<GroundMarks>(
    () => ({
      drawings,
      battles: spans,
      battleLabel: (number) => t`Battle ${number}`,
      box,
    }),
    [drawings, spans, box, t],
  );
  const highlight = named?.serial ?? null;
  const ringed = useMemo(
    () => ({ highlight, onRing, onHighlightLost }),
    [highlight, onRing, onHighlightLost],
  );
  // And its View as choice, which is in this rail too.
  const viewAs = useViewAs(track);
  const [sceneryOn, setSceneryOn] = useUnitMapFeatures();
  const features = useReplayFeatures3d(
    handle,
    track,
    ground,
    info,
    enginePath,
    dataDir,
    mapName,
    sceneryOn,
  );
  const picker = useUnitDots3d(
    handle,
    track,
    teams,
    ground,
    icons,
    explosions,
    statesOn ? colours : null,
    bars,
    rings,
    circles,
    targets,
    ringed,
    marks,
    viewAs,
    features,
  );
  useGroundBox3d(handle, ground, (next) => onBox?.(next));
  // Only a new request moves the camera, so a view that opens later keeps
  // its own.
  const focus = battles?.focus ?? null;
  const seen = useRef(focus?.n ?? 0);
  useEffect(() => {
    if (!focus || focus.n === seen.current) return;
    if (!handle?.controls || !ground) return;
    seen.current = focus.n;
    const span = spans[focus.index];
    if (span) {
      lookAtBox(
        handle.camera,
        handle.controls,
        span.area,
        ground,
        handle.scale,
      );
    }
  }, [focus, spans, handle, ground]);
  useUnitPicking3d(
    handle,
    picker,
    (found) =>
      setPointed((was) =>
        was?.serial === found?.serial ? was : (found ?? null),
      ),
    (found) => onChoose?.(found ? { ...found, frame: clock.frame } : null),
  );
  const header = track?.header ?? null;
  // Above the ringed unit, in the view's own box so it goes full screen with
  // it, placed after each picture so it follows the unit.
  const nameHost = handle?.renderer?.domElement?.parentElement ?? null;
  const name =
    named && header
      ? `${header.unitDefs[named.def] ?? t`unknown unit`}, ${ownerWords(header, named.team)}`
      : "";

  return (
    <ReplayMapLayout
      map={
        // biome-ignore lint/a11y/useSemanticElements: a box that holds the map, which a fieldset would restyle.
        <div
          ref={frameRef}
          role="group"
          aria-label={t`Recorded match in 3D`}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: where keyboard focus lands so Escape lets the chosen unit go.
          tabIndex={0}
          onKeyDown={(event) => {
            // The box goes first, then the chosen unit.
            if (event.key === "Escape" && box) {
              event.preventDefault();
              event.stopPropagation();
              onBox?.(null);
              return;
            }
            if (event.key === "Escape" && chosen) {
              event.preventDefault();
              event.stopPropagation();
              onChoose?.(null);
            }
          }}
          data-map-3d
          style={{ "--map-view-height": MAP_VIEW_HEIGHT } as CSSProperties}
          className="relative h-(--map-view-height) w-full overflow-hidden rounded-md border border-border bg-gradient-to-b from-muted/20 to-muted/40 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <MapPreview3D
            {...preview}
            framed={false}
            mapTools={false}
            skyboxSrc={skybox.dataUrl}
            detailSrc={detailSrc}
            splats={splats}
            worldWidth={world.worldWidth || 1}
            worldHeight={world.worldHeight || 1}
            expandBounds={expandBounds}
            onScene={setHandle}
          />
          {nameHost &&
            createPortal(
              <p
                ref={nameRef}
                data-testid="recorded-unit-name"
                style={{ visibility: "hidden" }}
                className="pointer-events-none absolute left-0 top-0 max-w-[80%] rounded-md border border-border bg-popover px-2 py-1 text-xs font-medium text-popover-foreground shadow-md empty:hidden"
              >
                {name}
              </p>,
              nameHost,
            )}
          {nameHost &&
            handle?.controls &&
            createPortal(
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t`Show the whole map`}
                title={t`Show the whole map`}
                onClick={() => handle.controls.reset()}
                className="absolute right-2 top-2 z-30 size-7 bg-background/80 shadow-sm"
              >
                <Focus className="size-4" />
              </Button>,
              nameHost,
            )}
        </div>
      }
      rail={
        <>
          <MapHelp
            about={t`About the 3D map`}
            source="stream"
            detail={t`The terrain comes from the map's own height data.`}
          >
            <LayersHelp layers={layers} info={info} flat={false} />
          </MapHelp>
          {track && <ViewAsChoice handle={track} />}
          <ToggleGroup
            type="multiple"
            variant="outline"
            size="sm"
            spacing={1}
            aria-label={t`Marks on the 3D map`}
            className="w-full flex-wrap items-stretch @xl:flex-col @xl:flex-nowrap"
            value={sceneryOn ? ["mapFeatures"] : []}
            onValueChange={(picked) =>
              setSceneryOn(picked.includes("mapFeatures"))
            }
          >
            <RailSwitch value="mapFeatures">
              <Trans>Map features</Trans>
            </RailSwitch>
          </ToggleGroup>
          <div data-map-controls className="flex flex-col gap-3">
            <LayerSwitches layers={layers} only={SCENE_LAYERS} />
            <div data-map-notes className="flex flex-col gap-2">
              <EventLayerNotes ev={ev} />
              <ReadNotes layers={layers} />
              <HeatLegends layers={layers} />
              {statesOn && <StateKey names={params} colours={colours} />}
              <RingKey rings={rings} />
            </div>
          </div>
          {track && chosen && (
            <ChosenCard
              key={chosen.serial}
              handle={track}
              info={info}
              chosen={chosen}
              onClear={() => onChoose?.(null)}
            />
          )}
          {track && (
            <BoxCountPanel
              handle={track}
              info={info}
              box={box}
              styles={teams}
              onClear={() => onBox?.(null)}
            />
          )}
        </>
      }
    />
  );
}

/** The chosen unit's card, as the flat map's rail has it. */
function ChosenCard({
  handle,
  info,
  chosen,
  onClear,
}: {
  handle: ReplayTrackHandle;
  info: DemoInfo;
  chosen: ChosenUnit;
  onClear: () => void;
}) {
  const life = useUnitLife(handle, chosen);
  return (
    <SelectedUnitCard
      handle={handle}
      info={info}
      chosen={chosen}
      life={life}
      owner={(team) => ownerWords(handle.header, team)}
      onClear={onClear}
    />
  );
}
