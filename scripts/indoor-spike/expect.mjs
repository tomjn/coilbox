// What the engine should answer about the ground, worked out with the formulas in its source:
// sight (LosMap.cpp, LosHandler.cpp), slopes (ReadMap.cpp, MoveDefHandler.cpp) and the line of
// a shot (Ground.cpp). The probe logs these beside what it measures.
import { SIDE, STEP } from "./ground.mjs";
import { FLOOR, LANES, stations } from "./layout.mjs";

const squares = SIDE - 1;

/** Splinter Faction 0.2.26. `eye` is over the unit's place: its middle plus 20, or 36 where
 *  the walls gadget has lowered it. The two eyes are measured by the probe, not here. */
const EYES = { low: 36, tall: 83 };
/** The steepest that each kind of unit climbs, in degrees as the move classes have it before
 *  the engine takes 1.5 times that. */
const CLIMBERS = {
  walker: Math.cos((45 / 180) * Math.PI),
  wheels: Math.cos((30 / 180) * Math.PI),
};

/** The mean of each 16 by 16 elmos, which is what sight goes by. */
function sightHeights(h) {
  const half = squares / 2;
  const centre = new Float32Array(squares * squares);
  for (let j = 0; j < squares; j++)
    for (let i = 0; i < squares; i++)
      centre[j * squares + i] =
        (h[j * SIDE + i] +
          h[j * SIDE + i + 1] +
          h[(j + 1) * SIDE + i] +
          h[(j + 1) * SIDE + i + 1]) /
        4;
  const out = new Float32Array(half * half);
  for (let j = 0; j < half; j++)
    for (let i = 0; i < half; i++) {
      const k = 2 * j * squares + 2 * i;
      out[j * half + i] =
        (centre[k] +
          centre[k + 1] +
          centre[k + squares] +
          centre[k + squares + 1]) /
        4;
    }
  return { half, at: out };
}

/** Whether an eye over a sees the ground at b. The engine rounds the eye to 4, 12, 20 and so
 *  on, compares the angles to each sight square on the way, and gives each square 5 more. */
function sees(sight, ax, az, eye, bx, bz) {
  const size = 16;
  const e = (Math.floor(Math.floor(FLOOR + eye) / 8) + 0.5) * 8;
  const [i0, j0] = [Math.floor(ax / size), Math.floor(az / size)];
  const [i1, j1] = [Math.floor(bx / size), Math.floor(bz / size)];
  const n = Math.max(Math.abs(i1 - i0), Math.abs(j1 - j0));
  let most = -Infinity;
  for (let s = 1; s <= n; s++) {
    const i = Math.round(i0 + ((i1 - i0) * s) / n);
    const j = Math.round(j0 + ((j1 - j0) * s) / n);
    const far = Math.hypot(i - i0, j - j0);
    const angle = (sight.at[j * sight.half + i] - e + 5) / far;
    if (s === n) return angle >= most;
    // The hill itself is seen. What it hides starts behind it, a little lower.
    most = Math.max(most, angle - 5 / far);
  }
  return true;
}

/** The slope of each 16 by 16 elmos as the engine keeps it: 0 flat, 1 upright. */
function slopes(h) {
  const half = squares / 2;
  const up = (dx, dz) => STEP / Math.hypot(dx, dz, STEP);
  const faces = (i, j) => {
    const tl = h[j * SIDE + i];
    const tr = h[j * SIDE + i + 1];
    const bl = h[(j + 1) * SIDE + i];
    const br = h[(j + 1) * SIDE + i + 1];
    return [up(tr - tl, bl - tl), up(br - bl, br - tr)];
  };
  const out = new Float32Array(half * half);
  for (let j = 0; j < half; j++)
    for (let i = 0; i < half; i++) {
      const all = [
        ...faces(2 * i, 2 * j),
        ...faces(2 * i + 1, 2 * j),
        ...faces(2 * i, 2 * j + 1),
        ...faces(2 * i + 1, 2 * j + 1),
      ];
      const mean = all.reduce((a, b) => a + b, 0) / 8;
      const least = Math.min(...all);
      const t = least / mean;
      out[j * half + i] = 1 - (least + (mean - least) * t);
    }
  return { half, at: out };
}

/** Whether a unit gets down a lane, by its middle alone, as the engine's path finders ask. */
function passes(slope, lane, kind) {
  const most = 1 - CLIMBERS[kind];
  const [i0, i1] = [lane.x0 / 16, lane.x1 / 16 - 1];
  const [j0, j1] = [(lane.z - 128) / 16, (lane.z + 128) / 16];
  let row = new Set();
  for (let i = i0; i <= i1; i++) row.add(i);
  const free = (i, j) => slope.at[j * slope.half + i] <= most;
  // A flood from the north end to the south end.
  const seen = new Set();
  const todo = [...row].map((i) => [i, j0]);
  row = null;
  while (todo.length) {
    const [i, j] = todo.pop();
    const key = j * slope.half + i;
    if (i < i0 || i > i1 || j < j0 || j > j1 || seen.has(key) || !free(i, j))
      continue;
    if (j === j1) return true;
    seen.add(key);
    todo.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
  }
  return false;
}

