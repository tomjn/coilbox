// The heights and the pictures of the test room's ground, by the rules of
// scripts/indoor-kit/ground.js but without a browser.
import {
  clamp,
  fbm,
  hash2,
  hex,
  makePlates,
  mix,
  plateAt,
  sstep,
} from "../indoor-kit/field.mjs";
import { STYLES } from "../indoor-kit/styles.mjs";
import { CELL, ST } from "../indoor-kit/world.js";
import {
  DOORS,
  DROP,
  FLOOR,
  grid,
  LANES,
  MAP,
  MASS,
  RIDGE_LONG,
  RIDGE_Z,
  RIDGES,
  SAMPLES,
  unseen,
  unseenHigh,
} from "./layout.mjs";

const N = MAP * MAP;
/** The heights have one sample for each 8 elmos. */
export const STEP = 8;
export const SIDE = MAP / STEP + 1;

/** What each elmo is, how far it is from the nearest other thing, and what that is. */
export function regions() {
  const state = new Uint8Array(N);
  for (let j = 0; j < MAP; j++)
    for (let i = 0; i < MAP; i++)
      state[j * MAP + i] = grid.stateAt(i + 0.5, j + 0.5);
  const far = new Float32Array(N).fill(1e6);
  const across = new Uint8Array(N);
  for (let j = 0; j < MAP; j++)
    for (let i = 0; i < MAP; i++) {
      const k = j * MAP + i;
      const s = state[k];
      for (const [ok, n] of [
        [i > 0, k - 1],
        [i < MAP - 1, k + 1],
        [j > 0, k - MAP],
        [j < MAP - 1, k + MAP],
      ])
        if (ok && state[n] !== s) {
          far[k] = 0.5;
          across[k] = state[n];
          break;
        }
    }
  const relax = (k, n, c) => {
    if (far[n] + c < far[k]) {
      far[k] = far[n] + c;
      across[k] = across[n];
    }
  };
  for (let j = 0; j < MAP; j++)
    for (let i = 0; i < MAP; i++) {
      const k = j * MAP + i;
      if (i > 0) relax(k, k - 1, 1);
      if (j > 0) {
        relax(k, k - MAP, 1);
        if (i > 0) relax(k, k - MAP - 1, Math.SQRT2);
        if (i < MAP - 1) relax(k, k - MAP + 1, Math.SQRT2);
      }
    }
  for (let j = MAP - 1; j >= 0; j--)
    for (let i = MAP - 1; i >= 0; i--) {
      const k = j * MAP + i;
      if (i < MAP - 1) relax(k, k + 1, 1);
      if (j < MAP - 1) {
        relax(k, k + MAP, 1);
        if (i < MAP - 1) relax(k, k + MAP + 1, Math.SQRT2);
        if (i > 0) relax(k, k + MAP - 1, Math.SQRT2);
      }
    }
  return { state, far, across };
}

/** How wide the posts of a door are: half of what the door leaves of its hall. */
const POST_ROWS = [-8, 0, 8];

