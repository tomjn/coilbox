// Piece definitions for the indoor kit, as data. The kit picture in shots.js writes them, with measured sizes and triangles, to pieces.json.
// Wall pieces: x runs along the wall, +z is the side units walk on, the origin is on the wall line at floor level.
export const D = 45.2548,
  DD = 90.5097,
  WALL_H = 57,
  MASS_H = 48;

export const PROFS = {
  // [offset to the walkable side, height, place across the panel]
  plinth: [
    [10, 0, 0],
    [10, 5, 5],
    [7, 9, 10],
    [-3, 9, 20],
  ],
  back: [
    [-3, 9, 32],
    [-3, 40, 0],
  ],
  rim: [
    [-3, 40, 20],
    [5, 40, 26],
    [8, 44, 31],
    [8, 47, 34],
    [5, 49, 38],
    [5, 51, 40],
    [9, 53, 44],
    [9, 55.5, 47],
    [7.5, 57, 49],
    [2, 57, 58],
    [1, 55, 60],
    [-7, 55, 80],
    [-8, 57, 82],
    [-13, 57, 92],
    [-14.5, 55.5, 94],
    [-14.5, 46, 96],
  ],
  // deck edge: a kerb with a skirt hanging below the floor
  kerb: [
    [6, 0, 56],
    [6, 3, 54],
    [3, 6, 50],
    [-36, 6, 28],
    [-39, 3, 24],
    [-39, -52, 0],
  ],
  // outer hull: bulwark on the mass top, then armour sloping down and tucking under
  bulwark: [
    [15, 46, 96],
    [15, 55, 92],
    [13.5, 57, 90],
    [5, 57, 82],
    [4, 55, 80],
    [-3, 55, 60],
    [-5, 57, 58],
    [-9, 57, 48],
    [-11, 54, 44],
  ],
  skirt: [
    [-11, 54, 0],
    [-24, 16, 40],
    [-44, -18, 64],
  ],
  under: [
    [-44, -18, 64],
    [-26, -70, 8],
  ],
};

