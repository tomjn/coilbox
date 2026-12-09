/**
 * The recorded match's units on the replay's 3D terrain, as the game's own map
 * icons, or as dots for a unit with no icon and while the icons load.
 *
 * The data is the flat map's own: `collectScene` fills the same arrays from the
 * same track handle at the clock's frame. Only the drawing differs. Each unit is
 * one point in its team's colour, stood on the ground at its elmo position the
 * way the scenario editor's units are (`placement/unitsLayer.ts`): scene
 * position from `worldToScene`, height from the raw height field. Units of one
 * icon type share one `THREE.Points`, whose picture is tinted by each unit's
 * colour the way the engine and the flat map tint it. A unit under
 * construction is faint, as on the flat map.
 *
 * The flat map's wrecks, projectiles and explosion circles are drawn too, from
 * the same scene (`effects3d.ts` and `blasts3d.ts`). A wreck drawn as its model
 * by `features` (#5840) has no marker, and `features` is shown for the frame
 * before each picture, so trees and wrecks come and go with the units.
 *
 * The state marks (#5650) are the flat map's too. A cloaked unit is part
 * see-through and a carried one is not drawn. The rest are painted by
 * `paintStates` on a flat canvas laid over the view, at each unit's place on
 * screen, again whenever the camera moves. The health and build bars (#5625)
 * are painted there too, by `paintBars`, under a unit whose footprint is large
 * enough on screen, so a far camera shows none. The chosen unit's range rings
 * (#5642) are painted there too, each point stood on the ground. The lines to
 * targets (#5653) are painted there first, by `paintTargets`, from each unit's dot to its
 * target's dot or to the ground under a place, feature or projectile. The ring
 * round the unit pointed at or chosen (#5740) is painted there last, and
 * `pick` finds the unit under the pointer from the same places on screen.
 * The battle going on and the box drawn with Shift are outlined there first,
 * and what the players drew goes over the units' marks (#5741), from
 * `groundMarks3d.ts`.
 *
 * The layer draws when the clock moves or a window of the track arrives, once
 * per animation frame however many of those came first, and asks for no frame
 * while nothing changes.
 */

import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import { groundHeight, type HeightField } from "@/placement/terrain";
import type { ReplayTrackHandle } from "../replayTrack";
import {
  type BarCounts,
  type BarsContext,
  barsDepth,
  LEAST_REACH_FOR_BARS,
  paintBars,
} from "./bars";
import {
  type Blasts,
  createBlasts,
  DEATH_BLASTS,
  SHOT_BLASTS,
} from "./blasts3d";
import {
  type CircleCounts,
  type CirclesContext,
  paintCirclesOnGround,
  type UnitCircles,
} from "./circles";
import type { ReplayClock } from "./clock";
import { createShots, createWrecks } from "./effects3d";
import {
  type GroundMarks,
  type GroundMarksContext,
  type MarkCounts,
  NO_MARKS,
  paintBattleOnGround,
  paintBoxOnGround,
  paintDrawingsOnGround,
} from "./groundMarks3d";
import type { UnitIcons } from "./icons";
import { type MapViewEnv, PICK_SLOP } from "./loop";
import { buildAlpha, RING, SHOT_FRAMES, type TeamStyle } from "./paint";
import {
  paintRingsOnGround,
  type RangeRings,
  type RingsContext,
} from "./rings";
import {
  collectScene,
  createMapScene,
  isRadarOnly,
  type MapScene,
} from "./scene";
import {
  CLOAKED_ALPHA,
  isCarried,
  isCloaked,
  type MarkPlace,
  paintStates,
  type StateCounts,
  type StatesContext,
} from "./states";
import {
  type LineEnds,
  NO_LINES,
  paintTargets,
  type TargetCounts,
  type TargetLines,
  type TargetsContext,
  wantsLines,
} from "./targets";

/** The ground the dots stand on: the map's extent in elmos, its relief and the
 *  pair of heights the terrain's displacement is scaled by. */
export interface DotGround {
  field: HeightField;
  worldWidth: number;
  worldHeight: number;
  minHeight: number;
  maxHeight: number;
}

/** How wide a dot is on screen, in CSS pixels. The same at any camera distance,
 *  so a unit is as findable on the whole map as close up. */
export const DOT_PIXELS = 7;

