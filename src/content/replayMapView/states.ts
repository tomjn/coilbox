/**
 * The marks that say what state a unit is in (#5650): a dashed ring round a
 * cloaked unit, a diamond beside a stunned one, a row of coloured dots for the
 * unit rules parameters a game's adapter records, a silo's stockpile count and
 * a transport's count of what it carries.
 *
 * The flat map and the 3D view both draw them with {@link paintStates}. Each
 * says where a unit is on its canvas, so this module knows nothing of zoom or
 * cameras. A carried unit is drawn by neither, and a cloaked unit's own mark is
 * part see-through, which each view does where it draws the unit.
 *
 * Sizes and colours match the hub's map (coilbox-hub #936), so the two look
 * alike. They are display choices, in CSS pixels, chosen by eye.
 */
import { PARAM_BITS } from "../replayTrack/handle";
import { STATUS_FLAG } from "../replayTrack/trackWindow";
import type { MapScene } from "./scene";

/** A unit's mark must reach this far from its centre, in CSS pixels, before
 *  its stun mark, dots and counts are drawn, as on the hub's map. */
export const LEAST_REACH_FOR_MARKS = 6;
/** How much of a cloaked unit shows. */
export const CLOAKED_ALPHA = 0.45;
const CLOAK_EDGE = "rgba(226, 232, 240, 0.9)";
const CLOAK_DASH = [2, 2];
export const STUN = "rgb(196, 181, 253)";
const HALF_STUN = 3.5;
const DARK_EDGE = "rgba(9, 13, 22, 0.9)";
/** A parameter's dot: its radius and the space between two, in CSS pixels. */
const DOT_RADIUS = 2;
const DOT_GAP = 1.5;
/** The space between a mark and what is drawn beside it, in CSS pixels. */
const BESIDE = 2;
/** The counts' type size, in CSS pixels. */
const COUNT_PIXELS = 10;
const CARRY_TEXT = "rgb(255, 255, 255)";
const STOCKPILE_TEXT = "rgb(253, 224, 71)";

/** The colours of the parameters Zero-K's adapter records, so the same state
 *  is always the same colour. */
export const KNOWN_PARAM_COLOURS: Readonly<Record<string, string>> = {
  slowState: "rgb(168, 85, 247)",
  on_fire: "rgb(249, 115, 22)",
  disarmed: "rgb(250, 250, 250)",
  cloak_shield: "rgb(56, 189, 248)",
};
/** Colours for any other parameter, in the order the track names them. */
const OTHER_PARAM_COLOURS = [
  "rgb(52, 211, 153)",
  "rgb(244, 114, 182)",
  "rgb(163, 230, 53)",
  "rgb(251, 191, 36)",
  "rgb(129, 140, 248)",
  "rgb(45, 212, 191)",
];

/** The colour of each of the track's `unitParams`, by index. */
export function paramColours(names: readonly string[]): string[] {
  let other = 0;
  return names.map(
    (name) =>
      KNOWN_PARAM_COLOURS[name] ??
      OTHER_PARAM_COLOURS[other++ % OTHER_PARAM_COLOURS.length],
  );
}

/** The parts of a canvas context the marks use. */
export type StatesContext = Pick<
  CanvasRenderingContext2D,
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "closePath"
  | "arc"
  | "fill"
  | "stroke"
  | "fillText"
  | "strokeText"
  | "setLineDash"
  | "fillStyle"
  | "strokeStyle"
  | "globalAlpha"
  | "lineWidth"
  | "font"
  | "textAlign"
  | "textBaseline"
>;

/** Where a unit is on the canvas: its centre and how far its mark reaches,
 *  in canvas pixels. */
export interface MarkPlace {
  x: number;
  y: number;
  reach: number;
}

/** How many of each mark a picture has. */
export interface StateCounts {
  cloaked: number;
  stunned: number;
  dots: number;
  stockpiles: number;
  transports: number;
}

export function noStates(): StateCounts {
  return { cloaked: 0, stunned: 0, dots: 0, stockpiles: 0, transports: 0 };
}

export function isCarried(scene: MapScene, i: number): boolean {
  return (scene.unitFlags[i] & STATUS_FLAG.carried) !== 0;
}

export function isCloaked(scene: MapScene, i: number): boolean {
  return (scene.unitFlags[i] & STATUS_FLAG.cloaked) !== 0;
}

