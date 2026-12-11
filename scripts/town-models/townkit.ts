import { crc32, deflateSync } from "node:zlib";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  BLIND_SHADE,
  bays,
  COVER,
  ELMO,
  elmos,
  FACADE,
  GLASS_LEAN,
  GLASS_LIFT,
  lift,
  SPANDREL_SHADE,
  STOREY,
  STOREY_ELMOS,
  WINDOW_LEAN,
  WINDOW_SHADE,
  WINDOWS,
} from "../../src/conquest/galaxy3d/landmarks/facade";
import { Builder } from "../../src/conquest/galaxy3d/landmarks/kit";
import {
  GROOVE_DEPTH,
  RECESS_DEPTH,
  SEAM_DEPTH,
} from "../../src/conquest/galaxy3d/landmarks/material";

export const OUT = new URL(
  "../../docs/reports/town-models/out/",
  import.meta.url,
).pathname;
/** STL and OBJ have no units and slicers read millimetres: one world unit is written as 100 mm. */
export const MM = 100;
/** Texels per world unit, and the largest atlas side. */
export const DENSITY = Number(process.env.DENSITY ?? 512);
export const MAX_SIDE = 2048;
/** Empty texels round each chart, so filtering never reaches the next one. */
const PAD = 2;
export const OPEN_PLANETS = ["temperate", "desert", "ice"] as const;

// --- geometry ------------------------------------------------------------

/** Every part of a model in one geometry: position, normal, colour (rgb, linear), kind, openings and where each point lies across its face, glow as kind -1. */
export function built(fill: (b: Builder) => void): THREE.BufferGeometry {
  const b = new Builder();
  fill(b);
  const r = b.build();
  const parts: THREE.BufferGeometry[] = [];
  for (const g of [r.solid, r.soft, r.glow]) {
    if (!g) continue;
    const pos = g.getAttribute("position");
    const p = new THREE.BufferGeometry();
    p.setAttribute("position", pos);
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    p.setAttribute("normal", g.getAttribute("normal"));
    const src = g.getAttribute("color");
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++)
      for (let c = 0; c < 3; c++)
        col[i * 3 + c] = src.array[i * src.itemSize + c];
    p.setAttribute("color", new THREE.BufferAttribute(col, 3));
    p.setAttribute(
      "kind",
      g.getAttribute("kind") ??
        new THREE.BufferAttribute(new Float32Array(pos.count).fill(-1), 1),
    );
    for (const name of ["openings", "faceU", "faceW", "faceRise"])
      p.setAttribute(
        name,
        g.getAttribute(name) ??
          new THREE.BufferAttribute(new Float32Array(pos.count), 1),
      );
    parts.push(p);
  }
  return mergeGeometries(parts);
}

/** A point in the files' frame: millimetres, Z up. */
export const out = (
  x: number,
  y: number,
  z: number,
): [number, number, number] => [x * MM, -z * MM, y * MM];

export function stl(g: THREE.BufferGeometry): Buffer {
  const pos = g.getAttribute("position");
  const tris = pos.count / 3;
  const buf = Buffer.alloc(84 + tris * 50);
  buf.write("coilbox town model", 0, "ascii");
  buf.writeUInt32LE(tris, 80);
  const v = [0, 1, 2].map(() => new THREE.Vector3());
  const n = new THREE.Vector3();
  const e = new THREE.Vector3();
  let o = 84;
  for (let t = 0; t < tris; t++) {
    for (let k = 0; k < 3; k++)
      v[k].set(
        ...out(pos.getX(t * 3 + k), pos.getY(t * 3 + k), pos.getZ(t * 3 + k)),
      );
    n.subVectors(v[1], v[0]).cross(e.subVectors(v[2], v[0])).normalize();
    for (const c of [n, ...v]) {
      buf.writeFloatLE(c.x, o);
      buf.writeFloatLE(c.y, o + 4);
      buf.writeFloatLE(c.z, o + 8);
      o += 12;
    }
    o += 2;
  }
  return buf;
}

// --- unwrap --------------------------------------------------------------

export interface Unwrap {
  /** Atlas size in texels. */
  w: number;
  h: number;
  /** Texel coordinates per vertex, x then y, y down. */
  uv: Float32Array;
  density: number;
}

/** The axis a face is projected along: 0 x, 1 y, 2 z, and its sign. */
function axisOf(n: THREE.Vector3): [number, number] {
  const a = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
  const k = a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2;
  return [k, Math.sign(n.getComponent(k)) || 1];
}

/**
 * Charts are faces joined at an edge that face the same way along the same
 * axis, each projected flat along it, then packed in shelves. Given
 * `minSide`, a model small enough to fit a smaller atlas at `DENSITY` is
 * baked denser instead, so it fills one `minSide` on its longer side.
 */
export function unwrap(
  g: THREE.BufferGeometry,
  maxSide = MAX_SIDE,
  minSide = 0,
): Unwrap {
  const pos = g.getAttribute("position");
  const tris = pos.count / 3;
  const v = [0, 1, 2].map(() => new THREE.Vector3());
  const n = new THREE.Vector3();
  const e = new THREE.Vector3();
  const group: number[] = [];
  const proj = new Float32Array(pos.count * 2);
  for (let t = 0; t < tris; t++) {
    for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, t * 3 + k);
    n.subVectors(v[1], v[0]).cross(e.subVectors(v[2], v[0]));
    const [axis, sign] = axisOf(n);
    group.push(axis * 2 + (sign > 0 ? 1 : 0));
    for (let k = 0; k < 3; k++) {
      const p = v[k];
      const [u, w] =
        axis === 0
          ? [p.z * -sign, -p.y]
          : axis === 1
            ? [p.x, p.z * sign]
            : [p.x * sign, -p.y];
      proj[(t * 3 + k) * 2] = u;
      proj[(t * 3 + k) * 2 + 1] = w;
    }
  }
  // Join faces through shared edges.
  const parent = Array.from({ length: tris }, (_, i) => i);
  const find = (i: number): number => {
    if (parent[i] !== i) parent[i] = find(parent[i]);
    return parent[i];
  };
  const key = (i: number) =>
    `${Math.round(pos.getX(i) * 1e5)},${Math.round(pos.getY(i) * 1e5)},${Math.round(pos.getZ(i) * 1e5)}`;
  const edges = new Map<string, number>();
  for (let t = 0; t < tris; t++)
    for (let k = 0; k < 3; k++) {
      const a = key(t * 3 + k);
      const b = key(t * 3 + ((k + 1) % 3));
      const ek = `${group[t]}|${a < b ? `${a}|${b}` : `${b}|${a}`}`;
      const other = edges.get(ek);
      if (other === undefined) edges.set(ek, t);
      else parent[find(t)] = find(other);
    }
  const charts = new Map<
    number,
    { tris: number[]; min: [number, number]; max: [number, number] }
  >();
  for (let t = 0; t < tris; t++) {
    const r = find(t);
    let c = charts.get(r);
    if (!c) {
      c = { tris: [], min: [Infinity, Infinity], max: [-Infinity, -Infinity] };
      charts.set(r, c);
    }
    c.tris.push(t);
    for (let k = 0; k < 3; k++)
      for (let d = 0; d < 2; d++) {
        const x = proj[(t * 3 + k) * 2 + d];
        c.min[d] = Math.min(c.min[d], x);
        c.max[d] = Math.max(c.max[d], x);
      }
  }
  const list = [...charts.values()];
  // A chart starts on a whole texel of the world's grid, so a pattern line a
  // whole number of texels from the origin falls on a texel edge.
  const first = (c: (typeof list)[number], d: number, density: number) =>
    Math.floor(c.min[d] * density);
  const span = (c: (typeof list)[number], d: number, density: number) =>
    Math.ceil(c.max[d] * density) - first(c, d, density);
  // Shelf-pack at a density, or null if it will not fit in maxSide.
  const pack = (density: number) => {
    const rects = list
      .map((c, i) => ({
        i,
        w: span(c, 0, density) + 2 * PAD + 1,
        h: span(c, 1, density) + 2 * PAD + 1,
      }))
      .sort((a, b) => b.h - a.h);
    const area = rects.reduce((s, r) => s + r.w * r.h, 0);
    const widest = Math.max(...rects.map((r) => r.w));
    let side = 64;
    while (side < Math.max(widest, Math.sqrt(area))) side *= 2;
    for (; side <= maxSide; side *= 2) {
      const at = new Map<number, [number, number]>();
      let x = 0,
        y = 0,
        shelf = 0;
      for (const r of rects) {
        if (x + r.w > side) {
          x = 0;
          y += shelf;
          shelf = 0;
        }
        at.set(r.i, [x, y]);
        x += r.w;
        shelf = Math.max(shelf, r.h);
      }
      const h = y + shelf;
      if (h <= side) {
        let hh = 64;
        while (hh < h) hh *= 2;
        return { w: side, h: hh, at };
      }
    }
    return null;
  };
  let density = DENSITY;
  let packed = pack(density);
  while (!packed) {
    density *= 0.9;
    packed = pack(density);
  }
  const side = Math.max(packed.w, packed.h);
  if (side < minSide) {
    density *= minSide / side;
    packed = pack(density);
    // The padding round each chart does not grow with density, so the first try can overflow.
    while (!packed || Math.max(packed.w, packed.h) > minSide) {
      density *= 0.95;
      packed = pack(density);
    }
  }
  const uv = new Float32Array(pos.count * 2);
  list.forEach((c, i) => {
    const [ox, oy] = packed.at.get(i) as [number, number];
    const x0 = ox + PAD - first(c, 0, density);
    const y0 = oy + PAD - first(c, 1, density);
    for (const t of c.tris)
      for (let k = 0; k < 3; k++) {
        const j = t * 3 + k;
        uv[j * 2] = x0 + proj[j * 2] * density;
        uv[j * 2 + 1] = y0 + proj[j * 2 + 1] * density;
      }
  });
  return { w: packed.w, h: packed.h, uv, density };
}

