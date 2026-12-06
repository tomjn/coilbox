/**
 * Lines from units to what they aim at and work on (#5653). A weapon's line is
 * thin and solid, and a builder's is dashed, both in the team colour of the
 * unit doing it. The scene collects the lines with `collectScene`'s `targets`.
 *
 * The flat map and the 3D view both draw them with {@link paintTargets}, which
 * takes an `ends` callback that says where a line's two ends are on the
 * canvas, as `paintStates` takes `place`.
 *
 * Widths, dashes and opacity are display choices, in CSS pixels, chosen by eye.
 */
import type { TeamStyle } from "./paint";
import type { MapScene } from "./scene";

/** Which lines to draw. With a unit selected, only its own lines and the lines
 *  aimed at it are drawn, whatever the two switches say. */
export interface TargetLines {
  weapons: boolean;
  builders: boolean;
  /** The selected unit's serial, or null. */
  selected: number | null;
}

export const NO_LINES: TargetLines = {
  weapons: false,
  builders: false,
  selected: null,
};

/** Whether any line can be drawn, so the scene needs to collect them. */
export function wantsLines(lines: TargetLines): boolean {
  return lines.weapons || lines.builders || lines.selected !== null;
}

/** How many of each line a picture has. */
export interface TargetCounts {
  weapons: number;
  builders: number;
}

export function noTargets(): TargetCounts {
  return { weapons: 0, builders: 0 };
}

/** Where a line's ends are on the canvas, in canvas pixels. */
export interface LineEnds {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

/** The parts of a canvas context the lines use. */
export type TargetsContext = Pick<
  CanvasRenderingContext2D,
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "stroke"
  | "strokeStyle"
  | "globalAlpha"
  | "lineWidth"
  | "setLineDash"
>;

const WEAPON_WIDTH = 1;
const WEAPON_OPACITY = 0.55;
const BUILDER_WIDTH = 1;
const BUILDER_OPACITY = 0.8;
const BUILDER_DASH = 4;
const BUILDER_GAP = 3;
const NO_TEAM = "rgb(148, 156, 170)";

/** Whether line `l` is drawn under `lines`. */
export function lineShown(
  scene: MapScene,
  l: number,
  lines: TargetLines,
): boolean {
  if (lines.selected !== null) {
    if (scene.unitSerial[scene.lineFrom[l]] === lines.selected) return true;
    const to = scene.lineTo[l];
    return to >= 0 && scene.unitSerial[to] === lines.selected;
  }
  return scene.lineBuilder[l] === 1 ? lines.builders : lines.weapons;
}

/** Each drawn line's ends, four numbers to a line, reused between pictures. */
let ends = new Float32Array(256);
/** Each drawn line's index in the scene. */
let which = new Int32Array(64);
const end: LineEnds = { fromX: 0, fromY: 0, toX: 0, toY: 0 };
const teamsNow: number[] = [];

/**
 * Draws every line `lines` asks for whose ends `place` can put on the canvas.
 * `u` is canvas pixels for each CSS pixel.
 *
 * Lines go down a path for each team and kind, so a frame with hundreds of
 * lines costs a few strokes.
 */
export function paintTargets(
  ctx: TargetsContext,
  scene: MapScene,
  teams: ReadonlyMap<number, TeamStyle>,
  u: number,
  lines: TargetLines,
  place: (line: number, out: LineEnds) => boolean,
): TargetCounts {
  const counts = noTargets();
  if (scene.lines === 0 || !wantsLines(lines)) return counts;
  if (ends.length < scene.lines * 4) ends = new Float32Array(scene.lines * 8);
  if (which.length < scene.lines) which = new Int32Array(scene.lines * 2);
  let n = 0;
  teamsNow.length = 0;
  for (let l = 0; l < scene.lines; l++) {
    if (!lineShown(scene, l, lines) || !place(l, end)) continue;
    ends[n * 4] = end.fromX;
    ends[n * 4 + 1] = end.fromY;
    ends[n * 4 + 2] = end.toX;
    ends[n * 4 + 3] = end.toY;
    which[n] = l;
    n++;
    const team = scene.unitTeam[scene.lineFrom[l]];
    if (!teamsNow.includes(team)) teamsNow.push(team);
  }
  if (n === 0) return counts;
  teamsNow.sort((a, b) => a - b);

  for (const builder of [0, 1]) {
    ctx.lineWidth = (builder ? BUILDER_WIDTH : WEAPON_WIDTH) * u;
    ctx.setLineDash(builder ? [BUILDER_DASH * u, BUILDER_GAP * u] : []);
    for (const team of teamsNow) {
      let any = 0;
      ctx.beginPath();
      for (let d = 0; d < n; d++) {
        const l = which[d];
        if (scene.lineBuilder[l] !== builder) continue;
        if (scene.unitTeam[scene.lineFrom[l]] !== team) continue;
        ctx.moveTo(ends[d * 4], ends[d * 4 + 1]);
        ctx.lineTo(ends[d * 4 + 2], ends[d * 4 + 3]);
        any++;
      }
      if (any === 0) continue;
      const style = teams.get(team);
      ctx.globalAlpha =
        (builder ? BUILDER_OPACITY : WEAPON_OPACITY) * (style?.alpha ?? 1);
      ctx.strokeStyle = style?.fill ?? NO_TEAM;
      ctx.stroke();
      if (builder) counts.builders += any;
      else counts.weapons += any;
    }
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  return counts;
}