/** The colour of a team the style table does not know. */
const UNKNOWN_TEAM = "#888888";

/** What the dots hang off, so the layer can be found in the scene. */
export const DOTS_NAME = "replay-unit-dots";
/** What the points of one icon type hang off, followed by the type's name. */
export const ICONS_NAME = "replay-unit-icons:";

/**
 * Writes where each of the scene's units stands, as `x, y, z` in scene space,
 * into `out`. Returns how many it wrote.
 *
 * `out` must hold `3 * scene.units` numbers.
 */
export function writeDotPositions(
  scene: MapScene,
  ground: DotGround,
  sceneScale: number,
  out: Float32Array,
): number {
  for (let i = 0; i < scene.units; i++) {
    const at = worldToScene(
      { x: scene.unitX[i], z: scene.unitZ[i] },
      ground.worldWidth,
      ground.worldHeight,
      sceneScale,
    );
    const height = groundHeight(
      ground.field,
      scene.unitX[i],
      scene.unitZ[i],
      ground.worldWidth,
      ground.worldHeight,
      ground.minHeight,
      ground.maxHeight,
    );
    out[i * 3] = at.x;
    out[i * 3 + 1] = height * sceneScale;
    out[i * 3 + 2] = at.z;
  }
  return scene.units;
}

/** Linear red, green and blue for each team: a team the table does not know is
 *  grey, and a faint team is darker by its share of the style's alpha. */
export function dotColours(
  teams: ReadonlyMap<number, TeamStyle>,
): Map<number, [number, number, number]> {
  const out = new Map<number, [number, number, number]>();
  for (const [team, style] of teams) {
    const colour = new THREE.Color(style.fill);
    const k = style.alpha ?? 1;
    out.set(team, [colour.r * k, colour.g * k, colour.b * k]);
  }
  return out;
}

/** Writes each unit's team colour, three numbers a unit, into `out`. */
export function writeDotColours(
  scene: MapScene,
  colours: ReadonlyMap<number, [number, number, number]>,
  out: Float32Array,
): void {
  const grey = new THREE.Color(UNKNOWN_TEAM);
  for (let i = 0; i < scene.units; i++) {
    const rgb = colours.get(scene.unitTeam[i]);
    out[i * 3] = rgb ? rgb[0] : grey.r;
    out[i * 3 + 1] = rgb ? rgb[1] : grey.g;
    out[i * 3 + 2] = rgb ? rgb[2] : grey.b;
  }
}

/** A round dot's cut-out: opaque inside the circle, clear outside it. */
function dotTexture(): THREE.DataTexture {
  const size = 16;
  const data = new Uint8Array(size * size * 4);
  const r = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inside = Math.hypot(x + 0.5 - r, y + 0.5 - r) <= r;
      const at = (y * size + x) * 4;
      data[at] = data[at + 1] = data[at + 2] = 255;
      data[at + 3] = inside ? 255 : 0;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
}

export interface UnitDotsDeps {
  /** The 3D view's scene, as `MapPreview3D` hands it over. */
  view: MapScene3D;
  /** The one open track, shared with the flat map. */
  track: ReplayTrackHandle;
  clock: ReplayClock;
  teams: ReadonlyMap<number, TeamStyle>;
  ground: DotGround;
  env: MapViewEnv;
  /** The game's map icons. Null draws every unit as a dot. */
  icons?: UnitIcons | null;
  /** Mark where shots landed and units died, as the flat map's Explosions
   *  switch says. Left
   *  out it is off. */
  explosions?: boolean;
  /** The colour of each unit rules parameter, which turns on the state marks,
   *  as the flat map's States switch says. Left out or null they are off. */
  states?: readonly string[] | null;
  /** Draws health and build bars, as the flat map's Bars switch says. Left
   *  out they are off. */
  bars?: boolean;
  /** The chosen unit's range rings (#5642). Left out or null there are none. */
  rings?: RangeRings | null;
  /** The shield and decloak circles (#5651). Left out or null there are none. */
  circles?: UnitCircles | null;
  /** Which lines to targets to draw, as the flat map's Targets and Builder
   *  work switches say. Left out there are none. */
  targets?: TargetLines;
  /** The battle outlines, the drawn box and the players' drawings (#5741).
   *  Left out there are none. */
  marks?: GroundMarks;
  /** The serial of the unit to ring. Left out or null none is. */
  highlight?: number | null;
  /** The ally team to draw the match as seen by (#5748). Left out or null
   *  every unit is drawn. */
  viewAs?: number | null;
  /** Told after each picture where the ringed unit's ring is, in the pixels
   *  of `overlay`, or null when no unit is ringed or it is not drawn. Not
   *  called without an overlay. */
  onRing?: (ring: UnitRing | null, overlay: HTMLCanvasElement) => void;
  /** Called when the ringed unit leaves the picture, as when it dies. */
  onHighlightLost?: () => void;
  /** The track's features drawn as models (#5840). Left out or null every
   *  wreck is a marker. */
  features?: ModelFeatures | null;
}