/**
 * Draws the state marks of every unit `place` puts on the canvas. `place`
 * fills `out` and returns false for a unit not on it. `u` is canvas pixels for
 * each CSS pixel, and `colours` the colour of each parameter by index.
 * `below` says how far under a unit's mark, in CSS pixels, something else is
 * drawn, such as its bars, so its dots go below that.
 *
 * Each kind of mark is one path, so a frame costs a few fills however many
 * units it has. The counts are text, one call each.
 */
export function paintStates(
  ctx: StatesContext,
  scene: MapScene,
  place: (i: number, out: MarkPlace) => boolean,
  u: number,
  colours: readonly string[],
  below: ((i: number) => number) | null = null,
): StateCounts {
  const counts = noStates();
  const at: MarkPlace = { x: 0, y: 0, reach: 0 };
  const least = LEAST_REACH_FOR_MARKS * u;
  ctx.globalAlpha = 1;

  // Cloaked units' rings, at any size, since the unit itself is faint.
  ctx.beginPath();
  for (let i = 0; i < scene.units; i++) {
    if (!isCloaked(scene, i) || isCarried(scene, i) || !place(i, at)) continue;
    const r = at.reach + u;
    ctx.moveTo(at.x + r, at.y);
    ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
    counts.cloaked++;
  }
  if (counts.cloaked > 0) {
    ctx.lineWidth = u;
    ctx.setLineDash(CLOAK_DASH.map((d) => d * u));
    ctx.strokeStyle = CLOAK_EDGE;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // The rest only for a unit drawn large enough to read them.
  const big: number[] = [];
  for (let i = 0; i < scene.units; i++) {
    if (isCarried(scene, i) || !place(i, at) || at.reach < least) continue;
    big.push(i);
  }

  const half = HALF_STUN * u;
  ctx.beginPath();
  for (const i of big) {
    if ((scene.unitFlags[i] & STATUS_FLAG.stunned) === 0) continue;
    place(i, at);
    const cx = at.x + at.reach + half;
    const cy = at.y - at.reach;
    ctx.moveTo(cx, cy - half);
    ctx.lineTo(cx + half, cy);
    ctx.lineTo(cx, cy + half);
    ctx.lineTo(cx - half, cy);
    ctx.closePath();
    counts.stunned++;
  }
  if (counts.stunned > 0) {
    ctx.lineWidth = u;
    ctx.strokeStyle = DARK_EDGE;
    ctx.stroke();
    ctx.fillStyle = STUN;
    ctx.fill();
  }

  // A parameter's dots, one path for each colour.
  const radius = DOT_RADIUS * u;
  const step = radius * 2 + DOT_GAP * u;
  for (let p = 0; p < Math.min(colours.length, PARAM_BITS); p++) {
    const bit = 1 << p;
    let any = false;
    ctx.beginPath();
    for (const i of big) {
      const params = scene.unitParams[i];
      if ((params & bit) === 0) continue;
      place(i, at);
      // Its place in the unit's row is how many lower bits are set.
      let before = 0;
      let total = 0;
      for (let k = 0; k < PARAM_BITS; k++) {
        if ((params & (1 << k)) === 0) continue;
        if (k < p) before++;
        total++;
      }
      const x = at.x - ((total - 1) * step) / 2 + before * step;
      const under = below ? below(i) : 0;
      const y = at.y + at.reach + (under + BESIDE) * u + radius;
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      any = true;
      counts.dots++;
    }
    if (!any) continue;
    ctx.lineWidth = u;
    ctx.strokeStyle = DARK_EDGE;
    ctx.stroke();
    ctx.fillStyle = colours[p];
    ctx.fill();
  }

  ctx.font = `600 ${COUNT_PIXELS * u}px system-ui, sans-serif`;
  ctx.textBaseline = "middle";
  ctx.lineWidth = 2 * u;
  ctx.strokeStyle = DARK_EDGE;
  const count = (text: string, x: number, y: number, fill: string) => {
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  };
  // What a transport carries, above its left side.
  ctx.textAlign = "right";
  for (const i of big) {
    const carrying = scene.unitCarrying[i];
    if (carrying === 0) continue;
    place(i, at);
    count(
      String(carrying),
      at.x - at.reach - BESIDE * u,
      at.y - at.reach,
      CARRY_TEXT,
    );
    counts.transports++;
  }
  // A silo's stockpile, below its right side.
  ctx.textAlign = "left";
  for (const i of big) {
    const stockpile = scene.unitStockpile[i];
    if (stockpile === 0) continue;
    place(i, at);
    count(
      String(stockpile),
      at.x + at.reach + BESIDE * u,
      at.y + at.reach,
      STOCKPILE_TEXT,
    );
    counts.stockpiles++;
  }
  return counts;
}
