/**
 * Marks that lie on the replay's 3D ground, as the flat map has them (#5741):
 * the outline of the battle going on, the box drawn with Shift and a drag, and
 * what the players drew.
 *
 * Each is painted on the 3D view's overlay canvas, with its points stood on the
 * ground and the line drawn through them, as the range rings are. A long edge
 * is cut into pieces so it follows the hills. A label is drawn flat on the
 * canvas at its point, so it faces the camera and keeps its size.
 *
 * Also here: the ground point under the pointer, and the camera move that looks
 * at a battle's area.
 */
import * as THREE from "three";

import { framingDistance, sceneToWorld, worldToScene } from "@/placement/scene";
import { groundHeight } from "@/placement/terrain";
import type { ReplayDrawing } from "../bindings";
import { type BattleSpan, battleAt } from "../replayBattles";
import type { WorldBox } from "../replayBoxCount";
import {
  DRAWING_EDGE,
  drawingInk,
  drawnAt,
  LABEL_SIZE,
  LINE_WIDTH,
  POINT_RADIUS,
} from "./drawings";
import type { PaintContext, TeamStyle } from "./paint";
import type { MarkPlace } from "./states";
import type { DotGround } from "./unitDots3d";

/** Puts the ground at elmo `x, z` on the canvas. False for a point it cannot
 *  show, such as one behind the camera, where the line breaks. */
export type GroundAt = (x: number, z: number, out: MarkPlace) => boolean;

/** The parts of a canvas context the ground marks use. */
export type GroundMarksContext = PaintContext &
  Pick<CanvasRenderingContext2D, "measureText">;

/** What lies on the ground besides the units. */
export interface GroundMarks {
  /** What the players drew, or null when the Drawings switch is off. */
  drawings: readonly ReplayDrawing[] | null;
  /** Each battle's place and time. The one going on is outlined. */
  battles: readonly BattleSpan[];
  /** What a battle's label says, from its number counted from 1. */
  battleLabel: (number: number) => string;
  /** The box drawn with Shift and a drag, or null. */
  box: WorldBox | null;
}

export const NO_MARKS: GroundMarks = {
  drawings: null,
  battles: [],
  battleLabel: (n) => String(n),
  box: null,
};

/** What one picture put on the ground. */
export interface MarkCounts {
  /** The index of the battle outlined, or null for none. */
  battle: number | null;
  /** Whether the box was drawn. */
  box: boolean;
  drawings: number;
}

/** How each box is drawn, as the flat map's outlines look: pink-400 for a
 *  battle and white dashes for the drawn box, each over a dark line. */
const BATTLE_LINE = "rgb(244, 114, 182)";
const BATTLE_FILL = "rgba(244, 114, 182, 0.1)";
const BOX_LINE = "rgb(255, 255, 255)";
const BOX_FILL = "rgba(255, 255, 255, 0.1)";
const BOX_DASH = [6, 4];
const DARK = "rgba(0, 0, 0, 0.8)";
/** Line widths in CSS pixels, as the flat map's 2 pixel border. */
const OUTLINE = 2;
const UNDER = 4;
/** The battle label's text, in CSS pixels, as the flat map's 10 pixel label. */
const BATTLE_LABEL_SIZE = 10;
const BATTLE_LABEL_PAD = 4;
/** How many straight pieces make one edge of a box or one drawn line. */
const PIECES = 24;

/** Traces the ground under the line from `a` to `b`, breaking it where a point
 *  is not shown. Returns whether every point was. */
function traceLine(
  ctx: GroundMarksContext,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  at: GroundAt,
  point: MarkPlace,
  joined: boolean,
): boolean {
  let drawing = joined;
  let whole = true;
  for (let k = joined ? 1 : 0; k <= PIECES; k++) {
    const f = k / PIECES;
    if (!at(ax + (bx - ax) * f, az + (bz - az) * f, point)) {
      drawing = false;
      whole = false;
      continue;
    }
    if (drawing) ctx.lineTo(point.x, point.y);
    else ctx.moveTo(point.x, point.y);
    drawing = true;
  }
  return whole;
}

/** Traces a box's four edges as one path. Returns whether all of it shows. */
function traceBox(
  ctx: GroundMarksContext,
  box: WorldBox,
  at: GroundAt,
  point: MarkPlace,
): boolean {
  const corners: [number, number][] = [
    [box.minX, box.minZ],
    [box.maxX, box.minZ],
    [box.maxX, box.maxZ],
    [box.minX, box.maxZ],
    [box.minX, box.minZ],
  ];
  ctx.beginPath();
  let whole = true;
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i];
    const [bx, bz] = corners[i + 1];
    whole = traceLine(ctx, ax, az, bx, bz, at, point, i > 0 && whole) && whole;
  }
  return whole;
}