/** The heights in elmos, one for each corner of each 8 elmo square. */
export function heights({ state, far }) {
  const h = new Float32Array(SIDE * SIDE);
  for (let j = 0; j < SIDE; j++)
    for (let i = 0; i < SIDE; i++) {
      // The four elmos round the corner. A corner between two things is as high as the
      // floor.
      const x = i * STEP;
      const z = j * STEP;
      let s = -1;
      let d = 1e6;
      let mixed = false;
      for (const px of [x - 1, x])
        for (const pz of [z - 1, z]) {
          const k = clamp(pz, 0, MAP - 1) * MAP + clamp(px, 0, MAP - 1);
          if (s >= 0 && state[k] !== s) mixed = true;
          s = state[k];
          d = Math.min(d, far[k]);
        }
      let y = FLOOR;
      if (!mixed && s === ST.mass) y += MASS * sstep(5, 13, d);
      if (!mixed && s === ST.void && !unseenHigh(x, z))
        y -= (FLOOR - DROP) * sstep(2, 26, d);
      h[j * SIDE + i] = y;
    }
  const raise = (x, z, up) => {
    const k = (z / STEP) * SIDE + x / STEP;
    h[k] = Math.max(h[k], FLOOR + up);
  };
  for (const lane of LANES) {
    const half = lane.hall / 2;
    for (let dx = -half; dx <= half; dx += STEP) {
      const x = lane.x + dx;
      if (lane.ridge === "row") raise(x, lane.z, lane.height);
      if (lane.ridge === "flat")
        for (const dz of [-16, -8, 0, 8]) raise(x, lane.z + dz, lane.height);
      if (lane.ridge === "falling") raise(x, lane.z + dx, lane.height);
      if (lane.ridge === "rising") raise(x, lane.z - dx, lane.height);
      if (lane.ridge === "falling-flat")
        for (let n = -2; n <= 2; n++)
          raise(x, lane.z + dx + n * STEP, lane.height);
    }
    // The posts of a door stand on ground that units cannot walk on.
    if (lane.frame || lane.leaf) {
      const post = (lane.hall - (lane.clear ?? 96)) / 2;
      for (let dx = 0; dx < post; dx += STEP)
        for (const dz of POST_ROWS) {
          raise(lane.x0 + dx, lane.z + dz, MASS);
          raise(lane.x1 - dx, lane.z + dz, MASS);
        }
    }
  }
  for (const r of RIDGES) {
    for (let dx = -RIDGE_LONG / 2; dx <= RIDGE_LONG / 2; dx += STEP) {
      // As the ridge of a shut door, one row more to the north when the rows are even.
      const from = -Math.ceil(r.top / 2 / STEP) * STEP;
      for (let dz = from; dz <= from + r.top; dz += STEP)
        raise(r.x + dx, RIDGE_Z + dz, MASS);
      if (dx > 0)
        for (let z = RIDGE_Z + from + r.top + STEP; z < MAP; z += STEP)
          raise(r.x + dx, z, r.step);
    }
  }
  for (const door of DOORS.filter((d) => d.id.startsWith("A"))) {
    const long = Math.hypot(door.x2 - door.x1, door.z2 - door.z1);
    const [ux, uz] = [(door.x2 - door.x1) / long, (door.z2 - door.z1) / long];
    const post = long === 128 ? 16 : 32;
    for (let d = 0; d < post; d += STEP)
      for (const o of POST_ROWS)
        for (const s of [d, long - d])
          raise(door.x1 + ux * s - uz * o, door.z1 + uz * s + ux * o, MASS);
  }
  return h;
}

/** The heights as 16 bits, from the lowest to the highest place of the map. */
export function heightPicture(h) {
  let low = Infinity;
  let high = -Infinity;
  for (const y of h) {
    low = Math.min(low, y);
    high = Math.max(high, y);
  }
  const out = new Uint16Array(h.length);
  for (let k = 0; k < h.length; k++)
    out[k] = Math.round(((h[k] - low) / (high - low)) * 65535);
  return { picture: out, low, high };
}

/** Pools of light on the floors of station A, in squares: x, z, radius. */
const POOLS = [
  [22, 22, 2.6],
  [19.5, 24.5, 1.4],
  [24.5, 19.5, 1.4],
  [28, 22, 1.6],
  [34, 22, 3],
  [31.5, 19.5, 1.3],
  [36.5, 19.5, 1.3],
  [31.5, 24.5, 1.3],
  [36.5, 24.5, 1.3],
];

/** The pictures of the ground. Colour has one pixel for each elmo and alpha 0 where the sky
 *  shows. The others have one for each 2 elmos. */
