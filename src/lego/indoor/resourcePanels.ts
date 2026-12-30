/**
 * The panels of metal spots and vents (issue #7518). Raw metal, its violet light and the heat
 * of a vent look the same in every style, so that a player knows a spot at once.
 */

import {
  portableAtan2,
  portableCos,
  portableHypot,
  portableSin,
} from "../portableAngles";
import {
  type Canvas,
  frame,
  type Panel,
  panelList,
  plating,
  stripes,
} from "./canvas";
import {
  clamp,
  fbm,
  hash2,
  mix,
  type Point,
  type Shard,
  sd,
  shardsAt,
  sstep,
} from "./field";
import { MAT as M } from "./styles";

const B = sd.box;
const C = sd.circle;
const TAU = 6.2832;

export const RESOURCE_PANELS = new Map<string, Panel>();
const { panel, tiled } = panelList(RESOURCE_PANELS);

/** The corners of an octagon: a square of half width `hw` with its corners cut. */
const octagon = (o: number, hw: number, cut: number): Point[] => [
  [o - hw + cut, o - hw],
  [o + hw - cut, o - hw],
  [o + hw, o - hw + cut],
  [o + hw, o + hw - cut],
  [o + hw - cut, o + hw],
  [o - hw + cut, o + hw],
  [o - hw, o + hw - cut],
  [o - hw, o - hw + cut],
];

// ================= strips and lamps =================
tiled("cable-lode", 128, 14, M.black, (c) => {
  for (const y of [2.4, 7, 11.6])
    c.up(B(64, y, 70, 1.8), 1.2, 1.8, undefined, { round: true });
  for (const x of [0, 43, 86, 128]) c.up(B(x, 7, 2, 8), 1.4, 0.6, M.trim);
  c.glow(B(22, 7, 6, 0.7), M.lode, 0.8, 0.1);
  c.glow(B(64, 7, 6, 0.7), M.lode, 0.8, 0.1);
  c.glow(B(106, 7, 6, 0.7), M.lode, 0.8, 0.1);
});
for (const [n, m] of [
  ["lode", M.lode],
  ["hot", M.hot],
] as const) {
  tiled(`strip-${n}`, 128, 6, M.recess, (c) => {
    c.glow(B(64, 3, 70, 1.6), m, 1, 0.5);
    for (const x of [0, 64, 128])
      c.up(B(x, 3, 1.5, 3.5), 0.6, 0.5, M.trim, { glow: 0 });
  });
  panel(`g-${n}`, 16, 16, m, (c) => c.p(() => -1, { glow: 1 }));
  panel(`lens-${n}`, 16, 16, M.trim, (c) => {
    c.down(C(8, 8, 6), 0.6, 0.8, M.recess);
    c.glow(C(8, 8, 4.8), m, 1, 1.4);
  });
}
// the top of a corner clamp: a jaw plate with three pips. n of them are lit, which is how a clamp shows the amount
for (let n = 1; n <= 3; n++)
  panel(`clamp-${n}`, 32, 32, M.face, (c) => {
    frame(c, 2.2, 0.6, M.trim);
    c.down(B(16, 20, 10, 5.5, 1.5), 0.9, 0.9, M.recess);
    for (let i = 0; i < 3; i++) {
      if (i < n) c.glow(B(9 + i * 7, 20, 1.5, 2.8, 0.6), M.lode, 0.62, 0.5);
      else c.up(B(9 + i * 7, 20, 1.5, 2.8, 0.6), 0.5, 0.6, M.hull);
    }
    c.up(B(16, 8.5, 9, 2.4, 1), 0.7, 0.8, M.accent);
    c.bolt(5, 5, 1, M.bare);
    c.bolt(27, 5, 1, M.bare);
  });
