// The pieces of a metal spot and a geothermal vent, as data, in the form pieces.js uses.
// A panel whose name starts with r- is on the resource sheet (tools/resource-sheet.mjs). The others are on the kit's sheet.
// The origin of every piece is on the floor. A spot's own origin is the centre of the metal spot or the vent.
// CLEAR is the half width of the square nothing may stand in: every part inside it is 0.9 high at most and does not block.
export const CLEAR = 76;

const P = {};
const def = (name, o, parts) => {
  P[name] = { group: "resource", core: true, ...o, parts };
};
const box = (w, d, y0, y1, side, o = {}) => ({
  g: "prism",
  shape: ["box", w, d],
  y: [y0, y1],
  side,
  ...o,
});
const cbox = (w, d, cc, y0, y1, side, o = {}) => ({
  g: "prism",
  shape: ["cbox", w, d, cc],
  y: [y0, y1],
  side,
  ...o,
});
const ngon = (r, n, y0, y1, side, o = {}) => ({
  g: "prism",
  shape: ["ngon", r, n, o.turn || 0],
  y: [y0, y1],
  side,
  ...o,
});
const oct = (hw, cut) => [
  "poly",
  [
    [-hw + cut, -hw],
    [hw - cut, -hw],
    [hw, -hw + cut],
    [hw, hw - cut],
    [hw - cut, hw],
    [-hw + cut, hw],
    [-hw, hw - cut],
    [-hw, -hw + cut],
  ],
];

for (const n of [1, 2, 3])
  def(
    `res-apron-${n}`,
    {
      blocks: "no",
      rule: "flat: 0.9 high, inside the clear square",
      note: `iris apron, ${["poor", "normal", "rich"][n - 1]}: the aperture is ${[26, 42, 60][n - 1]} across`,
    },
    [
      {
        g: "prism",
        shape: oct(CLEAR, 22),
        y: [0, 0.9],
        c: 0.45,
        top: `r-apron-${n}`,
        side: "trim-dark",
      },
    ],
  );
def(
  "res-apron-vent",
  {
    blocks: "no",
    rule: "flat: 0.9 high, inside the clear square. This is the geothermal feature",
    note: "vent apron: louvred diamond over the heat",
  },
  [
    {
      g: "prism",
      shape: oct(CLEAR, 22),
      y: [0, 0.9],
      c: 0.45,
      top: "r-apron-vent",
      side: "trim-dark",
    },
  ],
);
// corner clamp. Faces -z, which a spot turns towards its centre. Stands at CLAMP_AT on both axes.
const clamp = (top) => [
  cbox(32, 32, 8, 0, 6, "trim-dark", { c: 2.2 }),
  cbox(25, 25, 6, 6, 16, "r-clamp-side", {
    c: 2.6,
    top,
    taper: [0.8, 0.8, 0, 1.5],
    sideFit: true,
  }),
  box(15, 9, 0, 3.2, "trim", { c: 1.2, pos: [0, 0, -17] }),
];
for (const n of [1, 2, 3])
  def(
    `res-clamp-${n}`,
    {
      blocks: "yes",
      rule: "outside the clear square, on a diagonal",
      note: `corner clamp with ${n} of 3 pips lit`,
    },
    clamp(`r-clamp-${n}`),
  );
