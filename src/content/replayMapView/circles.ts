/**
 * Shield and decloak circles (#5651): a circle at each finished shield's
 * radius, coloured by its charge, and a circle at each cloaked unit's decloak
 * radius.
 *
 * The radii are the unit type's facts from the track's header. A track from
 * before recorder version 6 has none, so it draws no circle.
 *
 * Both go under the units, so a unit inside one still shows. The flat map draws
 * each as a circle. The 3D view stands its points on the ground and draws the
 * line through them, as the range rings do.
 *
 * The colours and dashes match the hub's map (coilbox-hub #936), so the two
 * look alike. The decloak circle is long dashes at half strength, so it reads
 * apart from the short dashed ring the state marks put round a cloaked unit.
 */
import type { ReplayTrackUnitType } from "../bindings";
import { isRadarOnly, type MapScene } from "./scene";
import {
  isCarried,
  isCloaked,
  LEAST_REACH_FOR_MARKS,
  type MarkPlace,
} from "./states";

/** Which circles to draw, and the unit types their radii come from. */
export interface UnitCircles {
  types: readonly ReplayTrackUnitType[];
  shields: boolean;
  cloak: boolean;
}

/** Shield circles from nearly empty to full, red through to blue. */
export const SHIELD_BANDS = [
  "rgba(248, 113, 113, 0.8)",
  "rgba(251, 191, 36, 0.8)",
  "rgba(125, 211, 252, 0.8)",
  "rgba(96, 165, 250, 0.9)",
] as const;
export const DECLOAK = "rgba(226, 232, 240, 0.5)";
const DECLOAK_DASH = [4, 4];
/** Line widths in CSS pixels, as the hub's. */
const SHIELD_LINE = 1.5;
const DECLOAK_LINE = 1;
/** How many straight pieces make a circle on the 3D ground, as a ring. */
const GROUND_PIECES = 72;

/** How many of each circle a picture drew. */
export interface CircleCounts {
  shields: number;
  decloaks: number;
}

export function noCircles(): CircleCounts {
  return { shields: 0, decloaks: 0 };
}

/** The band of a shield at `charge`, 0 to 1: 0 is nearly empty and the last
 *  band is full. */
export function shieldBand(charge: number): number {
  const bands = SHIELD_BANDS.length;
  return Math.min(Math.max(Math.floor(charge * bands), 0), bands - 1);
}

/** Unit `i`'s shield radius in elmos, or 0 for no circle: it has no shield,
 *  or it is still being built. */
function shieldOf(scene: MapScene, i: number, circles: UnitCircles): number {
  const type = circles.types[scene.unitDef[i]];
  if (!type || type.shieldRadius <= 0 || type.shieldPower <= 0) return 0;
  return scene.unitBuild[i] < 1 ? 0 : type.shieldRadius;
}

/** Unit `i`'s decloak radius in elmos, or 0 when it is not cloaked. */
function decloakOf(scene: MapScene, i: number, circles: UnitCircles): number {
  if (!isCloaked(scene, i)) return 0;
  return Math.max(circles.types[scene.unitDef[i]]?.decloakDistance ?? 0, 0);
}

/** The parts of a canvas context the circles use. */
export type CirclesContext = Pick<
  CanvasRenderingContext2D,
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "arc"
  | "stroke"
  | "setLineDash"
  | "strokeStyle"
  | "lineWidth"
  | "globalAlpha"
>;

/**
 * Draws every circle, one path for each shield band and one for the decloak
 * circles. `size` is how many canvas pixels a circle of `elmos` round unit `i`
 * reaches on screen, and a circle smaller than a unit's marks need is left
 * out. `trace` adds that circle to the path.
 */
function paintAll(
  ctx: CirclesContext,
  scene: MapScene,
  circles: UnitCircles | null,
  u: number,
  size: (i: number, elmos: number) => number,
  trace: (i: number, elmos: number) => void,
): CircleCounts {
  const counts = noCircles();
  if (!circles || (!circles.shields && !circles.cloak)) return counts;
  const least = LEAST_REACH_FOR_MARKS * u;
  const seen = (i: number, elmos: number) =>
    elmos > 0 &&
    !isCarried(scene, i) &&
    !isRadarOnly(scene, i) &&
    size(i, elmos) >= least;
  ctx.globalAlpha = 1;
  if (circles.shields) {
    ctx.lineWidth = SHIELD_LINE * u;
    ctx.setLineDash([]);
    SHIELD_BANDS.forEach((colour, band) => {
      let any = false;
      ctx.beginPath();
      for (let i = 0; i < scene.units; i++) {
        const elmos = shieldOf(scene, i, circles);
        if (shieldBand(scene.unitShield[i]) !== band || !seen(i, elmos))
          continue;
        trace(i, elmos);
        any = true;
        counts.shields++;
      }
      if (!any) return;
      ctx.strokeStyle = colour;
      ctx.stroke();
    });
  }
  if (circles.cloak) {
    ctx.beginPath();
    for (let i = 0; i < scene.units; i++) {
      const elmos = decloakOf(scene, i, circles);
      if (!seen(i, elmos)) continue;
      trace(i, elmos);
      counts.decloaks++;
    }
    if (counts.decloaks > 0) {
      ctx.lineWidth = DECLOAK_LINE * u;
      ctx.setLineDash(DECLOAK_DASH.map((d) => d * u));
      ctx.strokeStyle = DECLOAK;
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);
  return counts;
}

/**
 * Draws the circles on the flat map. World x runs along the canvas and z down
 * it, `scale` canvas pixels to an elmo.
 */
export function paintCircles(
  ctx: CirclesContext,
  scene: MapScene,
  circles: UnitCircles | null,
  view: { scale: number; pixelRatio: number; originX: number; originZ: number },
): CircleCounts {
  const { scale, pixelRatio: u, originX, originZ } = view;
  return paintAll(
    ctx,
    scene,
    circles,
    u,
    (_i, elmos) => elmos * scale,
    (i, elmos) => {
      const x = (scene.unitX[i] - originX) * scale;
      const y = (scene.unitZ[i] - originZ) * scale;
      const r = elmos * scale;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    },
  );
}

/**
 * Draws the circles on the 3D ground. `at` puts the ground at elmo `x, z` on
 * the canvas, and returns false for a point it cannot show, such as one behind
 * the camera, where the line breaks. `size` is how many canvas pixels `elmos`
 * at unit `i` cover on screen.
 */
export function paintCirclesOnGround(
  ctx: CirclesContext,
  scene: MapScene,
  circles: UnitCircles | null,
  at: (x: number, z: number, out: MarkPlace) => boolean,
  size: (i: number, elmos: number) => number,
  u: number,
): CircleCounts {
  const point: MarkPlace = { x: 0, y: 0, reach: 0 };
  return paintAll(ctx, scene, circles, u, size, (i, elmos) => {
    const cx = scene.unitX[i];
    const cz = scene.unitZ[i];
    let drawing = false;
    for (let k = 0; k <= GROUND_PIECES; k++) {
      const angle = (k / GROUND_PIECES) * Math.PI * 2;
      if (
        !at(cx + elmos * Math.cos(angle), cz + elmos * Math.sin(angle), point)
      ) {
        drawing = false;
        continue;
      }
      if (drawing) ctx.lineTo(point.x, point.y);
      else ctx.moveTo(point.x, point.y);
      drawing = true;
    }
  });
}
