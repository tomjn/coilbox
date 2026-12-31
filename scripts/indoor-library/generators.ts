/**
 * The shapes the indoor parts are made of: strip, prism, lathe and plane, from the mockup's
 * `scripts/indoor-kit/parts.js`, and the raw metal lump. Every solid is closed all round.
 *
 * A mesh here is a list of flat faces in the generator's own space, in elmos. Angles come from
 * `portableAngles`, so that every computer makes the same part.
 */

import * as THREE from "three";
import {
  portableCos,
  portableHypot,
  portableSin,
} from "../../src/lego/portableAngles";

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
/** Left, top, width and height of a panel on the sheet, in elmos. */
export type Place = readonly [number, number, number, number];

export interface Sheet {
  elmos: number;
  panels: Readonly<Record<string, Place>>;
}

export interface Corner {
  at: Vec3;
  normal: Vec3;
  uv: Vec2;
}

/** The corners of each triangle, counter-clockwise from outside. */
export type Solid = [Corner, Corner, Corner][];

/** A plain panel has soft edges, so only its middle is used. */
const PLAIN_EDGE = 2;

const rad = (degrees: number) => (degrees * Math.PI) / 180;

function placeOf(sheet: Sheet, name: string): Place {
  const place = sheet.panels[name];
  if (!place) throw new Error(`the sheet has no panel "${name}"`);
  return place;
}

/** The place on the sheet `s` across and `t` down a panel, v up from the bottom. */
function uvAt(sheet: Sheet, [x, y]: Place, s: number, t: number): Vec2 {
  return [(x + s) / sheet.elmos, 1 - (y + t) / sheet.elmos];
}

/**
 * Lays a flat outline on the middle of a plain panel at 1 elmo to 1, or smaller if it does not
 * fit. The panel has no drawing on it, so the size cannot be seen.
 */
function plain(sheet: Sheet, name: string, points: readonly Vec2[]): Vec2[] {
  const place = placeOf(sheet, name);
  const [, , w, h] = place;
  const low = [0, 1].map((k) => Math.min(...points.map((p) => p[k])));
  const size = [0, 1].map((k) => Math.max(...points.map((p) => p[k])) - low[k]);
  const scale = Math.min(
    1,
    (w - 2 * PLAIN_EDGE) / size[0],
    (h - 2 * PLAIN_EDGE) / size[1],
  );
  return points.map(([s, t]) =>
    uvAt(
      sheet,
      place,
      w / 2 + (s - low[0] - size[0] / 2) * scale,
      h / 2 + (t - low[1] - size[1] / 2) * scale,
    ),
  );
}

function newell(points: readonly Vec3[]): Vec3 {
  const n: Vec3 = [0, 0, 0];
  points.forEach((p, k) => {
    const q = points[(k + 1) % points.length];
    n[0] += (p[1] - q[1]) * (p[2] + q[2]);
    n[1] += (p[2] - q[2]) * (p[0] + q[0]);
    n[2] += (p[0] - q[0]) * (p[1] + q[1]);
  });
  const length = portableHypot(...n);
  return length < 1e-9
    ? [0, 0, 0]
    : [n[0] / length, n[1] / length, n[2] / length];
}

/** Adds a face of three or four corners that looks towards `out`. */
function face(
  solid: Solid,
  points: Vec3[],
  uvs: Vec2[],
  out: Vec3,
  normals?: Vec3[],
): void {
  const flat = newell(points);
  const turned = flat[0] * out[0] + flat[1] * out[1] + flat[2] * out[2] < 0;
  const normal: Vec3 = turned ? [-flat[0], -flat[1], -flat[2]] : flat;
  const corners = points.map(
    (at, k): Corner => ({ at, normal: normals?.[k] ?? normal, uv: uvs[k] }),
  );
  for (let k = 1; k + 1 < corners.length; k++) {
    const [a, b, c] = [corners[0], corners[k], corners[k + 1]];
    solid.push(turned ? [a, c, b] : [a, b, c]);
  }
}