export function pictures({ state, far, across }) {
  const style = STYLES.military;
  const G = style.ground;
  const pal = Object.fromEntries(
    ["floorL", "floorD", "hull", "trim", "alt"].map((k) => [
      k,
      { c: hex(G[k][0]), metal: G[k][1], rough: G[k][2] },
    ]),
  );
  const rock = hex(G.rock);
  const deep = hex(G.deep);
  const pool = hex(style.scene.pool);
  const floorTree = makePlates(8, 0, 0, MAP, MAP, {
    maxArea: 52000,
    minW: 90,
    diag: 0.6,
    snap: 16,
    steps: [0],
  });
  const massTree = makePlates(9, 0, 0, MAP, MAP, {
    maxArea: 30000,
    minW: 60,
    diag: 0.8,
    snap: 8,
  });
  const colour = new Uint8Array(N * 4);
  const bump = new Float32Array(N);
  const half = MAP / 2;
  const shine = new Uint8Array(half * half * 4);
  const mirror = new Uint8Array(half * half * 4);
  const glow = new Uint8Array(half * half * 4);

  for (let j = 0; j < MAP; j++)
    for (let i = 0; i < MAP; i++) {
      const k = j * MAP + i;
      const s = state[k];
      const d = far[k];
      const x = i + 0.5;
      const z = j + 0.5;
      let c;
      let f = 1;
      let h = 0;
      let metal = 0;
      let rough = 0.85;
      let exponent = 2;
      let reflect = 0;
      let light = 0;
      if (s === ST.floor) {
        const sample = SAMPLES.find(
          (q) => x > q.x && x < q.x + q.size && z > q.z && z < q.z + q.size,
        );
        const p = plateAt(floorTree, x, z);
        if (sample) {
          const edge = Math.min(
            x - sample.x,
            z - sample.z,
            sample.x + sample.size - x,
            sample.z + sample.size - z,
          );
          c = sample.metal.colour;
          h = -(1 - clamp(edge / 2)) * 1.2 - (1 - clamp(p.d / 1.3)) * 0.45;
          metal = sample.metal.shine;
          exponent = sample.exponent;
          reflect = x > sample.x + sample.size / 2 ? sample.metal.mirror : 0;
        } else {
          // Dark steel in bands of two squares, light concrete between.
          const dark = Math.floor(x / (2 * CELL) + z / (2 * CELL)) % 3 === 0;
          const m = dark ? pal.floorD : pal.floorL;
          c = m.c;
          metal = m.metal;
          rough = m.rough;
          f = 1 + (p.leaf.tint - 0.5) * 0.06;
          f *= 1 + (fbm(x * 0.0045, z * 0.0045, 7, 3) - 0.5) * 0.06;
          h -= (1 - clamp(p.d / 1.3)) * 0.45;
          exponent = mix(16, 2, rough);
          const wall = across[k] === ST.mass;
          if ((wall || across[k] === ST.void) && d > 11 && d < 21) {
            c = pal.trim.c;
            metal = pal.trim.metal;
            exponent = mix(16, 2, pal.trim.rough);
            f = 1;
            h += 0.8 * Math.min(1, (d - 11) / 2.6, (21 - d) / 2.6);
          } else if (d > 24 && d < 26.5) h -= 0.35;
          if (wall) f *= 0.66 + 0.34 * sstep(2, 54, d);
          for (const [px, pz, r] of POOLS) {
            const q = Math.hypot(x / CELL - px, z / CELL - pz) / r;
            if (q < 1) light = Math.max(light, (1 - q) ** 2 * 0.5);
          }
        }
      } else if (s === ST.mass) {
        const p = plateAt(massTree, x, z);
        const t = p.leaf.tint - 0.5;
        c = pal.hull.c;
        f = 1 + t * 0.5;
        metal = pal.hull.metal;
        exponent = mix(16, 2, pal.hull.rough + t * 0.2);
        if (d > 16) {
          h = p.leaf.step * 1.5 - (1 - clamp(p.d / 1.6));
          if (d < 30) h += 1.2 * Math.min(1, (d - 16) / 1.5, (30 - d) / 1.5);
        }
      } else if (s === ST.void) {
        c = d < 34 ? pal.hull.c.map((v) => v * 0.5) : deep;
        f = d < 34 ? 1 : 0.5 + 0.5 * sstep(300, 34, d);
      } else {
        const n = fbm(x * 0.006, z * 0.006, 11, 3);
        const grain = hash2(i, j, 4);
        c = rock;
        f = 0.74 + 0.3 * n + grain * 0.05;
        h = n * 6;
      }
      const k4 = k * 4;
      for (let n = 0; n < 3; n++) colour[k4 + n] = clamp(c[n] * f, 0, 255);
      colour[k4 + 3] = s === ST.void && unseen(x, z) && d > 10 ? 0 : 255;
      bump[k] = h;
      if (i % 2 === 0 && j % 2 === 0) {
        const o = ((j / 2) * half + i / 2) * 4;
        for (let n = 0; n < 3; n++) {
          // Metal shines in its own colour, all else in white.
          shine[o + n] = clamp(mix(16, c[n] * 0.9, metal), 0, 255);
          mirror[o + n] = reflect * 255;
          glow[o + n] = pool[n] * light;
        }
        // The engine takes 16 times this as the exponent.
        shine[o + 3] = clamp((exponent / 16) * 255, 1, 255);
        mirror[o + 3] = 255;
        // How much of the ground's own colour the glow takes away: none.
        glow[o + 3] = 0;
      }
    }

  // One normal for each 2 elmos. Red is +x and green is +z, as the engine's ground has it.
  // The indoor kit's own pictures have green the other way.
  const normal = new Uint8Array(half * half * 4);
  for (let j = 0; j < half; j++)
    for (let i = 0; i < half; i++) {
      const cx = i * 2;
      const cz = j * 2;
      const get = (a, b) =>
        bump[clamp(b, 0, MAP - 1) * MAP + clamp(a, 0, MAP - 1)];
      const sx = ((get(cx + 2, cz) - get(cx - 1, cz)) / 3) * 1.25;
      const sz = ((get(cx, cz + 2) - get(cx, cz - 1)) / 3) * 1.25;
      const l = 1 / Math.hypot(sx, sz, 1);
      const o = (j * half + i) * 4;
      normal[o] = Math.round(127.5 - sx * l * 127.5);
      normal[o + 1] = Math.round(127.5 - sz * l * 127.5);
      normal[o + 2] = Math.round(127.5 + l * 127.5);
      normal[o + 3] = 255;
    }
  return { colour, shine, mirror, glow, normal, half };
}
