import type { ReplayTrackHandle, UnitMark } from "../replayTrack";
import { SIGHT_FLAG, STATUS_FLAG } from "../replayTrack/trackWindow";

/**
 * Everything the map view draws at one frame (#3807), as flat arrays the
 * painter and the pointer both read.
 *
 * One scene is made for a view and filled again for each picture, so drawing
 * allocates nothing once the arrays have grown to the match's busiest frame.
 * The arrays stay inside the view. Nothing here is ever a React prop.
 */
export interface MapScene {
  /** The frame the scene was last filled for, or -1 before the first. */
  frame: number;
  units: number;
  /** Elmos along x and z. */
  unitX: Float32Array;
  unitZ: Float32Array;
  /** Where the unit's front points on the map. */
  unitFx: Float32Array;
  unitFz: Float32Array;
  /** Half the footprint in elmos: across the unit, and along its facing. */
  unitAcross: Float32Array;
  unitAlong: Float32Array;
  /** 0 to 1, with 1 for complete. */
  unitBuild: Float32Array;
  /** 0 to 1, with 1 for full health. */
  unitHealth: Float32Array;
  /** How many bars the last picture drew under the unit (#5625), which the
   *  state marks' dots go below. */
  unitBarRows: Uint8Array;
  unitTeam: Uint8Array;
  unitDef: Uint16Array;
  unitSerial: Uint32Array;
  /** `STATUS_FLAG` bits: cloaked, stunned, carried (#5650). */
  unitFlags: Uint8Array;
  /** Shots in the unit's stockpile. */
  unitStockpile: Uint16Array;
  /** Its shield's charge, 0 to 1, and 0 with no shield (#5651). */
  unitShield: Float32Array;
  /** A bit for each unit rules parameter above 0, as `UnitMark.params`. */
  unitParams: Uint32Array;
  /** How many carried units this one is carrying. */
  unitCarrying: Uint16Array;
  /** 1 for a unit the side the map is viewed as had on radar and out of sight
   *  (#5748). It is drawn as a plain dot, and its type and state are not. */
  unitRadar: Uint8Array;
  projectiles: number;
  shotX: Float32Array;
  shotZ: Float32Array;
  /** Elmos per frame. */
  shotVx: Float32Array;
  shotVz: Float32Array;
  wrecks: number;
  wreckX: Float32Array;
  wreckZ: Float32Array;
  /** Each wreck's index in the header's features, which names it. */
  wreckFeature: Uint32Array;
  /** Where a shot landed or a unit died in the last few frames (#5317). */
  blasts: number;
  blastX: Float32Array;
  blastZ: Float32Array;
  /** How far through its fade each is: above 0, and below 1. */
  blastProgress: Float32Array;
  /** 1 for a unit's death and 0 for a shot landing. */
  blastDeath: Uint8Array;
  /** A line from a unit to what it aims at or works on (#5653). */
  lines: number;
  /** The unit it runs from, as an index into the unit arrays. */
  lineFrom: Uint32Array;
  /** The unit it runs to, as an index into the unit arrays, or -1 for a place,
   *  a feature or a projectile. */
  lineTo: Int32Array;
  /** Where it ends, in elmos. */
  lineToX: Float32Array;
  lineToZ: Float32Array;
  /** 1 for builder work and 0 for a weapon. */
  lineBuilder: Uint8Array;
}

/** How long a circle takes to fade, in seconds of match time. A fraction of a
 *  second, chosen by eye on a real battle. */
export const EXPLOSION_SECONDS = 0.4;

/** Room for this many of each to begin with. The arrays double when a frame
 *  has more, so this is where they start and not a limit. */
const START = 256;