export function obj(
  name: string,
  g: THREE.BufferGeometry,
  u: Unwrap,
  texture: string,
): { obj: string; mtl: string } {
  const pos = g.getAttribute("position");
  const lines = [`mtllib ${name}.mtl`, `o ${name}`];
  for (let i = 0; i < pos.count; i++)
    lines.push(
      `v ${out(pos.getX(i), pos.getY(i), pos.getZ(i))
        .map((x) => x.toFixed(4))
        .join(" ")}`,
    );
  for (let i = 0; i < pos.count; i++)
    lines.push(
      `vt ${(u.uv[i * 2] / u.w).toFixed(6)} ${(1 - u.uv[i * 2 + 1] / u.h).toFixed(6)}`,
    );
  lines.push(`usemtl ${name}`, "s off");
  for (let t = 0; t < pos.count / 3; t++) {
    const a = t * 3 + 1;
    lines.push(`f ${a}/${a} ${a + 1}/${a + 1} ${a + 2}/${a + 2}`);
  }
  const mtl = [
    `newmtl ${name}`,
    "Ka 0 0 0",
    "Kd 1 1 1",
    "Ks 0 0 0",
    "d 1",
    "illum 1",
    `map_Kd textures/${texture}.png`,
    "",
  ].join("\n");
  return { obj: `${lines.join("\n")}\n`, mtl };
}

// --- bake ----------------------------------------------------------------

/** A size from `facade.ts` in world units, wide then tall. */
const size2 = (s: readonly [number, number]): [number, number] => [
  elmos(s[0]),
  elmos(s[1]),
];

/** An open town's glass pane, wide then tall. */
const TOWN_PANE = size2(FACADE.pane);
/** An outpost's glass pane, three across and two up a storey. */
const OUTPOST_PANE: [number, number] = [STOREY / 3, STOREY / 2];
/** Pane rows to a lit floor in an open town: the lower row stays dark, so floors read as bands. */
const ROWS_PER_FLOOR = 2;
/** A lit window's colour, linear: warm interior light. */
const WINDOW_GLOW = [1, 0.78, 0.5];
/** How bright a lit window's light is on what it falls on, where the open sky is 1. */
const WINDOW_POWER = 2;

const fract = (x: number) => x - Math.floor(x);
const hash2 = (x: number, y: number) =>
  fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
const hash3 = (x: number, y: number, z: number) =>
  fract(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    iz = Math.floor(z);
  const s = (f: number) => f * f * (3 - 2 * f);
  const fx = s(x - ix),
    fy = s(y - iy),
    fz = s(z - iz);
  const h = (a: number, b: number, c: number) => hash3(ix + a, iy + b, iz + c);
  return mix(
    mix(mix(h(0, 0, 0), h(1, 0, 0), fx), mix(h(0, 1, 0), h(1, 1, 0), fx), fy),
    mix(mix(h(0, 0, 1), h(1, 0, 1), fx), mix(h(0, 1, 1), h(1, 1, 1), fx), fy),
    fz,
  );
}

/**
 * The glass pane a point on glass is in. Panes are measured along the face,
 * so an octagon's angled faces get panes as wide as its square ones. An open
 * town only has panes on upright faces, because its sloped glass is clad. An
 * outpost keeps panes on gentle slopes.
 */
function paneAt(
  p: THREE.Vector3,
  n: THREE.Vector3,
  step: number,
  outpost: boolean,
) {
  // An outpost keeps panes on its gentler slopes, as before. A town's sloped glass is clad instead.
  if (Math.abs(n.y) >= (outpost ? 0.75 : 0.2)) return undefined;
  const size = outpost ? OUTPOST_PANE : TOWN_PANE;
  const len = Math.hypot(n.x, n.z);
  const u = (p.x * -n.z + p.z * n.x) / len;
  const bx = u / size[0],
    by = p.y / size[1];
  const fx = fract(bx),
    fy = fract(by);
  return {
    size,
    col: Math.floor(bx),
    row: Math.floor(by),
    fx,
    fy,
    /** Which of eight ways the face looks. */
    face: Math.round(Math.atan2(n.z, n.x) / (Math.PI / 4)),
    edge: Math.min(
      Math.min(fx, 1 - fx) * size[0],
      Math.min(fy, 1 - fy) * size[1],
    ),
    fade: clamp01(1 - Math.max(step / size[0], step / size[1]) * 1.6),
    h: hash2(Math.floor(bx), Math.floor(by)),
  };
}

/** Standing seams on clad glass, apart along the face. */
const SEAM_STEP = elmos(FACADE.seamStep);

/**
 * Whether a point on an open town's glass is on a slope, such as a tower's
 * crown, which is clad in metal with standing seams down the slope rather
 * than glazed: one pane there would be a window several storeys tall.
 */
const clad = (kind: number, n: THREE.Vector3, outpost: boolean) =>
  !outpost &&
  kind > 2.5 &&
  kind < 3.5 &&
  Math.abs(n.y) >= 0.2 &&
  Math.abs(n.y) < 0.95;

/** How far a point is from the nearest standing seam, in world units. */
function seamDistance(p: THREE.Vector3, n: THREE.Vector3): number {
  const len = Math.hypot(n.x, n.z) || 1;
  const f = fract((p.x * -n.z + p.z * n.x) / len / SEAM_STEP);
  return Math.min(f, 1 - f) * SEAM_STEP;
}

const MASONRY = size2(FACADE.masonry);
const BRICK = size2(FACADE.brick);
const PANEL = size2(FACADE.panel);
const ROOF_PANEL = size2(FACADE.roofPanel);
const PLATE = size2(FACADE.plate);
const RIB_PERIOD = elmos(FACADE.ribPeriod);
const RIB_GROOVE = FACADE.ribGroove;
const STRIPE = elmos(FACADE.stripe);

const WINDOW_KINDS = new Set([1, 3, 5, 6, 8]);

/** What a town wall with windows shows at a point. */
export interface FacadeHit {
  /** The shade it multiplies the wall's colour by. */
  shade: number;
  /** How far it stands proud, in world units. */
  relief: number;
  /** 0 to 1: how much of the point is window glass. */
  window: number;
  storefront: boolean;
  /** The storey, the glass pane row in it, and the window's column along the face. */
  storey: number;
  row: number;
  col: number;
  /** Which of eight ways the face looks. */
  face: number;
  /** How bright the window glows when lit, 0 to 1. */
  glow: number;
}

/** How far `x` is from the nearest multiple of `period`. */
const near = (x: number, period: number) => {
  const f = x - period * Math.floor(x / period);
  return Math.min(f, period - f);
};

/** 1 between `lo` and `hi`, blended over a texel `px` wide at each edge. */
const band = (x: number, lo: number, hi: number, px: number) =>
  smoothstep(lo - px / 2, lo + px / 2, x) *
  (1 - smoothstep(hi - px / 2, hi + px / 2, x));

/** A point's wall: the windows it has, how far along its face it is and the face's width, in world units. */
export interface Wall {
  openings: number;
  u: number;
  w: number;
  /** How high its face's top is. */
  top: number;
}
/** A surface with no windows. */
export const NO_WALL: Wall = {
  openings: 0,
  u: 0,
  w: 0,
  top: Number.POSITIVE_INFINITY,
};

/**
 * A reader for the wall at a point of a triangle `i0`, the first of its
 * three vertices: its windows, how far along its face the point is and the
 * face's width there. Both change in a straight line across the face, a
 * taper's width too, so they are read off the triangle's corners.
 */
export function walls(g: THREE.BufferGeometry) {
  const pos = g.getAttribute("position");
  const openings = g.getAttribute("openings");
  const faceU = g.getAttribute("faceU");
  const faceW = g.getAttribute("faceW");
  const faceRise = g.getAttribute("faceRise");
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const tri = new THREE.Triangle();
  const weights = new THREE.Vector3();
  const head = new THREE.Vector3();
  const up = new THREE.Vector3();
  return (i0: number, p: THREE.Vector3, n: THREE.Vector3): Wall => {
    const o = openings ? openings.getX(i0) : 0;
    if (o < 0.5 || !faceU || !faceW) return NO_WALL;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i0 + 1);
    c.fromBufferAttribute(pos, i0 + 2);
    tri.set(a, b, c);
    // A point a little off the triangle, as a sample for a normal is, reads
    // the same straight-line values carried on past its edge.
    const at = (
      q: THREE.Vector3,
      attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
    ) => {
      tri.getBarycoord(q, weights);
      return (
        attr.getX(i0) * weights.x +
        attr.getX(i0 + 1) * weights.y +
        attr.getX(i0 + 2) * weights.z
      );
    };
    // A taper's width is read once a storey, at its head, straight up the
    // face from the point, so every window in a storey shares one layout.
    up.set(-n.x * n.y, 1 - n.y * n.y, -n.z * n.y);
    const storeyHead = (Math.floor(p.y / STOREY) + 1) * STOREY;
    head.copy(p).addScaledVector(up, up.y > 0 ? (storeyHead - p.y) / up.y : 0);
    return {
      openings: o,
      u: at(head, faceU),
      w: at(head, faceW),
      top: faceRise ? p.y + at(p, faceRise) : Number.POSITIVE_INFINITY,
    };
  };
}

/** 1 on a window's mullion or transom, from how far a point is across from the one and up from the other, in elmos. */
const glazingBars = (across: number, up: number, px: number) => {
  const w = WINDOWS.bars.width / 2;
  return (
    1 -
    smoothstep(w - px / 2, w + px / 2, Math.min(Math.abs(across), Math.abs(up)))
  );
};

/**
 * A town wall with windows at a point, measured in elmos along its face and
 * up from the ground, or undefined where a wall has none or is not upright.
 * Windows come in whole bays centred on the face, so none is cut at a
 * corner, and a face too narrow for a window has none. Every shade averages
 * to about 1 over a storey, so a wall reads its own colour from far off, and
 * fades to 1 where a texel is too coarse to draw it.
 */