panel("clamp-vent", 32, 32, M.face, (c) => {
  frame(c, 2.2, 0.6, M.trim);
  stripes(c, B(16, 20, 11, 5.5), {
    top: 14,
    bottom: 26,
    from: -4,
    to: 36,
    every: 8,
    wide: 4,
    lean: 6,
  });
  c.glow(B(16, 8.5, 8, 1.6, 0.8), M.hot, 1, 0.6);
});
panel("clamp-side", 32, 16, M.face, (c) => {
  frame(c, 1.6, 0.5, M.trim);
  c.down(B(16, 8, 9, 3, 1), 0.8, 0.8, M.recess);
  for (let x = 9; x < 24; x += 3)
    c.up(B(x, 8, 0.8, 2.6, 0.3), 0.9, 0.8, M.hull);
});
/**
 * Broken plates of raw metal at one pixel. Each leans its own way, so that each takes the
 * light differently, and that is all that parts it from those beside it. There is no step
 * between two, or the light would draw a line round each of them.
 */
function rawMetal(c: Canvas, k: number, shard: Shard, mat: number): void {
  c.lay(k, mat);
  c.f.G[k] = 0;
  c.f.T[k] = (shard.tint - 0.5) * 2.4;
  c.f.leanX[k] = shard.lean[0] * LEAN;
  c.f.leanY[k] = shard.lean[1] * LEAN;
}
/** The steepest that a plate leans to one side, which is 13 degrees. */
const LEAN = 0.24;

panel("ore", 64, 64, M.ore, (c) => {
  const shards = shardsAt(61, 17);
  c.each((x, y, k) => rawMetal(c, k, shards(x, y).shard, M.ore));
});
panel("collar", 48, 48, M.hull, (c) => {
  c.up(sd.ring(24, 24, 20, 7), 1, 1.2, M.trim);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.39;
    c.bolt(24 + portableCos(a) * 20, 24 + portableSin(a) * 20, 1.3, M.bare);
  }
  c.down(C(24, 24, 15), 1.6, 1.4, M.black);
  c.each((x, y, k) => {
    const d = portableHypot(x - 24, y - 24);
    if (d < 14) {
      c.lay(k, M.lode);
      c.f.G[k] = 0.55 * (1 - d / 15);
    }
  });
});
panel("stack", 32, 32, M.face, (c) => {
  for (const y of [5, 16, 27]) c.up(B(16, y, 18, 2, 0.6), 0.8, 0.8, M.trim);
  stripes(c, B(16, 10.5, 18, 2.4), {
    top: 8,
    bottom: 13,
    from: -4,
    to: 36,
    every: 8,
    wide: 4,
    lean: 4,
  });
  for (let x = 4; x < 32; x += 6)
    c.down(B(x, 21.5, 1.2, 3, 0.5), 0.8, 0.7, M.black);
});
panel("stack-top", 32, 32, M.trim, (c) => {
  c.down(C(16, 16, 11), 2.4, 2, M.black);
  c.each((x, y, k) => {
    const d = portableHypot(x - 16, y - 16);
    if (d < 10.5) {
      c.lay(k, M.hot);
      c.f.G[k] = clamp(1.1 - d / 11);
    }
  });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU;
    c.up(
      sd.capsule(
        16,
        16,
        16 + portableCos(a) * 11,
        16 + portableSin(a) * 11,
        0.9,
      ),
      2,
      0.9,
      M.hull,
      { glow: 0 },
    );
  }
});

// ================= metal: a hatch that stands part open over the lode =================
const SOCKET = 152;
/** The middle of a socket, and its half width. */
const MID = 76;
const CUT = 22;

/** The border of every socket, with hazard stripes across its four cut corners. */
function socketBorder(c: Canvas): void {
  const inner = sd.poly(octagon(MID, MID - 3.4, CUT - 1.4));
  c.each((x, y, k) => {
    const dx = Math.abs(x - MID);
    const dy = Math.abs(y - MID);
    const corner = 2 * MID - CUT - dx - dy;
    if (corner <= 5 || corner >= 15 || inner(x, y) >= 0) return;
    const along = (x - MID) * Math.sign(y - MID) * Math.sign(x - MID) - dy;
    c.lay(k, (along + 400) % 9 < 4.5 ? M.black : M.hazard);
    c.f.H[k] += 0.12;
  });
  c.up(sd.sub(sd.poly(octagon(MID, MID, CUT)), inner), 0.7, 0.9, M.trim);
  for (const [x, y] of octagon(MID, MID - 1.7, CUT - 0.7))
    c.bolt(x, y, 1.1, M.bare);
}