export function createMapScene(): MapScene {
  return {
    frame: -1,
    units: 0,
    unitX: new Float32Array(START),
    unitZ: new Float32Array(START),
    unitFx: new Float32Array(START),
    unitFz: new Float32Array(START),
    unitAcross: new Float32Array(START),
    unitAlong: new Float32Array(START),
    unitBuild: new Float32Array(START),
    unitHealth: new Float32Array(START),
    unitBarRows: new Uint8Array(START),
    unitTeam: new Uint8Array(START),
    unitDef: new Uint16Array(START),
    unitSerial: new Uint32Array(START),
    unitFlags: new Uint8Array(START),
    unitStockpile: new Uint16Array(START),
    unitShield: new Float32Array(START),
    unitParams: new Uint32Array(START),
    unitCarrying: new Uint16Array(START),
    unitRadar: new Uint8Array(START),
    projectiles: 0,
    shotX: new Float32Array(START),
    shotZ: new Float32Array(START),
    shotVx: new Float32Array(START),
    shotVz: new Float32Array(START),
    wrecks: 0,
    wreckX: new Float32Array(START),
    wreckZ: new Float32Array(START),
    wreckFeature: new Uint32Array(START),
    blasts: 0,
    blastX: new Float32Array(START),
    blastZ: new Float32Array(START),
    blastProgress: new Float32Array(START),
    blastDeath: new Uint8Array(START),
    lines: 0,
    lineFrom: new Uint32Array(START),
    lineTo: new Int32Array(START),
    lineToX: new Float32Array(START),
    lineToZ: new Float32Array(START),
    lineBuilder: new Uint8Array(START),
  };
}

type Arrays =
  | Float32Array
  | Uint8Array
  | Uint16Array
  | Uint32Array
  | Int32Array;

function grown<T extends Arrays>(array: T): T {
  const next = new (array.constructor as new (n: number) => T)(
    array.length * 2,
  );
  next.set(array);
  return next;
}

function growUnits(s: MapScene): void {
  s.unitX = grown(s.unitX);
  s.unitZ = grown(s.unitZ);
  s.unitFx = grown(s.unitFx);
  s.unitFz = grown(s.unitFz);
  s.unitAcross = grown(s.unitAcross);
  s.unitAlong = grown(s.unitAlong);
  s.unitBuild = grown(s.unitBuild);
  s.unitHealth = grown(s.unitHealth);
  s.unitBarRows = grown(s.unitBarRows);
  s.unitTeam = grown(s.unitTeam);
  s.unitDef = grown(s.unitDef);
  s.unitSerial = grown(s.unitSerial);
  s.unitFlags = grown(s.unitFlags);
  s.unitStockpile = grown(s.unitStockpile);
  s.unitShield = grown(s.unitShield);
  s.unitParams = grown(s.unitParams);
  s.unitCarrying = grown(s.unitCarrying);
  s.unitRadar = grown(s.unitRadar);
}

function growShots(s: MapScene): void {
  s.shotX = grown(s.shotX);
  s.shotZ = grown(s.shotZ);
  s.shotVx = grown(s.shotVx);
  s.shotVz = grown(s.shotVz);
}

/**
 * Fills `scene` with what the track has at `frame`. False, with the scene left
 * as it was, while the frame's window is still loading: the view keeps the
 * picture it has.
 *
 * `explosions` also collects the circles for shots that landed and units that
 * died just before `frame`. They depend on the frame alone, so a frame has the
 * same circles however time got to it.
 *
 * `targets` also collects a line for each unit's target (#5653), from the unit
 * to the unit, place, feature or projectile it aims at or works on. Off, the
 * scene has none.
 *
 * `viewAs` is an ally team, to draw the map as that side saw it (#5748), or
 * null for everyone. An enemy unit the side could not see is left out, and one
 * it had on radar only is marked in `unitRadar` with its state cleared.
 *
 * Only a wreck of the header's features is drawn (#3967). The rest are the
 * map's scenery, trees and rocks, and the map's picture already shows them.
 */