export function facadeAt(
  kind: number,
  wall: Wall,
  p: THREE.Vector3,
  n: THREE.Vector3,
  step: number,
): FacadeHit | undefined {
  const k = Math.round(kind);
  const lean = k === 3 ? GLASS_LEAN : WINDOW_LEAN;
  if (wall.openings < 0.5 || Math.abs(n.y) >= lean || !WINDOW_KINDS.has(k))
    return undefined;
  const a = wall.u / ELMO;
  const W = wall.w / ELMO;
  const e = p.y / ELMO;
  const px = step / ELMO;
  const storey = Math.floor(e / STOREY_ELMOS);
  const y = e - storey * STOREY_ELMOS;
  const face = Math.round(Math.atan2(n.z, n.x) / (Math.PI / 4));
  const J = WINDOWS.joint;
  /** 1 on a line `width` wide at each multiple of `period`. */
  const line = (x: number, period: number, width = J) =>
    1 - smoothstep(width / 2 - px / 2, width / 2 + px / 2, near(x, period));
  /** 1 where `x` is within a run of `count` bays from 0. */
  const within = (x: number, count: number, module: number) =>
    band(x, 0, count * module, px);
  const fadeOver = (cell: number) => clamp01(1 - (1.6 * px) / cell);
  // A storey's floor line, drawn on any wall.
  const floor = line(e, STOREY_ELMOS);
  // A storey whose window heads its face's top would cut takes none.
  const capped =
    storey * STOREY_ELMOS + STOREY_ELMOS - WINDOWS.storefront.head >
    wall.top / ELMO + 0.01;
  // A wall with no windows, as on a fin or a bridge, still shows its
  // storeys, as does a face no window fits.
  const plain = wall.openings > 2.5 || capped || W <= 0;
  const P = WINDOWS.punched;
  const punched = bays(W, P.panel[0], 0, P.w + 2 * P.margin);
  // Concrete too narrow for a punched window takes a ribbon instead.
  const ribbon =
    !plain &&
    (k === 6 ||
      wall.openings > 1.5 ||
      ((k === 5 || k === 8) && punched.count === 0));
  let shade: number;
  let proud: number;
  let win = 0;
  let row = 0;
  let col = 0;
  let fade: number;
  // The foot and head of a window, in elmos up its storey.
  let lo = 0;
  let hi = 1;
  if (storey === 0 && !plain) {
    // Glazing between a solid pier at each corner, mullions on a grid.
    const S = WINDOWS.storefront;
    const bay = bays(W, S.mullion, S.pier);
    const x = a - bay.start;
    col = Math.floor(x / S.mullion);
    win =
      within(x, bay.count, S.mullion) *
      band(y, S.plinth, STOREY_ELMOS - S.head, px) *
      (1 - line(x, S.mullion));
    const plinth = 1 - smoothstep(S.plinth - px / 2, S.plinth + px / 2, y);
    shade = mix(1 - 0.2 * plinth, WINDOW_SHADE, win);
    proud = -RECESS_DEPTH * win;
    fade = fadeOver(S.mullion);
    lo = S.plinth;
    hi = STOREY_ELMOS - S.head;
  } else if (k === 3) {
    const [pw, ph] = WINDOWS.glass.pane;
    const bay = bays(W, pw);
    const x = a - bay.start;
    // Rows counted from the spandrel's foot, `phase` under the floor line.
    const phase = WINDOWS.glass.phase;
    const yr = (y + phase) % STOREY_ELMOS;
    row = Math.floor(yr / ph);
    col = Math.floor(x / pw);
    // The panes' frames, and the strip beyond the last whole pane at each end.
    const frame = Math.max(
      1 -
        smoothstep(
          0.5 - px / 2,
          0.5 + px / 2,
          Math.min(near(x, pw), near(yr, ph)),
        ),
      1 - within(x, bay.count, pw),
    );
    if (row < WINDOWS.glass.spandrel || capped)
      shade = SPANDREL_SHADE * (1 - 0.4 * frame);
    else {
      win = 1 - frame;
      shade =
        GLASS_LIFT *
        (0.78 + 0.44 * hash2(col, Math.floor((e + phase) / ph))) *
        (1 - 0.4 * frame);
    }
    proud = SEAM_DEPTH * frame;
    fade = fadeOver(pw);
    lo = WINDOWS.glass.spandrel * ph - phase;
    hi = WINDOWS.glass.rows * ph - phase;
  } else if (k === 1) {
    const B = WINDOWS.brick;
    const bay = plain ? { count: 0, start: 0 } : bays(W, B.bay);
    const x = a - bay.start;
    col = Math.floor(x / B.bay);
    const at = x - col * B.bay;
    const x0 = (B.bay - B.w) / 2;
    const top = B.sill + B.h;
    const open = within(x, bay.count, B.bay);
    win =
      open *
      band(at, x0, x0 + B.w, px) *
      band(y, B.sill, top, px) *
      (1 -
        glazingBars(
          at - x0 - B.w / 2,
          y - B.sill - B.h * WINDOWS.bars.transom,
          px,
        ));
    const lintel =
      open *
      band(at, x0 - 2, x0 + B.w + 2, px) *
      band(y, top, top + B.lintel, px);
    const sill =
      open *
      band(at, x0 - 1, x0 + B.w + 1, px) *
      band(y, B.sill - B.sillBand, B.sill, px);
    const course =
      1 - smoothstep(B.floorCourse - px / 2, B.floorCourse + px / 2, y);
    const [bw, bh] = B.course;
    const by = e / bh;
    const bx = a / bw + 0.5 * (((Math.floor(by) % 2) + 2) % 2);
    const brick = mix(
      1,
      0.86 + 0.28 * hash2(Math.floor(bx), Math.floor(by)),
      fadeOver(bh),
    );
    const wall = brick * (1 + 0.18 * lintel + 0.12 * sill - 0.15 * course);
    shade = mix(
      (bay.count > 0 ? lift(COVER.brick) : 1) * wall,
      WINDOW_SHADE,
      win,
    );
    proud = -RECESS_DEPTH * win + 0.5 * SEAM_DEPTH * Math.max(lintel, sill);
    fade = fadeOver(B.w);
    lo = B.sill;
    hi = top;
  } else if (ribbon || k === 6) {
    // A ribbon of glass over each spandrel, corner to corner, the spandrel fluted on ribs.
    const R = WINDOWS.ribbon;
    const F = WINDOWS.flute;
    const bay = bays(W, R.mullion);
    const x = a - bay.start;
    col = Math.floor(x / R.mullion);
    const glass = plain ? 0 : band(y, R.sill, R.sill + R.h, px);
    // A frame at each end of the face too.
    const ends =
      1 - smoothstep(J / 2 - px / 2, J / 2 + px / 2, Math.min(a, W - a));
    // Glass only across whole bays, so none is cut short at a face's end.
    win =
      glass *
      within(x, bay.count, R.mullion) *
      (1 - Math.max(line(x, R.mullion), ends));
    let spandrel = 1;
    let groove = 0;
    if (k === 6) {
      groove = line(x, F.period, F.groove) * fadeOver(F.period);
      spandrel = (1 - 0.25 * groove) / (1 - (0.25 * F.groove) / F.period);
    }
    shade = mix((plain ? 1 : lift(COVER.ribbon)) * spandrel, WINDOW_SHADE, win);
    proud = -RECESS_DEPTH * win - GROOVE_DEPTH * groove * (1 - glass);
    fade = fadeOver(R.h);
    lo = R.sill;
    hi = R.sill + R.h;
  } else {
    const [panelW] = P.panel;
    // A plain wall keeps the panels and loses their windows.
    const bay = plain ? bays(W, panelW) : punched;
    const x = a - bay.start;
    col = Math.floor(x / panelW);
    const at = x - col * panelW;
    const x0 = (panelW - P.w) / 2;
    const open = within(x, bay.count, panelW);
    win = plain
      ? 0
      : open *
        band(at, x0, x0 + P.w, px) *
        band(y, P.sill, P.sill + P.h, px) *
        (1 -
          glazingBars(
            at - x0 - P.w / 2,
            y - P.sill - P.h * WINDOWS.bars.transom,
            px,
          ));
    // The head's shadow along the top of the window.
    const head = band(y, P.sill + P.h - J, P.sill + P.h, px);
    const joint = Math.max(open * line(x, panelW), floor);
    shade = mix(
      (bay.count > 0 && !plain ? lift(COVER.punched) : 1) * (1 - 0.16 * joint),
      WINDOW_SHADE * (1 - 0.35 * head),
      win,
    );
    proud = -RECESS_DEPTH * win - SEAM_DEPTH * joint * (1 - win);
    fade = fadeOver(P.w);
    lo = P.sill;
    hi = P.sill + P.h;
  }
  // No two windows quite alike: each its own shade, lighter towards its
  // head where it shows more sky, and a quarter with a blind part drawn.
  let glow = 1;
  if (win > 0) {
    const t = clamp01((y - lo) / (hi - lo));
    const own = hash3(col, storey, face + 2.3);
    shade *= mix(1, (0.8 + 0.4 * own) * (0.85 + 0.3 * t), win);
    const drawn = hash3(col, storey, face + 7.1);
    const reach = 0.25 + 2 * drawn;
    const d = px / (hi - lo) / 2;
    const blind =
      drawn < 0.25 ? smoothstep(1 - reach - d, 1 - reach + d, t) : 0;
    shade = mix(shade, BLIND_SHADE, win * blind);
    glow =
      (0.65 + 0.35 * hash3(col, storey, face + 4.4)) *
      (0.8 + 0.2 * t) *
      (1 - 0.5 * blind);
  }
  return {
    glow,
    shade: mix(1, shade, fade),
    relief: proud * fade,
    window: win * fade,
    storefront: storey === 0 && !plain,
    storey,
    row,
    col,
    face,
  };
}

/**
 * The shade the landmark material multiplies a surface's colour by at a
 * point, before any lighting: a port of the pattern half of its fragment
 * shader. `step` is one texel in world units, standing in for fwidth.
 */