/** Adds a flat outline of any shape. `uvs` has one place for each of its points. */
function outlineFace(
  solid: Solid,
  outline: readonly Vec2[],
  place: (point: Vec2) => Vec3,
  uvs: Vec2[],
  out: Vec3,
): void {
  const triangles = THREE.ShapeUtils.triangulateShape(
    outline.map(([x, y]) => new THREE.Vector2(x, y)),
    [],
  );
  for (const triangle of triangles)
    face(
      solid,
      triangle.map((k) => place(outline[k])),
      triangle.map((k) => uvs[k]),
      out,
    );
}

// ---------- strip ----------

/** Offset to the walkable side, height, and place down the panel. The last is left out where
 *  the side that starts here is hidden and gets the plain panel. */
export type ProfilePoint = readonly [number, number, number?];

export interface StripArgs {
  kind: "strip";
  /** The section, all the way round. */
  profile: readonly ProfilePoint[];
  /** How many of the profile's sides show the panel, from the first. */
  drawn: number;
  length: number;
  panel: string;
  /** For the ends and the hidden sides. */
  plain: string;
  /** Where on the panel the square end starts. */
  start?: number;
  /** How far the far end moves for each elmo of offset. */
  shear?: number;
  /** The part of the far end in front of the wall line stays square. */
  blunt?: true;
}

interface SectionSide {
  from: ProfilePoint;
  to: ProfilePoint;
  drawn: boolean;
}

/** The sides of a strip's section. The two ends of a short, deep strip that is cut for an outward
 *  corner meet before its back, so the section stops where they do. */
function sectionOf({ profile, drawn, length, shear = 0 }: StripArgs) {
  const sides: SectionSide[] = profile.map((from, k) => ({
    from,
    to: profile[(k + 1) % profile.length],
    drawn: k < drawn,
  }));
  const limit = shear > 0 ? -length / shear : Number.NEGATIVE_INFINITY;
  if (sides.every(({ from }) => from[0] >= limit)) return sides;
  const kept: SectionSide[] = [];
  for (const side of sides) {
    const { from, to } = side;
    const [a, b] = [from[0] >= limit, to[0] >= limit];
    if (!a && !b) continue;
    if (a && b) {
      kept.push(side);
      continue;
    }
    const share = (limit - from[0]) / (to[0] - from[0]);
    const [t0 = 0, t1 = 0] = [from[2], to[2]];
    const cut: ProfilePoint = [
      limit,
      from[1] + (to[1] - from[1]) * share,
      t0 + (t1 - t0) * share,
    ];
    kept.push(a ? { ...side, to: cut } : { ...side, from: cut });
  }
  return kept.flatMap((side, k) => {
    const next = kept[(k + 1) % kept.length];
    return side.to[1] === next.from[1] && side.to[0] === next.from[0]
      ? [side]
      : [side, { from: side.to, to: next.from, drawn: false }];
  });
}

/** The sides with a corner where they cross the wall line, at which a blunt end has its fold. */
const splitAtLine = (sides: SectionSide[]) =>
  sides.flatMap((side) => {
    const { from, to } = side;
    if (from[0] * to[0] >= 0) return [side];
    const share = from[0] / (from[0] - to[0]);
    const [t0 = 0, t1 = 0] = [from[2], to[2]];
    const middle: ProfilePoint = [
      0,
      from[1] + (to[1] - from[1]) * share,
      t0 + (t1 - t0) * share,
    ];
    return [
      { ...side, to: middle },
      { ...side, from: middle },
    ];
  });