/**
 * Draws a box on the ground in `line`, over a dark line, with a faint `fill`
 * when the whole of it is in view. Returns whether any of it is.
 */
function paintBox(
  ctx: GroundMarksContext,
  box: WorldBox,
  at: GroundAt,
  u: number,
  style: { line: string; fill: string; dash: readonly number[] },
): boolean {
  const point: MarkPlace = { x: 0, y: 0, reach: 0 };
  // A box wholly off the view draws nothing.
  let any = false;
  for (const [x, z] of [
    [box.minX, box.minZ],
    [box.maxX, box.minZ],
    [box.maxX, box.maxZ],
    [box.minX, box.maxZ],
  ]) {
    if (at(x, z, point)) any = true;
  }
  if (!any) return false;
  ctx.globalAlpha = 1;
  const whole = traceBox(ctx, box, at, point);
  if (whole) {
    ctx.closePath();
    ctx.fillStyle = style.fill;
    ctx.fill();
  }
  ctx.setLineDash([]);
  ctx.lineWidth = UNDER * u;
  ctx.strokeStyle = DARK;
  ctx.stroke();
  ctx.setLineDash(style.dash.map((d) => d * u));
  ctx.lineWidth = OUTLINE * u;
  ctx.strokeStyle = style.line;
  ctx.stroke();
  ctx.setLineDash([]);
  return true;
}

/** Draws the box drawn with Shift and a drag. Returns whether it was. */
export function paintBoxOnGround(
  ctx: GroundMarksContext,
  box: WorldBox | null,
  at: GroundAt,
  u: number,
): boolean {
  if (!box) return false;
  return paintBox(ctx, box, at, u, {
    line: BOX_LINE,
    fill: BOX_FILL,
    dash: BOX_DASH,
  });
}

/**
 * Outlines the battle going on at `frame`, with its label at the box's first
 * corner as the flat map has it. Returns the battle's index, or null when no
 * battle is going on or its box is out of view.
 */
export function paintBattleOnGround(
  ctx: GroundMarksContext,
  spans: readonly BattleSpan[],
  frame: number,
  at: GroundAt,
  u: number,
  label: (number: number) => string,
): number | null {
  const index = battleAt(spans, frame);
  const span = index === null ? undefined : spans[index];
  if (!span) return null;
  const drawn = paintBox(ctx, span.box, at, u, {
    line: BATTLE_LINE,
    fill: BATTLE_FILL,
    dash: [],
  });
  if (!drawn) return null;
  const corner: MarkPlace = { x: 0, y: 0, reach: 0 };
  if (at(span.box.minX, span.box.minZ, corner)) {
    const text = label(span.index + 1);
    ctx.font = `700 ${BATTLE_LABEL_SIZE * u}px system-ui, sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const pad = BATTLE_LABEL_PAD * u;
    const height = (BATTLE_LABEL_SIZE + 4) * u;
    const width = ctx.measureText(text).width + pad * 2;
    ctx.beginPath();
    ctx.rect(corner.x, corner.y, width, height);
    ctx.fillStyle = BATTLE_LINE;
    ctx.fill();
    ctx.fillStyle = "rgb(0, 0, 0)";
    ctx.fillText(text, corner.x + pad, corner.y + height / 2);
  }
  return span.index;
}

/**
 * Draws what the players drew at `frame`, lines on the ground first and then
 * points with their labels, each over a dark edge as on the flat map. Returns
 * how many were drawn.
 */
export function paintDrawingsOnGround(
  ctx: GroundMarksContext,
  drawings: readonly ReplayDrawing[] | null,
  frame: number,
  at: GroundAt,
  u: number,
  teams: ReadonlyMap<number, TeamStyle>,
): number {
  if (!drawings) return 0;
  const shown = drawings.filter((d) => drawnAt(d, frame));
  if (shown.length === 0) return 0;
  const point: MarkPlace = { x: 0, y: 0, reach: 0 };
  for (const edge of [true, false]) {
    for (const d of shown) {
      if (d.kind !== "line") continue;
      const { ink, alpha } = drawingInk(d, teams);
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      traceLine(ctx, d.x1, d.z1, d.x2, d.z2, at, point, false);
      ctx.strokeStyle = edge ? DRAWING_EDGE : ink;
      ctx.lineWidth = (edge ? LINE_WIDTH + 2 : LINE_WIDTH) * u;
      ctx.stroke();
    }
  }
  ctx.font = `600 ${LABEL_SIZE * u}px system-ui, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const d of shown) {
    if (d.kind !== "point") continue;
    if (!at(d.x, d.z, point)) continue;
    const { ink, alpha } = drawingInk(d, teams);
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(point.x, point.y, POINT_RADIUS * u, 0, Math.PI * 2);
    ctx.fillStyle = ink;
    ctx.fill();
    ctx.lineWidth = 1.5 * u;
    ctx.strokeStyle = DRAWING_EDGE;
    ctx.stroke();
    if (d.label) {
      const lx = point.x + (POINT_RADIUS + 3) * u;
      ctx.lineWidth = 3 * u;
      ctx.strokeText(d.label, lx, point.y);
      ctx.fillText(d.label, lx, point.y);
    }
  }
  ctx.globalAlpha = 1;
  return shown.length;
}

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const crossing = new THREE.Vector3();