export function pattern(
  kind: number,
  wall: Wall,
  p: THREE.Vector3,
  n: THREE.Vector3,
  step: number,
  outpost: boolean,
): number {
  const hit = outpost ? undefined : facadeAt(kind, wall, p, n, step);
  if (hit) return hit.shade;
  const side = Math.abs(n.y) < 0.75;
  const u = Math.abs(n.x) > Math.abs(n.z) ? p.z : p.x;
  const cell = (size: [number, number], offsetRows: boolean, flat = false) => {
    const bx0 = (flat ? p.x : u) / size[0];
    const by = (flat ? p.z : p.y) / size[1];
    const bx = offsetRows ? bx0 + 0.5 * (((Math.floor(by) % 2) + 2) % 2) : bx0;
    const fx = fract(bx),
      fy = fract(by);
    const edge = Math.min(
      Math.min(fx, 1 - fx) * size[0],
      Math.min(fy, 1 - fy) * size[1],
    );
    const fade = clamp01(1 - Math.max(step / size[0], step / size[1]) * 1.6);
    return { edge, fade, h: hash2(Math.floor(bx), Math.floor(by)) };
  };
  let s = 1;
  if (kind < 0) return 1;
  if (kind < 0.5) {
    if (Math.abs(n.y) < 0.6) {
      const c = cell(MASONRY, true);
      const mortar = 1 - smoothstep(0.004, 0.012, c.edge);
      const fade = clamp01(1 - (step / MASONRY[1]) * 0.9);
      s = mix(1, (0.76 + 0.48 * c.h) * (1 - 0.4 * mortar), fade);
    }
  } else if (kind < 1.5) {
    if (side) {
      const c = cell(BRICK, true);
      s = mix(1, 0.86 + 0.28 * c.h, c.fade);
    }
  } else if (clad(kind, n, outpost)) {
    // Darker than the glass, with a dark line along each seam.
    const fade = clamp01(1 - (step / SEAM_STEP) * 1.6);
    const seam = 1 - smoothstep(0.0005, 0.0015, seamDistance(p, n));
    s = 0.62 * mix(1, 0.7, seam * fade);
  } else if (kind > 2.5 && kind < 3.5) {
    const c = paneAt(p, n, step, outpost);
    if (c) {
      const seam = 1 - smoothstep(0.001, 0.004, c.edge);
      s = mix(1, (0.78 + 0.44 * c.h) * (1 - 0.4 * seam), c.fade);
    }
  } else if ((kind > 7.5 && kind < 8.5) || (kind > 4.5 && kind < 5.5)) {
    const c = side ? cell(PANEL, false) : cell(ROOF_PANEL, false, true);
    const seam = 1 - smoothstep(0.0015, 0.006, c.edge);
    const shade = c.h > 0.9 ? 0.85 : 0.95 + 0.09 * c.h;
    s = mix(1, shade * (1 - 0.16 * seam), c.fade);
  } else if (kind > 5.5 && kind < 6.5) {
    if (side) {
      const duty = RIB_GROOVE;
      const b = p.y / RIB_PERIOD;
      const w = step / RIB_PERIOD;
      const f = fract(b);
      const groove = smoothstep(0, w, f) * (1 - smoothstep(duty, duty + w, f));
      const fade = clamp01(1.6 - w * 2.2);
      s = 1 - 0.42 * mix(duty, groove, fade);
    }
  } else if (kind > 10.5 && kind < 11.5) {
    const c = side ? cell(PLATE, false) : cell(PLATE, false, true);
    const seam = 1 - smoothstep(0.001, 0.004, c.edge);
    s = mix(1, (0.96 + 0.07 * c.h) * (1 - 0.3 * seam), c.fade);
  } else if (kind > 13.5) {
    const uu = side ? u + p.y : p.x + p.z;
    const b = uu / STRIPE;
    const w = step / STRIPE;
    const f = fract(b);
    const band =
      smoothstep(0.5 - w, 0.5 + w, f) * (1 - smoothstep(1 - w, 1, f));
    const fade = clamp01(1.6 - w * 2.2);
    s = mix(1 - (1 - 0.12) / 2, mix(1, 0.12, band), fade);
  }
  return s;
}

/**
 * How far a surface stands proud at a point, in world units, 0 at its face:
 * the joints, grooves and frames `pattern` draws, as relief a normal map can
 * light. It reads the same cells as `pattern`, so the two always line up.
 */
export function relief(
  kind: number,
  wall: Wall,
  p: THREE.Vector3,
  n: THREE.Vector3,
  step: number,
  outpost = false,
): number {
  const hit = outpost ? undefined : facadeAt(kind, wall, p, n, step);
  if (hit) return hit.relief;
  const side = Math.abs(n.y) < 0.75;
  const u = Math.abs(n.x) > Math.abs(n.z) ? p.z : p.x;
  const cell = (size: [number, number], offsetRows: boolean, flat = false) => {
    const bx0 = (flat ? p.x : u) / size[0];
    const by = (flat ? p.z : p.y) / size[1];
    const bx = offsetRows ? bx0 + 0.5 * (((Math.floor(by) % 2) + 2) % 2) : bx0;
    const fx = fract(bx),
      fy = fract(by);
    const edge = Math.min(
      Math.min(fx, 1 - fx) * size[0],
      Math.min(fy, 1 - fy) * size[1],
    );
    const fade = clamp01(1 - Math.max(step / size[0], step / size[1]) * 1.6);
    return { edge, fade, h: hash2(Math.floor(bx), Math.floor(by)) };
  };
  // A joint is at least a texel wide, so the bake can see it.
  const joint = (edge: number, width: number) =>
    1 - smoothstep(0, Math.max(width, step), edge);
  if (kind < 0) return 0;
  if (kind < 0.5) {
    if (Math.abs(n.y) >= 0.6) return 0;
    const c = cell(MASONRY, true);
    return (
      -SEAM_DEPTH *
      joint(c.edge, 0.008) *
      clamp01(1 - (step / MASONRY[1]) * 0.9)
    );
  }
  if (kind < 1.5) {
    if (!side) return 0;
    const c = cell(BRICK, true);
    return -SEAM_DEPTH * 0.5 * joint(c.edge, 0.001) * c.fade;
  }
  if (kind > 2.5 && kind < 3.5) {
    // A standing seam stands proud of the cladding.
    if (clad(kind, n, outpost))
      return (
        SEAM_DEPTH *
        (1 - smoothstep(0, Math.max(0.0015, step), seamDistance(p, n))) *
        clamp01(1 - (step / SEAM_STEP) * 1.6)
      );
    // A pane sits back from the frame round it.
    const c = paneAt(p, n, step, outpost);
    if (!c) return 0;
    return SEAM_DEPTH * joint(c.edge, 0.003) * c.fade;
  }
  if ((kind > 7.5 && kind < 8.5) || (kind > 4.5 && kind < 5.5)) {
    const c = side ? cell(PANEL, false) : cell(ROOF_PANEL, false, true);
    // The panels `pattern` shades darker are the recessed ones.
    const recess = c.h > 0.9 ? -RECESS_DEPTH * smoothstep(0, 0.012, c.edge) : 0;
    return (recess - SEAM_DEPTH * joint(c.edge, 0.004)) * c.fade;
  }
  if (kind > 5.5 && kind < 6.5) {
    if (!side) return 0;
    const duty = RIB_GROOVE;
    const w = Math.max(step, 0.006) / RIB_PERIOD;
    const f = fract(p.y / RIB_PERIOD);
    const groove = smoothstep(0, w, f) * (1 - smoothstep(duty, duty + w, f));
    return -GROOVE_DEPTH * groove * clamp01(1.6 - (step / RIB_PERIOD) * 2.2);
  }
  if (kind > 10.5 && kind < 11.5) {
    const c = side ? cell(PLATE, false) : cell(PLATE, false, true);
    return -SEAM_DEPTH * 0.6 * joint(c.edge, 0.003) * c.fade;
  }
  return 0;
}

/**
 * How lit a glass pane is at a point, 0 to 1. In an open town only the upper
 * pane of each storey lights, in runs of three along a floor, with some
 * floors all lit and some all dark, so floors read as bands. An outpost's
 * glass is already window sized, so most of it lights. A lit pane keeps two
 * dark texels of frame round it, so runs never merge into bars.
 */
export function windowLit(
  kind: number,
  wall: Wall,
  p: THREE.Vector3,
  n: THREE.Vector3,
  step: number,
  outpost: boolean,
): number {
  const hit = outpost ? undefined : facadeAt(kind, wall, p, n, step);
  if (hit) {
    if (hit.window <= 0) return 0;
    const lit = hit.window * hit.glow;
    if (hit.storefront)
      return hash3(Math.floor(hit.col / 2), hit.face, 9.7) < 0.5
        ? hit.window
        : 0;
    // Some floors all lit and some all dark, the rest in runs of three windows.
    const whole = hash3(hit.storey, hit.face, 17.3);
    if (whole < 0.15) return 0;
    if (whole < 0.25) return lit;
    const run = Math.floor(hit.col / 3);
    return hash3(hit.storey, run, hit.face + 5.1) < 0.3 ? lit : 0;
  }
  if (!(kind > 2.5 && kind < 3.5)) return 0;
  const c = paneAt(p, n, step, outpost);
  if (!c) return 0;
  // A texel of dark frame on each side of a lit pane, so runs never merge into bars.
  const across = smoothstep(
    0.5 * step,
    1.5 * step,
    Math.min(c.fx, 1 - c.fx) * c.size[0],
  );
  if (outpost)
    // Split along the glass only, so a slit or band lights in whole lengths.
    return hash3(c.col, c.face, 3.7) < 0.7 ? across : 0;
  const floor = Math.floor(c.row / ROWS_PER_FLOOR);
  if (c.row - floor * ROWS_PER_FLOOR !== ROWS_PER_FLOOR - 1) return 0;
  const frame = smoothstep(0.5 * step, 1.5 * step, c.edge);
  const whole = hash3(floor, c.face, 17.3);
  if (whole < 0.15) return 0;
  if (whole < 0.25) return frame;
  return hash3(floor, Math.floor(c.col / 3), c.face + 5.1) < 0.3 ? frame : 0;
}

/**
 * Paint worn through to the primer on painted metal: how far, 0 to 1. Without
 * `weather` only an open town's metal wears, in noise patches. With it, any
 * metal does at the weather's level, more where it faces the open sky.
 */
function scuff(
  kind: number,
  p: THREE.Vector3,
  step: number,
  outpost: boolean,
  weather?: { exposure: number; level: number },
): number {
  if (!((kind > 10.5 && kind < 12.5) || kind > 13.5)) return 0;
  if (outpost && !weather) return 0;
  const near = clamp01(1 - step * 30);
  const sc =
    noise3(p.x * 9, p.y * 9, p.z * 9) * 0.6 +
    noise3(p.x * 31, p.y * 31, p.z * 31) * 0.4;
  if (!weather) return 0.75 * smoothstep(0.66, 0.74, sc) * near;
  const shift = 0.14 * weather.exposure - 0.06;
  return (
    weather.level * 0.75 * smoothstep(0.66 - shift, 0.74 - shift, sc) * near
  );
}