const P = {};
const def = (name, o, parts) => {
  P[name] = { ...o, parts };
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
const tubeX = (r, len, panel, pos, segs = 6) => ({
  g: "lathe",
  prof: [
    [r, 0],
    [r, len],
  ],
  segs,
  panel,
  pos,
  rot: [0, 0, -90],
});
const lens = (kind, pos, r = 3) => ({
  g: "prism",
  shape: ["ngon", r, 8, 22.5],
  y: [0, 1.2],
  c: 0.6,
  top: `lens-${kind}`,
  side: "trim",
  pos,
});

// ---------------- walls (floor against solid mass) ----------------
const wallBase = (len, u0 = 0) => [
  { g: "strip", prof: "plinth", len, panel: "run", u0 },
  { g: "strip", prof: "rim", len, panel: "run", u0 },
];
const pilaster = (x) =>
  box(12, 8, 9, 40, "pilaster", { pos: [x, 0, 1], noTop: true });
const bays = {
  "plain-a": { panel: "bay-plain-a", extra: [] },
  "plain-b": { panel: "bay-plain-b", u0: 64, extra: [] },
  vent: {
    panel: "bay-vent",
    extra: [
      {
        ...box(46, 2.4, 0, 1.6, "trim-dark", {
          pos: [35, 14, -0.5],
          rot: [-38, 0, 0],
          bottom: true,
        }),
        rep: { n: 5, d: [0, 4.6, 0] },
      },
    ],
  },
  screen: {
    panel: "bay-screen",
    u0: 64,
    extra: [
      box(44, 9, 9, 17, "trim-face", {
        top: "console-top",
        taper: [1, 0.55, 0, -2],
        pos: [35, 0, 3],
      }),
    ],
  },
  light: {
    panel: "bay-light",
    extra: [
      box(46, 6, 30, 33, "trim", { c: 1, pos: [35, 0, 0.5], bottom: true }),
      box(46, 5, 15, 17.5, "trim", { c: 1, pos: [35, 0, 0] }),
    ],
  },
  alarm: {
    panel: "bay-plain-b",
    u0: 64,
    extra: [
      box(46, 6, 30, 33, "trim", { c: 1, pos: [35, 0, 0.5], bottom: true }),
      box(46, 5, 15, 17.5, "trim", { c: 1, pos: [35, 0, 0] }),
      box(40, 3, 18.5, 29, "strip-red", { pos: [35, 0, -1.5], noTop: true }),
    ],
  },
  conduit: {
    panel: "bay-conduit",
    u0: 64,
    extra: [
      tubeX(2.3, 52, "pipe", [9, 17, 0]),
      tubeX(2.3, 52, "pipe", [9, 25, 0]),
      tubeX(1.6, 52, "cable", [9, 32.5, 0]),
      box(4, 6, 12, 37, "trim", { pos: [22, 0, 0.5] }),
      box(4, 6, 12, 37, "trim", { pos: [50, 0, 0.5] }),
    ],
  },
  locker: {
    panel: "bay-locker",
    extra: [
      box(40, 9, 9, 19, "trim-face", { top: "ammo", c: 1, pos: [35, 0, 3] }),
    ],
  },
};
for (const [k, b] of Object.entries(bays)) {
  def(
    `wall-${k}`,
    {
      group: "wall",
      core: k !== "locker" && k !== "alarm",
      size: [64, WALL_H, 25],
      blocks: "ridge",
      note: "straight bay",
    },
    [
      ...wallBase(64, b.u0 || 0),
      { g: "strip", prof: "back", len: 64, panel: b.panel },
      pilaster(0),
      ...b.extra,
    ],
  );
}
def(
  "wall-half",
  {
    group: "wall",
    core: true,
    size: [32, WALL_H, 25],
    blocks: "ridge",
    note: "half bay",
  },
  [
    ...wallBase(32, 32),
    { g: "strip", prof: "back", len: 32, panel: "bay-plain-b" },
  ],
);
def(
  "wall-d-plain",
  {
    group: "wall",
    core: true,
    size: [DD, WALL_H, 25],
    blocks: "ridge",
    note: "bay for a 45 degree run",
  },
  [
    ...wallBase(DD),
    { g: "strip", prof: "back", len: DD, panel: "bay-wide-plain" },
    pilaster(0),
  ],
);
def(
  "wall-d-light",
  {
    group: "wall",
    core: true,
    size: [DD, WALL_H, 25],
    blocks: "ridge",
    note: "lit bay for a 45 degree run",
  },
  [
    ...wallBase(DD, 32),
    { g: "strip", prof: "back", len: DD, panel: "bay-wide-light" },
    pilaster(0),
    box(70, 6, 30, 33, "trim", { c: 1, pos: [48, 0, 0.5], bottom: true }),
  ],
);
def(
  "wall-d-alarm",
  {
    group: "wall",
    core: false,
    size: [DD, WALL_H, 25],
    blocks: "ridge",
    note: "red light bay for a 45 degree run, for a lockdown",
  },
  [
    ...wallBase(DD, 32),
    { g: "strip", prof: "back", len: DD, panel: "bay-wide-plain" },
    pilaster(0),
    box(70, 6, 30, 33, "trim", { c: 1, pos: [48, 0, 0.5], bottom: true }),
    box(64, 3, 18.5, 29, "strip-red", { pos: [48, 0, -1.5], noTop: true }),
  ],
);
def(
  "wall-d-half",
  {
    group: "wall",
    core: true,
    size: [D, WALL_H, 25],
    blocks: "ridge",
    note: "half bay for a 45 degree run",
  },
  [
    ...wallBase(D, 16),
    { g: "strip", prof: "back", len: D, panel: "bay-wide-plain" },
  ],
);

def(
  "buttress",
  {
    group: "wall",
    core: true,
    size: [22, 66, 34],
    blocks: "no",
    note: "stands over a wall every few bays and at ends",
  },
  [
    box(20, 30, 0, 61, "buttress", {
      c: 3,
      top: "cap",
      taper: [1, 0.86, 0, -1],
      pos: [0, 0, -1],
      sideFit: true,
    }),
    box(26, 9, 0, 13, "trim-dark", { c: 2.5, pos: [0, 0, 13.5] }),
    box(5, 20, 61, 66, "trim", { c: 1.5, pos: [0, 0, -3] }),
    { ...lens("light", [0, 0, 0], 3), rot: [72, 0, 0], pos: [0, 30, 12.6] },
  ],
);
def(
  "pier",
  {
    group: "wall",
    core: true,
    size: [28, 63, 28],
    blocks: "no",
    note: "post on every outward corner",
  },
  [
    ngon(13, 8, 0, 62, "buttress", {
      c: 3,
      top: "cap",
      turn: 22.5,
      sideFit: true,
    }),
    ngon(16.5, 8, 0, 9, "trim-dark", { c: 2.5, turn: 22.5 }),
    ngon(15, 8, 44, 50, "trim", { c: 1.5, turn: 22.5, bottom: true }),
  ],
);

// corners: arms of 32 on straight runs and 45.25 on 45 degree runs. kind o = straight, d = diagonal.
const ARM = { o: 32, d: D };
export function corner(cat, io, k1, k2, turn, own) {
  const k = Math.tan(((turn / 2) * Math.PI) / 180) * (io === "in" ? -1 : 1);
  const a1 = ARM[k1],
    a2 = ARM[k2],
    ry = io === "in" ? -turn : turn;
  const strips =
    own ||
    (cat === "wall"
      ? [
          ["plinth", "run"],
          ["rim", "run"],
          ["back", "bay-plain-b"],
        ]
      : cat === "edge"
        ? [["kerb", "kerb"]]
        : [
            ["bulwark", "run"],
            ["skirt", "armour"],
            ["under", "armour"],
          ]);
  const parts = [];
  for (const [prof, panel] of strips) {
    parts.push({
      g: "strip",
      prof,
      len: a1,
      panel,
      pos: [-a1, 0, 0],
      kb: k,
      u0: 64 - a1,
    });
    parts.push({
      g: "strip",
      prof,
      len: a2,
      panel,
      rot: [0, ry, 0],
      ka: -k,
      u0: 64,
    });
  }
  // direction pointing away from the walkable side, along the bisector
  const t = (turn * Math.PI) / 180,
    s = io === "in" ? 1 : -1;
  const bx = -Math.sin(t) * s,
    bz = -(1 + Math.cos(t)),
    bl = Math.hypot(bx, bz);
  if (cat === "wall" && io === "out") parts.push({ g: "piece", name: "pier" });
  if (cat === "wall" && io === "in")
    parts.push(
      ngon(7, 8, 9, 44, "pilaster", {
        turn: 22.5,
        pos: [(-bx / bl) * 2, 0, (-bz / bl) * 2],
        noTop: true,
      }),
    );
  if (cat === "edge")
    parts.push({
      g: "piece",
      name: io === "in" ? "bollard" : "edge-tower",
      pos: [
        (bx / bl) * (io === "in" ? 16 : 14),
        0,
        (bz / bl) * (io === "in" ? 16 : 14),
      ],
      rot: [0, io === "in" ? 0 : turn === 45 ? -22.5 * s : 45, 0],
    });
  if (cat === "edge" && io === "out")
    parts.push({
      g: "prism",
      shape: ["cbox", 30, 30, 7],
      y: [-290, 3],
      c: 2,
      taper: [1.5, 1.5],
      top: "cap",
      side: "armour",
      pos: [(bx / bl) * 34, 0, (bz / bl) * 34],
      rot: [0, turn === 45 ? -22.5 * s : 45, 0],
    });
  if (cat === "hull")
    parts.push(
      ngon(io === "in" ? 9 : 12, 8, 40, 61, "buttress", {
        c: 2.5,
        top: "cap",
        turn: 22.5,
        pos: [(-bx / bl) * 1, 0, (-bz / bl) * 1],
        sideFit: true,
      }),
    );
  return parts;
}
export const KINDS = [
  ["o", "o", 90, "o90"],
  ["d", "d", 90, "d90"],
  ["o", "d", 45, "od45"],
  ["d", "o", 45, "do45"],
];
for (const cat of ["wall", "edge", "hull"])
  for (const io of ["in", "out"])
    for (const [k1, k2, turn, nm] of KINDS) {
      def(
        `${cat}-corner-${io}-${nm}`,
        {
          group: cat,
          core: nm === "o90" || nm === "od45" || nm === "do45",
          size: [ARM[k1] + ARM[k2], cat === "edge" ? 30 : 63, 30],
          blocks: cat === "edge" ? "drop" : "ridge",
          handed:
            nm === "od45"
              ? "pair with do45"
              : nm === "do45"
                ? "pair with od45"
                : false,
          note: `${io}ward corner, ${turn} degree turn`,
        },
        corner(cat, io, k1, k2, turn),
      );
    }

// ---------------- deck edges (floor against a drop) ----------------
def(
  "bollard",
  {
    group: "edge",
    core: true,
    size: [16, 26, 16],
    blocks: "no",
    note: "post on deck edge corners",
  },
  [
    cbox(14, 14, 3, 0, 24, "pilaster", { c: 2.5, top: "cap" }),
    lens("energy", [0, 24, 0], 3.2),
  ],
);
def(
  "edge-tower",
  {
    group: "edge",
    core: true,
    size: [30, 52, 30],
    blocks: "no",
    note: "tower on outward deck corners",
  },
  [
    cbox(28, 28, 6, 0, 46, "buttress", {
      c: 3.5,
      top: "cap",
      taper: [0.82, 0.82],
      sideFit: true,
    }),
    cbox(34, 34, 8, 0, 10, "trim-dark", { c: 3 }),
    cbox(18, 18, 4, 46, 51, "trim", { c: 1.5, top: "lens-light" }),
  ],
);
const kerb = (len, u0 = 0) => [
  { g: "strip", prof: "kerb", len, panel: "kerb", u0 },
];
const post = (x, h = 24) =>
  cbox(6, 8, 1.5, 6, h, "pilaster", {
    c: 1.5,
    top: "c-trim",
    pos: [x, 0, -12],
  });
const edges = {
  rail: [
    post(0),
    post(32),
    tubeX(1.3, 64, "trim", [0, 21, -12], 5),
    tubeX(1.1, 64, "trim-accent", [0, 14, -12], 5),
    box(56, 3, 6, 7.2, "strip-energy", {
      top: "strip-energy",
      pos: [32, 0, -24],
      c: 0.4,
    }),
  ],
  low: [
    box(60, 14, 6, 13, "trim-face", {
      c: 2.5,
      top: "grille-strip",
      pos: [32, 0, -13],
    }),
    box(56, 2.4, 6, 7, "strip-light", {
      top: "strip-light",
      pos: [32, 0, 0.5],
      c: 0.3,
    }),
  ],
  machine: [
    box(54, 36, 6, 58, "machine-front", {
      c: 3.5,
      top: "machine-top",
      taper: [0.94, 0.72, 0, -3],
      pos: [32, 0, -18],
      sideFit: true,
    }),
    box(60, 42, 6, 14, "trim-dark", { c: 2.5, pos: [32, 0, -19] }),
    box(22, 14, 58, 64, "grille-strip", {
      c: 1.5,
      top: "c-hull",
      pos: [24, 0, -22],
    }),
    box(40, 16, -30, 30, "armour", {
      c: 3,
      top: "c-hull",
      bottom: true,
      taper: [0.8, 0.5, 0, 4],
      pos: [32, 0, -44],
    }),
    {
      g: "lathe",
      prof: [
        [4.5, 0],
        [4.5, 30],
        [3, 33],
        [0, 34],
      ],
      segs: 8,
      panel: "pipe",
      pos: [59, 6, -6],
    },
  ],
  window: [
    box(8, 16, 6, 56, "pilaster", { c: 2, top: "cap", pos: [0, 0, -12] }),
    {
      ...box(56, 4, 0, 46, "window", {
        c: 1,
        top: "c-trim",
        sideFit: true,
        bottom: true,
      }),
      pos: [32, 8, -7],
      rot: [-13, 0, 0],
    },
    box(60, 12, 6, 10, "trim-dark", { c: 1.5, pos: [32, 0, -10] }),
  ],
  console: [
    box(46, 16, 6, 22, "trim-face", {
      top: "console-top",
      taper: [1, 0.55, 0, -3.5],
      pos: [32, 0, -10],
    }),
    {
      ...box(40, 2, 0, 20, "screen-a", {
        sideFit: true,
        top: "c-black",
        bottom: true,
      }),
      pos: [32, 22, -19],
      rot: [-12, 0, 0],
    },
    box(60, 26, 6, 9, "trim-dark", { c: 1.5, pos: [32, 0, -14] }),
  ],
  mast: [
    cbox(12, 12, 3, 6, 70, "buttress", {
      c: 2,
      top: "cap",
      taper: [0.6, 0.6],
      pos: [32, 0, -14],
      sideFit: true,
    }),
    {
      ...box(18, 10, 0, 6, "trim-dark", {
        c: 1.5,
        top: "c-hull",
        bottom: "g-light",
      }),
      pos: [32, 68, -6],
      rot: [-24, 0, 0],
    },
    post(0, 20),
    tubeX(1.3, 64, "trim", [0, 18, -12], 5),
  ],
  tanks: [
    box(60, 24, 6, 12, "trim-dark", { c: 2, pos: [32, 0, -14] }),
    {
      g: "lathe",
      prof: [
        [9, 0],
        [9, 34],
        [7, 38],
        [0, 39],
      ],
      segs: 10,
      panel: "tank",
      rep: 2,
      pos: [18, 12, -14],
      smooth: true,
    },
    {
      g: "lathe",
      prof: [
        [9, 0],
        [9, 34],
        [7, 38],
        [0, 39],
      ],
      segs: 10,
      panel: "tank",
      rep: 2,
      pos: [46, 12, -14],
      smooth: true,
    },
    ngon(10.5, 10, 48, 53, "trim", { c: 1.5, pos: [18, 0, -14], bottom: true }),
    ngon(10.5, 10, 48, 53, "trim", { c: 1.5, pos: [46, 0, -14], bottom: true }),
  ],
  pipes: [
    tubeX(5, 64, "pipe", [0, 13, -18], 8),
    tubeX(3.4, 64, "pipe", [0, 22, -9], 8),
    tubeX(2, 64, "cable", [0, 9, -5], 6),
    box(8, 22, 6, 28, "trim-dark", { c: 2, pos: [16, 0, -13] }),
    box(8, 22, 6, 28, "trim-dark", { c: 2, pos: [48, 0, -13] }),
  ],
  crates: [
    box(26, 24, 6, 30, "crate", {
      c: 1.5,
      top: "crate",
      sideFit: true,
      pos: [16, 0, -14],
    }),
    box(22, 22, 6, 26, "crate", {
      c: 1.5,
      top: "crate",
      sideFit: true,
      pos: [46, 0, -15],
      rot: [0, 12, 0],
    }),
    box(20, 20, 30, 50, "crate", {
      c: 1.5,
      top: "crate",
      sideFit: true,
      pos: [17, 0, -15],
      rot: [0, -8, 0],
    }),
  ],
  barrier: [
    post(0, 40),
    {
      g: "plane",
      size: [58, 30],
      panel: "barrier",
      fx: true,
      pos: [32, 22, -12],
      rot: [90, 0, 0],
    },
    box(56, 5, 6, 8, "strip-energy", {
      top: "strip-energy",
      pos: [32, 0, -12],
      c: 0.4,
    }),
  ],
};
for (const [k, extra] of Object.entries(edges)) {
  def(
    `edge-${k}`,
    {
      group: "edge",
      core: ["rail", "low", "machine", "window", "console"].includes(k),
      size: [64, k === "mast" ? 76 : k === "machine" ? 64 : 56, 37],
      blocks: "drop",
      note: "deck edge bay",
    },
    [...kerb(64, k.length % 2 ? 0 : 64), ...extra],
  );
}
def(
  "edge-half",
  {
    group: "edge",
    core: true,
    size: [32, 6, 37],
    blocks: "drop",
    note: "half bay",
  },
  kerb(32, 32),
);
def(
  "edge-d-rail",
  {
    group: "edge",
    core: true,
    size: [DD, 24, 37],
    blocks: "drop",
    note: "railed bay for a 45 degree run",
  },
  [
    ...kerb(DD),
    post(0),
    post(D),
    tubeX(1.3, DD, "trim", [0, 21, -12], 5),
    tubeX(1.1, DD, "trim-accent", [0, 14, -12], 5),
  ],
);
def(
  "edge-d-low",
  {
    group: "edge",
    core: true,
    size: [DD, 14, 37],
    blocks: "drop",
    note: "low bay for a 45 degree run",
  },
  [
    ...kerb(DD, 16),
    box(84, 14, 6, 13, "trim-face", {
      c: 2.5,
      top: "grille-strip",
      pos: [D, 0, -13],
    }),
    box(80, 2.4, 6, 7, "strip-light", {
      top: "strip-light",
      pos: [D, 0, 0.5],
      c: 0.3,
    }),
  ],
);
def(
  "edge-d-machine",
  {
    group: "edge",
    core: false,
    size: [DD, 64, 50],
    blocks: "drop",
    note: "machine bay for a 45 degree run",
  },
  [
    ...kerb(DD, 32),
    box(70, 36, 6, 52, "machine-front", {
      c: 3.5,
      top: "machine-top",
      taper: [0.94, 0.72, 0, -3],
      pos: [D, 0, -18],
      sideFit: true,
    }),
    box(80, 42, 6, 14, "trim-dark", { c: 2.5, pos: [D, 0, -19] }),
    {
      g: "lathe",
      prof: [
        [5, 0],
        [5, 34],
        [3.4, 38],
        [0, 39],
      ],
      segs: 8,
      panel: "pipe",
      pos: [8, 6, -8],
    },
  ],
);
def(
  "edge-d-window",
  {
    group: "edge",
    core: false,
    size: [DD, 56, 40],
    blocks: "drop",
    note: "glazed bay for a 45 degree run",
  },
  [
    ...kerb(DD, 48),
    box(8, 16, 6, 56, "pilaster", { c: 2, top: "cap", pos: [0, 0, -12] }),
    box(8, 16, 6, 56, "pilaster", { c: 2, top: "cap", pos: [D, 0, -12] }),
    {
      ...box(38, 4, 0, 46, "window", {
        c: 1,
        top: "c-trim",
        sideFit: true,
        bottom: true,
      }),
      pos: [D / 2, 8, -7],
      rot: [-13, 0, 0],
    },
    {
      ...box(38, 4, 0, 46, "window", {
        c: 1,
        top: "c-trim",
        sideFit: true,
        bottom: true,
      }),
      pos: [D * 1.5, 8, -7],
      rot: [-13, 0, 0],
    },
    box(84, 12, 6, 10, "trim-dark", { c: 1.5, pos: [D, 0, -10] }),
  ],
);
def(
  "edge-d-half",
  {
    group: "edge",
    core: true,
    size: [D, 6, 37],
    blocks: "drop",
    note: "half bay for a 45 degree run",
  },
  kerb(D, 48),
);

// ---------------- outer hull (mass against a drop) ----------------
const hullBase = (len, u0 = 0) => [
  { g: "strip", prof: "bulwark", len, panel: "run", u0 },
  { g: "strip", prof: "skirt", len, panel: "armour", u0 },
  { g: "strip", prof: "under", len, panel: "armour", u0 },
];
const rib = (x) => ({
  g: "prism",
  shape: [
    "poly",
    [
      [-9, 58],
      [-13, 56],
      [-30, 14],
      [-52, -20],
      [-46, -26],
      [-22, 4],
      [-4, 44],
      [-2, 58],
    ],
  ],
  y: [-3, 3],
  c: 1,
  side: "trim",
  top: "c-trim",
  bottom: true,
  pos: [x, 0, 0],
  rot: [-90, -90, 0],
});
def(
  "hull-plain",
  {
    group: "hull",
    core: true,
    size: [64, 127, 59],
    blocks: "ridge",
    note: "outer hull bay",
  },
  hullBase(64),
);
def(
  "hull-rib",
  {
    group: "hull",
    core: true,
    size: [64, 127, 67],
    blocks: "ridge",
    note: "outer hull bay with a rib",
  },
  [...hullBase(64, 64), rib(32)],
);
def(
  "hull-light",
  {
    group: "hull",
    core: false,
    size: [64, 127, 59],
    blocks: "ridge",
    note: "outer hull bay with a lamp",
  },
  [
    ...hullBase(64, 32),
    { ...lens("energy", [0, 0, 0], 5), pos: [32, 36, -18.5], rot: [-72, 0, 0] },
    rib(4),
  ],
);
def(
  "hull-half",
  {
    group: "hull",
    core: true,
    size: [32, 127, 59],
    blocks: "ridge",
    note: "half bay",
  },
  hullBase(32, 16),
);
def(
  "hull-d-plain",
  {
    group: "hull",
    core: true,
    size: [DD, 127, 59],
    blocks: "ridge",
    note: "outer hull bay for a 45 degree run",
  },
  [...hullBase(DD), rib(D)],
);
def(
  "hull-d-half",
  {
    group: "hull",
    core: true,
    size: [D, 127, 59],
    blocks: "ridge",
    note: "half bay for a 45 degree run",
  },
  hullBase(D, 80),
);

// ---------------- doors ----------------
const jamb = (x, w) => [
  cbox(w, 46, 4, 0, 66, "buttress", {
    c: 3.5,
    top: "cap",
    taper: [1, 0.88],
    pos: [x, 0, 0],
    sideFit: true,
  }),
  cbox(w + 5, 52, 4, 0, 11, "trim-dark", { c: 2.5, pos: [x, 0, 0] }),
];
for (const [name, clear, hall] of [
  ["door-96", 96, 128],
  ["door-192", 192, 256],
]) {
  const jw = (hall - clear) / 2,
    jx = clear / 2 + jw / 2;
  const frame = [
    ...jamb(-jx, jw),
    ...jamb(jx, jw),
    box(clear, 40, 0, 0.9, "trim", { top: "trim-dark", c: 0.5 }),
    box(clear, 5, 0, 1.3, "hazard", { top: "hazard", pos: [0, 0, 20] }),
    box(clear, 5, 0, 1.3, "hazard", { top: "hazard", pos: [0, 0, -20] }),
  ];
  def(
    `${name}-open`,
    {
      group: "door",
      core: true,
      size: [hall, 66, 52],
      blocks: "jambs",
      note: `${clear} clear in a ${hall} hall`,
    },
    [...frame, lens("green", [-jx, 66, 0], 4), lens("green", [jx, 66, 0], 4)],
  );
  def(
    `${name}-barrier`,
    {
      group: "door",
      core: false,
      size: [hall, 66, 52],
      blocks: "jambs, a mission may block it",
      note: "energy barrier",
    },
    [
      ...frame,
      {
        g: "plane",
        size: [clear, 44],
        panel: "barrier",
        fx: true,
        repU: (clear / 96) * 2,
        pos: [0, 24, 0],
        rot: [90, 0, 0],
      },
      lens("energy", [-jx, 66, 0], 4),
      lens("energy", [jx, 66, 0], 4),
    ],
  );
  const leaf = clear * 0.3;
  def(
    `${name}-blast`,
    {
      group: "door",
      core: false,
      size: [hall, 66, 52],
      blocks: "jambs",
      note: "blast door, leaves half drawn",
    },
    [
      ...frame,
      box(leaf, 14, 0, 54, "door-blast", {
        c: 2,
        top: "trim",
        sideFit: true,
        pos: [-clear / 2 + leaf / 2 - 4, 0, 0],
      }),
      box(leaf, 14, 0, 54, "door-blast", {
        c: 2,
        top: "trim",
        sideFit: true,
        pos: [clear / 2 - leaf / 2 + 4, 0, 0],
      }),
      lens("warn", [-jx, 66, 0], 4),
      lens("warn", [jx, 66, 0], 4),
    ],
  );
  def(
    `${name}-shut`,
    {
      group: "door",
      core: true,
      size: [hall, 66, 52],
      blocks: "all of it",
      note: "shut",
    },
    [
      ...frame,
      box(clear / 2, 14, 0, 54, "door-blast", {
        c: 2,
        top: "trim",
        sideFit: true,
        pos: [-clear / 4, 0, 0],
      }),
      box(clear / 2, 14, 0, 54, "door-blast", {
        c: 2,
        top: "trim",
        sideFit: true,
        pos: [clear / 4, 0, 0],
      }),
      lens("red", [-jx, 66, 0], 4),
      lens("red", [jx, 66, 0], 4),
    ],
  );
}

// ---------------- floor inlays ----------------
const disc = (r, n, h, top, o = {}) => ({
  g: "prism",
  shape: ["ngon", r, n, o.turn || 0],
  y: [0, h],
  c: Math.min(1, h * 0.6),
  top,
  side: "trim",
  topMap: "world",
  topOff: [o.off, o.off],
  ...o,
});
def(
  "medallion-round",
  {
    group: "floor",
    core: true,
    size: [192, 1.4, 192],
    blocks: "no",
    note: "inlaid medallion",
  },
  [disc(95, 40, 1.4, "med-a", { off: 96 })],
);
def(
  "medallion-grand",
  {
    group: "floor",
    core: false,
    size: [320, 1.6, 320],
    blocks: "no",
    note: "flagship: large medallion for a main room",
  },
  [
    {
      g: "prism",
      shape: ["ngon", 160, 48, 0],
      y: [0, 1.6],
      c: 0.8,
      top: "med-a",
      side: "trim",
    },
  ],
);
def(
  "medallion-oct",
  {
    group: "floor",
    core: true,
    size: [186, 1.4, 186],
    blocks: "no",
    note: "inlaid glyph",
  },
  [disc(93, 8, 1.4, "med-b", { off: 96 })],
);
def(
  "ring-set",
  {
    group: "floor",
    core: true,
    size: [256, 1.8, 256],
    blocks: "no",
    note: "round set piece: rings, light ring, wedge plates",
  },
  [disc(127, 48, 1.8, "ring-set", { off: 128 })],
);
def(
  "pad",
  {
    group: "floor",
    core: true,
    size: [96, 3, 96],
    blocks: "no",
    note: "round pad",
  },
  [disc(47.5, 24, 3, "pad", { off: 48 })],
);
def(
  "hatch",
  {
    group: "floor",
    core: true,
    size: [96, 1, 96],
    blocks: "no",
    note: "recessed floor hatch",
  },
  [box(96, 96, 0, 1, "trim-dark", { top: "hatch", c: 0.5 })],
);
def(
  "hatch-big",
  {
    group: "floor",
    core: false,
    size: [192, 1, 192],
    blocks: "no",
    note: "vehicle lift hatch",
  },
  [box(192, 192, 0, 1.2, "trim-dark", { top: "hatch", c: 0.6 })],
);
def(
  "grille",
  {
    group: "floor",
    core: true,
    size: [128, 0.8, 128],
    blocks: "no",
    note: "floor grille plate",
  },
  [box(128, 128, 0, 0.8, "trim-dark", { top: "grille", c: 0.4 })],
);
def(
  "grating",
  {
    group: "floor",
    core: false,
    size: [128, 0.8, 128],
    blocks: "no",
    note: "open grating plate",
  },
  [box(128, 128, 0, 0.8, "trim-dark", { top: "grating", c: 0.4 })],
);
def(
  "emblem",
  {
    group: "floor",
    core: false,
    size: [96, 0.3, 96],
    blocks: "no",
    note: "painted insignia plate",
  },
  [box(96, 96, 0, 0.3, "c-floor-dark", { top: "emblem" })],
);
def(
  "cable-trunk",
  {
    group: "floor",
    core: false,
    size: [128, 3, 12],
    blocks: "no",
    note: "cable trunk along a floor",
  },
  [box(128, 12, 0, 3, "trim-dark", { top: "cable", c: 0.8 })],
);

// ---------------- props ----------------
def(
  "light-post",
  {
    group: "prop",
    core: true,
    size: [10, 40, 10],
    blocks: "yes",
    note: "lamp",
  },
  [
    {
      g: "lathe",
      prof: [
        [5, 0],
        [4.2, 3],
        [2.2, 5],
        [2.2, 31],
        [4.2, 33],
        [4.2, 38],
      ],
      segs: 8,
      panel: "trim",
      cap: "lens-light",
    },
  ],
);
def(
  "console",
  {
    group: "prop",
    core: true,
    size: [44, 34, 20],
    blocks: "yes",
    note: "console",
  },
  [
    box(44, 18, 0, 16, "trim-face", {
      top: "console-top",
      taper: [1, 0.55, 0, -4],
      c: 0,
    }),
    {
      ...box(38, 2, 0, 18, "screen-b", {
        sideFit: true,
        top: "c-black",
        bottom: true,
      }),
      pos: [0, 15, -8],
      rot: [-14, 0, 0],
    },
  ],
);
def(
  "stasis-cell",
  {
    group: "prop",
    core: false,
    size: [30, 46, 30],
    blocks: "yes",
    note: "flagship: stasis cell",
  },
  [
    ngon(15, 8, 0, 7, "trim", { c: 2, turn: 22.5 }),
    {
      g: "lathe",
      prof: [
        [10, 7],
        [11.5, 13],
        [11.5, 34],
        [8, 42],
        [0, 45],
      ],
      segs: 10,
      panel: "tank",
      smooth: true,
      rep: 2,
    },
    ngon(12.5, 8, 33, 36, "trim", { c: 1, turn: 22.5, bottom: true }),
  ],
);
def(
  "core",
  {
    group: "prop",
    core: false,
    size: [100, 150, 100],
    blocks: "no",
    note: "flagship: crystal core hung in a shaft",
  },
  [
    {
      g: "lathe",
      prof: [
        [0, -70],
        [26, -14],
        [30, 18],
        [12, 62],
        [0, 78],
      ],
      segs: 6,
      panel: "g-energy",
      smooth: false,
    },
    {
      g: "lathe",
      prof: [
        [44, -4],
        [50, -4],
        [50, 4],
        [44, 4],
      ],
      segs: 16,
      panel: "trim",
    },
    {
      g: "lathe",
      prof: [
        [36, -40],
        [40, -40],
        [40, -34],
        [36, -34],
      ],
      segs: 16,
      panel: "trim-accent",
    },
    { ...box(74, 6, 0, 5, "trim", { c: 1.5, bottom: true }), pos: [87, -2, 0] },
    {
      ...box(74, 6, 0, 5, "trim", { c: 1.5, bottom: true }),
      pos: [-87, -2, 0],
    },
    { ...box(6, 74, 0, 5, "trim", { c: 1.5, bottom: true }), pos: [0, -2, 87] },
    {
      ...box(6, 74, 0, 5, "trim", { c: 1.5, bottom: true }),
      pos: [0, -2, -87],
    },
    {
      g: "plane",
      size: [30, 300],
      panel: "beam",
      fx: true,
      pos: [0, -150, 0],
      rot: [90, 0, 0],
    },
    {
      g: "plane",
      size: [30, 300],
      panel: "beam",
      fx: true,
      pos: [0, -150, 0],
      rot: [90, 90, 0],
    },
  ],
);
def(
  "server",
  {
    group: "prop",
    core: false,
    size: [26, 40, 44],
    blocks: "yes",
    note: "research: rack",
  },
  [
    box(24, 42, 0, 40, "machine-front", {
      c: 2,
      top: "machine-top",
      sideFit: true,
    }),
    box(28, 46, 0, 5, "trim-dark", { c: 1.5 }),
  ],
);
def(
  "tank-big",
  {
    group: "prop",
    core: false,
    size: [40, 58, 40],
    blocks: "yes",
    note: "research: specimen tank",
  },
  [
    ngon(20, 10, 0, 9, "trim", { c: 2.5 }),
    {
      g: "lathe",
      prof: [
        [15, 9],
        [15, 46],
      ],
      segs: 12,
      panel: "tank",
      smooth: true,
      rep: 3,
    },
    ngon(18, 10, 46, 54, "trim", { c: 2.5, bottom: true }),
    ngon(8, 8, 54, 58, "trim-accent", { c: 1.5 }),
  ],
);
def(
  "holo-table",
  {
    group: "prop",
    core: false,
    size: [60, 50, 60],
    blocks: "yes",
    note: "research: projection table",
  },
  [
    ngon(30, 8, 0, 12, "trim-face", {
      c: 2.5,
      top: "pad",
      turn: 22.5,
      taper: [0.9, 0.9],
    }),
    {
      g: "lathe",
      prof: [
        [4, 13],
        [22, 46],
      ],
      segs: 8,
      panel: "beam",
      fx: true,
    },
    {
      g: "lathe",
      prof: [
        [14, 30],
        [0, 44],
      ],
      segs: 6,
      panel: "g-energy",
      fx: true,
    },
  ],
);
def(
  "lab-panel",
  {
    group: "prop",
    core: false,
    size: [64, 58, 20],
    blocks: "yes",
    note: "research: leaning glazed panel round a set piece",
  },
  [
    box(10, 18, 0, 58, "pilaster", {
      c: 2.5,
      top: "cap",
      pos: [-32, 0, 0],
      sideFit: true,
    }),
    {
      ...box(56, 4, 0, 50, "window", {
        c: 1,
        top: "c-trim",
        sideFit: true,
        bottom: true,
      }),
      pos: [0, 6, 3],
      rot: [-16, 0, 0],
    },
    box(58, 14, 0, 7, "trim-dark", { c: 2, pos: [0, 0, 0] }),
  ],
);
def(
  "crates",
  {
    group: "prop",
    core: true,
    size: [60, 50, 34],
    blocks: "yes",
    note: "crate stack",
  },
  [
    box(28, 28, 0, 26, "crate", {
      c: 1.5,
      top: "crate",
      sideFit: true,
      pos: [-14, 0, 0],
    }),
    box(24, 24, 0, 22, "crate", {
      c: 1.5,
      top: "crate",
      sideFit: true,
      pos: [15, 0, 2],
      rot: [0, 14, 0],
    }),
    box(22, 22, 26, 46, "crate", {
      c: 1.5,
      top: "crate",
      sideFit: true,
      pos: [-12, 0, -1],
      rot: [0, -10, 0],
    }),
  ],
);
def(
  "ammo-rack",
  {
    group: "prop",
    core: false,
    size: [52, 20, 24],
    blocks: "yes",
    note: "military: shell rack",
  },
  [
    box(50, 22, 0, 18, "trim-face", { c: 1.5, top: "ammo", topTurn: 0 }),
    box(54, 26, 0, 4, "trim-dark", { c: 1 }),
  ],
);
def(
  "lamp-mast",
  {
    group: "prop",
    core: false,
    size: [14, 72, 14],
    blocks: "yes",
    note: "military: sodium flood lamp",
  },
  [
    cbox(12, 12, 3, 0, 66, "buttress", {
      c: 2,
      top: "cap",
      taper: [0.5, 0.5],
      sideFit: true,
    }),
    cbox(16, 16, 4, 0, 8, "trim-dark", { c: 2 }),
    {
      ...box(20, 12, 0, 6, "trim-dark", {
        c: 1.5,
        top: "c-hull",
        bottom: "g-light",
      }),
      pos: [0, 64, 8],
      rot: [-26, 0, 0],
    },
  ],
);
def(
  "pipe-span",
  {
    group: "prop",
    core: false,
    size: [256, 24, 40],
    blocks: "no",
    note: "pipes slung beside a bridge",
  },
  [
    tubeX(9, 256, "pipe", [-128, 0, -10], 10),
    tubeX(6, 256, "pipe", [-128, 3, 8], 8),
    tubeX(2.4, 256, "cable", [-128, 10, 18], 6),
    {
      ...box(10, 44, -12, 14, "trim-dark", { c: 2, bottom: true }),
      pos: [-96, 0, 2],
      rep: { n: 4, d: [64, 0, 0] },
    },
  ],
);
def(
  "gantry",
  {
    group: "prop",
    core: false,
    size: [396, 86, 30],
    blocks: "legs only",
    note: "military: crane gantry across a 384 bay",
  },
  [
    cbox(12, 16, 3, 0, 76, "buttress", { sideFit: true, pos: [-190, 0, 0] }),
    cbox(12, 16, 3, 0, 76, "buttress", { sideFit: true, pos: [190, 0, 0] }),
    box(392, 9, 76, 86, "hazard", {
      c: 1.5,
      top: "rail",
      bottom: true,
      pos: [0, 0, 0],
    }),
    box(34, 26, 66, 78, "machine-front", {
      c: 2,
      top: "machine-top",
      bottom: true,
      sideFit: true,
      pos: [60, 0, 0],
    }),
    {
      g: "lathe",
      prof: [
        [1.2, 40],
        [1.2, 66],
      ],
      segs: 5,
      panel: "trim",
      pos: [60, 0, 0],
    },
    box(10, 10, 34, 40, "hazard", { c: 1.5, bottom: true, pos: [60, 0, 0] }),
    lens("warn", [-190, 76, 0], 4),
    lens("warn", [190, 76, 0], 4),
  ],
);
def(
  "pylon",
  {
    group: "outside",
    core: false,
    size: [30, 104, 30],
    blocks: "yes",
    note: "military: perimeter pylon",
  },
  [
    cbox(26, 26, 6, 0, 84, "buttress", {
      c: 3,
      top: "cap",
      taper: [0.55, 0.55],
      sideFit: true,
    }),
    cbox(32, 32, 7, 0, 12, "trim-dark", { c: 3 }),
    {
      g: "lathe",
      prof: [
        [1.2, 84],
        [0.8, 104],
      ],
      segs: 5,
      panel: "trim",
    },
    lens("red", [0, 84, 0], 5),
    {
      ...box(16, 10, 0, 5, "trim-dark", { c: 1.5, bottom: "g-light" }),
      pos: [0, 70, 12],
      rot: [-30, 0, 0],
    },
  ],
);
def(
  "emergency-lamp",
  {
    group: "prop",
    core: false,
    size: [10, 22, 10],
    blocks: "yes",
    note: "dim: emergency lamp",
  },
  [
    {
      g: "lathe",
      prof: [
        [5, 0],
        [4, 3],
        [2, 5],
        [2, 16],
        [4, 18],
        [4, 22],
      ],
      segs: 8,
      panel: "trim-dark",
      cap: "lens-red",
    },
  ],
);

// ---------------- mass top dressing (stands on the mass top, origin at its surface) ----------------
const plate = (name, pts, off, ang, h = 2.6) =>
  def(
    name,
    {
      group: "top",
      core: name < "hull-plate-d",
      size: [0, h, 0],
      blocks: "no",
      note: "raised hull plate, any angle",
    },
    [
      {
        g: "prism",
        shape: ["poly", pts],
        y: [0, h],
        c: 1.2,
        top: "hull",
        side: "trim-dark",
        topMap: "world",
        topOff: off,
        topAng: ang,
      },
    ],
  );
plate(
  "hull-plate-a",
  [
    [-120, -40],
    [-40, -120],
    [90, -120],
    [130, -80],
    [130, 10],
    [60, 80],
    [-120, 80],
  ],
  [190, 128],
  0,
);
plate(
  "hull-plate-b",
  [
    [-80, -60],
    [40, -60],
    [100, 0],
    [100, 70],
    [-20, 70],
    [-80, 10],
  ],
  [100, 100],
  0,
  3.4,
);
plate(
  "hull-plate-c",
  [
    [-150, -24],
    [110, -24],
    [150, 16],
    [150, 30],
    [-120, 30],
    [-150, 0],
  ],
  [190, 60],
  0,
  2,
);
plate(
  "hull-plate-d",
  [
    [-50, -20],
    [-20, -50],
    [30, -50],
    [50, -30],
    [50, 30],
    [20, 50],
    [-30, 50],
    [-50, 20],
  ],
  [300, 190],
  0,
  4,
);
plate(
  "hull-plate-e",
  [
    [-100, -70],
    [-30, -70],
    [40, 0],
    [100, 0],
    [100, 60],
    [10, 60],
    [-60, -10],
    [-100, -10],
  ],
  [130, 150],
  0,
  3,
);
plate(
  "hull-plate-f",
  [
    [-70, -30],
    [-10, -90],
    [60, -20],
    [60, 40],
    [-70, 40],
  ],
  [250, 120],
  0,
  2.2,
);
plate(
  "hull-plate-g",
  [
    [-52, -16],
    [36, -16],
    [52, 0],
    [52, 16],
    [-40, 16],
    [-52, 4],
  ],
  [120, 200],
  0,
  2.4,
);
plate(
  "hull-plate-h",
  [
    [-30, 0],
    [0, -30],
    [30, 0],
    [0, 30],
  ],
  [320, 70],
  0,
  3.2,
);
def(
  "roof-fan",
  {
    group: "top",
    core: true,
    size: [60, 7, 60],
    blocks: "no",
    note: "fan housing",
  },
  [ngon(30, 12, 0, 7, "trim-dark", { c: 2, top: "fan" })],
);
def(
  "roof-hatch",
  { group: "top", core: true, size: [48, 3, 48], blocks: "no", note: "hatch" },
  [box(48, 48, 0, 3, "trim-dark", { c: 1, top: "hatch-s" })],
);
def(
  "roof-duct",
  {
    group: "top",
    core: true,
    size: [160, 11, 18],
    blocks: "no",
    note: "duct run",
  },
  [
    box(160, 16, 0, 10, "trim-dark", { c: 2.5, top: "grille-strip" }),
    box(22, 22, 0, 12, "trim-face", { c: 2.5, top: "cap", pos: [-80, 0, 0] }),
    box(22, 22, 0, 12, "trim-face", { c: 2.5, top: "cap", pos: [80, 0, 0] }),
  ],
);
def(
  "roof-fins",
  {
    group: "top",
    core: false,
    size: [64, 14, 44],
    blocks: "no",
    note: "cooling fins",
  },
  [
    {
      ...box(4, 44, 0, 14, "trim-accent", { c: 1.5, top: "c-accent" }),
      pos: [-28, 0, 0],
      rep: { n: 8, d: [8, 0, 0] },
    },
    box(68, 48, 0, 3, "trim-dark", { c: 1 }),
  ],
);
def(
  "roof-antenna",
  {
    group: "top",
    core: false,
    size: [16, 70, 16],
    blocks: "no",
    note: "antenna",
  },
  [
    {
      g: "lathe",
      prof: [
        [7, 0],
        [5, 5],
        [1.4, 8],
        [0.8, 68],
        [0, 70],
      ],
      segs: 6,
      panel: "trim",
    },
    {
      g: "lathe",
      prof: [
        [0.5, 40],
        [9, 46],
      ],
      segs: 10,
      panel: "trim-accent",
    },
  ],
);
def(
  "roof-pipes",
  {
    group: "top",
    core: false,
    size: [192, 9, 22],
    blocks: "no",
    note: "pipe run",
  },
  [
    tubeX(3.4, 192, "pipe", [-96, 5, -6], 8),
    tubeX(3.4, 192, "pipe", [-96, 5, 3], 8),
    tubeX(1.8, 192, "cable", [-96, 3, 9.5], 6),
    {
      ...box(8, 26, 0, 9, "trim-dark", { c: 1.5 }),
      pos: [-72, 0, 1],
      rep: { n: 4, d: [48, 0, 0] },
    },
  ],
);

// ---------------- outside ----------------
const axisX = [0, 0, -90];
def(
  "engine",
  {
    group: "outside",
    core: false,
    size: [330, 140, 140],
    blocks: "no",
    note: "flagship: main engine. The plume is an effect, not part of the model",
  },
  [
    {
      g: "lathe",
      prof: [
        [30, 0],
        [58, 16],
        [66, 44],
        [66, 150],
        [56, 178],
        [62, 190],
        [62, 232],
        [50, 256],
        [47, 256],
      ],
      segs: 16,
      panel: "armour",
      rep: 4,
      rot: axisX,
      cap: "nozzle",
    },
    {
      g: "lathe",
      prof: [
        [66.5, 60],
        [70, 62],
        [70, 74],
        [66.5, 76],
      ],
      segs: 16,
      panel: "trim",
      rot: axisX,
    },
    {
      g: "lathe",
      prof: [
        [66.5, 126],
        [70, 128],
        [70, 140],
        [66.5, 142],
      ],
      segs: 16,
      panel: "trim",
      rot: axisX,
    },
    {
      g: "lathe",
      prof: [
        [62.5, 200],
        [66, 204],
        [66, 222],
        [62.5, 226],
      ],
      segs: 16,
      panel: "trim-accent",
      rot: axisX,
    },
    ...[0, 90, 180, 270].map((a) => ({
      g: "prism",
      shape: [
        "poly",
        [
          [40, 60],
          [150, 66],
          [200, 92],
          [150, 100],
          [60, 86],
        ],
      ],
      y: [-4, 4],
      c: 1.5,
      top: "fin",
      side: "trim",
      bottom: "fin",
      rot: [a + 45, 0, 0],
    })),
    {
      g: "plane",
      size: [84, 300],
      panel: "plume",
      fx: true,
      pos: [404, 0, 0],
      rot: [0, 90, 0],
    },
    {
      g: "plane",
      size: [84, 300],
      panel: "plume",
      fx: true,
      pos: [404, 0, 0],
      rot: [0, 90, 90],
    },
    {
      g: "plane",
      size: [40, 150],
      panel: "plume",
      fx: true,
      pos: [330, 0, 0],
      rot: [0, 90, 45],
    },
  ],
);
const crescent = [];
for (let k = 0; k <= 10; k++) {
  const t = k / 10;
  crescent.push([t * 400, -150 * Math.sin(t * 1.5) ** 1.3 - 10]);
}
for (let k = 10; k >= 0; k--) {
  const t = k / 10;
  crescent.push([
    t * 400 - (1 - t) * 0,
    -150 * Math.sin(t * 1.5) ** 1.3 + 78 * (1 - t) ** 0.8 + 14,
  ]);
}
def(
  "fin",
  {
    group: "outside",
    core: false,
    size: [400, 22, 240],
    blocks: "no",
    handed: "pair with fin-r",
    note: "flagship: hull fin",
  },
  [
    {
      g: "prism",
      shape: ["poly", crescent],
      y: [-14, 4],
      c: 2.5,
      top: "fin",
      side: "trim",
      bottom: "c-hull",
    },
    {
      g: "prism",
      shape: ["poly", crescent.map(([x, z]) => [x * 0.55 + 14, z * 0.55 + 14])],
      y: [4, 9],
      c: 2,
      top: "c-accent",
      side: "trim-accent",
    },
  ],
);
def(
  "fin-r",
  {
    group: "outside",
    core: false,
    size: [400, 22, 240],
    blocks: "no",
    handed: "pair with fin",
    note: "flagship: hull fin, other hand",
  },
  [
    {
      g: "prism",
      shape: ["poly", crescent.map(([x, z]) => [x, -z])],
      y: [-14, 4],
      c: 2.5,
      top: "fin",
      side: "trim",
      bottom: "c-hull",
    },
    {
      g: "prism",
      shape: [
        "poly",
        crescent.map(([x, z]) => [x * 0.55 + 14, -(z * 0.55 + 14)]),
      ],
      y: [4, 9],
      c: 2,
      top: "c-accent",
      side: "trim-accent",
    },
  ],
);
def(
  "dome",
  {
    group: "outside",
    core: false,
    size: [170, 96, 170],
    blocks: "no",
    note: "flagship: observatory dome",
  },
  [
    {
      g: "lathe",
      prof: [
        [70, -40],
        [84, -10],
        [84, 8],
        [72, 14],
      ],
      segs: 20,
      panel: "armour",
      rep: 4,
    },
    {
      g: "lathe",
      prof: [
        [72, 14],
        [68, 40],
        [52, 62],
        [28, 76],
        [0, 80],
      ],
      segs: 20,
      panel: "glass",
      smooth: true,
      rep: 10,
    },
    {
      g: "lathe",
      prof: [
        [86, -2],
        [92, 0],
        [92, 6],
        [86, 8],
      ],
      segs: 20,
      panel: "trim",
    },
    ...[0, 72, 144, 216, 288].map((a) => ({
      ...box(10, 30, 8, 30, "pilaster", {
        c: 2,
        top: "cap",
        taper: [0.8, 0.5, 0, -6],
        sideFit: true,
      }),
      pos: [
        Math.sin((a * Math.PI) / 180) * 86,
        0,
        Math.cos((a * Math.PI) / 180) * 86,
      ],
      rot: [0, a, 0],
    })),
  ],
);
def(
  "dock-arm",
  {
    group: "outside",
    core: false,
    size: [330, 40, 70],
    blocks: "no",
    note: "docking arm",
  },
  [
    box(300, 22, -18, 0, "armour", {
      c: 3,
      top: "trim-dark",
      bottom: true,
      pos: [150, 0, 0],
    }),
    tubeX(4, 300, "pipe", [0, 3, -7], 8),
    tubeX(2.4, 300, "cable", [0, 2, 6], 6),
    cbox(64, 64, 14, -24, 6, "buttress", {
      c: 3,
      top: "pad",
      sideFit: true,
      bottom: true,
      pos: [310, 0, 0],
    }),
    {
      ...box(10, 30, -22, 12, "trim", { c: 2, bottom: true }),
      pos: [60, 0, 0],
      rep: { n: 4, d: [60, 0, 0] },
    },
    lens("warn", [150, 12, 0], 3),
    lens("warn", [270, 12, 0], 3),
  ],
);

export const PIECES = P;