/** A section drawn out along +x. */
export function strip(sheet: Sheet, a: StripArgs): Solid {
  const solid: Solid = [];
  const place = placeOf(sheet, a.panel);
  const { length, start = 0, shear = 0, blunt = false } = a;
  const sides = blunt ? splitAtLine(sectionOf(a)) : sectionOf(a);
  const endOf = (offset: number) =>
    length + shear * (blunt ? Math.min(0, offset) : offset);
  const atX = (x: number, offset: number) =>
    x >= length - 1e-6 ? endOf(offset) : x;
  // Every side is cut where the panel starts again, the hidden ones too, so that edges meet.
  const cuts = [0];
  for (let x = place[2] - (start % place[2]); x < length - 1e-6; x += place[2])
    cuts.push(x);
  cuts.push(length);
  for (let c = 0; c + 1 < cuts.length; c++) {
    const [x0, x1] = [cuts[c], cuts[c + 1]];
    const s0 = (x0 + start) % place[2];
    const s1 = s0 + x1 - x0;
    for (const { from, to, drawn } of sides) {
      const [o0, y0, t0 = 0] = from;
      const [o1, y1, t1 = 0] = to;
      const points: Vec3[] = [
        [atX(x0, o0), y0, o0],
        [atX(x1, o0), y0, o0],
        [atX(x1, o1), y1, o1],
        [atX(x0, o1), y1, o1],
      ];
      const side = portableHypot(o1 - o0, y1 - y0);
      const uvs = drawn
        ? [
            uvAt(sheet, place, s0, t0),
            uvAt(sheet, place, s1, t0),
            uvAt(sheet, place, s1, t1),
            uvAt(sheet, place, s0, t1),
          ]
        : plain(sheet, a.plain, [
            [0, 0],
            [x1 - x0, 0],
            [x1 - x0, side],
            [0, side],
          ]);
      face(solid, points, uvs, [0, o0 - o1, y1 - y0]);
    }
  }
  const section = sides.map(({ from: [o, y] }): Vec2 => [o, y]);
  const uvs = plain(sheet, a.plain, section);
  outlineFace(solid, section, ([o, y]) => [0, y, o], uvs, [-1, 0, 0]);
  // A blunt end has two faces, one on each side of the line.
  const halves = blunt
    ? [(o: number) => o >= 0, (o: number) => o <= 0]
    : [() => true];
  for (const isIn of halves) {
    const kept = section.flatMap(([o], k) => (isIn(o) ? [k] : []));
    if (kept.length > 2)
      outlineFace(
        solid,
        kept.map((k) => section[k]),
        ([o, y]) => [endOf(o), y, o],
        kept.map((k) => uvs[k]),
        [1, 0, 0],
      );
  }
  return solid;
}

// ---------- prism ----------

export const boxOutline = (w: number, d: number): Vec2[] => [
  [-w / 2, -d / 2],
  [w / 2, -d / 2],
  [w / 2, d / 2],
  [-w / 2, d / 2],
];

/** A box with its four corners cut by `c`. */
export const cutBoxOutline = (w: number, d: number, c: number): Vec2[] => [
  [-w / 2 + c, -d / 2],
  [w / 2 - c, -d / 2],
  [w / 2, -d / 2 + c],
  [w / 2, d / 2 - c],
  [w / 2 - c, d / 2],
  [-w / 2 + c, d / 2],
  [-w / 2, d / 2 - c],
  [-w / 2, -d / 2 + c],
];

/** An octagon that is `across` wide from flat side to flat side. */
export const octagonOutline = (across: number): Vec2[] =>
  roundOutline(across / portableCos(rad(22.5)), 8, 22.5);

export const roundOutline = (across: number, sides: number, turn = 0): Vec2[] =>
  Array.from({ length: sides }, (_, k) => {
    const angle = rad(turn + (k / sides) * 360);
    return [
      (portableCos(angle) * across) / 2,
      (portableSin(angle) * across) / 2,
    ];
  });

/** How a prism's side or top shows its panel. */
export type PanelUse =
  /** Any part of the panel, from its top left on, along the edge of the prism. */
  | { panel: string; how: "along" }
  /** The middle of the panel, and all of its height. */
  | { panel: string; how: "middle" }
  /** All of the panel, stretched to the prism. */
  | { panel: string; how: "whole" }
  /** At 1 elmo to 1, with the panel's place `at` in the middle of the outline's own space. */
  | { panel: string; how: "world"; at: Vec2 }
  /** A panel without a drawing. */
  | { panel: string; how: "plain" };