/** How hard weather marks a model, 0 for none. */
export interface WeatherLevels {
  /** Dirt in inside corners, under overhangs and along the foot of walls. */
  grime: number;
  /** Rain streaks running down a wall below a sill or ledge. */
  streak: number;
  /** Faces open to the sky going lighter. */
  bleach: number;
  /** Paint worn through to the primer. */
  scuff: number;
}
/** Open towns, on temperate, desert and ice planets. */
export const WEATHER_OPEN: WeatherLevels = {
  grime: 0.35,
  streak: 0.4,
  bleach: 0.12,
  scuff: 1,
};
/** Outposts, on red, moon, volcanic and acid planets, which wear them harder. */
export const WEATHER_OUTPOST: WeatherLevels = {
  grime: 0.5,
  streak: 0.55,
  bleach: 0.2,
  scuff: 0.25,
};
/** How far grime climbs up a wall from the ground, in world units. */
const WALL_FOOT = 0.04;
/** How far a rain streak runs below the ledge it falls from, in world units. */
const STREAK_LENGTH = 0.12;
/** The colour grime multiplies a surface by, at full strength. */
const GRIME = [0.52, 0.47, 0.41];

/**
 * What the GPU bake traced for a model's shape, which weathering reads: per
 * texel the open sky above, 0 to 1, and how far up the nearest thing over
 * it is, or -1 for nothing.
 */
export interface Weather {
  sky: Float32Array;
  over: Float32Array;
  ground: number;
  levels: WeatherLevels;
}

const toSrgb = (c: number) => {
  const x = clamp01(c);
  return Math.round(
    255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055),
  );
};

/**
 * A surface's second texture as Recoil's model shaders read it: red glow,
 * green metalness, blue roughness, and an alpha of 255 so nothing is cut out.
 */
function material(
  kind: number,
  worn: number,
  lit = 0,
  cladding = false,
  /** A window in a wall that is not glass, which shines as glass does. */
  glazed = false,
): [number, number, number, number] {
  const k = cladding ? 13 : glazed ? 3 : Math.round(kind);
  const [glow, metal, rough] =
    k < 0
      ? [1, 0, 0.5] // a lamp
      : k === 3
        ? [0, 0.1, 0.12] // glass
        : k === 13
          ? [0, 0.9, 0.3] // bare metal
          : k >= 11
            ? [0, 0.5 * (1 - worn), 0.45 + 0.4 * worn] // painted metal, dull where worn through
            : k === 7
              ? [0, 0.6, 0.4] // bare trim
              : [0, 0, 0.85]; // concrete, stone and brick
  return [
    Math.round(Math.max(glow, lit) * 255),
    Math.round(metal * 255),
    Math.round(rough * 255),
    255,
  ];
}

/**
 * Visit every texel a model's triangles cover, each once: `cover` is 255
 * where a triangle holds the texel's centre and 254 where it only reaches
 * within half a texel of its edge. `visit` gets the triangle's first vertex
 * index, the texel's offset in an RGBA image, and its point on the surface.
 */
function rasterise(
  g: THREE.BufferGeometry,
  u: Unwrap,
  visit: (
    i0: number,
    o: number,
    p: THREE.Vector3,
    w: [number, number, number],
    inside: boolean,
  ) => void,
): Uint8Array {
  const pos = g.getAttribute("position");
  const cover = new Uint8Array(u.w * u.h);
  const p = new THREE.Vector3();
  const w: [number, number, number] = [0, 0, 0];
  const pts = [0, 1, 2].map(() => new THREE.Vector3());
  for (let t = 0; t < pos.count / 3; t++) {
    const i0 = t * 3;
    for (let k = 0; k < 3; k++) pts[k].fromBufferAttribute(pos, i0 + k);
    const ax = u.uv[i0 * 2],
      ay = u.uv[i0 * 2 + 1];
    const bx = u.uv[i0 * 2 + 2],
      by = u.uv[i0 * 2 + 3];
    const cx = u.uv[i0 * 2 + 4],
      cy = u.uv[i0 * 2 + 5];
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-9) continue;
    // Cover every texel the triangle touches, reaching half a texel past its
    // edges so no texel inside a chart is left empty.
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 1));
    const x1 = Math.min(u.w - 1, Math.ceil(Math.max(ax, bx, cx) + 1));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy) - 1));
    const y1 = Math.min(u.h - 1, Math.ceil(Math.max(ay, by, cy) + 1));
    const tol = 0.75 / Math.sqrt(Math.abs(area));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5,
          py = y + 0.5;
        let w1 = ((px - ax) * (cy - ay) - (cx - ax) * (py - ay)) / area;
        let w2 = ((bx - ax) * (py - ay) - (px - ax) * (by - ay)) / area;
        let w0 = 1 - w1 - w2;
        if (w0 < -tol || w1 < -tol || w2 < -tol) continue;
        const at = y * u.w + x;
        const inside = w0 >= 0 && w1 >= 0 && w2 >= 0;
        if (cover[at] === 255 || (!inside && cover[at] > 0)) continue;
        w0 = Math.max(0, w0);
        w1 = Math.max(0, w1);
        w2 = Math.max(0, w2);
        const sum = w0 + w1 + w2;
        w[0] = w0 / sum;
        w[1] = w1 / sum;
        w[2] = w2 / sum;
        p.set(0, 0, 0)
          .addScaledVector(pts[0], w[0])
          .addScaledVector(pts[1], w[1])
          .addScaledVector(pts[2], w[2]);
        cover[at] = inside ? 255 : 254;
        visit(i0, at * 4, p, w, inside);
      }
  }
  return cover;
}

/** How much an outside corner is lightened, 0 to 1. */
export const EDGE_STRENGTH = Number(process.env.EDGE_STRENGTH ?? 0.35);
/** How wide the lightened strip is, in texels. */
export const EDGE_WIDTH = Number(process.env.EDGE_WIDTH ?? 2);
/** Faces meeting at more than this angle form a corner: 60 degrees, so an octagon's 45 degree facets do not. */
const CORNER_COS = Math.cos(Math.PI / 3);

function distToSegment(
  p: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3,
): number {
  const abx = b.x - a.x,
    aby = b.y - a.y,
    abz = b.z - a.z;
  const len = abx * abx + aby * aby + abz * abz;
  const t =
    len > 0
      ? clamp01(
          ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / len,
        )
      : 0;
  return Math.hypot(
    p.x - a.x - abx * t,
    p.y - a.y - aby * t,
    p.z - a.z - abz * t,
  );
}

/**
 * Per triangle corner k, whether the edge from vertex k to vertex k + 1 is an
 * outside corner: shared with a triangle facing more than 60 degrees away
 * whose far vertex lies behind this triangle's plane.
 */
function convexEdges(g: THREE.BufferGeometry): Uint8Array {
  const pos = g.getAttribute("position");
  const tris = pos.count / 3;
  const out = new Uint8Array(pos.count);
  const key = (i: number) =>
    `${Math.round(pos.getX(i) * 1e5)},${Math.round(pos.getY(i) * 1e5)},${Math.round(pos.getZ(i) * 1e5)}`;
  const normals: THREE.Vector3[] = [];
  const v = [0, 1, 2].map(() => new THREE.Vector3());
  const e = new THREE.Vector3();
  for (let t = 0; t < tris; t++) {
    for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, t * 3 + k);
    normals.push(
      new THREE.Vector3()
        .subVectors(v[1], v[0])
        .cross(e.subVectors(v[2], v[0]))
        .normalize(),
    );
  }
  const edges = new Map<string, number[]>();
  for (let t = 0; t < tris; t++)
    for (let k = 0; k < 3; k++) {
      const a = key(t * 3 + k);
      const b = key(t * 3 + ((k + 1) % 3));
      const ek = a < b ? `${a}|${b}` : `${b}|${a}`;
      const list = edges.get(ek);
      if (list) list.push(t * 3 + k);
      else edges.set(ek, [t * 3 + k]);
    }
  const far = new THREE.Vector3();
  const on = new THREE.Vector3();
  for (const list of edges.values()) {
    if (list.length !== 2) continue;
    const [i, j] = list;
    const ti = Math.floor(i / 3),
      tj = Math.floor(j / 3);
    if (normals[ti].dot(normals[tj]) > CORNER_COS) continue;
    // The far vertex of tj, against ti's plane.
    far.fromBufferAttribute(pos, tj * 3 + (((j % 3) + 2) % 3));
    on.fromBufferAttribute(pos, i);
    if (far.sub(on).dot(normals[ti]) < 0) out[i] = out[j] = 1;
  }
  return out;
}

/**
 * What `bake` works out for each texel that depends only on a model's shape,
 * normals and kinds, not on its colours: which triangle covers the texel and
 * where, and how the pattern, wear, AO and corner light change the colour
 * there. Colourways that differ only in colour share one, and `paint` turns
 * it into each one's texture.
 */
export interface ShapeBake {
  u: Unwrap;
  /** Per texel, the covering triangle's first vertex, or -1 for none. */
  tri: Int32Array;
  /** Per texel, the barycentric weights, three to a texel. */
  weight: Float32Array;
  /** Per texel, the pattern's shade, the wear toward primer, the AO light and the corner light. */
  shade: Float32Array;
  worn: Float32Array;
  lit: Float32Array;
  edge: Float32Array;
  /** Per texel, how lit a window is, 0 to 1. */
  window: Float32Array;
  /** Per texel, the grime and the lightening weather leaves, 0 to 1. */
  grime: Float32Array;
  bleach: Float32Array;
  /** Per texel, whether the texel's centre is inside the triangle. */
  inside: Uint8Array;
  /** Per texel, 1 on lamps and glass, which no light is baked onto. */
  plain: Uint8Array;
  /** The second texture, given `pbr` to `bakeShape`. */
  pbr?: Uint8Array;
}