/** The header's features drawn as their models, by their index in it. */
export interface ModelFeatures {
  /** Show the features there at `frame` and hide the rest. It does not render,
   *  as the picture it is for renders once for everything. */
  showAt(frame: number): void;
  /** Whether this feature is drawn as a model, so a wreck needs no marker. */
  drawn(feature: number): boolean;
}

/** Where the ringed unit's ring is drawn: its centre and radius. */
export interface UnitRing {
  x: number;
  y: number;
  radius: number;
}

/** A unit found under the pointer. */
export interface PickedUnit {
  serial: number;
  def: number;
  team: number;
}

export interface UnitDotsLayer {
  /** Colour the teams in these styles from the next picture. */
  setTeams(teams: ReadonlyMap<number, TeamStyle>): void;
  /** Draw units as these icons from the next picture, or all as dots. */
  setIcons(icons: UnitIcons | null): void;
  /** Draw the track's features as these models from the next picture, or
   *  every wreck as a marker for null. */
  setFeatures(features: ModelFeatures | null): void;
  /** Mark where shots landed and units died from the next picture, or not. */
  setExplosions(on: boolean): void;
  /** Draw the state marks in these parameter colours, or none for null. */
  setStates(states: readonly string[] | null): void;
  /** Draw the health and build bars from the next picture, or not. */
  setBars(on: boolean): void;
  /** Draw these range rings from the next picture, or none for null. */
  setRings(rings: RangeRings | null): void;
  /** How many range rings the last picture drew on the overlay. */
  lastRings(): number;
  /** Draw these shield and decloak circles from the next picture, or none
   *  for null. */
  setCircles(circles: UnitCircles | null): void;
  /** How many circles the last picture drew on the overlay, or null when there
   *  is no overlay. */
  lastCircles(): CircleCounts | null;
  /** Draw these lines to targets from the next picture. */
  setTargets(lines: TargetLines): void;
  /** Draw the match as this ally team saw it from the next picture, or all of
   *  it for null. */
  setViewAs(allyTeam: number | null): void;
  /** How many lines the last picture drew on the overlay, or null when there
   *  is no overlay. */
  lastTargets(): TargetCounts | null;
  /** Draw these marks on the ground from the next picture. */
  setMarks(marks: GroundMarks): void;
  /** What the last picture drew on the ground, or null when there is no
   *  overlay. */
  lastMarks(): MarkCounts | null;
  /** How many of each state mark the last picture drew on the overlay, or
   *  null when there is no overlay. */
  lastStates(): StateCounts | null;
  /** How many bars the last picture drew on the overlay, or null when there
   *  is no overlay or the bars are off. */
  lastBars(): BarCounts | null;
  /** Ring this unit, by its serial, or none for null, as the flat map rings
   *  the unit the pointer is on or the chosen one. */
  setHighlight(serial: number | null): void;
  /** The unit drawn under a point of the view's canvas, in CSS pixels from its
   *  top left corner: the nearest one whose dot or icon reaches it. */
  pick(x: number, y: number): PickedUnit | null;
  /** Draws the clock's frame now. How many units it drew, or null while the
   *  frame's window is still loading. */
  drawNow(): number | null;
  dispose(): void;
}

/**
 * Where a point in scene space is on a canvas `width` by `height` pixels seen
 * through `camera`, in `out`. False when it is behind the camera.
 */
