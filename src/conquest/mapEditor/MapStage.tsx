import { useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type Ref,
  useImperativeHandle,
  useMemo,
  useRef,
} from "react";
import { conquestMapUrl } from "@/lib/assetUrl";
import { layerStyle, toMap } from "../../content/replayMapView/zoom";
import { MAP_BUTTONS_ATTRIBUTE, useMapZoom } from "../../content/useMapZoom";
import type { ResolvedManifest } from "../handmade/manifest";
import type { HandmadeMapParts } from "../handmade/read";
import { NEUTRAL } from "../model";
import { type DrawnKind, drawnLinks, type Pair, pairKey } from "./links";
import {
  clampPoint,
  isPaintedProvince,
  locationPoint,
  type Point,
} from "./locations";
import { modelLabel, tickAngle } from "./models";

/** The closest the stage zooms, as times the whole map. A starting value, to
 * judge on screen. */
export const STAGE_MAX_ZOOM = 8;

/** A location nobody owns, as the map preview draws one. */
const NEUTRAL_COLOR = "#94a3b8";

/** How far one arrow key pans, as a share of the stage. */
const ARROW_PAN = 0.1;

/** How many grid squares a starmap's plane has along its longer side. */
const GRID_STEPS = 16;

/** How far in pixels a press on a marker must move before it is a drag and not
 * a click. A starting value, to judge on screen. */
const DRAG_SLOP = 3;

/** How wide in pixels the invisible target around a link's line is. A starting
 * value, to judge on screen. */
const LINE_HIT = 12;

/** How each kind of link is drawn. A border is faint, a crossing is dashed, a
 * road is solid and heavy, a blocked border is red and dotted, and a lane is
 * a plain line on a starmap. */
function lineStyle(kind: DrawnKind, space: boolean) {
  switch (kind) {
    case "border":
      return { stroke: "#f8fafc", opacity: 0.45, width: 1, dash: undefined };
    case "crossing":
      return { stroke: "#f8fafc", opacity: 0.9, width: 2, dash: "6 4" };
    case "road":
      return { stroke: "#f8fafc", opacity: 0.9, width: 3, dash: undefined };
    case "blocked":
      return { stroke: "#f87171", opacity: 0.9, width: 2, dash: "2 5" };
    case "lane":
      return {
        stroke: space ? "#64748b" : "#f8fafc",
        opacity: 0.9,
        width: 2,
        dash: undefined,
      };
  }
}

/** Something with a point of its own that can be dragged: a location, or a
 * placed model by its index in the manifest's `models`. */
export type StageTarget =
  | { kind: "location"; id: string }
  | { kind: "model"; index: number };

/** What is picked on the stage: a location, a placed model, or the link between
 * two locations. */
export type StageSelection =
  | StageTarget
  | { kind: "link"; a: string; b: string }
  | null;

/** The tools on the rail. */
export type StageTool = "select" | "location" | "link" | "model";

/** Whether two targets are the same location or the same model. */
export const sameTarget = (a: StageTarget, b: StageTarget): boolean =>
  a.kind === "location"
    ? b.kind === "location" && a.id === b.id
    : b.kind === "model" && a.index === b.index;

/** A location or model shown away from where the map has it, while it is
 * dragged or moved with the arrow keys. */
export interface StagePreview {
  target: StageTarget;
  pos: Point;
}

/** What the page can ask of the stage. */
export interface StageHandle {
  /** The map point in the middle of what the stage shows. */
  center(): Point;
}

interface Marker {
  id: string;
  name: string;
  x: number;
  y: number;
  color: string;
  /** False for a province the paint fixes. */
  movable: boolean;
}

/** A placed model's marker. */
interface ModelMarker {
  index: number;
  name: string;
  x: number;
  y: number;
  rotation: number | undefined;
}

/** What a press on a marker has done so far. */
interface Drag {
  target: StageTarget;
  pointerId: number;
  /** The target's point and the pointer's, in map units, when it began. */
  from: Point;
  origin: Point;
  startClient: Point;
  moved: boolean;
  last: Point;
}

/**
 * The map from above: the picture or a starmap's plane, the regions and links
 * over it, and a button for each location. Dragging pans, the wheel zooms
 * about the pointer, and the markers, names and lines keep their size on
 * screen at every zoom.
 */