/** Grow each chart into its padding so filtering at a seam takes its own colour, choosing by `img`'s alpha. */
function padCharts(u: Unwrap, img: Uint8Array, pbr?: Uint8Array) {
  for (let pass = 0; pass < PAD; pass++) {
    const prev = img.slice();
    const prevPbr = pbr?.slice();
    for (let y = 0; y < u.h; y++)
      for (let x = 0; x < u.w; x++) {
        const o = (y * u.w + x) * 4;
        if (prev[o + 3] > 0) continue;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nx = x + dx,
            ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= u.w || ny >= u.h) continue;
          const q = (ny * u.w + nx) * 4;
          if (prev[q + 3] === 0) continue;
          img[o] = prev[q];
          img[o + 1] = prev[q + 1];
          img[o + 2] = prev[q + 2];
          img[o + 3] = 253;
          if (pbr && prevPbr) pbr.set(prevPbr.subarray(q, q + 4), o);
          break;
        }
      }
  }
}

/**
 * The colour-free half of `bake`. With `pbr` it also bakes the second
 * texture, which depends on nothing else. Given `ao` from `bakeAo` on the same
 * unwrap, colours are darkened by it at `AO_STRENGTH`, except on lamps and glass.
 */
export function bakeShape(
  g: THREE.BufferGeometry,
  u: Unwrap,
  outpost: boolean,
  pbr: boolean,
  ao?: Float32Array,
  edges = EDGE_STRENGTH,
  more: {
    /** Pattern samples per texel along each side, averaged. */
    samples?: number;
    weather?: Weather;
    /** Light some of the glass panes as lit windows. */
    windows?: boolean;
  } = {},
): ShapeBake {
  const nor = g.getAttribute("normal");
  const kinds = g.getAttribute("kind");
  const wallAt = walls(g);
  const texels = u.w * u.h;
  const shape: ShapeBake = {
    u,
    tri: new Int32Array(texels).fill(-1),
    weight: new Float32Array(texels * 3),
    shade: new Float32Array(texels),
    worn: new Float32Array(texels),
    lit: new Float32Array(texels),
    edge: new Float32Array(texels),
    window: new Float32Array(texels),
    grime: new Float32Array(texels),
    bleach: new Float32Array(texels),
    inside: new Uint8Array(texels),
    plain: new Uint8Array(texels),
    pbr: pbr ? new Uint8Array(texels * 4) : undefined,
  };
  const samples = more.samples ?? 1;
  const weather = more.weather;
  const uv = u.uv;
  const q = new THREE.Vector3();
  const corners = [0, 1, 2].map(() => new THREE.Vector3());
  /** The point on triangle i0's plane at atlas position (x, y). */
  const pointAt = (i0: number, x: number, y: number) => {
    const ax = uv[i0 * 2],
      ay = uv[i0 * 2 + 1];
    const bx = uv[i0 * 2 + 2],
      by = uv[i0 * 2 + 3];
    const cx = uv[i0 * 2 + 4],
      cy = uv[i0 * 2 + 5];
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    const w1 = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area;
    const w2 = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
    for (let k = 0; k < 3; k++) corners[k].fromBufferAttribute(pos, i0 + k);
    return q
      .copy(corners[0])
      .multiplyScalar(1 - w1 - w2)
      .addScaledVector(corners[1], w1)
      .addScaledVector(corners[2], w2);
  };
  const step = 1 / u.density;
  const n = new THREE.Vector3();
  const pos = g.getAttribute("position");
  const convex = convexEdges(g);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const width = EDGE_WIDTH / u.density;
  rasterise(g, u, (i0, o, p, w, inside) => {
    const t = o / 4;
    n.fromBufferAttribute(nor, i0).normalize();
    const kind = kinds.getX(i0);
    const wall = wallAt(i0, p, n);
    let s = 0;
    if (samples === 1) s = pattern(kind, wall, p, n, step, outpost);
    else {
      // Average the pattern over a grid in the texel, each sample reading it at its own finer step.
      const x = t % u.w,
        y = Math.floor(t / u.w);
      for (let j = 0; j < samples; j++)
        for (let i = 0; i < samples; i++) {
          const at = pointAt(
            i0,
            x + (i + 0.5) / samples,
            y + (j + 0.5) / samples,
          );
          s += pattern(kind, wallAt(i0, at, n), at, n, step / samples, outpost);
        }
      s /= samples * samples;
    }
    // Sloped town glass is clad in metal, unless it keeps its panes as an
    // atrium's slope does.
    const facade = outpost ? undefined : facadeAt(kind, wall, p, n, step);
    const cladding = clad(kind, n, outpost) && !facade;
    const shaded = kind >= 0 && (Math.round(kind) !== 3 || cladding);
    const open = ao && shaded ? ao[t] : 1;
    let exposure = 0;
    if (weather && shaded) {
      const { sky, over, ground, levels } = weather;
      // A roof sees the whole sky above, a wall half of it, an underside none.
      exposure = clamp01(sky[t] / Math.max(0.05, 0.5 + 0.5 * n.y));
      const wall = Math.abs(n.y) < 0.3;
      const corner = smoothstep(0.75, 0.35, open);
      const foot = wall ? 1 - smoothstep(0, WALL_FOOT, p.y - ground) : 0;
      let streak = 0;
      if (wall && over[t] > 0) {
        const along = Math.abs(n.x) > Math.abs(n.z) ? p.z : p.x;
        const lines = smoothstep(0.45, 0.75, noise3(along * 60, p.y * 2, kind));
        streak = Math.exp(-over[t] / STREAK_LENGTH) * lines;
      }
      shape.grime[t] = clamp01(
        levels.grime * Math.max(corner * 0.8, (1 - exposure) * 0.6, foot) +
          levels.streak * streak,
      );
      shape.bleach[t] =
        levels.bleach * smoothstep(0.55, 1, exposure) * (n.y > 0.5 ? 1 : 0.5);
    }
    const worn = scuff(
      kind,
      p,
      step,
      outpost,
      weather && { exposure, level: weather.levels.scuff },
    );
    // A catch-light along outside corners, fading over EDGE_WIDTH texels.
    let edge = 0;
    if (shaded)
      for (let k = 0; k < 3; k++) {
        if (!convex[i0 + k]) continue;
        a.fromBufferAttribute(pos, i0 + k);
        b.fromBufferAttribute(pos, i0 + ((k + 1) % 3));
        edge = Math.max(edge, 1 - smoothstep(0, width, distToSegment(p, a, b)));
      }
    // A box standing on a roof has an outside corner at its foot, but the roof hides it: AO tells the two apart.
    if (ao) edge *= smoothstep(0.6, 0.85, open);
    shape.tri[t] = i0;
    shape.weight[t * 3] = w[0];
    shape.weight[t * 3 + 1] = w[1];
    shape.weight[t * 3 + 2] = w[2];
    shape.shade[t] = s;
    shape.worn[t] = worn;
    shape.lit[t] = mix(1, open, AO_STRENGTH);
    shape.edge[t] = edges * edge;
    shape.inside[t] = inside ? 1 : 0;
    shape.plain[t] = shaded ? 0 : 1;
    const lit = more.windows ? windowLit(kind, wall, p, n, step, outpost) : 0;
    shape.window[t] = lit;
    if (shape.pbr) {
      // Occluded corners are rougher and less metallic, so they do not catch reflections the AO has darkened.
      const glazed = (facade?.window ?? 0) > 0.5;
      const m = material(kind, worn, shape.window[t], cladding, glazed);
      if (shaded && ao) {
        const hidden = (1 - open) * AO_STRENGTH;
        m[1] = Math.round(m[1] * (1 - hidden));
        m[2] = Math.round(mix(m[2], 255, hidden));
      }
      shape.pbr.set(m, o);
    }
  });
  if (shape.pbr) {
    // The padding grows by coverage alone, so it is chosen as `paint` will choose it.
    const cover = new Uint8Array(texels * 4);
    for (let t = 0; t < texels; t++)
      if (shape.tri[t] >= 0) cover[t * 4 + 3] = shape.inside[t] ? 255 : 254;
    padCharts(u, cover, shape.pbr);
  }
  return shape;
}

/** The light lit windows give off, RGB per texel, for the GPU bake to spill onto nearby surfaces. */
export function windowEmission(shape: ShapeBake): Float32Array | undefined {
  if (!shape.window.some((x) => x > 0)) return undefined;
  const out = new Float32Array(shape.window.length * 3);
  for (let t = 0; t < shape.window.length; t++)
    for (let c = 0; c < 3; c++)
      out[t * 3 + c] = shape.window[t] * WINDOW_GLOW[c] * WINDOW_POWER;
  return out;
}

/**
 * A colourway's texture from its shape's bake and the colours in `g`, which
 * has that shape. Given `light` from the GPU bake, its sky light with bounce
 * stands in for the AO, and its lamp light is added.
 */
export function paint(
  shape: ShapeBake,
  g: THREE.BufferGeometry,
  light?: { sky: Float32Array; lamp: Float32Array },
): Uint8Array {
  const { u } = shape;
  const col = g.getAttribute("color");
  const img = new Uint8Array(u.w * u.h * 4);
  const primer = [0.16, 0.11, 0.08];
  for (let t = 0; t < u.w * u.h; t++) {
    const i0 = shape.tri[t];
    if (i0 < 0) continue;
    const o = t * 4;
    for (let c = 0; c < 3; c++) {
      const base =
        col.getComponent(i0, c) * shape.weight[t * 3] +
        col.getComponent(i0 + 1, c) * shape.weight[t * 3 + 1] +
        col.getComponent(i0 + 2, c) * shape.weight[t * 3 + 2];
      const albedo = mix(base * shape.shade[t], primer[c], shape.worn[t]);
      let tone = albedo * mix(1, GRIME[c], shape.grime[t]);
      tone = mix(tone, Math.min(1, tone * 0.85 + 0.12), shape.bleach[t]);
      if (!light || shape.plain[t]) tone *= shape.lit[t];
      else
        tone =
          tone * mix(1, light.sky[t * 3 + c], AO_STRENGTH) +
          albedo * light.lamp[t * 3 + c];
      img[o + c] = toSrgb(
        mix(
          mix(tone, Math.min(1, tone * 1.6 + 0.08), shape.edge[t]),
          WINDOW_GLOW[c],
          shape.window[t],
        ),
      );
    }
    img[o + 3] = shape.inside[t] ? 255 : 254;
  }
  padCharts(u, img);
  return img;
}