export function projectToCanvas(
  camera: THREE.Camera,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  out: MarkPlace,
): boolean {
  const v = projected.set(x, y, z).project(camera);
  if (v.z > 1 || v.z < -1) return false;
  out.x = ((v.x + 1) / 2) * width;
  out.y = ((1 - v.y) / 2) * height;
  return true;
}
const projected = new THREE.Vector3();

/** How many canvas pixels `size` scene units at `x, y, z` cover on a canvas
 *  `height` pixels tall seen through `camera`. */
export function sizeOnCanvas(
  camera: THREE.PerspectiveCamera,
  x: number,
  y: number,
  z: number,
  size: number,
  height: number,
): number {
  const distance = camera.position.distanceTo(projected.set(x, y, z));
  if (distance <= 0) return 0;
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  return (size * height) / (2 * distance * tan);
}

/** One `THREE.Points` with buffers for as many units as it has room for. */
interface Group {
  points: THREE.Points;
  material: THREE.PointsMaterial;
  texture: THREE.Texture;
  geometry: THREE.BufferGeometry;
  capacity: number;
  positions: Float32Array;
  /** Each unit's colour and how solid it is. */
  rgba: Float32Array;
  /** How many units it draws in the picture being filled. */
  count: number;
}

function createGroup(
  name: string,
  size: number,
  texture: THREE.Texture,
  icon: boolean,
): Group {
  const material = new THREE.PointsMaterial({
    size,
    sizeAttenuation: false,
    vertexColors: true,
    // A dot is a cut-out of its colour. An icon's picture is multiplied by
    // the colour, which is how the engine tints it.
    ...(icon ? { map: texture } : { alphaMap: texture }),
    // Only the clear corners are cut. A unit under construction is a quarter
    // solid at the least, so a higher cut would lose it.
    alphaTest: 0.01,
    // Drawn through the terrain so a unit behind a ridge is not lost, as the
    // scenario editor's marker boxes are.
    depthTest: false,
    transparent: true,
  });
  const geometry = new THREE.BufferGeometry();
  const points = new THREE.Points(geometry, material);
  points.name = name;
  points.renderOrder = 2;
  // The geometry has no bounds until it is filled, and the units span the map.
  points.frustumCulled = false;
  return {
    points,
    material,
    texture,
    geometry,
    capacity: 0,
    positions: new Float32Array(0),
    rgba: new Float32Array(0),
    count: 0,
  };
}

/** A fresh geometry with room for `count` units. The old one is disposed,
 *  because replacing an attribute leaves its buffer on the GPU. */
function growGroup(group: Group, count: number): void {
  group.capacity = Math.max(count, group.capacity * 2, 256);
  group.positions = new Float32Array(group.capacity * 3);
  group.rgba = new Float32Array(group.capacity * 4);
  group.geometry.dispose();
  group.geometry = new THREE.BufferGeometry();
  group.geometry.setAttribute(
    "position",
    new THREE.BufferAttribute(group.positions, 3).setUsage(
      THREE.DynamicDrawUsage,
    ),
  );
  group.geometry.setAttribute(
    "color",
    // Four to a unit, so three.js reads the last as the unit's opacity.
    new THREE.BufferAttribute(group.rgba, 4).setUsage(THREE.DynamicDrawUsage),
  );
  group.points.geometry = group.geometry;
}

function disposeGroup(group: Group): void {
  group.points.removeFromParent();
  group.geometry.dispose();
  group.texture.dispose();
  group.material.dispose();
}

