// Turns a hand-written layout into a grid of states, finds the boundaries between them and places kit pieces along them.
// The grid is in cells of 64 elmos. Each cell is four triangles (N, E, S, W) so a boundary can run at 45 degrees.
import { hash2 } from "./field.mjs";
import { D, DD } from "./pieces.js";

export const CELL = 64;
export const ST = { void: 0, mass: 1, floor: 2, rock: 3 };
const SAMPLE = [
  [0.5, 0.2],
  [0.8, 0.5],
  [0.5, 0.8],
  [0.2, 0.5],
];
const inPoly = (pts, x, y) => {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i],
      [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      c = !c;
  }
  return c;
};
// shape helpers, all in cells
export const rect = (x0, y0, x1, y1) => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
export const oct = (cx, cy, hw, hh, c) => [
  [cx - hw + c, cy - hh],
  [cx + hw - c, cy - hh],
  [cx + hw, cy - hh + c],
  [cx + hw, cy + hh - c],
  [cx + hw - c, cy + hh],
  [cx - hw + c, cy + hh],
  [cx - hw, cy + hh - c],
  [cx - hw, cy - hh + c],
];
// a band at 45 degrees from (x1,y1) to (x2,y2), a cells either side measured along the axes
export const diag = (x1, y1, x2, y2, a) => {
  const sx = Math.sign(x2 - x1),
    sy = Math.sign(y2 - y1);
  return [
    [x1 - a * sx, y1 + a * sy],
    [x1 + a * sx, y1 - a * sy],
    [x2 + a * sx, y2 - a * sy],
    [x2 - a * sx, y2 + a * sy],
  ];
};
export const grow = (pts, m) => {
  // pushes every vertex away from the centroid by m cells along each axis. Good enough for the convex shapes above.
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length,
    cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  return pts.map(([x, y]) => [
    x + Math.sign(x - cx) * m,
    y + Math.sign(y - cy) * m,
  ]);
};

const unit = ([x, z]) => [x / Math.hypot(x, z), z / Math.hypot(x, z)];
// A ramp: low is the middle of its low end in cells, dir the way up, length and width are in elmos, from and to its heights.
// cut says that it is cut into the higher floor. The others stand on the lower one.
export const rampOutline = (r) => {
  const [dx, dz] = unit(r.dir),
    w = r.width / 2 / CELL,
    l = r.length / CELL;
  return [
    [-w, 0],
    [w, 0],
    [w, l],
    [-w, l],
  ].map(([v, u]) => [r.low[0] + dx * u - dz * v, r.low[1] + dz * u + dx * v]);
};

export function makeGrid(layout) {
  const [W, H] = layout.size,
    S = new Uint8Array(W * H * 4).fill(ST[layout.base || "void"]);
  for (const op of layout.ops) {
    const s = ST[op.s];
    let x0 = W,
      x1 = 0,
      y0 = H,
      y1 = 0;
    for (const [x, y] of op.pts) {
      x0 = Math.min(x0, Math.floor(x));
      x1 = Math.max(x1, Math.ceil(x));
      y0 = Math.min(y0, Math.floor(y));
      y1 = Math.max(y1, Math.ceil(y));
    }
    for (let j = Math.max(0, y0); j < Math.min(H, y1); j++)
      for (let i = Math.max(0, x0); i < Math.min(W, x1); i++)
        for (let t = 0; t < 4; t++) {
          if (
            inPoly(op.pts, i + SAMPLE[t][0], j + SAMPLE[t][1]) &&
            (!op.only || S[(j * W + i) * 4 + t] === ST[op.only])
          )
            S[(j * W + i) * 4 + t] = s;
        }
  }
  const triAt = (x, z) => {
    const i = Math.floor(x / CELL),
      j = Math.floor(z / CELL);
    if (i < 0 || j < 0 || i >= W || j >= H) return -1;
    const fx = x / CELL - i,
      fy = z / CELL - j;
    const t = fy < fx ? (fy < 1 - fx ? 0 : 1) : fy > 1 - fx ? 2 : 3;
    return (j * W + i) * 4 + t;
  };
  const stateAt = (x, z) => S[triAt(x, z)] ?? ST[layout.base || "void"];
  // How high each part of the grid is, in elmos, and which ramp it is part of.
  const level = new Int16Array(S.length),
    rampOf = new Int8Array(S.length).fill(-1),
    ramps = layout.ramps || [];
  const mark = (pts, to, v) => {
    for (let k = 0; k < S.length; k++) {
      const c = k >> 2,
        [sx, sy] = SAMPLE[k & 3];
      if (inPoly(pts, (c % W) + sx, Math.floor(c / W) + sy)) to[k] = v;
    }
  };
  for (const l of layout.levels || []) mark(l.pts, level, l.y);
  ramps.forEach((r, n) => {
    mark(rampOutline(r), rampOf, n);
  });
  const heightAt = (x, z) => {
    const k = triAt(x, z);
    if (k < 0) return 0;
    if (rampOf[k] < 0) return level[k];
    const r = ramps[rampOf[k]],
      [dx, dz] = unit(r.dir),
      up = (x - r.low[0] * CELL) * dx + (z - r.low[1] * CELL) * dz;
    return r.from + (r.to - r.from) * Math.max(0, Math.min(1, up / r.length));
  };
  return { W, H, S, stateAt, triAt, level, rampOf, ramps, heightAt };
}