/**
 * Bake a model's colours and patterns into its atlas. Given `pbr`, the same
 * size as the result, it is filled with the matching second texture. Given
 * `ao` from `bakeAo` on the same unwrap, colours are darkened by it at
 * `AO_STRENGTH`, except on lamps and glass.
 */
export function bake(
  g: THREE.BufferGeometry,
  u: Unwrap,
  outpost: boolean,
  pbr?: Uint8Array,
  ao?: Float32Array,
  edges = EDGE_STRENGTH,
  windows = false,
): Uint8Array {
  const shape = bakeShape(g, u, outpost, !!pbr, ao, edges, { windows });
  if (pbr && shape.pbr) pbr.set(shape.pbr);
  return paint(shape, g);
}

/** How far an outside corner's normal leans over its edge, 0 to 1, where 1 is halfway to the next face. */
export const BEVEL_STRENGTH = 0.7;

/**
 * Bake a model's normal map on the same unwrap as `bake`: the relief of its
 * joints and grooves, and outside corners rounded over `EDGE_WIDTH` texels.
 * Tangent space as BAR and Splinter Faction read it: red along the texture's
 * u, green along the normal crossed with that, and blue out of the face.
 * Given `ao`, a corner the model hides is not rounded, as `bake` lights it.
 */
export function bakeNormals(
  g: THREE.BufferGeometry,
  u: Unwrap,
  ao?: Float32Array,
  outpost = false,
): Uint8Array {
  const pos = g.getAttribute("position");
  const nor = g.getAttribute("normal");
  const kinds = g.getAttribute("kind");
  const wallAt = walls(g);
  const img = new Uint8Array(u.w * u.h * 4);
  // A flat face everywhere no chart reaches, the floors' patch among them.
  for (let o = 0; o < img.length; o += 4) img.set([128, 128, 255, 0], o);
  const step = 1 / u.density;
  const convex = convexEdges(g);
  const n = new THREE.Vector3();
  const t = new THREE.Vector3();
  const b = new THREE.Vector3();
  const q = new THREE.Vector3();
  const lean = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const a = new THREE.Vector3();
  const c = new THREE.Vector3();
  const width = EDGE_WIDTH / u.density;
  let tri = -1;
  rasterise(g, u, (i0, o, p) => {
    if (i0 !== tri) {
      // The triangle's tangent: the way its texture's u runs, as the engine finds it.
      tri = i0;
      n.fromBufferAttribute(nor, i0).normalize();
      e1.fromBufferAttribute(pos, i0 + 1).sub(a.fromBufferAttribute(pos, i0));
      e2.fromBufferAttribute(pos, i0 + 2).sub(a);
      const du1 = u.uv[i0 * 2 + 2] - u.uv[i0 * 2],
        dv1 = u.uv[i0 * 2 + 3] - u.uv[i0 * 2 + 1];
      const du2 = u.uv[i0 * 2 + 4] - u.uv[i0 * 2],
        dv2 = u.uv[i0 * 2 + 5] - u.uv[i0 * 2 + 1];
      const d = du1 * dv2 - du2 * dv1;
      t.copy(e1)
        .multiplyScalar(dv2)
        .addScaledVector(e2, -dv1)
        .multiplyScalar(Math.sign(d) || 1);
      t.addScaledVector(n, -n.dot(t)).normalize();
      b.crossVectors(n, t);
    }
    const kind = kinds.getX(i0);
    // The slope of the relief along the tangent and the bitangent.
    const h = (dt: number, db: number) => {
      const at = q.copy(p).addScaledVector(t, dt).addScaledVector(b, db);
      return relief(kind, wallAt(i0, at, n), at, n, step, outpost);
    };
    const st = (h(step / 2, 0) - h(-step / 2, 0)) / step;
    const sb = (h(0, step / 2) - h(0, -step / 2)) / step;
    let x = -st,
      y = -sb,
      z = 1;
    // Lean towards each outside corner close by, as a rounded edge does.
    const open = ao ? smoothstep(0.6, 0.85, ao[o / 4]) : 1;
    if (
      kind >= 0 &&
      (Math.round(kind) !== 3 || clad(kind, n, outpost)) &&
      open > 0
    )
      for (let k = 0; k < 3; k++) {
        if (!convex[i0 + k]) continue;
        a.fromBufferAttribute(pos, i0 + k);
        c.fromBufferAttribute(pos, i0 + ((k + 1) % 3)).sub(a);
        // The way out over the edge, square to it in the face. It is taken
        // from the edge, not the texel: a texel on the chart's border sits on
        // the edge itself, where the way to it is lost in rounding.
        lean.crossVectors(c, n).normalize();
        // The triangle's third corner is on the inside of the edge.
        if (lean.dot(q.fromBufferAttribute(pos, i0 + ((k + 2) % 3)).sub(a)) > 0)
          lean.negate();
        const dist = Math.abs(lean.dot(q.copy(p).sub(a)));
        if (dist >= width) continue;
        const s = BEVEL_STRENGTH * open * (1 - smoothstep(0, width, dist));
        x += lean.dot(t) * s;
        y += lean.dot(b) * s;
      }
    const len = Math.hypot(x, y, z);
    x /= len;
    y /= len;
    z /= len;
    img[o] = Math.round((x * 0.5 + 0.5) * 255);
    img[o + 1] = Math.round((y * 0.5 + 0.5) * 255);
    img[o + 2] = Math.round((z * 0.5 + 0.5) * 255);
    img[o + 3] = 255;
  });
  // Grow each chart into its padding, as bake does.
  for (let pass = 0; pass < PAD; pass++) {
    const prev = img.slice();
    for (let y = 0; y < u.h; y++)
      for (let x = 0; x < u.w; x++) {
        const o = (y * u.w + x) * 4;
        if (prev[o + 3] > 0) continue;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nx = x + dx,
            ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= u.w || ny >= u.h) continue;
          const r = (ny * u.w + nx) * 4;
          if (prev[r + 3] === 0) continue;
          img.set(prev.subarray(r, r + 3), o);
          img[o + 3] = 254;
          break;
        }
      }
  }
  // Alpha is a height to BAR's raptor option only: opaque everywhere.
  for (let o = 3; o < img.length; o += 4) img[o] = 255;
  return img;
}

// --- ambient occlusion -----------------------------------------------------

/** How far the AO darkens toward fully shaded, 0 to 1. */
export const AO_STRENGTH = Number(process.env.AO_STRENGTH ?? 0.8);
/** Rays per texel. */
export const AO_RAYS = Number(process.env.AO_RAYS ?? 256);
/** How far a ray looks for something in the way, in world units. */
export const AO_REACH = Number(process.env.AO_REACH ?? 0.3);

/** A bounding volume hierarchy over a model's triangles, for shadow rays. */
interface Bvh {
  /** Triangle corners, nine floats each, in leaf order. */
  tri: Float32Array;
  /** Per node: min xyz, max xyz. */
  box: Float32Array;
  /** Per node: first child, or for a leaf the first triangle. */
  start: Uint32Array;
  /** Per node: 0 for an inner node with children start and start + 1, else the leaf's triangle count. */
  count: Uint32Array;
}

function buildBvh(g: THREE.BufferGeometry): Bvh {
  const pos = g.getAttribute("position");
  const n = pos.count / 3;
  const src = new Float32Array(n * 9);
  const centre = new Float32Array(n * 3);
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++) {
      src[t * 9 + k * 3] = pos.getX(t * 3 + k);
      src[t * 9 + k * 3 + 1] = pos.getY(t * 3 + k);
      src[t * 9 + k * 3 + 2] = pos.getZ(t * 3 + k);
      for (let a = 0; a < 3; a++)
        centre[t * 3 + a] += src[t * 9 + k * 3 + a] / 3;
    }
  const order = Uint32Array.from({ length: n }, (_, i) => i);
  const nodes = Math.max(1, 2 * n);
  const box = new Float32Array(nodes * 6);
  const start = new Uint32Array(nodes);
  const count = new Uint32Array(nodes);
  let used = 1;
  // Split each node at the median along its longest side until four or fewer triangles are left.
  const stack: [number, number, number][] = [[0, 0, n]];
  while (stack.length > 0) {
    const [node, lo, hi] = stack.pop() as [number, number, number];
    const b = node * 6;
    box.fill(Infinity, b, b + 3);
    box.fill(-Infinity, b + 3, b + 6);
    for (let i = lo; i < hi; i++)
      for (let v = 0; v < 9; v++) {
        const x = src[order[i] * 9 + v];
        const a = v % 3;
        if (x < box[b + a]) box[b + a] = x;
        if (x > box[b + 3 + a]) box[b + 3 + a] = x;
      }
    if (hi - lo <= 4) {
      start[node] = lo;
      count[node] = hi - lo;
      continue;
    }
    const ext = [0, 1, 2].map((a) => box[b + 3 + a] - box[b + a]);
    const axis =
      ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2;
    const part = Array.from(order.subarray(lo, hi)).sort(
      (p, q) => centre[p * 3 + axis] - centre[q * 3 + axis],
    );
    order.set(part, lo);
    const mid = (lo + hi) >> 1;
    start[node] = used;
    count[node] = 0;
    stack.push([used, lo, mid], [used + 1, mid, hi]);
    used += 2;
  }
  const tri = new Float32Array(n * 9);
  for (let i = 0; i < n; i++)
    tri.set(src.subarray(order[i] * 9, order[i] * 9 + 9), i * 9);
  return { tri, box, start, count };
}