def(
  "res-clamp-vent",
  {
    blocks: "yes",
    rule: "outside the clear square, on a diagonal",
    note: "corner clamp for a vent, hazard striped",
  },
  clamp("r-clamp-vent"),
);
// lode heads: native metal pushed up through an armoured collar
const blk = (w, d, h, x, z, rx, ry, rz, o = {}) => ({
  ...box(w, d, -5, h, "r-ore", {
    c: Math.min(1.6, w * 0.16),
    top: "r-ore",
    topMap: "world",
    // the middle of the 64 wide panel, moved so that each block shows another part of it but stays inside
    topOff: [32 + x * 2, 32 + z * 2],
    taper: [0.72, 0.72],
    ...o,
  }),
  pos: [x, 0, z],
  rot: [rx, ry, rz],
});
def(
  "res-head-s",
  { blocks: "yes", rule: "outside the clear square", note: "small lode head" },
  [
    ngon(12, 8, 0, 4, "trim-dark", { c: 1.6, top: "r-collar", turn: 22.5 }),
    blk(10, 9, 20, -1, 0, 14, 20, -9),
    blk(7.5, 7, 12, 4.5, 2, -20, 50, 12),
    blk(6, 6, 9, -4, -4, 24, -30, -10),
  ],
);
def(
  "res-head-m",
  { blocks: "yes", rule: "outside the clear square", note: "lode head" },
  [
    ngon(16, 8, 0, 5, "trim-dark", { c: 2, top: "r-collar", turn: 22.5 }),
    blk(13.5, 12, 33, -1, -1, 13, 15, -10),
    blk(10.5, 9.5, 22, 6.5, 2, -24, 55, 20),
    blk(9, 8, 15, -6, 5, 22, -25, -16),
    blk(6.5, 6.5, 10, 2, -8, -26, 10, 6),
  ],
);
def(
  "res-head-l",
  { blocks: "yes", rule: "outside the clear square", note: "large lode head" },
  [
    ngon(20, 8, 0, 6, "trim-dark", { c: 2.4, top: "r-collar", turn: 22.5 }),
    blk(17, 15, 45, -1, -2, 12, 12, -9),
    blk(13, 12, 33, 8.5, 3, -24, 50, 22),
    blk(11.5, 10, 24, -9, 6, 30, -30, -24),
    blk(9, 8, 16, 3, -11, -27, 15, 4),
    blk(7, 6.5, 11, -10, -8, 20, 70, 22),
  ],
);
def(
  "res-trunk",
  {
    blocks: "no",
    rule: "outside the clear square, 2.2 high",
    note: "feed trunk from a spot to a wall, 64 long",
  },
  [box(64, 14, 0, 2.2, "trim-dark", { top: "r-cable", c: 0.8 })],
);
def(
  "res-trunk-end",
  {
    blocks: "no",
    rule: "against a wall",
    note: "junction where a trunk meets the wall",
  },
  [
    cbox(30, 18, 4, 0, 12, "r-clamp-side", {
      c: 2,
      top: "c-trim",
      sideFit: true,
    }),
    box(34, 22, 0, 4, "trim-dark", { c: 1.4 }),
    {
      g: "prism",
      shape: ["ngon", 3, 8, 22.5],
      y: [0, 1.2],
      c: 0.6,
      top: "r-lens-lode",
      side: "trim",
      pos: [0, 12, 0],
    },
  ],
);
// vent stack, for a geothermal vent in place of lode heads
def(
  "res-stack",
  {
    blocks: "yes",
    rule: "outside the clear square",
    note: "relief stack beside a vent",
  },
  [
    ngon(12, 8, 0, 5, "trim-dark", { c: 2, turn: 22.5 }),
    {
      g: "lathe",
      prof: [
        [8.5, 5],
        [6.5, 9],
        [6, 28],
        [8.5, 31],
        [8.5, 35],
      ],
      segs: 10,
      panel: "r-stack",
      cap: "r-stack-top",
      rep: 2,
    },
    {
      g: "plane",
      size: [22, 70],
      panel: "r-steam",
      fx: true,
      pos: [0, 70, 0],
      rot: [90, 0, 0],
    },
    {
      g: "plane",
      size: [22, 70],
      panel: "r-steam",
      fx: true,
      pos: [0, 70, 0],
      rot: [90, 90, 0],
    },
  ],
);
def(
  "res-plume",
  {
    blocks: "no",
    rule: "an effect, not geometry: the engine draws smoke over a geothermal feature",
    note: "steam over a vent",
  },
  [
    {
      g: "plane",
      size: [70, 190],
      panel: "r-steam",
      fx: true,
      pos: [0, 96, 0],
      rot: [90, 0, 0],
    },
    {
      g: "plane",
      size: [70, 190],
      panel: "r-steam",
      fx: true,
      pos: [0, 96, 0],
      rot: [90, 90, 0],
    },
    {
      g: "plane",
      size: [70, 190],
      panel: "r-steam",
      fx: true,
      pos: [0, 96, 0],
      rot: [90, 45, 0],
    },
  ],
);

export const RESOURCE_PIECES = P;

// Where the parts of a spot stand, relative to its centre. +z is the open side, which a map turns towards the room.
// A piece that blocks stands on a multiple of 8, and none may block a square within 80 of the centre: the largest
// building that needs a spot is 9 by 9 squares, and its footprint reaches that far when it is 8 off the centre.
// Each lode head is [size, x, z, turn]. The heads keep to the back and sides so they never hide the building.
export const HEADS = {
  1: [
    ["s", -32, -96, 0],
    ["s", -96, -32, 70],
  ],
  2: [
    ["m", -32, -96, 0],
    ["s", 32, -96, 40],
    ["m", -96, -32, 110],
    ["m", 96, -32, 200],
  ],
  3: [
    ["l", -32, -104, 0],
    ["m", 32, -96, 60],
    ["l", -104, -32, 100],
    ["m", -96, 32, 160],
    ["l", 104, -32, 230],
    ["s", 96, 32, 300],
  ],
};
export const STACKS = [
  [-32, -96],
  [32, -96],
];
export const CLAMP_AT = 96;