const catOf = (a, b) => {
  // returns [category, walkable side is a?]
  const walk = (s) => s === ST.floor || s === ST.rock;
  if (walk(a) && b === ST.mass) return ["wall", true];
  if (walk(b) && a === ST.mass) return ["wall", false];
  if (a === ST.floor && b === ST.void) return ["edge", true];
  if (b === ST.floor && a === ST.void) return ["edge", false];
  if (a === ST.mass && b === ST.void) return ["hull", true];
  if (b === ST.mass && a === ST.void) return ["hull", false];
  return null;
};

// Finds every boundary and joins it into chains of straight runs. Coordinates are in half cells until the end.
export function findChains(grid) {
  const { W, H, S, level, rampOf } = grid,
    edges = [];
  const st = (i, j, t) =>
    i < 0 || j < 0 || i >= W || j >= H ? -1 : (j * W + i) * 4 + t;
  const cen = (i, j, t) => [(i + SAMPLE[t][0]) * 2, (j + SAMPLE[t][1]) * 2];
  const add = (a, ca, b, p, q) => {
    if (a < 0 || b < 0) return;
    let c = catOf(S[a], S[b]),
      y = 0;
    if (c) y = level[c[1] ? a : b];
    else if (
      S[a] === S[b] &&
      S[a] !== ST.void &&
      level[a] !== level[b] &&
      rampOf[a] < 0 &&
      rampOf[b] < 0
    ) {
      // the lower floor, or the lower roof, counts as the side to walk on
      const roof = S[a] === ST.mass;
      c = [roof ? "roof" : "ledge", level[a] < level[b]];
      y = Math.min(level[a], level[b]);
    }
    if (!c) return;
    // the walkable side sits on the right of the direction of travel (x right, z down)
    const side = c[1]
      ? ca
      : [2 * ((p[0] + q[0]) / 2) - ca[0], 2 * ((p[1] + q[1]) / 2) - ca[1]];
    const dx = q[0] - p[0],
      dz = q[1] - p[1];
    const right = (side[0] - p[0]) * -dz + (side[1] - p[1]) * dx > 0;
    edges.push({ cat: c[0], y, p: right ? p : q, q: right ? q : p });
  };
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const c = [2 * i + 1, 2 * j + 1],
        tl = [2 * i, 2 * j],
        tr = [2 * i + 2, 2 * j],
        br = [2 * i + 2, 2 * j + 2],
        bl = [2 * i, 2 * j + 2];
      add(st(i, j, 0), cen(i, j, 0), st(i, j, 1), c, tr);
      add(st(i, j, 1), cen(i, j, 1), st(i, j, 2), c, br);
      add(st(i, j, 2), cen(i, j, 2), st(i, j, 3), c, bl);
      add(st(i, j, 3), cen(i, j, 3), st(i, j, 0), c, tl);
      add(st(i, j, 0), cen(i, j, 0), st(i, j - 1, 2), tl, tr);
      add(st(i, j, 3), cen(i, j, 3), st(i - 1, j, 1), tl, bl);
    }
  const key = (e, p) => `${e.cat}${e.y}:${p[0]},${p[1]}`;
  const from = new Map(),
    into = new Map();
  for (const e of edges) {
    from.set(key(e, e.p), e);
    into.set(key(e, e.q), e);
  }
  const chains = [],
    used = new Set();
  const walk = (e0) => {
    const list = [];
    let e = e0;
    while (e && !used.has(e)) {
      used.add(e);
      list.push(e);
      e = from.get(key(e, e.q));
    }
    const closed = e === e0;
    // merge straight runs
    const runs = [];
    for (const g of list) {
      const dx = Math.sign(g.q[0] - g.p[0]),
        dz = Math.sign(g.q[1] - g.p[1]),
        last = runs[runs.length - 1];
      if (last && last.dx === dx && last.dz === dz) last.q = g.q;
      else runs.push({ p: g.p, q: g.q, dx, dz });
    }
    if (
      closed &&
      runs.length > 1 &&
      runs[0].dx === runs[runs.length - 1].dx &&
      runs[0].dz === runs[runs.length - 1].dz
    ) {
      runs[0].p = runs[runs.length - 1].p;
      runs.pop();
    }
    for (const r of runs) {
      r.kind = r.dx && r.dz ? "d" : "o";
      const l = Math.hypot(r.dx, r.dz);
      r.dir = [r.dx / l, r.dz / l];
      r.p = [r.p[0] * 32, r.p[1] * 32];
      r.q = [r.q[0] * 32, r.q[1] * 32];
      r.len = Math.hypot(r.q[0] - r.p[0], r.q[1] - r.p[1]);
    }
    chains.push({ cat: e0.cat, y: e0.y, closed, runs });
  };
  for (const e of edges) if (!into.has(key(e, e.p))) walk(e);
  for (const e of edges) if (!used.has(e)) walk(e);
  return chains;
}