/** Whether a ray from o along unit d meets a triangle before `reach`. */
function blocked(
  bvh: Bvh,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  reach: number,
  stack: Uint32Array,
): boolean {
  const ix = 1 / dx,
    iy = 1 / dy,
    iz = 1 / dz;
  const { tri, box, start, count } = bvh;
  let top = 0;
  stack[top++] = 0;
  while (top > 0) {
    const node = stack[--top];
    const b = node * 6;
    let t0 = (box[b] - ox) * ix,
      t1 = (box[b + 3] - ox) * ix;
    let near = Math.min(t0, t1),
      far = Math.max(t0, t1);
    t0 = (box[b + 1] - oy) * iy;
    t1 = (box[b + 4] - oy) * iy;
    near = Math.max(near, Math.min(t0, t1));
    far = Math.min(far, Math.max(t0, t1));
    t0 = (box[b + 2] - oz) * iz;
    t1 = (box[b + 5] - oz) * iz;
    near = Math.max(near, Math.min(t0, t1));
    far = Math.min(far, Math.max(t0, t1));
    if (far < Math.max(near, 0) || near > reach) continue;
    if (count[node] === 0) {
      stack[top++] = start[node];
      stack[top++] = start[node] + 1;
      continue;
    }
    for (let i = start[node], end = i + count[node]; i < end; i++) {
      // Möller-Trumbore, from either side.
      const q = i * 9;
      const ax = tri[q],
        ay = tri[q + 1],
        az = tri[q + 2];
      const e1x = tri[q + 3] - ax,
        e1y = tri[q + 4] - ay,
        e1z = tri[q + 5] - az;
      const e2x = tri[q + 6] - ax,
        e2y = tri[q + 7] - ay,
        e2z = tri[q + 8] - az;
      const px = dy * e2z - dz * e2y,
        py = dz * e2x - dx * e2z,
        pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det;
      const sx = ox - ax,
        sy = oy - ay,
        sz = oz - az;
      const bu = (sx * px + sy * py + sz * pz) * inv;
      if (bu < 0 || bu > 1) continue;
      const qx = sy * e1z - sz * e1y,
        qy = sz * e1x - sx * e1z,
        qz = sx * e1y - sy * e1x;
      const bv = (dx * qx + dy * qy + dz * qz) * inv;
      if (bv < 0 || bu + bv > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (t > 0 && t < reach) return true;
    }
  }
  return false;
}

/**
 * How much open sky each texel sees, 1 open to 0 enclosed: the share of
 * cosine-weighted rays that travel `AO_REACH` without meeting the model or
 * the ground at height `ground`. It depends only on the shape, so one map
 * serves every colourway of a model on the same unwrap.
 */
export function bakeAo(
  g: THREE.BufferGeometry,
  u: Unwrap,
  ground: number,
): Float32Array {
  const bvh = buildBvh(g);
  const nor = g.getAttribute("normal");
  const ao = new Float32Array(u.w * u.h).fill(1);
  const stack = new Uint32Array(256);
  const n = new THREE.Vector3();
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  const lift = 0.5 / u.density;
  // A square grid of strata, turned and shifted per texel so neighbours do not share a pattern.
  const side = Math.ceil(Math.sqrt(AO_RAYS));
  const pos = g.getAttribute("position");
  const centre = new THREE.Vector3();
  const corner = new THREE.Vector3();
  const cover = rasterise(g, u, (i0, o, p) => {
    // Sample half a texel in from the triangle's edges: a point on an edge
    // where a wall meets a ledge can round into the ledge and see no sky.
    centre.set(0, 0, 0);
    for (let k = 0; k < 3; k++)
      centre.add(corner.fromBufferAttribute(pos, i0 + k));
    centre.divideScalar(3).sub(p);
    const gap = centre.length();
    if (gap > 0) p.addScaledVector(centre, Math.min(lift, gap / 2) / gap);
    n.fromBufferAttribute(nor, i0).normalize();
    t1.set(Math.abs(n.x) > 0.9 ? 0 : 1, Math.abs(n.x) > 0.9 ? 1 : 0, 0)
      .cross(n)
      .normalize();
    t2.crossVectors(n, t1);
    const ox = p.x + n.x * lift,
      oy = p.y + n.y * lift,
      oz = p.z + n.z * lift;
    const jx = hash3(p.x * 913.1, p.y * 571.7, p.z * 337.3);
    const jy = hash3(p.z * 419.9, p.x * 283.3, p.y * 761.1);
    let open = 0;
    for (let s = 0; s < side * side; s++) {
      const r = Math.sqrt(fract(((s % side) + jx) / side));
      const phi = 2 * Math.PI * fract((Math.floor(s / side) + jy) / side);
      const a = r * Math.cos(phi),
        b = r * Math.sin(phi),
        c = Math.sqrt(Math.max(0, 1 - r * r));
      const dx = t1.x * a + t2.x * b + n.x * c;
      const dy = t1.y * a + t2.y * b + n.y * c;
      const dz = t1.z * a + t2.z * b + n.z * c;
      if (dy < 0 && (ground - oy) / dy < AO_REACH) continue;
      if (!blocked(bvh, ox, oy, oz, dx, dy, dz, AO_REACH, stack)) open++;
    }
    ao[o / 4] = open / (side * side);
  });
  // Grow each chart into its padding, as bake does.
  for (let pass = 0; pass < PAD; pass++) {
    const prev = cover.slice();
    for (let y = 0; y < u.h; y++)
      for (let x = 0; x < u.w; x++) {
        if (prev[y * u.w + x] > 0) continue;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nx = x + dx,
            ny = y + dy;
          if (
            nx < 0 ||
            ny < 0 ||
            nx >= u.w ||
            ny >= u.h ||
            prev[ny * u.w + nx] === 0
          )
            continue;
          ao[y * u.w + x] = ao[ny * u.w + nx];
          cover[y * u.w + x] = 253;
          break;
        }
      }
  }
  return ao;
}

/** An AO map as an opaque grey RGBA image, for `png`. */
export function aoImage(ao: Float32Array): Uint8Array {
  const img = new Uint8Array(ao.length * 4);
  for (let i = 0; i < ao.length; i++) {
    const v = Math.round(clamp01(ao[i]) * 255);
    img[i * 4] = v;
    img[i * 4 + 1] = v;
    img[i * 4 + 2] = v;
    img[i * 4 + 3] = 255;
  }
  return img;
}

// --- s3o -----------------------------------------------------------------

/**
 * A Recoil .s3o: one piece, triangles, Y up, in elmos at `scale` per world
 * unit, with UVs read top down as a PNG is. The textures are file names in
 * the archive's unittextures/ folder.
 */
export function s3o(
  g: THREE.BufferGeometry,
  u: Unwrap,
  texture: string,
  texture2: string,
  scale: number,
): { bytes: Buffer; box: THREE.Box3 } {
  const pos = g.getAttribute("position");
  const nor = g.getAttribute("normal");
  const count = pos.count;
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let i = 0; i < count; i++)
    box.expandByPoint(p.fromBufferAttribute(pos, i).multiplyScalar(scale));
  const mid = box.getCenter(new THREE.Vector3());
  let radius = 0;
  for (let i = 0; i < count; i++)
    radius = Math.max(
      radius,
      p.fromBufferAttribute(pos, i).multiplyScalar(scale).distanceTo(mid),
    );
  const name = Buffer.from("base\0");
  const tex1 = Buffer.from(`${texture}\0`);
  const tex2 = Buffer.from(`${texture2}\0`);
  const HEADER = 52;
  const PIECE = 52;
  const nameAt = HEADER + PIECE;
  const vertAt =
    nameAt + name.length + ((4 - ((nameAt + name.length) % 4)) % 4);
  const indexAt = vertAt + count * 32;
  const tex1At = indexAt + count * 4;
  const tex2At = tex1At + tex1.length;
  const buf = Buffer.alloc(tex2At + tex2.length);
  buf.write("Spring unit\0", 0, "latin1");
  buf.writeInt32LE(0, 12);
  buf.writeFloatLE(radius, 16);
  buf.writeFloatLE(box.max.y, 20);
  buf.writeFloatLE(mid.x, 24);
  buf.writeFloatLE(mid.y, 28);
  buf.writeFloatLE(mid.z, 32);
  buf.writeUInt32LE(HEADER, 36);
  buf.writeUInt32LE(0, 40);
  buf.writeUInt32LE(tex1At, 44);
  buf.writeUInt32LE(tex2At, 48);
  buf.writeUInt32LE(nameAt, HEADER);
  buf.writeUInt32LE(0, HEADER + 4);
  buf.writeUInt32LE(0, HEADER + 8);
  buf.writeUInt32LE(count, HEADER + 12);
  buf.writeUInt32LE(vertAt, HEADER + 16);
  buf.writeUInt32LE(0, HEADER + 20);
  buf.writeUInt32LE(0, HEADER + 24);
  buf.writeUInt32LE(count, HEADER + 28);
  buf.writeUInt32LE(indexAt, HEADER + 32);
  buf.writeUInt32LE(0, HEADER + 36);
  name.copy(buf, nameAt);
  for (let i = 0; i < count; i++) {
    const o = vertAt + i * 32;
    buf.writeFloatLE(pos.getX(i) * scale, o);
    buf.writeFloatLE(pos.getY(i) * scale, o + 4);
    buf.writeFloatLE(pos.getZ(i) * scale, o + 8);
    buf.writeFloatLE(nor.getX(i), o + 12);
    buf.writeFloatLE(nor.getY(i), o + 16);
    buf.writeFloatLE(nor.getZ(i), o + 20);
    buf.writeFloatLE(u.uv[i * 2] / u.w, o + 24);
    buf.writeFloatLE(u.uv[i * 2 + 1] / u.h, o + 28);
    buf.writeUInt32LE(i, indexAt + i * 4);
  }
  tex1.copy(buf, tex1At);
  tex2.copy(buf, tex2At);
  return { bytes: buf, box };
}

// --- png -----------------------------------------------------------------

/**
 * zlib's level for every PNG. On a 512 by 512 texture level 9 took 9.1 ms and
 * level 6 took 2.9 ms for a file 1.5% bigger, issue #5610's measurement.
 */
const PNG_LEVEL = 6;
/** An 8-bit PNG: RGB, or with `alpha` RGBA, taking that alpha from the buffer. */
export function png(
  rgba: Uint8Array,
  w: number,
  h: number,
  alpha = false,
): Buffer {
  const ch = alpha ? 4 : 3;
  const raw = Buffer.alloc((w * ch + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < ch; c++)
        raw[y * (w * ch + 1) + 1 + x * ch + c] = rgba[(y * w + x) * 4 + c];
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: PNG_LEVEL })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A 16-bit greyscale PNG, samples big-endian as the format wants. */
export function png16(gray: Uint16Array, w: number, h: number): Buffer {
  const raw = Buffer.alloc((w * 2 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      raw.writeUInt16BE(gray[y * w + x], y * (w * 2 + 1) + 1 + x * 2);
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 16;
  ihdr[9] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: PNG_LEVEL })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// --- run -----------------------------------------------------------------
