import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { useEffect, useMemo, useRef } from "react";
import {
  NOT_INSTALLED_PICTURE_CLASS,
  NotInstalledStripes,
} from "@/hub/assets/NotInstalledStripes";
import { drawHeatField, HEAT_EDGE_CLASS } from "@/lib/heatCanvas";
import { HEAT_KIND_OF_LAYER } from "@/lib/heatRamp";
import type { DemoInfo } from "../../bindings";
import { otherBuild } from "../../replayBuildOrders";
import {
  type BuildMark,
  CATEGORY_LABEL,
  CATEGORY_SHAPE,
  MARK_SHAPES,
  type MarkShape,
  NEUTRAL_SHAPE,
  NEUTRAL_TEAM_COLOUR,
  type StartDot,
  startDotName,
} from "../../replayMapLayers";
import {
  boxCanvasHeight,
  boxStyle,
  layerStyle,
  type MapZoom,
  toBox,
} from "../../replayMapView/zoom";
import { useMapZoom } from "../../useMapZoom";
import { useReplayMapLayers } from "../../useReplayMapLayers";
import { useReplayStartAreas } from "../../useReplayStartAreas";
import { useSeriesEmphasis } from "../../useSeriesEmphasis";
import { BattleArea, useBattleZoom } from "./ReplayBattleArea";
import { EventLayerCanvases, EventLayerNotes } from "./ReplayEventLayers";
import {
  FLAT_LAYERS,
  flatMapBox,
  HeatLegends,
  LayerSwitches,
  LayersHelp,
  MapHelp,
  MapZoomButtons,
  ReadNotes,
  ReplayMapLayout,
  ZoomHelp,
} from "./ReplayMapRail";
import { StartAreas, StartDotMark } from "./ReplayStartAreas";
import { StartUnitCanvas, StartUnitNotes } from "./ReplayStartUnitLayer";
import { ownedByTarget } from "./ReplayTimelineDock";
import { StoredListNote } from "./UnitListNotes";

/** How many pixels wide the marks are drawn at, before the page scales the
 *  canvas to the map's box. Twice the box's widest, so marks stay sharp on a
 *  high density screen. */
const MARKS_WIDTH = 768;

/** A mark's half width as a fraction of the map's width. A display choice:
 *  big enough to tell a square from a triangle, small enough that a base's
 *  buildings do not merge into one blot. */
const MARK_SIZE = 0.0075;

/** How much of a mark shows when another player is the emphasised one. */
const DIMMED = 0.18;

function drawMarks(
  canvas: HTMLCanvasElement,
  view: MapZoom,
  marks: readonly BuildMark[],
  colours: ReadonlyMap<number, string>,
  lit: (team: number | undefined) => boolean,
  dimming: boolean,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width, height } = canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const size = width * MARK_SIZE;
  const paths = new Map<MarkShape, Path2D>();
  // The emphasised player's marks go on last, so they are never under
  // somebody else's.
  const ordered = dimming
    ? [...marks].sort((a, b) => Number(lit(a.team)) - Number(lit(b.team)))
    : marks;
  for (const mark of ordered) {
    const shape = mark.category ? CATEGORY_SHAPE[mark.category] : NEUTRAL_SHAPE;
    let path = paths.get(shape);
    if (!path) {
      path = new Path2D(MARK_SHAPES[shape]);
      paths.set(shape, path);
    }
    const at = toBox(view, mark.left, mark.top);
    ctx.setTransform(size, 0, 0, size, at.x * width, at.y * height);
    ctx.globalAlpha = dimming && !lit(mark.team) ? DIMMED : 0.95;
    // A dark edge under the colour, so a mark reads on pale ground and on a
    // player colour close to the map's own.
    ctx.lineWidth = 0.5;
    ctx.strokeStyle = "rgba(9, 13, 22, 0.9)";
    ctx.stroke(path);
    ctx.fillStyle =
      (mark.team === undefined ? undefined : colours.get(mark.team)) ??
      NEUTRAL_TEAM_COLOUR;
    ctx.fill(path, "evenodd");
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
}

/** One real start position. A button, so it can be pointed at, tabbed to and
 *  pressed, and the rest of the page lights the same player. */