// Places pieces along the chains. emit(name, x, z, rotY). pick(cat, kind, index, x, z) names the bay to use.
export function placeChains(chains, put, pick) {
  const rotOf = (d) => (Math.atan2(-d[1], d[0]) * 180) / Math.PI;
  // Where a wall or a hull goes on at another height, one pier stands between the two.
  const ends = new Map();
  for (const { cat, y, closed, runs } of chains)
    if (!closed && (cat === "wall" || cat === "hull"))
      for (const p of [runs[0].p, runs[runs.length - 1].q])
        ends.set(`${p}`, [...(ends.get(`${p}`) || []), y]);
  const steps = new Map(
    [...ends]
      .filter(([, ys]) => new Set(ys).size > 1)
      .map(([p, ys]) => [p, Math.min(...ys)]),
  );
  for (const [p, y] of steps)
    put("wall-step", ...p.split(",").map(Number), 0, { y });
  let serial = 0;
  for (const ch of chains) {
    const stepped = (p) => steps.has(`${p}`);
    const emit = (name, x, z, rot, info) =>
      put(name, x, z, rot, {
        ...info,
        y: ch.y + (ch.cat === "roof" ? 48 : 0),
      });
    const n = ch.runs.length;
    serial += 7;
    for (let k = 0; k < n; k++) {
      const r = ch.runs[k],
        prev = ch.runs[(k + n - 1) % n];
      const hasStart = ch.closed || k > 0,
        hasEnd = ch.closed || k < n - 1;
      const arm = r.kind === "o" ? 32 : D,
        mod = r.kind === "o" ? 64 : DD;
      const aS = hasStart ? arm : 0,
        aE = hasEnd ? arm : 0;
      // corner at the start of this run
      if (hasStart) {
        const cross = prev.dir[0] * r.dir[1] - prev.dir[1] * r.dir[0],
          dot = prev.dir[0] * r.dir[0] + prev.dir[1] * r.dir[1];
        const turn = Math.round(
            (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI,
          ),
          io = cross > 0 ? "in" : "out";
        const nm =
          turn === 90
            ? r.kind === "o" && prev.kind === "o"
              ? "o90"
              : "d90"
            : turn === 45
              ? prev.kind === "o"
                ? "od45"
                : "do45"
              : null;
        if (nm)
          emit(
            `${ch.cat}-corner-${io}-${nm}`,
            r.p[0],
            r.p[1],
            rotOf(prev.dir),
            { corner: true },
          );
        else
          emit(ch.cat === "edge" ? "bollard" : "pier", r.p[0], r.p[1], 0, {
            corner: true,
            odd: turn,
          });
      } else if (ch.cat === "wall" && !stepped(r.p))
        emit(
          "buttress",
          r.p[0] + r.dir[0] * 10,
          r.p[1] + r.dir[1] * 10,
          rotOf(r.dir),
          { end: true },
        );
      else if (ch.cat === "edge")
        emit(
          "bollard",
          r.p[0] + r.dir[0] * 6 + r.dir[1] * 12,
          r.p[1] + r.dir[1] * 6 - r.dir[0] * 12,
          rotOf(r.dir),
          { end: true },
        );
      if (!hasEnd && ch.cat === "wall" && !stepped(r.q))
        emit(
          "buttress",
          r.q[0] - r.dir[0] * 10,
          r.q[1] - r.dir[1] * 10,
          rotOf(r.dir),
          { end: true },
        );
      const inner = r.len - aS - aE;
      if (inner < 1) continue;
      const cnt = Math.floor(inner / mod + 1e-3);
      const rest = inner - cnt * mod;
      const half = rest > mod * 0.25;
      let x = aS;
      const rot = rotOf(r.dir);
      const at = (dist) => [r.p[0] + r.dir[0] * dist, r.p[1] + r.dir[1] * dist];
      if (half) {
        const [px, pz] = at(x);
        emit(`${ch.cat}-${r.kind === "d" ? "d-" : ""}half`, px, pz, rot, {});
        x += mod / 2;
      }
      for (let b = 0; b < cnt; b++) {
        const [px, pz] = at(x),
          [mx, mz] = at(x + mod / 2);
        const name = pick(ch.cat, r.kind, serial++, mx, mz, {
          index: b,
          count: cnt,
          run: r,
        });
        emit(name, px, pz, rot, { bay: true, mx, mz });
        if (
          ch.cat === "wall" &&
          r.kind === "o" &&
          cnt >= 4 &&
          b > 0 &&
          b % 3 === 0 &&
          hash2(Math.round(px), Math.round(pz), 3) > 0.25
        )
          emit("buttress", px, pz, rot, {});
        x += mod;
      }
    }
  }
}
