/**
 * Range rings round the chosen unit (#5642): its longest weapon's range, its
 * sight and its radar, each in its own line style.
 *
 * The radii are the unit type's facts from the track's header, which the
 * recorder reads as the match begins. An upgrade later in the match is not in
 * them. A track from before recorder version 6 has no facts, so no rings.
 *
 * A ring is drawn while the unit is in the picture, so it follows the unit and
 * goes when the unit dies. The flat map draws each as a circle. The 3D view
 * stands its points on the ground and draws the line through them.
 *
 * Colours, dashes and widths are display choices, in CSS pixels, chosen by eye.
 */
import type { ReplayTrackUnitType } from "../bindings";
import type { MapScene } from "./scene";
import type { MarkPlace } from "./states";

export type RingKind = "weapon" | "sight" | "radar";

/** The rings of one unit, each with its radius in elmos. */
export interface RangeRings {
  serial: number;
  rings: { kind: RingKind; radius: number }[];
}

/** How each kind of ring is drawn. `dash` is in CSS pixels, empty for a solid
 *  line. */
export const RING_STYLES: Readonly<
  Record<RingKind, { colour: string; dash: readonly number[] }>
> = {
  weapon: { colour: "rgb(248, 113, 113)", dash: [] },
  sight: { colour: "rgb(226, 232, 240)", dash: [6, 4] },
  radar: { colour: "rgb(74, 222, 128)", dash: [1.5, 3] },
};

/** The order the key lists them in. */
export const RING_KINDS: readonly RingKind[] = ["weapon", "sight", "radar"];

const LINE = 1.5;
/** A dark line under each ring, so it reads on light and dark ground. */
const UNDER = 3;
const DARK_EDGE = "rgba(9, 13, 22, 0.6)";
/** How many straight pieces make a ring on the 3D ground. */
const GROUND_PIECES = 72;

/**
 * The rings of unit `serial` of definition `def`, from the header's
 * `unitTypes`. A unit with no weapon or no radar has no ring for it. Null when
 * the track has no facts for the definition or the unit has no ring at all.
 */
export function rangeRings(
  types: readonly ReplayTrackUnitType[],
  serial: number,
  def: number,
): RangeRings | null {
  const type = types[def];
  if (!type) return null;
  const radii: Record<RingKind, number> = {
    weapon: type.maxWeaponRange,
    sight: type.sightDistance,
    radar: type.radarDistance,
  };
  const rings = RING_KINDS.filter((kind) => radii[kind] > 0).map((kind) => ({
    kind,
    radius: radii[kind],
  }));
  return rings.length > 0 ? { serial, rings } : null;
}

/** The parts of a canvas context the rings use. */
export type RingsContext = Pick<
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

/** Where unit `serial` is in the scene, or -1 when it is not in it. */
function indexOf(scene: MapScene, serial: number): number {
  for (let i = 0; i < scene.units; i++) {
    if (scene.unitSerial[i] === serial) return i;
  }
  return -1;
}

/** Strokes the path just traced as a ring of `kind`, over a dark line. */
function strokeRing(ctx: RingsContext, kind: RingKind, u: number): void {
  const { colour, dash } = RING_STYLES[kind];
  ctx.setLineDash(dash.map((d) => d * u));
  ctx.lineWidth = UNDER * u;
  ctx.strokeStyle = DARK_EDGE;
  ctx.stroke();
  ctx.lineWidth = LINE * u;
  ctx.strokeStyle = colour;
  ctx.stroke();
}

/**
 * Draws the rings on the flat map, as circles round the unit. World x runs
 * along the canvas and z down it, `scale` canvas pixels to an elmo. Returns
 * the radius of each ring drawn, in canvas pixels.
 */
export function paintRings(
  ctx: RingsContext,
  scene: MapScene,
  rings: RangeRings | null,
  view: { scale: number; pixelRatio: number; originX: number; originZ: number },
): number[] {
  if (!rings) return [];
  const i = indexOf(scene, rings.serial);
  if (i < 0) return [];
  const { scale, pixelRatio: u, originX, originZ } = view;
  const x = (scene.unitX[i] - originX) * scale;
  const y = (scene.unitZ[i] - originZ) * scale;
  ctx.globalAlpha = 1;
  const drawn: number[] = [];
  for (const { kind, radius } of rings.rings) {
    const r = radius * scale;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, Math.PI * 2);
    strokeRing(ctx, kind, u);
    drawn.push(r);
  }
  ctx.setLineDash([]);
  return drawn;
}

/**
 * Draws the rings on the 3D ground. `at` puts the ground at elmo `x, z` on the
 * canvas, and returns false for a point it cannot show, such as one behind the
 * camera, where the line breaks. Returns how many rings were drawn.
 */
export function paintRingsOnGround(
  ctx: RingsContext,
  scene: MapScene,
  rings: RangeRings | null,
  at: (x: number, z: number, out: MarkPlace) => boolean,
  u: number,
): number {
  if (!rings) return 0;
  const i = indexOf(scene, rings.serial);
  if (i < 0) return 0;
  const cx = scene.unitX[i];
  const cz = scene.unitZ[i];
  const point: MarkPlace = { x: 0, y: 0, reach: 0 };
  ctx.globalAlpha = 1;
  for (const { kind, radius } of rings.rings) {
    ctx.beginPath();
    let drawing = false;
    for (let k = 0; k <= GROUND_PIECES; k++) {
      const angle = (k / GROUND_PIECES) * Math.PI * 2;
      const shown = at(
        cx + radius * Math.cos(angle),
        cz + radius * Math.sin(angle),
        point,
      );
      if (!shown) {
        drawing = false;
        continue;
      }
      if (drawing) ctx.lineTo(point.x, point.y);
      else ctx.moveTo(point.x, point.y);
      drawing = true;
    }
    strokeRing(ctx, kind, u);
  }
  ctx.setLineDash([]);
  return rings.rings.length;
}