export function createUnitDotsLayer(deps: UnitDotsDeps): UnitDotsLayer {
  const { view, track, clock, ground, env } = deps;
  const collected = createMapScene();
  let teams = deps.teams;
  let colours = dotColours(teams);
  let icons = deps.icons ?? null;
  let allPositions = new Float32Array(0);
  let allRgb = new Float32Array(0);

  const dots = createGroup(DOTS_NAME, DOT_PIXELS, dotTexture(), false);
  growGroup(dots, 0);
  view.scene.add(dots.points);
  let explosions = deps.explosions ?? false;
  let states = deps.states ?? null;
  let stateCounts: StateCounts | null = null;
  let bars = deps.bars ?? false;
  let barCounts: BarCounts | null = null;
  let rings = deps.rings ?? null;
  let ringCount = 0;
  let circles = deps.circles ?? null;
  let circleCounts: CircleCounts | null = null;
  const ringPoint = new Float32Array(3);
  let targets = deps.targets ?? NO_LINES;
  let targetCounts: TargetCounts | null = null;
  let marks = deps.marks ?? NO_MARKS;
  let markCounts: MarkCounts | null = null;
  let highlight = deps.highlight ?? null;
  let viewAs = deps.viewAs ?? null;
  let features = deps.features ?? null;
  /** Whether the last picture drew the ringed unit. */
  let ringed = false;
  /** A scene position for the far end of a line, reused. */
  const lineEnd = new Float32Array(3);
  const lineAt: MarkPlace = { x: 0, y: 0, reach: 0 };
  const pickAt: MarkPlace = { x: 0, y: 0, reach: 0 };
  /** The size on screen, in CSS pixels, of each unit drawn in the last
   *  picture, 0 for one not drawn. */
  let sizeOf = new Float32Array(0);
  // The marks' own canvas over the view's, which takes no pointer events.
  const canvas = view.renderer?.domElement;
  const overlay =
    canvas?.parentElement && typeof document !== "undefined"
      ? document.createElement("canvas")
      : null;
  if (overlay && canvas?.parentElement) {
    overlay.dataset.layer = "replay-unit-states";
    overlay.style.position = "absolute";
    overlay.style.pointerEvents = "none";
    canvas.parentElement.insertBefore(overlay, canvas.nextSibling);
  }
  const overlayCtx = overlay?.getContext("2d") ?? null;
  const paintOverlay = () => {
    if (!overlay || !overlayCtx || !canvas) return;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * ratio);
    const height = Math.round(canvas.clientHeight * ratio);
    overlay.style.left = `${canvas.offsetLeft}px`;
    overlay.style.top = `${canvas.offsetTop}px`;
    overlay.style.width = `${canvas.clientWidth}px`;
    overlay.style.height = `${canvas.clientHeight}px`;
    if (overlay.width !== width) overlay.width = width;
    if (overlay.height !== height) overlay.height = height;
    overlayCtx.setTransform(1, 0, 0, 1, 0, 0);
    overlayCtx.clearRect(0, 0, width, height);
    stateCounts = null;
    barCounts = null;
    ringCount = 0;
    circleCounts = null;
    targetCounts = null;
    markCounts = null;
    if (collected.frame < 0) {
      deps.onRing?.(null, overlay);
      return;
    }
    const place = (i: number, out: MarkPlace) => {
      if (sizeOf[i] === 0) return false;
      out.reach = (sizeOf[i] / 2) * ratio;
      return projectToCanvas(
        view.camera,
        allPositions[i * 3],
        allPositions[i * 3 + 1],
        allPositions[i * 3 + 2],
        width,
        height,
        out,
      );
    };
    const onGround = (x: number, z: number, out: MarkPlace) => {
      stand(x, z, ringPoint, 0);
      return projectToCanvas(
        view.camera,
        ringPoint[0],
        ringPoint[1],
        ringPoint[2],
        width,
        height,
        out,
      );
    };
    const marksCtx = overlayCtx as GroundMarksContext;
    // The battle and the box go under everything, as on the flat map.
    markCounts = {
      battle: paintBattleOnGround(
        marksCtx,
        marks.battles,
        collected.frame,
        onGround,
        ratio,
        marks.battleLabel,
      ),
      box: paintBoxOnGround(marksCtx, marks.box, onGround, ratio),
      drawings: 0,
    };
    // The circles go under the rest, as on the flat map.
    circleCounts = paintCirclesOnGround(
      overlayCtx as CirclesContext,
      collected,
      circles,
      (x, z, out) => {
        stand(x, z, ringPoint, 0);
        return projectToCanvas(
          view.camera,
          ringPoint[0],
          ringPoint[1],
          ringPoint[2],
          width,
          height,
          out,
        );
      },
      (i, elmos) =>
        sizeOnCanvas(
          view.camera,
          allPositions[i * 3],
          allPositions[i * 3 + 1],
          allPositions[i * 3 + 2],
          elmos * view.scale,
          height,
        ),
      ratio,
    );
    targetCounts = paintTargets(
      overlayCtx as TargetsContext,
      collected,
      teams,
      ratio,
      targets,
      (l: number, out: LineEnds) => {
        const from = collected.lineFrom[l];
        if (sizeOf[from] === 0) return false;
        if (!place(from, lineAt)) return false;
        out.fromX = lineAt.x;
        out.fromY = lineAt.y;
        const to = collected.lineTo[l];
        if (to >= 0) {
          if (!place(to, lineAt)) return false;
        } else {
          stand(collected.lineToX[l], collected.lineToZ[l], lineEnd, 0);
          if (
            !projectToCanvas(
              view.camera,
              lineEnd[0],
              lineEnd[1],
              lineEnd[2],
              width,
              height,
              lineAt,
            )
          ) {
            return false;
          }
        }
        out.toX = lineAt.x;
        out.toY = lineAt.y;
        return true;
      },
    );
    if (bars) {
      // An icon is the same size at any distance, so the unit's footprint on
      // screen says whether it is close enough for bars.
      const least = LEAST_REACH_FOR_BARS * ratio;
      barCounts = paintBars(
        overlayCtx as BarsContext,
        collected,
        (i, out) => {
          if (!place(i, out)) return false;
          const half = Math.max(
            collected.unitAlong[i],
            collected.unitAcross[i],
          );
          const reach = sizeOnCanvas(
            view.camera,
            allPositions[i * 3],
            allPositions[i * 3 + 1],
            allPositions[i * 3 + 2],
            half * view.scale,
            height,
          );
          return reach >= least;
        },
        ratio,
      );
    }
    ringCount = paintRingsOnGround(
      overlayCtx as RingsContext,
      collected,
      rings,
      (x, z, out) => {
        stand(x, z, ringPoint, 0);
        return projectToCanvas(
          view.camera,
          ringPoint[0],
          ringPoint[1],
          ringPoint[2],
          width,
          height,
          out,
        );
      },
      ratio,
    );
    if (states) {
      stateCounts = paintStates(
        overlayCtx as StatesContext,
        collected,
        place,
        ratio,
        states,
        bars ? (i) => barsDepth(collected.unitBarRows[i]) : null,
      );
    }
    // The drawings go over the units' marks, as on the flat map.
    markCounts.drawings = paintDrawingsOnGround(
      marksCtx,
      marks.drawings,
      collected.frame,
      onGround,
      ratio,
      teams,
    );
    // The ring goes on top, the size of the flat map's round its mark.
    let ring: UnitRing | null = null;
    const at = highlight === null ? -1 : indexOf(highlight);
    if (at >= 0 && place(at, lineAt)) {
      const radius = lineAt.reach * Math.SQRT2 + 3 * ratio;
      overlayCtx.beginPath();
      overlayCtx.arc(lineAt.x, lineAt.y, radius, 0, Math.PI * 2);
      overlayCtx.lineWidth = 1.5 * ratio;
      overlayCtx.strokeStyle = RING;
      overlayCtx.stroke();
      ring = { x: lineAt.x, y: lineAt.y, radius };
    }
    if (highlight !== null && ringed && !ring) deps.onHighlightLost?.();
    ringed = ring !== null;
    deps.onRing?.(ring, overlay);
  };
  /** The scene index of the unit with this serial that is drawn, or -1. */
  const indexOf = (serial: number): number => {
    for (let i = 0; i < collected.units; i++) {
      if (collected.unitSerial[i] === serial && sizeOf[i] > 0) return i;
    }
    return -1;
  };
  view.controls?.addEventListener("change", paintOverlay);
  const deaths = createBlasts(DEATH_BLASTS, view.scale);
  const landings = createBlasts(SHOT_BLASTS, view.scale);
  const wrecks = createWrecks();
  const shots = createShots();
  view.scene.add(wrecks.points, landings.points, deaths.points, shots.lines);
  /** The points of each icon type, made when a unit of that type is first
   *  drawn. */
  const iconGroups = new Map<string, Group>();
  /** The group each unit definition is drawn in. */
  const groupOfDef = new Map<number, Group>();

  const groupOf = (def: number): Group => {
    let group = groupOfDef.get(def);
    if (group) return group;
    const type = icons?.type(def) ?? null;
    if (!type) {
      group = dots;
    } else {
      group = iconGroups.get(type.name);
      if (!group) {
        const texture = new THREE.Texture(type.picture);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.needsUpdate = true;
        group = createGroup(ICONS_NAME + type.name, type.edge, texture, true);
        growGroup(group, 0);
        view.scene.add(group.points);
        iconGroups.set(type.name, group);
      }
    }
    groupOfDef.set(def, group);
    return group;
  };

  /** Writes the scene position of elmo `x, z` on the ground into `out` at
   *  `at`. */
  const stand = (x: number, z: number, out: Float32Array, at: number) => {
    const p = worldToScene(
      { x, z },
      ground.worldWidth,
      ground.worldHeight,
      view.scale,
    );
    out[at] = p.x;
    out[at + 1] =
      groundHeight(
        ground.field,
        x,
        z,
        ground.worldWidth,
        ground.worldHeight,
        ground.minHeight,
        ground.maxHeight,
      ) * view.scale;
    out[at + 2] = p.z;
  };

  /** The circles of one kind: deaths when `death` is 1, shots landing at 0. */
  const writeBlasts = (layer: Blasts, death: number) => {
    let count = 0;
    for (let i = 0; i < collected.blasts; i++) {
      if (collected.blastDeath[i] === death) count++;
    }
    const out = layer.reserve(count);
    let n = 0;
    for (let i = 0; i < collected.blasts; i++) {
      if (collected.blastDeath[i] !== death) continue;
      stand(collected.blastX[i], collected.blastZ[i], out.positions, n * 3);
      out.progress[n] = collected.blastProgress[i];
      n++;
    }
    layer.show(n);
  };

  const writeWrecks = () => {
    const out = wrecks.reserve(collected.wrecks);
    let n = 0;
    for (let i = 0; i < collected.wrecks; i++) {
      if (features?.drawn(collected.wreckFeature[i])) continue;
      stand(collected.wreckX[i], collected.wreckZ[i], out, n * 3);
      n++;
    }
    wrecks.show(n);
  };

  const writeShots = () => {
    const count = collected.projectiles;
    const out = shots.reserve(count);
    for (let i = 0; i < count; i++) {
      const x = collected.shotX[i];
      const z = collected.shotZ[i];
      const bx = x - collected.shotVx[i] * SHOT_FRAMES;
      const bz = z - collected.shotVz[i] * SHOT_FRAMES;
      // Both ends of the line hold the head and where it was, and the shader
      // places the tail.
      for (const v of [i * 6, i * 6 + 3]) {
        stand(x, z, out.position, v);
        stand(bx, bz, out.back, v);
      }
    }
    shots.show(count);
  };

  const dropIcons = () => {
    for (const group of iconGroups.values()) disposeGroup(group);
    iconGroups.clear();
    groupOfDef.clear();
  };

  let dirty = true;
  let pending: number | null = null;
  let disposed = false;

  const draw = (): number | null => {
    const frame = clock.frame;
    track.follow(frame, clock.direction);
    if (
      !collectScene(
        track,
        frame,
        collected,
        explosions,
        wantsLines(targets),
        viewAs,
      )
    ) {
      return null;
    }
    writeBlasts(deaths, 1);
    writeBlasts(landings, 0);
    features?.showAt(frame);
    writeWrecks();
    writeShots();
    const units = collected.units;
    if (allPositions.length < units * 3) {
      allPositions = new Float32Array(units * 3);
      allRgb = new Float32Array(units * 3);
    }
    writeDotPositions(collected, ground, view.scale, allPositions);
    writeDotColours(collected, colours, allRgb);

    for (const group of [dots, ...iconGroups.values()]) group.count = 0;
    const of: (Group | null)[] = new Array(units);
    if (sizeOf.length < units) sizeOf = new Float32Array(units * 2);
    for (let i = 0; i < units; i++) {
      // A carried unit is drawn as its transport.
      if (isCarried(collected, i)) {
        of[i] = null;
        sizeOf[i] = 0;
        continue;
      }
      // A radar dot is a plain dot that nothing is drawn beside and the
      // pointer does not find.
      if (isRadarOnly(collected, i)) {
        of[i] = dots;
        sizeOf[i] = 0;
        dots.count++;
        continue;
      }
      const group = groupOf(collected.unitDef[i]);
      sizeOf[i] = group.material.size;
      of[i] = group;
      group.count++;
    }
    // Read again, as counting can make the group of a type first seen now.
    for (const group of [dots, ...iconGroups.values()]) {
      if (group.count > group.capacity) growGroup(group, group.count);
      group.count = 0;
    }
    for (let i = 0; i < units; i++) {
      const group = of[i];
      if (!group) continue;
      const at = group.count * 3;
      const rgba = group.count * 4;
      for (let k = 0; k < 3; k++) {
        group.positions[at + k] = allPositions[i * 3 + k];
        group.rgba[rgba + k] = allRgb[i * 3 + k];
      }
      // A unit under construction is faint, and a cloaked one part
      // see-through, as on the flat map.
      group.rgba[rgba + 3] =
        buildAlpha(collected.unitBuild[i]) *
        (states && isCloaked(collected, i) ? CLOAKED_ALPHA : 1);
      group.count++;
    }
    for (const group of [dots, ...iconGroups.values()]) {
      const attributes = group.geometry.attributes;
      attributes.position.needsUpdate = true;
      attributes.color.needsUpdate = true;
      group.geometry.setDrawRange(0, group.count);
    }
    view.render();
    paintOverlay();
    return units;
  };

  const tick = () => {
    pending = null;
    if (disposed || !dirty) return;
    dirty = false;
    draw();
  };

  const invalidate = () => {
    dirty = true;
    if (disposed || pending !== null) return;
    pending = env.requestFrame(tick);
  };

  const stops = [clock.subscribe(invalidate), track.subscribe(invalidate)];
  invalidate();

  return {
    setTeams(next) {
      teams = next;
      colours = dotColours(next);
      invalidate();
    },
    setIcons(next) {
      if (next === icons) return;
      icons = next;
      dropIcons();
      invalidate();
    },
    setFeatures(next) {
      if (next === features) return;
      features = next;
      invalidate();
    },
    setExplosions(next) {
      if (next === explosions) return;
      explosions = next;
      invalidate();
    },
    setStates(next) {
      if (next === states) return;
      states = next;
      invalidate();
    },
    setBars(next) {
      if (next === bars) return;
      bars = next;
      invalidate();
    },
    setRings(next) {
      if (next === rings) return;
      rings = next;
      invalidate();
    },
    setCircles(next) {
      if (next === circles) return;
      circles = next;
      invalidate();
    },
    lastRings: () => ringCount,
    lastCircles: () => circleCounts,
    setTargets(next) {
      if (
        next.weapons === targets.weapons &&
        next.builders === targets.builders &&
        next.selected === targets.selected
      ) {
        return;
      }
      targets = next;
      invalidate();
    },
    lastTargets: () => targetCounts,
    setMarks(next) {
      if (next === marks) return;
      marks = next;
      paintOverlay();
    },
    lastMarks: () => markCounts,
    setViewAs(next) {
      if (next === viewAs) return;
      viewAs = next;
      invalidate();
    },
    lastStates: () => stateCounts,
    lastBars: () => barCounts,
    setHighlight(serial) {
      if (serial === highlight) return;
      highlight = serial;
      ringed = false;
      paintOverlay();
    },
    pick(x, y) {
      if (!canvas || collected.frame < 0) return null;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      let found = -1;
      let best = Number.POSITIVE_INFINITY;
      for (let i = 0; i < collected.units; i++) {
        if (sizeOf[i] === 0) continue;
        if (
          !projectToCanvas(
            view.camera,
            allPositions[i * 3],
            allPositions[i * 3 + 1],
            allPositions[i * 3 + 2],
            width,
            height,
            pickAt,
          )
        ) {
          continue;
        }
        const gap = Math.hypot(pickAt.x - x, pickAt.y - y);
        if (gap <= sizeOf[i] / 2 + PICK_SLOP && gap < best) {
          best = gap;
          found = i;
        }
      }
      if (found < 0) return null;
      return {
        serial: collected.unitSerial[found],
        def: collected.unitDef[found],
        team: collected.unitTeam[found],
      };
    },
    drawNow: draw,
    dispose() {
      view.controls?.removeEventListener("change", paintOverlay);
      overlay?.remove();
      disposed = true;
      if (pending !== null) env.cancelFrame(pending);
      pending = null;
      for (const stop of stops) stop();
      dropIcons();
      disposeGroup(dots);
      deaths.dispose();
      landings.dispose();
      wrecks.dispose();
      shots.dispose();
      view.render();
    },
  };
}