export interface PrismArgs {
  kind: "prism";
  outline: Vec2[];
  height: number;
  chamfer: number;
  side: PanelUse;
  top: PanelUse;
  bottom: PanelUse;
  /** The two ends of a box, if they differ from its front and back. */
  ends?: PanelUse;
  /** Size of the top against the foot across and deep, and how far it moves. */
  taper?: readonly [number, number, number?, number?];
}

/** The outline moved inwards by `c`. */
function inset(points: readonly Vec2[], c: number): Vec2[] {
  const n = points.length;
  return points.map((b, k) => {
    const a = points[(k + n - 1) % n];
    const d = points[(k + 1) % n];
    const l1 = portableHypot(b[0] - a[0], b[1] - a[1]) || 1;
    const l2 = portableHypot(d[0] - b[0], d[1] - b[1]) || 1;
    const n1 = [-(b[1] - a[1]) / l1, (b[0] - a[0]) / l1];
    const n2 = [-(d[1] - b[1]) / l2, (d[0] - b[0]) / l2];
    const move = c / Math.max(0.35, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [b[0] + (n1[0] + n2[0]) * move, b[1] + (n1[1] + n2[1]) * move];
  });
}

/** An outline in x and z given a height, with a chamfer round its top edge. */
export function prism(sheet: Sheet, a: PrismArgs): Solid {
  const solid: Solid = [];
  const points = a.outline.map((p): Vec2 => [...p]);
  const n = points.length;
  const area = points.reduce((sum, p, k) => {
    const q = points[(k + 1) % n];
    return sum + p[0] * q[1] - q[0] * p[1];
  }, 0);
  if (area < 0) points.reverse();
  const [sx, sz, dx = 0, dz = 0] = a.taper ?? [1, 1];
  const mean = [0, 1].map((k) => points.reduce((s, p) => s + p[k], 0) / n);
  const top = points.map(
    ([x, z]): Vec2 => [
      mean[0] + (x - mean[0]) * sx + dx,
      mean[1] + (z - mean[1]) * sz + dz,
    ],
  );
  const inner = inset(top, a.chamfer);
  const all = [...points, ...top];
  const low = [0, 1].map((k) => Math.min(...all.map((p) => p[k])));
  const high = [0, 1].map((k) => Math.max(...all.map((p) => p[k])));

  const lay = (use: PanelUse, outline: readonly Vec2[]): Vec2[] => {
    if (use.how === "plain") return plain(sheet, use.panel, outline);
    const place = placeOf(sheet, use.panel);
    if (use.how === "world")
      return outline.map(([x, z]) =>
        uvAt(sheet, place, x + use.at[0], z + use.at[1]),
      );
    return outline.map(([x, z]) =>
      uvAt(
        sheet,
        place,
        ((x - low[0]) / (high[0] - low[0])) * place[2],
        ((z - low[1]) / (high[1] - low[1])) * place[3],
      ),
    );
  };

  const wall = a.height - a.chamfer;
  let along = 0;
  for (let k = 0; k < n; k++) {
    const next = (k + 1) % n;
    const [A, B, C, D] = [points[k], points[next], top[next], top[k]];
    const length = portableHypot(B[0] - A[0], B[1] - A[1]);
    const out: Vec3 = [(B[1] - A[1]) / length, 0, -(B[0] - A[0]) / length];
    const use = a.ends && Math.abs(out[0]) > 0.99 ? a.ends : a.side;
    let uvs: Vec2[];
    if (use.how === "plain")
      uvs = plain(sheet, use.panel, [
        [0, wall],
        [length, wall],
        [length, 0],
        [0, 0],
      ]);
    else {
      const place = placeOf(sheet, use.panel);
      const wide = Math.min(length, place[2]);
      const from =
        use.how === "middle"
          ? (place[2] - wide) / 2
          : Math.min(along % place[2], place[2] - wide);
      const down = use.how === "along" ? Math.min(wall, place[3]) : place[3];
      uvs = [
        uvAt(sheet, place, from, down),
        uvAt(sheet, place, from + wide, down),
        uvAt(sheet, place, from + wide, 0),
        uvAt(sheet, place, from, 0),
      ];
    }
    face(
      solid,
      [
        [A[0], 0, A[1]],
        [B[0], 0, B[1]],
        [C[0], wall, C[1]],
        [D[0], wall, D[1]],
      ],
      uvs,
      out,
    );
    along += length;
  }

  // The chamfer goes on with the top's panel, so the two are laid as one.
  const uvs = lay(a.top, [...top, ...inner]);
  for (let k = 0; k < n; k++) {
    const next = (k + 1) % n;
    face(
      solid,
      [
        [top[k][0], wall, top[k][1]],
        [top[next][0], wall, top[next][1]],
        [inner[next][0], a.height, inner[next][1]],
        [inner[k][0], a.height, inner[k][1]],
      ],
      [uvs[k], uvs[next], uvs[n + next], uvs[n + k]],
      [0, 1, 0],
    );
  }
  outlineFace(
    solid,
    inner,
    ([x, z]) => [x, a.height, z],
    uvs.slice(n),
    [0, 1, 0],
  );
  outlineFace(
    solid,
    points,
    ([x, z]) => [x, 0, z],
    lay(a.bottom, points),
    [0, -1, 0],
  );
  return solid;
}

// ---------- lathe ----------

export interface LatheArgs {
  kind: "lathe";
  /** Radius and height, from the foot up. A `ring` goes on from the last to the first. */
  profile: readonly Vec2[];
  sides: number;
  panel: string;
  ring?: true;
  /** `round` lays the panel's width round the axis `repeat` times. `long` lays it along the
   *  axis at 1 elmo to 1, and its height from the top of a lying pipe to its foot. */
  lay: "round" | "long";
  repeat?: number;
  /** `flat` shows the facets, `round` hides them round the axis, `smooth` also along it. */
  shade: "flat" | "round" | "smooth";
  /** For the end at the foot and the one on top. */
  foot: PanelUse;
  top: PanelUse;
}

/** A profile turned round the y axis. */
export function lathe(sheet: Sheet, a: LatheArgs): Solid {
  const solid: Solid = [];
  const place = placeOf(sheet, a.panel);
  const { profile, sides, repeat = 1 } = a;
  const n = profile.length;
  const lines = a.ring ? n : n - 1;
  const cos: number[] = [];
  const sin: number[] = [];
  for (let s = 0; s < sides; s++) {
    cos.push(portableCos(rad((s / sides) * 360)));
    sin.push(portableSin(rad((s / sides) * 360)));
  }
  const along = [0];
  const flat: Vec2[] = [];
  for (let k = 0; k < lines; k++) {
    const [r0, y0] = profile[k];
    const [r1, y1] = profile[(k + 1) % n];
    const length = portableHypot(r1 - r0, y1 - y0);
    along.push(along[k] + length);
    flat.push([(y1 - y0) / length, (r0 - r1) / length]);
  }
  const smooth = (k: number, line: number): Vec2 => {
    if (a.shade !== "smooth" || k === 0 || k === n - 1) return flat[line];
    const [p, q] = [flat[k - 1], flat[k]];
    const length = portableHypot(p[0] + q[0], p[1] + q[1]);
    return [(p[0] + q[0]) / length, (p[1] + q[1]) / length];
  };
  const per = sides / repeat;
  for (let s = 0; s < sides; s++) {
    const next = (s + 1) % sides;
    for (let k = 0; k < lines; k++) {
      const [r0, y0] = profile[k];
      const [r1, y1] = profile[(k + 1) % n];
      const at = (r: number, y: number, side: number): Vec3 => [
        r * cos[side],
        y,
        r * sin[side],
      ];
      let uvs: Vec2[];
      if (a.lay === "long") {
        // The first side is the foot of a lying pipe. Both halves go from there to its top.
        const down = (side: number) =>
          Math.abs(1 - (2 * side) / sides) * place[3];
        uvs = [
          uvAt(sheet, place, y0, down(s)),
          uvAt(sheet, place, y0, down(s + 1)),
          uvAt(sheet, place, y1, down(s + 1)),
          uvAt(sheet, place, y1, down(s)),
        ];
      } else {
        const u0 = ((s % per) / per) * place[2];
        const u1 = (((s % per) + 1) / per) * place[2];
        const v0 = (1 - along[k] / along[lines]) * place[3];
        const v1 = (1 - along[k + 1] / along[lines]) * place[3];
        uvs = [
          uvAt(sheet, place, u0, v0),
          uvAt(sheet, place, u1, v0),
          uvAt(sheet, place, u1, v1),
          uvAt(sheet, place, u0, v1),
        ];
      }
      const normal = (corner: number, side: number): Vec3 => {
        const [out, up] = smooth(corner, k);
        return [out * cos[side], up, out * sin[side]];
      };
      const middle: Vec3 = [
        flat[k][0] * (cos[s] + cos[next]),
        flat[k][1] * 2,
        flat[k][0] * (sin[s] + sin[next]),
      ];
      const points = [at(r0, y0, s), at(r0, y0, next)];
      const normals = [normal(k, s), normal(k, next)];
      if (r1 > 1e-6) {
        points.push(at(r1, y1, next), at(r1, y1, s));
        normals.push(normal(k + 1, next), normal(k + 1, s));
      } else {
        points.push(at(r1, y1, s));
        normals.push(normal(k + 1, s));
      }
      const usedUvs = r1 > 1e-6 ? uvs : [uvs[0], uvs[1], uvs[3]];
      if (r0 > 1e-6)
        face(
          solid,
          points,
          usedUvs,
          middle,
          a.shade === "flat" ? undefined : normals,
        );
      else
        face(
          solid,
          [points[0], points[2], points[3]],
          [uvs[0], uvs[2], uvs[3]],
          middle,
          a.shade === "flat" ? undefined : [normals[0], normals[2], normals[3]],
        );
    }
  }
  if (a.ring) return solid;
  const end = ([r, y]: Vec2, use: PanelUse, up: number) => {
    if (r < 1e-6) return;
    const outline = cos.map((c, s): Vec2 => [r * c, r * sin[s]]);
    const place = placeOf(sheet, use.panel);
    const uvs =
      use.how === "plain"
        ? plain(sheet, use.panel, outline)
        : outline.map(([x, z]) =>
            uvAt(
              sheet,
              place,
              (0.5 + x / r / 2) * place[2],
              (0.5 + z / r / 2) * place[3],
            ),
          );
    outlineFace(solid, outline, ([x, z]) => [x, y, z], uvs, [0, up, 0]);
  };
  end(profile[0], a.foot, -1);
  end(profile[n - 1], a.top, 1);
  return solid;
}

// ---------- plane ----------

export interface PlaneArgs {
  kind: "plane";
  width: number;
  depth: number;
  panel: string;
}

/** A flat panel facing up. It has no back, so it is no solid and no part uses it. The mockup's
 *  planes are all light, which a piece names as an effect (#7509). */
export function plane(sheet: Sheet, a: PlaneArgs): Solid {
  const solid: Solid = [];
  const place = placeOf(sheet, a.panel);
  const outline = boxOutline(a.width, a.depth);
  face(
    solid,
    outline.map(([x, z]): Vec3 => [x, 0, z]),
    outline.map(([x, z]) =>
      uvAt(
        sheet,
        place,
        (x / a.width + 0.5) * place[2],
        (z / a.depth + 0.5) * place[3],
      ),
    ),
    [0, 1, 0],
  );
  return solid;
}

// ---------- lump ----------

export interface LumpArgs {
  kind: "lump";
  /** The box it fills. */
  size: Vec3;
  seed: number;
  panel: string;
}

/** A shard of raw metal: rings of uneven corners, joined by triangles that differ. */
export function lump(sheet: Sheet, a: LumpArgs): Solid {
  // Park and Miller's generator, which stays within whole numbers.
  let state = a.seed;
  const random = () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
  const between = (low: number, high: number) => low + random() * (high - low);
  const AROUND = 7;
  // Height and width of each ring. The gaps between them differ, or the shard gets bands.
  const RINGS = [
    [0, 0.94],
    [0.21, 1],
    [0.46, 0.98],
    [0.67, 0.9],
    [0.9, 0.74],
  ];
  const rings = RINGS.map(([height, width], ring) =>
    Array.from({ length: AROUND }, (_, k): Vec3 => {
      const angle = rad(((k + between(-0.36, 0.36)) / AROUND) * 360);
      const r = width * between(0.78, 1.1);
      const y = ring === 0 ? 0 : height + between(-0.085, 0.085);
      return [r * portableCos(angle), y, r * portableSin(angle)];
    }),
  );
  const tip: Vec3 = [between(-0.3, 0.3), 1, between(-0.3, 0.3)];
  const corners = [...rings.flat(), tip];
  const low = [0, 1, 2].map((k) => Math.min(...corners.map((p) => p[k])));
  const high = [0, 1, 2].map((k) => Math.max(...corners.map((p) => p[k])));
  for (const p of corners)
    for (const k of [0, 1, 2])
      p[k] =
        ((p[k] - low[k]) / (high[k] - low[k]) - (k === 1 ? 0 : 0.5)) *
        a.size[k];

  const solid: Solid = [];
  const place = placeOf(sheet, a.panel);
  const side = (points: Vec3[], out: Vec3) => {
    // From the side that the triangle looks to most, at 1 elmo to 1.
    const n = newell(points).map(Math.abs);
    const axis = n[1] > n[0] && n[1] > n[2] ? 1 : n[0] > n[2] ? 0 : 2;
    const uvs = points.map(([x, y, z]): Vec2 => {
      const across = axis === 0 ? z : x;
      const down = axis === 1 ? z : a.size[1] / 2 - y;
      // The four sides show other parts of the panel, and none leaves it.
      const shift = (axis - 1) * (place[2] / 2 - a.size[0] / 2 - 4);
      return uvAt(
        sheet,
        place,
        place[2] / 2 + across + shift,
        place[3] / 2 + down,
      );
    });
    face(solid, points, uvs, out);
  };
  const middle = (points: Vec3[]): Vec3 => {
    const [x, , z] = [0, 1, 2].map((k) => points.reduce((s, p) => s + p[k], 0));
    return [x, 0, z];
  };
  for (let ring = 0; ring + 1 < rings.length; ring++)
    for (let k = 0; k < AROUND; k++) {
      const next = (k + 1) % AROUND;
      const [p, q] = [rings[ring][k], rings[ring][next]];
      const [r, s] = [rings[ring + 1][next], rings[ring + 1][k]];
      for (const points of random() < 0.5
        ? [
            [p, q, r],
            [p, r, s],
          ]
        : [
            [p, q, s],
            [q, r, s],
          ])
        side(points, middle(points));
    }
  const last = rings[rings.length - 1];
  for (let k = 0; k < AROUND; k++) {
    side([last[k], last[(k + 1) % AROUND], tip], [0, 1, 0]);
    side([rings[0][k], rings[0][(k + 1) % AROUND], [0, 0, 0]], [0, -1, 0]);
  }
  return solid;
}

export type ShapeArgs = StripArgs | PrismArgs | LatheArgs | LumpArgs;

export function generate(sheet: Sheet, args: ShapeArgs): Solid {
  if (args.kind === "strip") return strip(sheet, args);
  if (args.kind === "prism") return prism(sheet, args);
  if (args.kind === "lathe") return lathe(sheet, args);
  return lump(sheet, args);
}