export function MapStage({
  id,
  manifest,
  parts,
  selection,
  onSelect,
  tool,
  preview,
  linkFrom,
  onPlace,
  onPick,
  onPreview,
  onMove,
  stageRef,
}: {
  id: string;
  manifest: ResolvedManifest;
  /** The reader's regions and links, when the map on disk could be read. */
  parts?: HandmadeMapParts;
  selection: StageSelection;
  onSelect: (selection: StageSelection) => void;
  tool: StageTool;
  preview: StagePreview | null;
  /** The location the Link tool has chosen first, if any. */
  linkFrom: string | null;
  /** The Location tool or the Model tool was clicked at this map point. */
  onPlace: (at: Point) => void;
  /** The Link tool was used on this location. */
  onPick: (id: string) => void;
  /** A marker is being dragged, or null when the drag was cancelled. */
  onPreview: (next: StagePreview | null) => void;
  /** A drag of a marker ended here. */
  onMove: (target: StageTarget, at: Point) => void;
  stageRef?: Ref<StageHandle>;
}) {
  const { t } = useLingui();
  const { width, height } = manifest.size;
  const ground = useRef<HTMLDivElement>(null);
  const zoom = useMapZoom(ground, width / height, { maxZoom: STAGE_MAX_ZOOM });
  const space = manifest.kind === "space";
  const picture = manifest.files.picture;
  const drag = useRef<Drag | null>(null);

  /** The map point under a point on the screen. */
  const mapPoint = (clientX: number, clientY: number): Point => {
    const box = ground.current?.getBoundingClientRect();
    const at = toMap(
      zoom.view,
      (clientX - (box?.left ?? 0)) / (box?.width || 1),
      (clientY - (box?.top ?? 0)) / (box?.height || 1),
    );
    return [at.x * width, at.y * height];
  };

  useImperativeHandle(stageRef, () => ({
    center: () => {
      const at = toMap(zoom.view, 0.5, 0.5);
      return clampPoint(manifest, [at.x * width, at.y * height]);
    },
  }));

  const borders = useMemo<Pair[]>(() => parts?.borders ?? [], [parts]);
  const drawn = useMemo(() => {
    const factionColor = new Map(manifest.factions.map((f) => [f.id, f.color]));
    const colorOf = (owner: string | undefined) =>
      owner === undefined || owner === NEUTRAL
        ? NEUTRAL_COLOR
        : (factionColor.get(owner) ?? NEUTRAL_COLOR);
    const nodePos = new Map(parts?.nodes.map((n) => [n.id, n.pos]));
    const markers: Marker[] = [];
    for (const p of manifest.provinces) {
      // A province with no anchor sits where the reader put it, once it has
      // been painted.
      const pos = p.anchor ?? nodePos.get(p.id);
      if (!pos) continue;
      markers.push({
        id: p.id,
        name: p.name,
        x: pos[0],
        y: pos[1],
        color: colorOf(p.owner),
        movable: !isPaintedProvince(manifest, p.id),
      });
    }
    for (const l of manifest.locations) {
      markers.push({
        id: l.id,
        name: l.name,
        x: l.pos[0],
        y: l.pos[1],
        color: colorOf(l.owner),
        movable: true,
      });
    }
    for (const m of markers) {
      if (preview?.target.kind === "location" && preview.target.id === m.id) {
        [m.x, m.y] = preview.pos;
      }
    }
    const models: ModelMarker[] = manifest.models.map((placed, index) => {
      const shown =
        preview?.target.kind === "model" && preview.target.index === index
          ? preview.pos
          : placed.pos;
      return {
        index,
        name: modelLabel(placed.model),
        x: shown[0],
        y: shown[1],
        rotation: placed.rotation,
      };
    });
    const at = new Map(markers.map((m) => [m.id, m]));
    // Drawn from the manifest and the pairs that touch, so a change to a link
    // shows before the map is read again.
    const lines = drawnLinks(manifest, borders).flatMap(({ a, b, kind }) => {
      const from = at.get(a);
      const to = at.get(b);
      if (!from || !to) return [];
      return [{ key: pairKey(a, b), a, b, from, to, kind }];
    });
    const outlines = (parts?.nodes ?? []).flatMap((n) =>
      (n.outline ?? []).map((ring, i) => ({
        key: `${n.id}:${i}`,
        points: ring.map(([x, y]) => `${x},${y}`).join(" "),
        color: colorOf(n.owner),
        owned: n.owner !== NEUTRAL,
      })),
    );
    return { markers, models, lines, outlines };
  }, [manifest, parts, borders, preview]);

  const grid = useMemo(() => {
    if (!space) return [];
    const step = Math.max(width, height) / GRID_STEPS;
    const lines: {
      key: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }[] = [];
    for (let x = step; x < width; x += step) {
      lines.push({ key: `x${x}`, x1: x, y1: 0, x2: x, y2: height });
    }
    for (let y = step; y < height; y += step) {
      lines.push({ key: `y${y}`, x1: 0, y1: y, x2: width, y2: y });
    }
    return lines;
  }, [space, width, height]);

  const beginDrag = (
    event: PointerEvent<HTMLButtonElement>,
    target: StageTarget,
    from: Point | undefined,
  ) => {
    if (event.button !== 0 || tool !== "select") return;
    onSelect(target);
    if (!from) return;
    drag.current = {
      target,
      pointerId: event.pointerId,
      from,
      origin: mapPoint(event.clientX, event.clientY),
      startClient: [event.clientX, event.clientY],
      moved: false,
      last: from,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The drag still works while the pointer stays over the marker.
    }
  };

  const moveDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointerId) return;
    if (
      !d.moved &&
      Math.hypot(
        event.clientX - d.startClient[0],
        event.clientY - d.startClient[1],
      ) < DRAG_SLOP
    ) {
      return;
    }
    d.moved = true;
    const now = mapPoint(event.clientX, event.clientY);
    d.last = clampPoint(manifest, [
      d.from[0] + now[0] - d.origin[0],
      d.from[1] + now[1] - d.origin[1],
    ]);
    onPreview({ target: d.target, pos: d.last });
  };

  const endDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointerId) return;
    drag.current = null;
    if (d.moved) onMove(d.target, d.last);
  };

  const cancelDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointerId) return;
    drag.current = null;
    if (d.moved) onPreview(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const pan: Record<string, [number, number]> = {
      ArrowLeft: [ARROW_PAN, 0],
      ArrowRight: [-ARROW_PAN, 0],
      ArrowUp: [0, ARROW_PAN],
      ArrowDown: [0, -ARROW_PAN],
    };
    const by = pan[event.key];
    if (by && selection === null) {
      event.preventDefault();
      const [dx, dy] = by;
      zoom.pan(dx, dy);
      return;
    }
    if (zoom.onKey(event)) event.preventDefault();
  };

  const selectedId = selection?.kind === "location" ? selection.id : undefined;
  const selectedLink =
    selection?.kind === "link" ? pairKey(selection.a, selection.b) : undefined;
  const selectedModel =
    selection?.kind === "model" ? selection.index : undefined;
  /** Whether a click on the stage places something with the tool on. */
  const places = tool === "location" || tool === "model";
  /** Select a link, unless a tool is on that a click places with. */
  const pickLine = (event: MouseEvent, a: string, b: string) => {
    if (places) return;
    event.stopPropagation();
    onSelect({ kind: "link", a, b });
  };

  return (
    <div
      ref={ground}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the stage takes focus so the arrow keys and + and - pan and zoom it
      tabIndex={0}
      role="application"
      aria-label={t`Map`}
      onKeyDown={onKeyDown}
      onClick={(event) => {
        if (places) {
          onPlace(clampPoint(manifest, mapPoint(event.clientX, event.clientY)));
        } else if (tool === "select") {
          onSelect(null);
        }
      }}
      className={cn(
        "relative min-h-0 flex-1 overflow-hidden rounded-md border border-border/50 bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring",
        zoom.groundClass,
        places && "cursor-crosshair",
      )}
    >
      <div className="absolute" style={layerStyle(zoom.view)}>
        {!space && picture ? (
          <img
            src={conquestMapUrl(id, picture)}
            alt=""
            draggable={false}
            className="absolute inset-0 size-full select-none"
          />
        ) : null}
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 size-full"
          aria-hidden
        >
          {space && (
            <>
              <rect width={width} height={height} fill="#05070f" />
              {grid.map((g) => (
                <line
                  key={g.key}
                  x1={g.x1}
                  y1={g.y1}
                  x2={g.x2}
                  y2={g.y2}
                  stroke="#1e293b"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </>
          )}
          {drawn.outlines.map((o) => (
            <polygon
              key={o.key}
              points={o.points}
              fill={o.owned ? o.color : "none"}
              fillOpacity={0.25}
              stroke="#f8fafc"
              strokeOpacity={0.85}
              strokeWidth={1.5}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {drawn.lines.map((l) => {
            const style = lineStyle(l.kind, space);
            const picked = l.key === selectedLink;
            return (
              <g key={l.key}>
                <line
                  x1={l.from.x}
                  y1={l.from.y}
                  x2={l.to.x}
                  y2={l.to.y}
                  stroke={picked ? "#38bdf8" : style.stroke}
                  strokeOpacity={picked ? 1 : style.opacity}
                  strokeWidth={picked ? style.width + 1 : style.width}
                  strokeDasharray={style.dash}
                  vectorEffect="non-scaling-stroke"
                />
                {/* biome-ignore lint/a11y/noStaticElementInteractions: a click on the line selects the link, and the button at its middle is the keyboard route */}
                <line
                  x1={l.from.x}
                  y1={l.from.y}
                  x2={l.to.x}
                  y2={l.to.y}
                  stroke="transparent"
                  strokeWidth={LINE_HIT}
                  pointerEvents="stroke"
                  vectorEffect="non-scaling-stroke"
                  className="cursor-pointer"
                  onClick={(event) => pickLine(event, l.a, l.b)}
                />
              </g>
            );
          })}
        </svg>
        {drawn.lines.map((l) => {
          const picked = l.key === selectedLink;
          const first = l.from.name;
          const second = l.to.name;
          return (
            <button
              key={l.key}
              type="button"
              {...{ [MAP_BUTTONS_ATTRIBUTE]: "" }}
              aria-label={t`Link between ${first} and ${second}`}
              aria-pressed={picked}
              onClick={(event) => {
                event.stopPropagation();
                onSelect({ kind: "link", a: l.a, b: l.b });
              }}
              className={cn(
                "absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
              )}
              style={{
                left: `${((l.from.x + l.to.x) / 2 / width) * 100}%`,
                top: `${((l.from.y + l.to.y) / 2 / height) * 100}%`,
              }}
            >
              <span
                className={cn(
                  "size-2.5 rounded-full border",
                  picked
                    ? "border-primary bg-primary"
                    : "border-border bg-background/90",
                )}
                aria-hidden
              />
            </button>
          );
        })}
        {drawn.markers.map((m) => {
          const selected =
            tool === "link" ? m.id === linkFrom : m.id === selectedId;
          return (
            <button
              key={m.id}
              type="button"
              {...{ [MAP_BUTTONS_ATTRIBUTE]: "" }}
              aria-pressed={selected}
              onPointerDown={(event) =>
                beginDrag(
                  event,
                  { kind: "location", id: m.id },
                  m.movable ? locationPoint(manifest, m.id) : undefined,
                )
              }
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={cancelDrag}
              onClick={(event) => {
                event.stopPropagation();
                if (tool === "link") onPick(m.id);
                else onSelect({ kind: "location", id: m.id });
              }}
              className={cn(
                "absolute flex min-h-6 min-w-6 -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "border-primary bg-primary text-primary-foreground ring-2 ring-primary/50"
                  : "border-border bg-background/90 text-foreground hover:bg-background",
              )}
              style={{
                left: `${(m.x / width) * 100}%`,
                top: `${(m.y / height) * 100}%`,
              }}
            >
              <span
                className="size-2.5 shrink-0 rounded-full border border-black/30"
                style={{ background: m.color }}
                aria-hidden
              />
              {m.name}
            </button>
          );
        })}
        {drawn.models.map((m) => {
          const selected = m.index === selectedModel;
          return (
            <button
              key={m.index}
              type="button"
              {...{ [MAP_BUTTONS_ATTRIBUTE]: "" }}
              aria-label={m.name}
              aria-pressed={selected}
              onPointerDown={(event) =>
                beginDrag(
                  event,
                  { kind: "model", index: m.index },
                  manifest.models[m.index]?.pos,
                )
              }
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={cancelDrag}
              onClick={(event) => {
                event.stopPropagation();
                if (tool !== "link") {
                  onSelect({ kind: "model", index: m.index });
                }
              }}
              className={cn(
                "absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "border-primary bg-amber-300 ring-2 ring-primary/50"
                  : "border-amber-600 bg-amber-200/90 hover:bg-amber-200",
              )}
              style={{
                left: `${(m.x / width) * 100}%`,
                top: `${(m.y / height) * 100}%`,
              }}
            >
              {/* The tick points to the bottom of the map at a rotation of 0. */}
              <svg
                viewBox="-12 -12 24 24"
                className="pointer-events-none size-full"
                style={{ transform: `rotate(${tickAngle(m.rotation)}deg)` }}
                aria-hidden
              >
                <circle r={3} fill="#78350f" />
                <line
                  x1={0}
                  y1={0}
                  x2={0}
                  y2={10}
                  stroke="#78350f"
                  strokeWidth={3}
                  strokeLinecap="round"
                />
              </svg>
            </button>
          );
        })}
      </div>
      <div
        {...{ [MAP_BUTTONS_ATTRIBUTE]: "" }}
        className="absolute right-2 bottom-2 flex flex-col gap-1"
      >
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label={t`Zoom in`}
          title={t`Zoom in`}
          onClick={(event) => {
            event.stopPropagation();
            zoom.zoomIn();
          }}
        >
          <ZoomIn className="size-4" aria-hidden />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label={t`Zoom out`}
          title={t`Zoom out`}
          onClick={(event) => {
            event.stopPropagation();
            zoom.zoomOut();
          }}
        >
          <ZoomOut className="size-4" aria-hidden />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label={t`Fit`}
          title={t`Fit`}
          onClick={(event) => {
            event.stopPropagation();
            zoom.showWhole();
          }}
        >
          <Maximize className="size-4" aria-hidden />
        </Button>
      </div>
    </div>
  );
}