function StartDotButton({ dot }: { dot: StartDot }) {
  const { isLit, dimming, pointTo, focusOn, toggleSelected } =
    useSeriesEmphasis();
  const teams = [dot.team];
  const lit = isLit(teams);
  const { t } = useLingui();
  const name = startDotName(dot);
  const opening = dot.opening;
  const says = [
    name,
    dot.isMe ? t`you` : null,
    opening ? t`opened with ${opening}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <button
      type="button"
      data-team={dot.team}
      data-x={dot.x}
      data-z={dot.z}
      aria-label={t`Start position of ${says}`}
      aria-pressed={lit}
      onClick={() => toggleSelected(teams)}
      {...pointTo(teams)}
      {...focusOn(teams)}
      className={cn(
        "group absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full focus-visible:outline-none",
        lit ? "z-20" : "z-10",
      )}
      style={{ left: `${dot.left * 100}%`, top: `${dot.top * 100}%` }}
    >
      <StartDotMark dot={dot} lit={lit} dimming={dimming} />
      {lit && (
        <span className="pointer-events-none absolute bottom-full left-1/2 mb-0.5 w-max max-w-40 -translate-x-1/2 rounded bg-black/80 px-1.5 py-0.5 text-left text-[10px] leading-tight text-white">
          <span className="block font-medium">
            {dot.isMe ? t`${name} (you)` : name}
          </span>
          {dot.opening && (
            <span className="block">
              <Trans>Opened with {opening}</Trans>
            </span>
          )}
        </span>
      )}
    </button>
  );
}

/** The shapes the marks are drawn in, and what each stands for. */
function ShapeKey({ shapes }: { shapes: [MarkShape, string][] }) {
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {shapes.map(([shape, label]) => (
        <li key={label} className="flex items-center gap-1">
          <svg
            viewBox="-1.3 -1.3 2.6 2.6"
            className="size-3 fill-current"
            aria-hidden="true"
          >
            <path d={MARK_SHAPES[shape]} fillRule="evenodd" />
          </svg>
          {label}
        </li>
      ))}
    </ul>
  );
}

/**
 * The Heat mode of the replay's map card: the flat map with its layers (#1152),
 * where each player really started, where buildings were ordered, and how
 * thickly. The start boxes were here before and are one more layer. Everything
 * but the start boxes is gated on the `analytics.spatialLayers` profile key.
 *
 * The switches are in the rail beside the map, and the legend for each layer
 * that is on under them. Mount it under a `SeriesEmphasisProvider`: a start dot
 * lights its player on the chart and the roster, and they light the dot.
 */
export function ReplayMapHeat({
  info,
  replayPath,
  mapName,
  minimapUrl,
  heightmap,
  notInstalled,
  onPictureError,
}: {
  info: DemoInfo;
  replayPath: string | undefined;
  mapName: string;
  minimapUrl: string;
  /** The picture is the hub's, for a map not installed here, so it is striped. */
  notInstalled?: boolean;
  /** For a hub picture that fails to load. */
  onPictureError?: () => void;
  /** The heightmap's own size, which gives the map its shape and world size. */
  heightmap: { width?: number; height?: number } | null | undefined;
}) {
  const { t, i18n } = useLingui();
  const layers = useReplayMapLayers({
    info,
    replayPath,
    heightmap,
    shown: FLAT_LAYERS,
  });
  const {
    layersShown,
    on,
    ratio,
    world,
    colours,
    dots,
    ev,
    built,
    field,
    orderField,
    units,
    placed,
    categorised,
    usedCategories,
  } = layers;

  const emphasis = useSeriesEmphasis();
  const groundRef = useRef<HTMLDivElement | null>(null);
  const zoom = useMapZoom(groundRef, ratio);
  const { view } = zoom;
  useBattleZoom(zoom.zoomTo, world.worldWidth, world.worldHeight);
  const marksRef = useRef<HTMLCanvasElement | null>(null);
  const heatRef = useRef<HTMLCanvasElement | null>(null);
  const orderHeatRef = useRef<HTMLCanvasElement | null>(null);
  const marks = on.buildings ? (built?.marks ?? null) : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the emphasis state stands for isLit and dimming
  useEffect(() => {
    const canvas = marksRef.current;
    if (!canvas || !marks) return;
    drawMarks(
      canvas,
      view,
      marks,
      colours,
      (team) => team !== undefined && emphasis.isLit([team]),
      emphasis.dimming,
    );
  }, [marks, colours, emphasis.state, view]);
  useEffect(() => {
    const canvas = heatRef.current;
    if (canvas && field)
      drawHeatField(canvas, field, HEAT_KIND_OF_LAYER.density);
  }, [field]);
  useEffect(() => {
    const canvas = orderHeatRef.current;
    if (canvas && orderField)
      drawHeatField(canvas, orderField, HEAT_KIND_OF_LAYER.orderDensity);
  }, [orderField]);

  // The map's size in world units, which a Zero-K file's areas are placed in.
  const extent = useMemo(
    () => (layers.sized ? { x: world.worldWidth, z: world.worldHeight } : null),
    [layers.sized, world.worldWidth, world.worldHeight],
  );
  const startAreas = useReplayStartAreas({
    info,
    extent: on.startBoxes ? extent : null,
  });
  const [marksW, marksH] = [
    MARKS_WIDTH,
    boxCanvasHeight(view, MARKS_WIDTH, ratio),
  ];
  const groundBox = flatMapBox({ width: ratio, height: 1 });
  const recordedGame = units.recorded;
  const differentBuild = otherBuild(units.source);
  const differentBuildName = differentBuild?.name ?? "";

  return (
    <ReplayMapLayout
      map={
        // biome-ignore lint/a11y/useSemanticElements: a box that holds the map, which a fieldset would restyle.
        <div
          ref={groundRef}
          data-map-ground
          role="group"
          aria-label={t`Map of ${mapName}`}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: where keyboard focus lands to zoom the map with its keys.
          tabIndex={0}
          onKeyDown={(event) => {
            if (
              !event.defaultPrevented &&
              !ownedByTarget(event.target, event.key) &&
              zoom.onKey(event)
            ) {
              event.preventDefault();
            }
          }}
          style={groundBox.style}
          className={cn(
            "relative w-full overflow-hidden rounded-md border border-border/50 outline-none focus-visible:ring-2 focus-visible:ring-ring",
            groundBox.className,
            zoom.groundClass,
          )}
        >
          {/* The whole map at the zoom, so the minimap is drawn from its own
              pixels and a dot keeps its size. */}
          <div data-map-layer className="absolute" style={layerStyle(view)}>
            <img
              src={minimapUrl}
              alt={t`Minimap of ${mapName}`}
              draggable={false}
              onError={onPictureError}
              className={cn(
                "absolute inset-0 size-full object-fill",
                notInstalled && NOT_INSTALLED_PICTURE_CLASS,
              )}
            />
            {notInstalled && <NotInstalledStripes large />}
            {/* Orders cover most of a map and buildings a few patches of it,
                so the sparser layer goes on top where it can still be seen. */}
            {orderField && orderField.peak > 0 && (
              <canvas
                ref={orderHeatRef}
                data-layer="orderDensity"
                className={cn(
                  "pointer-events-none absolute inset-0 size-full",
                  HEAT_EDGE_CLASS,
                )}
              />
            )}
            {field && field.peak > 0 && (
              <canvas
                ref={heatRef}
                data-layer="density"
                className={cn(
                  "pointer-events-none absolute inset-0 size-full",
                  HEAT_EDGE_CLASS,
                )}
              />
            )}
            {on.startBoxes && <StartAreas set={startAreas} named />}
            {marks && marks.length > 0 && (
              <canvas
                ref={marksRef}
                width={marksW}
                height={marksH}
                data-layer="buildings"
                className="pointer-events-none absolute"
                style={boxStyle(view)}
              />
            )}
            <EventLayerCanvases
              ev={ev}
              colours={colours}
              worldWidth={world.worldWidth}
              worldHeight={world.worldHeight}
              view={view}
            />
            <StartUnitCanvas
              ev={ev}
              info={info}
              colours={colours}
              world={world}
              view={view}
            />
            {on.starts &&
              dots.map((dot) => <StartDotButton key={dot.team} dot={dot} />)}
            <BattleArea
              worldWidth={world.worldWidth}
              worldHeight={world.worldHeight}
            />
          </div>
          <MapZoomButtons zoom={zoom} />
        </div>
      }
      rail={
        <>
          <MapHelp
            about={t`About the map`}
            source="stream"
            detail={t`Start boxes come from the match setup.`}
          >
            <LayersHelp layers={layers} info={info} flat />
            <ZoomHelp />
          </MapHelp>

          {!layersShown && startAreas.areas.length > 0 && (
            <p className="text-xs text-muted-foreground">
              <Trans>Start boxes per team.</Trans>
            </p>
          )}

          {layersShown && (
            <div data-map-controls className="flex flex-col gap-3">
              <LayerSwitches layers={layers} only={FLAT_LAYERS} />
              <div data-map-notes className="flex flex-col gap-2">
                <EventLayerNotes ev={ev} />
                <StartUnitNotes ev={ev} info={info} />

                <ReadNotes layers={layers} />

                {on.buildings && placed > 0 && (
                  <>
                    {categorised ? (
                      <ShapeKey
                        shapes={usedCategories.map((category) => [
                          CATEGORY_SHAPE[category],
                          i18n._(CATEGORY_LABEL[category]),
                        ])}
                      />
                    ) : units.status === "loading" ? (
                      <p className="text-xs text-muted-foreground">
                        <Trans>Reading unit names…</Trans>
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        {units.source?.kind === "notInstalled" ||
                        units.source?.kind === "replay"
                          ? units.recorded
                            ? t`${recordedGame} is not installed, so nothing says what each building is for and every mark is the same shape.`
                            : t`This replay's game is not installed, so nothing says what each building is for and every mark is the same shape.`
                          : t`The units of this replay's game could not be read, so every mark is the same shape.`}
                      </p>
                    )}
                    {categorised && (
                      <StoredListNote
                        source={units.source}
                        subject={t`Shapes`}
                      />
                    )}
                    {categorised && differentBuild && (
                      <p className="text-xs text-amber-600 dark:text-amber-400">
                        <Trans>
                          This replay was played on {recordedGame}, which is not
                          installed. Shapes come from {differentBuildName}, a
                          different build, and may be wrong.
                        </Trans>
                      </p>
                    )}
                  </>
                )}

                <HeatLegends layers={layers} />
              </div>
            </div>
          )}
        </>
      }
    />
  );
}
