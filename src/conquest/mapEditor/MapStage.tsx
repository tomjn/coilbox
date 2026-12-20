import { useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { type KeyboardEvent, useMemo, useRef } from "react";
import { conquestMapUrl } from "@/lib/assetUrl";
import { layerStyle, panBy } from "../../content/replayMapView/zoom";
import { MAP_BUTTONS_ATTRIBUTE, useMapZoom } from "../../content/useMapZoom";
import type { ResolvedManifest } from "../handmade/manifest";
import type { HandmadeMapParts } from "../handmade/read";
import { NEUTRAL } from "../model";

/** The closest the stage zooms, as times the whole map. A starting value, to
 * judge on screen. */
export const STAGE_MAX_ZOOM = 8;

/** A location nobody owns, as the map preview draws one. */
const NEUTRAL_COLOR = "#94a3b8";

/** How far one arrow key pans, as a share of the stage. */
const ARROW_PAN = 0.1;

/** How many grid squares a starmap's plane has along its longer side. */
const GRID_STEPS = 16;

/** What is picked on the stage. Later tools add more kinds. */
export type StageSelection = { kind: "location"; id: string } | null;

interface Marker {
  id: string;
  name: string;
  x: number;
  y: number;
  color: string;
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
}: {
  id: string;
  manifest: ResolvedManifest;
  /** The reader's regions and links, when the map on disk could be read. */
  parts?: HandmadeMapParts;
  selection: StageSelection;
  onSelect: (selection: StageSelection) => void;
}) {
  const { t } = useLingui();
  const { width, height } = manifest.size;
  const ground = useRef<HTMLDivElement>(null);
  const zoom = useMapZoom(ground, width / height, { maxZoom: STAGE_MAX_ZOOM });
  const space = manifest.kind === "space";
  const picture = manifest.files.picture;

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
      });
    }
    for (const l of manifest.locations) {
      markers.push({
        id: l.id,
        name: l.name,
        x: l.pos[0],
        y: l.pos[1],
        color: colorOf(l.owner),
      });
    }
    const at = new Map(markers.map((m) => [m.id, m]));
    const kindOf = new Map<string, string>();
    for (const [a, b, kind] of parts?.linkKinds ?? []) {
      kindOf.set(`${a}\0${b}`, kind);
    }
    // A starmap's lanes come from the manifest, so they show before a read.
    const links = space ? manifest.lanes : (parts?.links ?? []);
    const lines = links.flatMap(([a, b]) => {
      const from = at.get(a);
      const to = at.get(b);
      if (!from || !to) return [];
      return [{ key: `${a}\0${b}`, from, to, kind: kindOf.get(`${a}\0${b}`) }];
    });
    const outlines = (parts?.nodes ?? []).flatMap((n) =>
      (n.outline ?? []).map((ring, i) => ({
        key: `${n.id}:${i}`,
        points: ring.map(([x, y]) => `${x},${y}`).join(" "),
        color: colorOf(n.owner),
        owned: n.owner !== NEUTRAL,
      })),
    );
    return { markers, lines, outlines };
  }, [manifest, parts, space]);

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
      zoom.zoomTo(() => panBy(zoom.view, dx, dy));
      return;
    }
    if (zoom.onKey(event)) event.preventDefault();
  };

  const selectedId = selection?.kind === "location" ? selection.id : undefined;

  return (
    <div
      ref={ground}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the stage takes focus so the arrow keys and + and - pan and zoom it
      tabIndex={0}
      role="application"
      aria-label={t`Map`}
      onKeyDown={onKeyDown}
      onClick={() => onSelect(null)}
      className={cn(
        "relative min-h-0 flex-1 overflow-hidden rounded-md border border-border/50 bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring",
        zoom.groundClass,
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
          {drawn.lines.map((l) => (
            <line
              key={l.key}
              x1={l.from.x}
              y1={l.from.y}
              x2={l.to.x}
              y2={l.to.y}
              stroke={space ? "#64748b" : "#f8fafc"}
              strokeOpacity={l.kind === "border" ? 0.45 : 0.9}
              strokeWidth={l.kind === "border" ? 1 : 2}
              strokeDasharray={l.kind === "crossing" ? "6 4" : undefined}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        {drawn.markers.map((m) => {
          const selected = m.id === selectedId;
          return (
            <button
              key={m.id}
              type="button"
              {...{ [MAP_BUTTONS_ATTRIBUTE]: "" }}
              aria-pressed={selected}
              onClick={(event) => {
                event.stopPropagation();
                onSelect({ kind: "location", id: m.id });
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
