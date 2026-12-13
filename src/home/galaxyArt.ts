/**
 * The player's own galaxy as card art, for the Conquest and Warpath cards
 * (issue #1023).
 *
 * A galaxy has no stored picture. `GalaxyView` builds its scene in three.js when
 * it renders, so there is no file to point a card at. This draws a small SVG
 * from the document's own data instead: where each system sits, which lanes
 * join them, and whose colour flies over each one. It is drawn on the same field
 * and in the same tints as the bundled illustration it replaces, so the card
 * still belongs to the page, and it is synchronous, so it needs no WebGL context
 * on the home page and no cache on disk.
 *
 * This module is pure. Picking which conquest or run a card shows, and turning a
 * run into a document, is `galaxyCardCharts.ts`, on the hook side of the chain.
 */

import { mulberry32 } from "../conquest/rng";
import type { CardScheme } from "./art";
import {
  type Drawing,
  diamond,
  drawingCardSvg,
  type Palette,
  round,
} from "./bundledArt";

/** One system on a chart, already placed on the card's canvas. */
export interface ChartNode {
  x: number;
  y: number;
  /** The owning faction's colour, or `undefined` for a neutral system. */
  color?: string;
  /** A capital, drawn as a larger diamond. */
  capital: boolean;
  /** Held by the player. */
  mine: boolean;
}

/** A galaxy reduced to what its card draws. */
export interface GalaxyChart {
  nodes: ChartNode[];
  /** Pairs of indexes into `nodes`. */
  links: [number, number][];
}

/** The fields of a galaxy document a chart reads. */
export interface ChartSource {
  nodes: readonly {
    id: string;
    pos: readonly number[];
    owner: string;
    kind?: "capital" | "normal";
  }[];
  links: readonly (readonly [string, string])[];
  factions: readonly { id: string; color: string }[];
}

/**
 * The band of the 320x200 canvas a chart is fitted into. A card crops to a band
 * across the middle and lays its label over the foot, so the systems stay above
 * that, where the bundled drawings keep their subjects too.
 */
const BOX = { left: 28, top: 40, right: 292, bottom: 150 };

/**
 * A galaxy as a chart: each system placed on the card, coloured by whoever holds
 * it now.
 *
 * `owners` is the run's live ownership, and a system missing from it keeps the
 * owner the document gave it. `visible`, when given, is the set of systems the
 * player has seen under fog of war. A hidden system and every lane into it are
 * left out, so the card never shows more than the map does.
 *
 * Positions are scaled to fit {@link BOX} without stretching, and centred in it.
 * A galaxy built from real stars has a third coordinate, which the card leaves
 * out, as a map seen from above.
 */
export function galaxyChart(
  doc: ChartSource,
  owners: Readonly<Record<string, string>>,
  playerFactionId: string,
  visible?: ReadonlySet<string>,
): GalaxyChart {
  const colors = new Map(doc.factions.map((f) => [f.id, f.color]));
  const shown = doc.nodes.filter((n) => !visible || visible.has(n.id));
  if (shown.length === 0) return { nodes: [], links: [] };
  const xs = shown.map((n) => n.pos[0] ?? 0);
  const ys = shown.map((n) => n.pos[1] ?? 0);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  const boxW = BOX.right - BOX.left;
  const boxH = BOX.bottom - BOX.top;
  // A galaxy one system wide or one system tall has no span on that axis, and
  // is fitted on the other alone.
  const scale = Math.min(
    spanX > 0 ? boxW / spanX : Infinity,
    spanY > 0 ? boxH / spanY : Infinity,
  );
  const s = Number.isFinite(scale) ? scale : 0;
  const offX = BOX.left + (boxW - spanX * s) / 2;
  const offY = BOX.top + (boxH - spanY * s) / 2;
  const index = new Map<string, number>();
  const nodes = shown.map((n, i): ChartNode => {
    index.set(n.id, i);
    const owner = owners[n.id] ?? n.owner;
    return {
      x: round(offX + ((n.pos[0] ?? 0) - minX) * s),
      y: round(offY + ((n.pos[1] ?? 0) - minY) * s),
      color: colors.get(owner),
      capital: n.kind === "capital",
      mine: owner === playerFactionId,
    };
  });
  const links: [number, number][] = [];
  for (const [a, b] of doc.links) {
    const ia = index.get(a);
    const ib = index.get(b);
    if (ia !== undefined && ib !== undefined) links.push([ia, ib]);
  }
  return { nodes, links };
}

/**
 * A chart as the card's SVG markup.
 *
 * Lanes are faint strokes and systems are small dots in their owner's colour,
 * so the picture reads as territory at card size. The player's systems carry a
 * ring in the theme's highlight, which is what says "this one is yours" on a
 * map where every faction has a colour. A neutral system takes the faint tint.
 * The dots shrink as the galaxy grows, so a large one does not merge into a
 * blot under the label.
 */
export function galaxyCardArtSvg(
  chart: GalaxyChart,
  ns: string,
  themeColor: string,
  scheme: CardScheme,
): string {
  const cx = centre(
    chart.nodes.map((n) => n.x),
    160,
  );
  const cy = centre(
    chart.nodes.map((n) => n.y),
    95,
  );
  const drawing: Drawing = {
    pools: [
      [cx, cy, 70, 0.22],
      [cx, cy, 160, 0.1],
    ],
    paint: (p) => paintChart(chart, p),
  };
  return drawingCardSvg(drawing, ns, themeColor, scheme);
}

/** The middle of a set of coordinates, or `fallback` for none. */
function centre(values: readonly number[], fallback: number): number {
  if (values.length === 0) return fallback;
  return round((Math.min(...values) + Math.max(...values)) / 2);
}

function paintChart(chart: GalaxyChart, p: Palette): string {
  const { nodes, links } = chart;
  const r = round(
    Math.min(4, Math.max(1.6, 16 / Math.sqrt(nodes.length || 1))),
  );
  // A sparse starfield behind the chart, seeded by its size so a chart keeps
  // the same sky across renders.
  const rand = mulberry32(0x9a1a + nodes.length);
  const stars = Array.from({ length: 30 }, () => {
    const x = round(rand() * 320);
    const y = round(rand() * 200);
    const o = round(0.15 + rand() * 0.3);
    return `<circle cx="${x}" cy="${y}" r="${round(0.5 + rand())}" fill-opacity="${o}"/>`;
  }).join("");
  const lanes = links
    .map(([a, b]) => {
      const na = nodes[a];
      const nb = nodes[b];
      return `<path d="M${na.x} ${na.y} L${nb.x} ${nb.y}"/>`;
    })
    .join("");
  const systems = nodes
    .map((n) => {
      const fill = n.color ?? p.faint;
      const opacity = n.color ? 0.9 : 0.5;
      return n.capital
        ? `<g fill="${fill}" fill-opacity="${opacity}">${diamond(n.x, n.y, round(r * 1.8))}</g>`
        : `<circle cx="${n.x}" cy="${n.y}" r="${r}" fill="${fill}" fill-opacity="${opacity}"/>`;
    })
    .join("");
  const rings = nodes
    .filter((n) => n.mine)
    .map((n) => `<circle cx="${n.x}" cy="${n.y}" r="${round(r * 2.2)}"/>`)
    .join("");
  return (
    `<g fill="${p.line}">${stars}</g>` +
    `<g fill="none" stroke="${p.faint}" stroke-width="1.2" stroke-opacity="0.35">${lanes}</g>` +
    systems +
    `<g fill="none" stroke="${p.spark}" stroke-width="1.2" stroke-opacity="0.6">${rings}</g>`
  );
}
