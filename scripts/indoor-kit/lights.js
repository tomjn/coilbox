// The light that lamps throw on the floor. A lamp brings its own light, so a pool is never on open floor with no lamp near it.
import { clamp, sstep } from "./field.mjs";
import { DD } from "./pieces.js";

// line: the ends of a light bay, from one end of the piece to the other. at: the place of a lamp that lights all round it.
// Both are in the piece's own elmos, x along the wall and z towards the floor. high is how far up the lamp is.
const LAMPS = {
  "wall-light": { line: [12, 58], high: 24, reach: 330, power: 0.5 },
  "wall-d-light": { line: [14, 82], high: 24, reach: 330, power: 0.5 },
  "wall-alarm": { line: [12, 58], high: 24, reach: 360, is: "alarm" },
  "wall-d-alarm": { line: [14, 82], high: 24, reach: 360, is: "alarm" },
  "light-post": { at: [0, 0], high: 40, reach: 230, power: 0.5 },
  "lamp-mast": { at: [0, 26], high: 62, reach: 330, power: 0.6 },
  "emergency-lamp": {
    at: [0, 0],
    high: 20,
    reach: 230,
    power: 0.5,
    is: "alarm",
  },
  "wall-screen": {
    line: [18, 52],
    high: 24,
    reach: 110,
    power: 0.12,
    is: "energy",
  },
  console: { at: [0, 14], high: 24, reach: 130, power: 0.3, is: "energy" },
  server: { at: [0, 14], high: 20, reach: 110, power: 0.3, is: "energy" },
  "holo-table": { at: [0, 0], high: 34, reach: 170, power: 0.4, is: "energy" },
  "tank-big": { at: [0, 0], high: 30, reach: 130, power: 0.3, is: "energy" },
  "stasis-cell": { at: [0, 0], high: 30, reach: 120, power: 0.3, is: "energy" },
  "ring-set": { at: [0, 0], high: 60, reach: 300, power: 0.4, is: "energy" },
  core: { at: [0, 0], high: 90, reach: 400, power: 0.6, is: "energy" },
  // The posts and masts of a deck's rail. Their pools are small, so they show where a deck ends and leave its middle dark.
  ...Object.fromEntries(
    ["in", "out"].flatMap((way) =>
      ["o90", "d90", "od45", "do45"].map((turn) => [
        `edge-corner-${way}-${turn}`,
        { at: [0, 0], high: 40, reach: 150, power: 0.8, is: "edge" },
      ]),
    ),
  ),
  "edge-mast": { at: [32, 0], high: 46, reach: 150, power: 0.8, is: "edge" },
  "edge-low": {
    line: [4, 60],
    high: 12,
    reach: 90,
    power: 0.5,
    is: "edge",
  },
  "edge-d-low": {
    line: [5, 85],
    high: 12,
    reach: 90,
    power: 0.5,
    is: "edge",
  },
  pylon: { at: [0, 12], high: 70, reach: 200, power: 0.4 },
  "ledge-light": { line: [14, 50], high: 20, reach: 120, power: 0.6 },
  "ledge-d-light": { line: [18, 72], high: 20, reach: 120, power: 0.6 },
  "ledge-post-tall": { at: [0, 0], high: 44, reach: 90, power: 0.5 },
  pad: { at: [0, 0], high: 26, reach: 110, power: 0.25, is: "energy" },
};
// Light bays on one straight wall with at most two other bays between them make one line.
const GAP = 2 * DD + 40;
// Of two lamps of one colour this close, the weaker one gives no light.
const NEAR = 128;

// placed: [name, x, z, turn in degrees, height] of every piece. Gives lights with their ends in elmos on the map.
export function lightsOf(placed) {
  const lines = [],
    points = [];
  for (const [name, x, z, turn, y = 0] of placed) {
    const l = LAMPS[name];
    if (!l) continue;
    const a = (turn * Math.PI) / 180,
      c = Math.cos(a),
      s = Math.sin(a);
    const on = (u, v) => [x + u * c + v * s, z - u * s + v * c];
    const light = {
      is: l.is || "ordinary",
      high: l.high,
      top: y + l.high,
      reach: l.reach,
      power: l.power ?? 1,
    };
    if (l.line)
      lines.push({
        ...light,
        from: on(l.line[0], 11),
        to: on(l.line[1], 11),
        dir: [c, -s],
        wall: x * s + z * c,
      });
    else points.push({ ...light, from: on(...l.at), to: on(...l.at) });
  }
  const along = (l, p) => p[0] * l.dir[0] + p[1] * l.dir[1];
  const key = (l) =>
    [
      l.is,
      l.reach,
      l.top,
      Math.round(l.dir[0] * 9),
      Math.round(l.dir[1] * 9),
    ].join();
  lines.sort(
    (a, b) =>
      key(a).localeCompare(key(b)) ||
      Math.round(a.wall) - Math.round(b.wall) ||
      along(a, a.from) - along(b, b.from),
  );
  const joined = [];
  for (const l of lines) {
    const last = joined.at(-1);
    if (
      last &&
      key(last) === key(l) &&
      Math.abs(last.wall - l.wall) < 2 &&
      along(l, l.from) - along(last, last.to) < GAP
    )
      last.to = l.to;
    else joined.push({ ...l });
  }
  const kept = [];
  for (const l of [...joined, ...points.sort((a, b) => b.power - a.power)])
    if (
      !kept.some(
        (k) =>
          k.is === l.is &&
          k.power >= l.power &&
          !l.dir &&
          far(k, l.from[0], l.from[1]) < NEAR,
      )
    )
      kept.push(l);
  return kept;
}