/** The height of the ground at a place. Each square is two triangles, split from its north
 *  east corner to its south west corner. */
export function groundAt(h, x, z) {
  const i = Math.min(squares - 1, Math.floor(x / STEP));
  const j = Math.min(squares - 1, Math.floor(z / STEP));
  const u = x / STEP - i;
  const v = z / STEP - j;
  const tl = h[j * SIDE + i];
  const tr = h[j * SIDE + i + 1];
  const bl = h[(j + 1) * SIDE + i];
  const br = h[(j + 1) * SIDE + i + 1];
  return u + v <= 1
    ? tl + (tr - tl) * u + (bl - tl) * v
    : br + (bl - br) * (1 - u) + (tr - br) * (1 - v);
}

/** Whether a level line `up` elmos over the floor from a to b gets past the ground. */
function lineFree(h, ax, az, bx, bz, up) {
  const long = Math.hypot(bx - ax, bz - az);
  for (let d = 0; d <= long; d += 0.25) {
    const t = d / long;
    if (groundAt(h, ax + (bx - ax) * t, az + (bz - az) * t) > FLOOR + up)
      return false;
  }
  return true;
}

export const GUN = 20;
/** How far the one that looks is from the near face of a wall, and how far what it looks at is
 *  from the far face. The tall eye sees over the ground of every wall from here. */
export const NEAR = 72;
export const BEYOND = 260;
/** The same for a small unit with a high eye, which sees over a wall from close to it. */
export const CLOSE = 24;
export const FAR = 420;
/** Eyes over the floor, one for each step that the engine rounds them to. */
const STEPS = Array.from({ length: 20 }, (_, n) => n * 8 + 4);

/** The lines that a lane is tried with, by the probe too. Each goes through the lane's door at
 *  one of nine places and at one of seven angles. */
export function laneShots(lane) {
  const out = [];
  for (let n = -4; n <= 4; n++)
    for (const angle of [-45, -30, -15, 0, 15, 30, 45]) {
      const a = (angle * Math.PI) / 180;
      const x = lane.x + n * 3;
      const [dx, dz] = [Math.sin(a) * 60, Math.cos(a) * 60];
      out.push({ x0: x - dx, z0: lane.z - dz, x1: x + dx, z1: lane.z + dz });
    }
  return out;
}

/** The table, for people and for the probe. */
export function expectations(h) {
  const sight = sightHeights(h);
  const slope = slopes(h);
  const lanes = LANES.map((lane) => {
    const [a, b] = [lane.z - 120, lane.z + 120];
    // Lines at many places and angles, because a ridge that leaks does so only for a shot
    // that crosses it just so.
    let shots = 0;
    let through = 0;
    for (const { x0, z0, x1, z1 } of laneShots(lane)) {
      shots++;
      if (lineFree(h, x0, z0, x1, z1, GUN)) through++;
    }
    return {
      id: lane.id,
      sightLow: sees(sight, lane.x, a, EYES.low, lane.x, b),
      sightTall: sees(sight, lane.x, a, EYES.tall, lane.x, b),
      shots,
      through,
      sightAt: STEPS.map((eye) => sees(sight, lane.x, a, eye, lane.x, b)),
      walker: passes(slope, lane, "walker"),
      wheels: passes(slope, lane, "wheels"),
    };
  });
  const walls = stations.B.map((wall) => {
    const ends = (near, beyond) => [
      wall.x - wall.nx * (wall.half + near),
      wall.z - wall.nz * (wall.half + near),
      wall.x + wall.nx * (wall.half + beyond),
      wall.z + wall.nz * (wall.half + beyond),
    ];
    const [ax, az, bx, bz] = ends(NEAR, BEYOND);
    const [cx, cz, dx, dz] = ends(CLOSE, FAR);
    return {
      id: wall.id,
      sightLow: sees(sight, ax, az, EYES.low, bx, bz),
      sightTall: sees(sight, ax, az, EYES.tall, bx, bz),
      sightAt: STEPS.map((eye) => sees(sight, ax, az, eye, bx, bz)),
      closeAt: STEPS.map((eye) => sees(sight, cx, cz, eye, dx, dz)),
      shot: lineFree(h, ax, az, bx, bz, GUN),
    };
  });
  return { lanes, walls };
}
