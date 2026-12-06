/**
 * The bars under a unit (#5625): its health while it is below full, green
 * falling through amber to red, and its build progress while it is being
 * built. A unit being built has both, health first.
 *
 * The flat map and the 3D view both draw them with {@link paintBars}, which
 * takes the same kind of `place` callback as `paintStates`. Only a unit whose
 * footprint is large enough on screen has bars, so a zoomed out map has none,
 * and each view's `place` says which those are. The footprint and not the
 * icon decides, because an icon is about the same size at any zoom.
 *
 * Sizes and colours match the hub's map (coilbox-hub #936), so the two look
 * alike. They are display choices, in CSS pixels, chosen by eye.
 */
import type { MapScene } from "./scene";
import { isCarried, type MarkPlace, type StatesContext } from "./states";

/** Half a unit's footprint must reach this far on screen, in CSS pixels,
 *  before it has bars. */
export const LEAST_REACH_FOR_BARS = 2;
/** A bar's height, and the space above it, in CSS pixels. */
const BAR_HEIGHT = 2;
const BAR_GAP = 2;
/** The space between a unit's two bars, in CSS pixels. */
const BETWEEN = 1;
/** A bar is never shorter than this, in CSS pixels, so a small unit's bar can
 *  still be read. */
export const LEAST_BAR_WIDTH = 12;
const BAR_BACK = "rgba(9, 13, 22, 0.85)";
export const BUILD_BAR = "rgb(96, 165, 250)";
/** Red, amber and green, for health up to a quarter, up to half and above. */
export const HEALTH_BARS = [
  "rgb(248, 113, 113)",
  "rgb(251, 191, 36)",
  "rgb(74, 222, 128)",
] as const;

/** The parts of a canvas context the bars use. */
export type BarsContext = StatesContext &
  Pick<CanvasRenderingContext2D, "rect">;

/** How many of each bar a picture has. */
export interface BarCounts {
  health: number;
  build: number;
}

export function noBars(): BarCounts {
  return { health: 0, build: 0 };
}

/** Which of {@link HEALTH_BARS} a health of 0 to 1 is drawn in. */
export function healthBand(part: number): 0 | 1 | 2 {
  return part > 0.5 ? 2 : part > 0.25 ? 1 : 0;
}

/** How far below a unit's mark its bars reach, in CSS pixels, for `rows`
 *  bars. The state marks' dots go below this. */
export function barsDepth(rows: number): number {
  return rows === 0 ? 0 : BAR_GAP + rows * BAR_HEIGHT + (rows - 1) * BETWEEN;
}

const clamp = (v: number) => Math.min(Math.max(v, 0), 1);

/**
 * Draws the bars of every unit `place` puts on the canvas, and writes how many
 * each has to `scene.unitBarRows`. `place` returns false for a unit not on the
 * canvas or too small to read bars under. `u` is canvas pixels for each CSS
 * pixel.
 *
 * Each colour is one path, so a frame costs a few fills however many units
 * have bars.
 */
export function paintBars(
  ctx: BarsContext,
  scene: MapScene,
  place: (i: number, out: MarkPlace) => boolean,
  u: number,
): BarCounts {
  const counts = noBars();
  const at: MarkPlace = { x: 0, y: 0, reach: 0 };
  const height = BAR_HEIGHT * u;
  // Each bar: its left edge, top, width, how much is filled, and 1 for build
  // progress or 0 for health.
  const bars: number[] = [];
  for (let i = 0; i < scene.units; i++) {
    scene.unitBarRows[i] = 0;
    const health = scene.unitHealth[i];
    const build = scene.unitBuild[i];
    if (health >= 1 && build >= 1) continue;
    if (isCarried(scene, i) || !place(i, at)) continue;
    const width = Math.max(at.reach * 2, LEAST_BAR_WIDTH * u);
    const left = at.x - width / 2;
    let top = at.y + at.reach + BAR_GAP * u;
    if (health < 1) {
      bars.push(left, top, width, clamp(health), 0);
      top += height + BETWEEN * u;
      scene.unitBarRows[i]++;
      counts.health++;
    }
    if (build < 1) {
      bars.push(left, top, width, clamp(build), 1);
      scene.unitBarRows[i]++;
      counts.build++;
    }
  }
  if (bars.length === 0) return counts;

  ctx.globalAlpha = 1;
  ctx.beginPath();
  for (let b = 0; b < bars.length; b += 5) {
    const half = u / 2;
    ctx.rect(bars[b] - half, bars[b + 1] - half, bars[b + 2] + u, height + u);
  }
  ctx.fillStyle = BAR_BACK;
  ctx.fill();

  const fillBars = (
    colour: string,
    keep: (part: number, build: boolean) => boolean,
  ) => {
    let any = false;
    ctx.beginPath();
    for (let b = 0; b < bars.length; b += 5) {
      const part = bars[b + 3];
      if (!keep(part, bars[b + 4] === 1)) continue;
      ctx.rect(bars[b], bars[b + 1], bars[b + 2] * part, height);
      any = true;
    }
    if (!any) return;
    ctx.fillStyle = colour;
    ctx.fill();
  };
  fillBars(BUILD_BAR, (_, build) => build);
  HEALTH_BARS.forEach((colour, band) => {
    fillBars(colour, (part, build) => !build && healthBand(part) === band);
  });
  return counts;
}