export function collectScene(
  handle: ReplayTrackHandle,
  frame: number,
  scene: MapScene,
  explosions = false,
  targets = false,
  viewAs: number | null = null,
): boolean {
  if (!handle.isReady(frame)) return false;
  const { unitFootprints, features, framesPerSecond, teams } = handle.header;
  const allyOf = (team: number) =>
    teams.find((t) => t.id === team)?.allyTeam ?? -1;

  let units = 0;
  const visit = (u: UnitMark) => {
    let radar = false;
    if (viewAs !== null && allyOf(u.team) !== viewAs) {
      if ((u.sight & SIGHT_FLAG.los) === 0) {
        if ((u.sight & SIGHT_FLAG.radar) === 0) return;
        radar = true;
      }
    }
    if (units === scene.unitX.length) growUnits(scene);
    const footprint = unitFootprints[u.def];
    scene.unitX[units] = u.x;
    scene.unitZ[units] = u.z;
    scene.unitFx[units] = u.fx;
    scene.unitFz[units] = u.fz;
    scene.unitAcross[units] = footprint ? footprint[0] / 2 : 0;
    scene.unitAlong[units] = footprint ? footprint[1] / 2 : 0;
    scene.unitBuild[units] = u.build;
    scene.unitHealth[units] = u.health;
    scene.unitBarRows[units] = 0;
    scene.unitTeam[units] = u.team;
    scene.unitDef[units] = u.def;
    scene.unitSerial[units] = u.serial;
    scene.unitFlags[units] = u.flags;
    scene.unitStockpile[units] = u.stockpile;
    scene.unitShield[units] = u.shield;
    scene.unitParams[units] = u.params;
    scene.unitCarrying[units] = 0;
    scene.unitRadar[units] = radar ? 1 : 0;
    if (radar) {
      // A radar dot says nothing of what the unit is or how it is.
      scene.unitBuild[units] = 1;
      scene.unitHealth[units] = 1;
      scene.unitFlags[units] = 0;
      scene.unitStockpile[units] = 0;
      scene.unitShield[units] = 0;
      scene.unitParams[units] = 0;
    }
    units++;
  };
  if (viewAs === null) handle.forEachUnit(frame, visit);
  else handle.forEachUnit(frame, visit, viewAs);
  countCarried(scene, units, handle.header.unitTypes);

  let shots = 0;
  handle.forEachProjectile(frame, (p) => {
    if (shots === scene.shotX.length) growShots(scene);
    scene.shotX[shots] = p.x;
    scene.shotZ[shots] = p.z;
    scene.shotVx[shots] = p.vx;
    scene.shotVz[shots] = p.vz;
    shots++;
  });

  let wrecks = 0;
  for (let i = 0; i < features.first.length; i++) {
    if (
      !features.wreck[i] ||
      features.first[i] > frame ||
      features.last[i] < frame
    ) {
      continue;
    }
    if (wrecks === scene.wreckX.length) {
      scene.wreckX = grown(scene.wreckX);
      scene.wreckZ = grown(scene.wreckZ);
      scene.wreckFeature = grown(scene.wreckFeature);
    }
    scene.wreckX[wrecks] = features.x[i];
    scene.wreckZ[wrecks] = features.z[i];
    scene.wreckFeature[wrecks] = i;
    wrecks++;
  }

  let blasts = 0;
  if (explosions) {
    const span = Math.max(Math.round(EXPLOSION_SECONDS * framesPerSecond), 1);
    handle.forEachExplosion(frame, span, (e) => {
      if (blasts === scene.blastX.length) {
        scene.blastX = grown(scene.blastX);
        scene.blastZ = grown(scene.blastZ);
        scene.blastProgress = grown(scene.blastProgress);
        scene.blastDeath = grown(scene.blastDeath);
      }
      scene.blastX[blasts] = e.x;
      scene.blastZ[blasts] = e.z;
      scene.blastProgress[blasts] = e.age / (span + 1);
      scene.blastDeath[blasts] = e.death ? 1 : 0;
      blasts++;
    });
  }

  scene.lines = targets
    ? collectLines(handle, frame, scene, units, viewAs !== null)
    : 0;
  scene.frame = frame;
  scene.blasts = blasts;
  scene.units = units;
  scene.projectiles = shots;
  scene.wrecks = wrecks;
  return true;
}

/** Whether unit `i` is a radar dot, drawn with no type or state (#5748). */
export function isRadarOnly(scene: MapScene, i: number): boolean {
  return scene.unitRadar[i] === 1;
}

/** Each unit's index in the scene by its serial, filled again for each frame
 *  that collects lines. */
const indexOf = new Map<number, number>();