/**
 * The elmo position on the ground under point `x, y` of a canvas `width` by
 * `height` CSS pixels seen through `camera`, held on the map. Null when the
 * ray misses the ground, as it does looking at the sky.
 *
 * The ray is crossed with sea level and then again at the height of the ground
 * there, until the point moves less than an elmo, so it follows the relief.
 */
export function groundPoint(
  camera: THREE.Camera,
  x: number,
  y: number,
  width: number,
  height: number,
  scale: number,
  ground: DotGround,
): { x: number; z: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  const { worldWidth, worldHeight } = ground;
  pointer.set((x / width) * 2 - 1, -((y / height) * 2 - 1));
  raycaster.setFromCamera(pointer, camera);
  const clamp = (at: { x: number; z: number }) => ({
    x: Math.min(worldWidth, Math.max(0, at.x)),
    z: Math.min(worldHeight, Math.max(0, at.z)),
  });
  const cross = (level: number) => {
    plane.constant = -level;
    const hit = raycaster.ray.intersectPlane(plane, crossing);
    return hit
      ? sceneToWorld({ x: hit.x, z: hit.z }, worldWidth, worldHeight, scale)
      : null;
  };
  let found = cross(0);
  if (!found) return null;
  // Each crossing is at the height of the ground under the last one, which
  // closes in on the point a slope puts the ground at.
  for (let i = 0; i < CROSSINGS; i++) {
    const near = clamp(found);
    const next = cross(heightAt(ground, near.x, near.z) * scale);
    if (!next) break;
    const moved = Math.hypot(next.x - found.x, next.z - found.z);
    found = next;
    if (moved < 1) break;
  }
  return clamp(found);
}

/** The most crossings `groundPoint` makes after the first. */
const CROSSINGS = 8;

function heightAt(ground: DotGround, x: number, z: number): number {
  return groundHeight(
    ground.field,
    x,
    z,
    ground.worldWidth,
    ground.worldHeight,
    ground.minHeight,
    ground.maxHeight,
  );
}

/** The parts of the orbit controls a camera move uses. */
export interface OrbitTarget {
  target: THREE.Vector3;
  minDistance: number;
  maxDistance: number;
  update(): unknown;
}

/**
 * Moves the camera to look at `box`: the orbit's target goes to the ground at
 * the box's centre, and the camera stands back along the way it was already
 * looking, far enough that the box fills most of the view. The distance is
 * held to the range the controls allow.
 */
export function lookAtBox(
  camera: THREE.PerspectiveCamera,
  controls: OrbitTarget,
  box: WorldBox,
  ground: DotGround,
  scale: number,
): void {
  const cx = (box.minX + box.maxX) / 2;
  const cz = (box.minZ + box.maxZ) / 2;
  const centre = worldToScene(
    { x: cx, z: cz },
    ground.worldWidth,
    ground.worldHeight,
    scale,
  );
  const y = heightAt(ground, cx, cz) * scale;
  const distance = Math.min(
    Math.max(
      framingDistance(
        (box.maxX - box.minX) * scale,
        (box.maxZ - box.minZ) * scale,
        camera.aspect,
        camera.fov,
      ),
      controls.minDistance,
    ),
    controls.maxDistance,
  );
  const along = camera.position.clone().sub(controls.target);
  if (along.lengthSq() === 0) along.set(0, 1, 1);
  along.normalize();
  controls.target.set(centre.x, y, centre.z);
  camera.position.copy(controls.target).addScaledVector(along, distance);
  controls.update();
}