/** How much metal a spot has. The amount has to show from far away, so it is told by how
 *  much of the dark hatch lies under bright metal, and not by the light alone. */
interface Amount {
  /** The radius of the opening. */
  open: number;
  /** The strength of its light. */
  bright: number;
  /** How far the metal round the opening reaches. */
  collar: number;
  /** How far the metal has crept along each of the eight seams of the hatch: 0 is not at all
   *  and 1 is to the edge. They go round from the south side, its right seam first. */
  creep: readonly number[];
  /** How wide it is there. */
  wide: number;
}
const AMOUNTS: Record<string, Amount> = {
  poor: {
    open: 13,
    bright: 0.7,
    collar: 5,
    creep: [0, 0, 0, 0, 0.55, 0, 0, 0],
    wide: 0.6,
  },
  normal: {
    open: 21,
    bright: 0.9,
    collar: 12,
    creep: [0, 0, 0.4, 0, 1, 0, 1, 0],
    wide: 1,
  },
  rich: {
    open: 30,
    bright: 1,
    collar: 21,
    creep: [0.75, 0.6, 1, 0.8, 1, 1, 1, 0.7],
    wide: 1.5,
  },
};

const LEAVES = 8;
const LEAF = TAU / LEAVES;

function hatch(c: Canvas, { open, bright, collar, creep, wide }: Amount): void {
  // The seams leave the square 31 from the middle of each side.
  const sine = open / MID;
  const turn = portableAtan2(sine, Math.sqrt(1 - sine * sine)) - LEAF / 2;
  const seams = Array.from({ length: LEAVES }, (_, i) => ({
    cos: portableCos(turn + i * LEAF),
    sin: portableSin(turn + i * LEAF),
  }));
  /** How far a place is past a seam, and how far along it from the opening. */
  const fromSeam = (i: number, dx: number, dy: number) => ({
    past: open - (dx * seams[i].cos + dy * seams[i].sin),
    along: -dx * seams[i].sin + dy * seams[i].cos,
  });
  const inside = (dx: number, dy: number) =>
    Math.max(Math.abs(dx), Math.abs(dy)) < MID - 3.4 &&
    Math.abs(dx) + Math.abs(dy) < 2 * MID - CUT - 15;

  c.each((x, y, k) => {
    const dx = x - MID;
    const dy = y - MID;
    const r = portableHypot(dx, dy);
    if (r <= open || !inside(dx, dy)) return;
    const round =
      portableAtan2(dy, dx) -
      portableAtan2(Math.sqrt(r * r - open * open), open) -
      turn;
    const u = (((round / LEAF) % LEAVES) + LEAVES) % LEAVES;
    const i = Math.floor(u);
    const f = u - i;
    const { past, along } = fromSeam(i, dx, dy);
    // Each leaf is a shallow ramp that drops at the next seam, so the leaves overlap.
    c.f.H[k] += 1.7 * (1 - f) * Math.min(1, past / 0.9) - 0.5;
    c.f.T[k] =
      (hash2(i, 3, 5) - 0.5) * 0.7 + 0.5 * (1 - f) + (i % 2 ? -1.9 : 0.1);
    c.lay(k, i % 2 ? M.trim : M.hull);
    const reach = 16 + open * 0.5;
    if (past < 0.8 && along < reach) {
      const left = 1 - along / reach;
      c.lay(k, M.lode);
      c.f.G[k] = bright * 0.8 * left * Math.sqrt(Math.sqrt(left));
      c.f.H[k] -= 0.3;
    }
  });
  // a lamp on each leaf that the metal has left clear
  for (const [i, { cos, sin }] of seams.entries()) {
    if (creep[i]) continue;
    const at = (along: number, past: number): Point => [
      MID + open * cos - along * sin + past * cos,
      MID + open * sin + along * cos + past * sin,
    ];
    const lamp = [...at(40, 7), ...at(52, 7)] as [
      number,
      number,
      number,
      number,
    ];
    c.down(sd.capsule(...lamp, 2.2), 0.7, 0.8, M.recess);
    c.glow(sd.capsule(...lamp, 0.9), M.lode, 0.55 * bright, 0.25);
    c.bolt(...at(33, 6), 1.2, M.bare);
    c.bolt(...at(59, 6), 1.2, M.bare);
  }

  // Raw metal that has grown out of the opening and along some seams. Each plate is there or
  // not as a whole, so the edge of the growth is broken and never a smooth ribbon.
  const shards = shardsAt(97, 11);
  const growth = (x: number, y: number): number => {
    const dx = x - MID;
    const dy = y - MID;
    const r = portableHypot(dx, dy);
    const ragged = fbm(x * 0.09, y * 0.09, 57, 3);
    let best = 1 - (r - open - collar * 0.4) / (collar * (0.4 + 1.2 * ragged));
    for (let i = 0; i < LEAVES; i++) {
      const { past, along } = fromSeam(i, dx, dy);
      const length = creep[i] * 92;
      if (along < -2 || along > length) continue;
      const w =
        (4 + 9 * sstep(34, 0, along) + 5 * sstep(length - 34, length, along)) *
        wide *
        (0.45 + 1.1 * fbm(x * 0.06, y * 0.06, 40 + i, 3)) *
        Math.min(1, (length - along) / 8);
      if (w > 0.5) best = Math.max(best, 1 - Math.abs(past) / w);
    }
    return best;
  };
  const grown = new Map<string, number>();
  c.each((x, y, k) => {
    const dx = x - MID;
    const dy = y - MID;
    const r = portableHypot(dx, dy);
    if (r <= open || !inside(dx, dy)) return;
    const { shard, gap } = shards(x, y);
    let much = grown.get(shard.id);
    if (much === undefined) {
      much = growth(shard.x, shard.y);
      grown.set(shard.id, much);
    }
    if (much <= 0) return;
    c.f.H[k] = 0.5;
    rawMetal(c, k, shard, M.plate);
    // The plates stand apart beside the ring and close up a little way out. Light comes out
    // of the gaps, and none where the plates touch.
    const near = clamp(1 - (r - open - 4.4) / (6 + open * 0.35));
    if (gap < near * near * 1.5) {
      c.lay(k, M.vein);
      c.f.G[k] = bright * (0.12 + 0.33 * near);
      c.f.H[k] -= 0.5;
    }
  });

  // the opening: raw metal lit from below, under heavy bars and in a raised ring
  c.down(C(MID, MID, open + 0.4), 1.8, 1.6, M.recess);
  c.each((x, y, k) => {
    const dx = x - MID;
    const dy = y - MID;
    const r = portableHypot(dx, dy);
    if (r >= open + 0.4) return;
    const { shard, d } = shards(x, y);
    const middle = clamp(1 - r / (open * 0.8));
    rawMetal(c, k, shard, M.plate);
    if (d < 0.7 + middle * 1.6 || shard.lit > 0.7 - middle * 0.4) {
      c.lay(k, M.vein);
      c.f.G[k] = bright * (0.3 + 0.2 * middle);
    }
    const bar = Math.abs((((dx + dy) * Math.sqrt(0.5) + 700) % 14) - 7);
    if (bar < 1.4) {
      c.lay(k, M.trim);
      c.f.G[k] = 0;
      c.f.H[k] = 0.2 * clamp((1.5 - bar) / 0.6) - 0.1;
      c.f.T[k] = 0;
    }
  });
  c.up(sd.ring(MID, MID, open + 2.2, 4.4), 1.1, 1.3, M.trim, { glow: 0 });
  for (let i = 0; i < LEAVES; i++) {
    const cos = portableCos(turn + (i + 0.5) * LEAF);
    const sin = portableSin(turn + (i + 0.5) * LEAF);
    const at = (r: number): Point => [MID + cos * r, MID + sin * r];
    c.up(sd.capsule(...at(open + 1), ...at(open + 7), 2), 0.8, 1, M.accent, {
      glow: 0,
    });
    c.bolt(...at(open + 5), 1, M.bare);
  }
}
for (const [name, amount] of Object.entries(AMOUNTS))
  panel(`socket-${name}`, SOCKET, SOCKET, M.floorD, (c) => {
    hatch(c, amount);
    socketBorder(c);
  });