/** Fills the scene's lines, after its first `units` units. A line from or to a
 *  carried unit is left out, as the unit is not drawn. So is one from a radar
 *  dot, and, when `viewed`, one to a unit the side could not see. */
function collectLines(
  handle: ReplayTrackHandle,
  frame: number,
  scene: MapScene,
  units: number,
  viewed: boolean,
): number {
  indexOf.clear();
  for (let i = 0; i < units; i++) indexOf.set(scene.unitSerial[i], i);
  const carried = (i: number) =>
    (scene.unitFlags[i] & STATUS_FLAG.carried) !== 0;
  let lines = 0;
  handle.forEachTarget(frame, (t) => {
    const from = indexOf.get(t.from);
    // What a radar dot aims at is not known.
    if (from === undefined || carried(from) || isRadarOnly(scene, from)) {
      return;
    }
    const to = t.to < 0 ? -1 : (indexOf.get(t.to) ?? -1);
    // A unit the side could not see is not given away by a line to it.
    if (viewed && t.to >= 0 && to < 0) return;
    if (to >= 0 && carried(to)) return;
    if (lines === scene.lineFrom.length) {
      scene.lineFrom = grown(scene.lineFrom);
      scene.lineTo = grown(scene.lineTo);
      scene.lineToX = grown(scene.lineToX);
      scene.lineToZ = grown(scene.lineToZ);
      scene.lineBuilder = grown(scene.lineBuilder);
    }
    scene.lineFrom[lines] = from;
    scene.lineTo[lines] = to;
    scene.lineToX[lines] = to >= 0 ? scene.unitX[to] : t.x;
    scene.lineToZ[lines] = to >= 0 ? scene.unitZ[to] : t.z;
    scene.lineBuilder[lines] = t.builder ? 1 : 0;
    lines++;
  });
  return lines;
}

/**
 * Gives each transport the number of carried units nearest to it. The track
 * says a unit is carried but not by which transport, and a carried unit moves
 * with its transport, so the nearest unit whose type can carry is taken as it.
 * A track from before recorder 6 knows no unit's type, and counts nothing.
 */
function countCarried(
  scene: MapScene,
  units: number,
  types: ReplayTrackHandle["header"]["unitTypes"],
): void {
  for (let i = 0; i < units; i++) {
    if ((scene.unitFlags[i] & STATUS_FLAG.carried) === 0) continue;
    let best = -1;
    let nearest = Number.POSITIVE_INFINITY;
    for (let j = 0; j < units; j++) {
      if ((scene.unitFlags[j] & STATUS_FLAG.carried) !== 0) continue;
      if (!((types[scene.unitDef[j]]?.transportCapacity ?? 0) > 0)) continue;
      const dx = scene.unitX[j] - scene.unitX[i];
      const dz = scene.unitZ[j] - scene.unitZ[i];
      const distance = dx * dx + dz * dz;
      if (distance < nearest) {
        nearest = distance;
        best = j;
      }
    }
    if (best >= 0) scene.unitCarrying[best]++;
  }
}

/**
 * The unit under a point on the map, as an index into the scene, or -1. All
 * four numbers are elmos.
 *
 * `least` is half the smallest size a mark is drawn at, so a unit whose
 * footprint is smaller than its mark is found anywhere on the mark. `slop`
 * widens every mark by that much, for a pointer that is nearly on one. Where
 * marks overlap it takes the unit whose middle is nearest.
 *
 * `iconHalf` is given when units are drawn as icons. It says, for a unit
 * definition, half the icon's edge in elmos, or 0 for a unit drawn as its
 * footprint. An icon does not turn, so a point is on it when it is within that
 * half on both axes.
 *
 * This is one pass over the scene for each pointer event, not for each
 * animation frame.
 */
