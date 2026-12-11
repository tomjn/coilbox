/**
 * Open town walls with windows: where each window is, how it is shaded and
 * how it stands out. Only a model whose walls carry windows runs this code,
 * so the bake cache keys only those models on it.
 */
import * as THREE from "three";
import {
  BLIND_SHADE,
  bays,
  COVER,
  ELMO,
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
import {
  GROOVE_DEPTH,
  RECESS_DEPTH,
  SEAM_DEPTH,
} from "../../src/conquest/galaxy3d/landmarks/material";
import { clamp01, hash2, hash3, mix, smoothstep } from "./bake-math";

export const WINDOW_KINDS = new Set([1, 3, 5, 6, 8]);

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