// the vent: a louvred diamond over the heat, hazard band, finned sinks. No iris, no violet.
panel("socket-vent", SOCKET, SOCKET, M.floorD, (c) => {
  const o = MID;
  plating(c, 19, { area: 1500, minW: 12, depth: 0.5, step: 0.35, tint: 0.4 });
  c.each((x, y, k) => {
    const r = portableHypot(x - o, y - o);
    c.f.T[k] -= 0.5 * sstep(70, 34, r);
  });
  const dia = (hw: number) => (x: number, y: number) =>
    (Math.abs(x - o) + Math.abs(y - o) - hw) * Math.sqrt(0.5);
  // hazard band
  c.each((x, y, k) => {
    const d = dia(64)(x, y);
    if (d < 0 && d > -6) {
      c.lay(k, (x + 400) % 9 < 4.5 ? M.black : M.hazard);
      c.f.H[k] += 0.12;
    }
  });
  c.down(dia(50), 2.2, 1.8, M.black);
  c.each((x, y, k) => {
    const dx = x - o,
      dy = y - o,
      d = dia(48)(x, y);
    if (d >= 0) return;
    const n = fbm(x * 0.1, y * 0.1, 51, 3);
    c.lay(k, M.hot);
    c.f.G[k] = clamp(mix(0.45, 1.0, clamp(-d / 30)) + (n - 0.5) * 0.5);
    const b1 = Math.abs(((dy + 700) % 6.5) - 3.25),
      b2 = Math.abs(dx) < 2 ? 0 : 9;
    if (b1 < 1.9 || b2 < 2) {
      c.lay(k, M.hull);
      c.f.G[k] = 0;
      c.f.H[k] +=
        1.8 * clamp((1.9 - Math.min(b1, b2)) / 0.5) +
        (b1 < 1.9 ? (((dy + 700) % 6.5) - 3.25) * 0.25 : 0);
    }
  });
  c.up(sd.sub(dia(54), dia(48)), 1.2, 1.3, M.trim);
  for (const [sx, sy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ])
    c.bolt(o + sx * 51, o + sy * 51, 1.6, M.bare);
  // finned sinks in the four corners
  for (const [sx, sy] of [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ]) {
    const cx = o + sx * 50,
      cy = o + sy * 50;
    c.down(B(cx, cy, 14, 14, 2), 0.9, 1, M.recess);
    for (let i = -11; i <= 11; i += 3.6)
      c.up(
        sd.capsule(
          cx + i - 9 * sx * sy,
          cy - 9,
          cx + i + 9 * sx * sy,
          cy + 9,
          0.8,
        ),
        1.2,
        0.9,
        M.accent,
      );
  }
  socketBorder(c);
});

// ================= the colour of the player =================
// These two alone have an alpha above 0 in the colour picture. No map piece uses them.
panel("team", 32, 32, M.team);
tiled("strip-team", 128, 8, M.trim, (c) => {
  for (const x of [0, 32, 64, 96, 128]) c.groove(x, 0, x, 8, 0.4, 0.4);
  c.down(B(64, 4, 70, 2.4), 0.5, 0.6, M.team);
});