export function unitAt(
  scene: MapScene,
  x: number,
  z: number,
  least: number,
  slop: number,
  iconHalf?: (def: number) => number,
): number {
  let found = -1;
  let nearest = Number.POSITIVE_INFINITY;
  for (let i = 0; i < scene.units; i++) {
    // A carried unit is not drawn, so it cannot be pointed at, and a radar
    // dot has nothing to show.
    if ((scene.unitFlags[i] & STATUS_FLAG.carried) !== 0) continue;
    if (isRadarOnly(scene, i)) continue;
    const dx = x - scene.unitX[i];
    const dz = z - scene.unitZ[i];
    const half = iconHalf ? iconHalf(scene.unitDef[i]) : 0;
    if (half > 0) {
      if (Math.abs(dx) > half + slop || Math.abs(dz) > half + slop) continue;
      const near = dx * dx + dz * dz;
      if (near < nearest) {
        nearest = near;
        found = i;
      }
      continue;
    }
    let fx = scene.unitFx[i];
    let fz = scene.unitFz[i];
    const length = Math.hypot(fx, fz);
    // A unit pointing straight up or down has no facing on the map.
    if (length < 1e-6) {
      fx = 0;
      fz = 1;
    } else {
      fx /= length;
      fz /= length;
    }
    const along = Math.abs(dx * fx + dz * fz);
    const across = Math.abs(dz * fx - dx * fz);
    if (
      along > Math.max(scene.unitAlong[i], least) + slop ||
      across > Math.max(scene.unitAcross[i], least) + slop
    ) {
      continue;
    }
    const distance = dx * dx + dz * dz;
    if (distance < nearest) {
      nearest = distance;
      found = i;
    }
  }
  return found;
}

/**
 * The wreck under a point on the map, as an index into the scene's wrecks, or
 * -1 (#3967). All four numbers are elmos: `half` is half the drawn square's
 * edge and `slop` widens it, as for a unit. Where squares overlap it takes the
 * one whose middle is nearest.
 */
export function wreckAt(
  scene: MapScene,
  x: number,
  z: number,
  half: number,
  slop: number,
): number {
  let found = -1;
  let nearest = Number.POSITIVE_INFINITY;
  for (let i = 0; i < scene.wrecks; i++) {
    const dx = x - scene.wreckX[i];
    const dz = z - scene.wreckZ[i];
    if (Math.abs(dx) > half + slop || Math.abs(dz) > half + slop) continue;
    const distance = dx * dx + dz * dz;
    if (distance < nearest) {
      nearest = distance;
      found = i;
    }
  }
  return found;
}

export type Direction = "left" | "right" | "up" | "down";

/** Each direction as a step along x and z. */
const WAYS: Record<Direction, readonly [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
  down: [0, 1],
};

/**
 * The unit an arrow key moves to from the elmo point `x`, `z`, as an index into
 * the scene, or -1 (#3966). `from` is the serial of the unit standing there, or
 * null for a bare point.
 *
 * It is the nearest unit within 45 degrees of the direction. The four arrows'
 * quarters cover the whole map between them. Units on the very point the move
 * starts from are taken in serial order, right and down going up the serials,
 * so a stack of them can be stepped through.
 */
export function unitToward(
  scene: MapScene,
  x: number,
  z: number,
  from: number | null,
  direction: Direction,
): number {
  const [wayX, wayZ] = WAYS[direction];
  const sense = wayX + wayZ;
  let found = -1;
  let nearest = Number.POSITIVE_INFINITY;
  for (let i = 0; i < scene.units; i++) {
    // What the pointer cannot find, the keys do not either.
    if ((scene.unitFlags[i] & STATUS_FLAG.carried) !== 0) continue;
    if (isRadarOnly(scene, i)) continue;
    const serial = scene.unitSerial[i];
    if (serial === from) continue;
    const dx = scene.unitX[i] - x;
    const dz = scene.unitZ[i] - z;
    const ahead = dx * wayX + dz * wayZ;
    const aside = Math.abs(dz * wayX - dx * wayZ);
    if (ahead === 0 && aside === 0) {
      if (from === null || (serial - from) * sense < 0) continue;
    } else if (ahead <= 0 || aside > ahead) {
      continue;
    }
    const distance = dx * dx + dz * dz;
    if (
      distance < nearest ||
      (distance === nearest && (serial - scene.unitSerial[found]) * sense < 0)
    ) {
      nearest = distance;
      found = i;
    }
  }
  return found;
}