const near = (l, x, z) => {
  const dx = l.to[0] - l.from[0],
    dz = l.to[1] - l.from[1],
    n = dx * dx + dz * dz;
  const t = n
    ? clamp(((x - l.from[0]) * dx + (z - l.from[1]) * dz) / n, 0, 1)
    : 0;
  return [l.from[0] + dx * t, l.from[1] + dz * t];
};
const far = (l, x, z) => {
  const [a, b] = near(l, x, z);
  return Math.hypot(x - a, z - b);
};

const STEP = 4;
// Adds up the light of every lamp. solid(x, z, top) says where a wall or a floor stands higher than the lamp. colours are linear, by the name of the light.
// Returns at(x, z, out): the light that falls there, soft between the places it was worked out for.
export function lightField(
  lights,
  W,
  H,
  solid,
  colours,
  fade = 1.35,
  above = () => false,
) {
  const nx = Math.ceil(W / STEP) + 1,
    nz = Math.ceil(H / STEP) + 1,
    sum = new Float32Array(nx * nz * 3);
  // What a lamp sees, on a coarser grid. A long lamp is seen in part, so its shadows are soft.
  const VS = 16;
  for (const l of lights) {
    const x0 = Math.max(0, Math.min(l.from[0], l.to[0]) - l.reach),
      x1 = Math.min(W, Math.max(l.from[0], l.to[0]) + l.reach),
      z0 = Math.max(0, Math.min(l.from[1], l.to[1]) - l.reach),
      z1 = Math.min(H, Math.max(l.from[1], l.to[1]) + l.reach);
    const vx = Math.ceil((x1 - x0) / VS) + 2,
      vz = Math.ceil((z1 - z0) / VS) + 2,
      see = new Float32Array(vx * vz);
    const long = Math.hypot(l.to[0] - l.from[0], l.to[1] - l.from[1]),
      from = [];
    const parts = Math.max(1, Math.round(long / 24));
    for (let k = 0; k <= parts; k++)
      from.push([
        l.from[0] + ((l.to[0] - l.from[0]) * k) / parts,
        l.from[1] + ((l.to[1] - l.from[1]) * k) / parts,
      ]);
    for (let j = 0; j < vz; j++)
      for (let i = 0; i < vx; i++) {
        const x = x0 + i * VS,
          z = z0 + j * VS,
          d0 = far(l, x, z);
        if (d0 > l.reach + 2 * VS) continue;
        let seen = 0,
          all = 0;
        for (const [a, b] of from) {
          const d = Math.hypot(x - a, z - b);
          // The parts of a long lamp that are nearest count most, as they give the most light.
          const w = 1 / (1 + ((d - d0) / 40) ** 2);
          let through = 0;
          for (let q = 8; q < d; q += 6)
            if (solid(a + ((x - a) * q) / d, b + ((z - b) * q) / d, l.top))
              through += 6;
          all += w;
          // The wall's own foot stays lit, so that light meets it without a dark seam.
          seen += w * (1 - sstep(12, 30, through));
        }
        see[j * vx + i] = seen / all;
      }
    const c = colours[l.is];
    for (let j = Math.floor(z0 / STEP); j <= z1 / STEP; j++)
      for (let i = Math.floor(x0 / STEP); i <= x1 / STEP; i++) {
        const x = i * STEP,
          z = j * STEP,
          d = far(l, x, z);
        if (d >= l.reach || i >= nx || j >= nz || above(x, z, l.top)) continue;
        const u = clamp((x - x0) / VS, 0, vx - 1.001),
          v = clamp((z - z0) / VS, 0, vz - 1.001),
          a = Math.floor(u),
          b = Math.floor(v),
          fu = u - a,
          fv = v - b,
          k = b * vx + a;
        const seen =
          (see[k] * (1 - fu) + see[k + 1] * fu) * (1 - fv) +
          (see[k + vx] * (1 - fu) + see[k + vx + 1] * fu) * fv;
        const e =
          l.power *
          seen *
          (l.high / Math.hypot(l.high, d)) ** fade *
          sstep(l.reach, l.reach * 0.35, d);
        const o = (j * nx + i) * 3;
        sum[o] += c[0] * e;
        sum[o + 1] += c[1] * e;
        sum[o + 2] += c[2] * e;
      }
  }
  return (x, z, out) => {
    const u = clamp(x / STEP, 0, nx - 1.001),
      v = clamp(z / STEP, 0, nz - 1.001),
      a = Math.floor(u),
      b = Math.floor(v),
      fu = u - a,
      fv = v - b;
    for (let k = 0; k < 3; k++) {
      const o = (b * nx + a) * 3 + k;
      out[k] =
        (sum[o] * (1 - fu) + sum[o + 3] * fu) * (1 - fv) +
        (sum[o + nx * 3] * (1 - fu) + sum[o + nx * 3 + 3] * fu) * fv;
    }
    return out;
  };
}
