// The pieces where two floors of different height meet, and the sides of ramps, in the form pieces.js uses.
// x runs along the edge and +z is the lower floor. The origin is on the edge, at the height of the lower floor.
// The ground is low up to the edge and at its full height 8 elmos behind it, or 5.7 on a slanted edge.
// The engine cuts every square of the ground along the same diagonal. So on the slanted edges that run the other way, teeth of ground stick out up to 5.7 in front of the edge.
// It also blends the light on the ground from point to point, which makes scallops up to 17 behind the edge. The face and the lip reach over both.
import { corner, D, DD, KINDS } from "./pieces.js";

export const STEP_H = 32;
// How far the lip reaches over the higher floor, and over a ramp. A ramp of 128 with a lip on both sides keeps 104 for units.
export const LIP = 17,
  RAMP_LIP = 12;
// How far in front of the edge the face stands.
const OUT = 5;

// The ways to show an edge that the pictures compare. The last one is the design.
export const LOOKS = {
  rim: {},
  plate: { plate: true },
  bright: { bright: true },
  lamps: { lamps: true },
  lit: { litTop: true },
  shade: { bright: true, shade: 0.6 },
  stripes: { stripes: true },
  tone: { bright: true, shade: 0.6, tone: 0.16 },
  accent: { bright: true, shade: 0.65, tone: 0.16, nose: "trim-accent" },
  white: { bright: true, shade: 0.65, tone: 0.16, nose: "c-white" },
  yellow: { bright: true, shade: 0.65, tone: 0.16, nose: "c-hazard" },
  design: {
    bright: true,
    lamps: true,
    shade: 0.65,
    tone: 0.16,
    nose: "c-hazard",
  },
};

const H = STEP_H,
  // across each profile: [offset towards the lower floor, height, place across the panel]
  foot = [
    [OUT + 8, 0, 0],
    [OUT + 8, 4, 5],
    [OUT + 5, 7, 10],
    [OUT, 7, 17],
  ],
  face = [
    [OUT, 5, 60],
    [OUT, H - 8, 24],
  ],
  // The same face down past the lower floor, for a ramp to bury.
  deepFace = [
    [OUT, -6, 64],
    [OUT, H - 8, 24],
  ],
  // The lip of a wall has a dark groove along its middle. This one is a plain bright plate, so that a step looks unlike a wall.
  brightLip = (deep, out = OUT) => [
    [out, H - 8, 20],
    [out + 6, H - 8, 26],
    [out + 8, H - 6, 29],
    [out + 8, H, 34],
    [out + 6, H + 2, 82],
    [(out + 6 - deep + 1) / 2, H + 2, 91],
    [-deep + 1, H + 2, 84],
    [-deep, H + 1, 83],
    [-deep, H - 4, 82],
  ],
  lipOf = (deep, out = OUT) => [
    [out, H - 8, 20],
    [out + 6, H - 8, 26],
    [out + 8, H - 6, 29],
    [out + 8, H, 34],
    [out + 6, H + 2, 38],
    [out + 2, H + 2, 49],
    [out + 1, H + 1, 60],
    [-deep + 5, H + 1, 80],
    [-deep + 4, H + 2, 82],
    [-deep + 1, H + 2, 90],
    [-deep, H + 1, 92],
    [-deep, H - 4, 96],
  ],
  // The side of a ramp on the lower floor leans out over the slope of the ground.
  rampFoot = [
    [16, 0, 0],
    [16, 1, 4],
    [15, 2, 6],
    [8, 2, 14],
  ],
  leaning = [
    [12, -6, 64],
    [9, H - 8, 24],
  ];
const noseProf = (out) => [
  [out + 8.3, H - 3, 1],
  [out + 8.3, H + 0.2, 3],
  [out + 6.2, H + 2.4, 4],
  [out + 0.5, H + 2.4, 7],
];
const strip = (prof, panel, len, o = {}) => ({
  g: "strip",
  prof,
  panel,
  len,
  ...o,
});
const prism = (shape, y0, y1, side, o = {}) => ({
  g: "prism",
  shape,
  y: [y0, y1],
  side,
  ...o,
});
const box = (w, d, ...rest) => prism(["box", w, d], ...rest);
const oct = (r, ...rest) => prism(["ngon", r, 8, 22.5], ...rest);
const post = (high) => [
  prism(["cbox", 22, 22, 5], -4, high, "buttress", {
    c: 2.5,
    top: "cap",
    sideFit: true,
  }),
  oct(3.2, 0, 1.2, "trim", { c: 0.6, top: "lens-light", pos: [0, high, 0] }),
];

export function levelPieces(look) {
  const P = {},
    lipFor = look.bright ? brightLip : lipOf,
    lip = lipFor(LIP);
  const def = (name, size, note, parts) => {
    P[name] = { group: "level", core: true, size, blocks: "step", note, parts };
  };
  // What lies on the lip. The strip along its outer edge is on the high side only, like the edge of a stair.
  const stripes = (len) =>
    look.stripes
      ? [
          box(len, 14, H + 2, H + 2.4, "hazard", {
            top: "hazard",
            pos: [len / 2, 0, -5],
          }),
        ]
      : [];
  const nose = (len, prof = noseProf(OUT), o = {}) =>
    look.nose ? [strip(prof, look.nose, len, o)] : [];
  const run = (len, u0 = 0) => [
    strip(foot, "run", len, { u0 }),
    strip(face, "armour", len, { u0 }),
    strip(lip, "run", len, { u0 }),
    ...stripes(len),
    ...nose(len),
  ];
  // A lamp under the lip shines down the face. litTop puts one on top of the lip as well.
  const lamp = (at, long) => {
    const parts = [];
    if (look.lamps)
      parts.push(
        box(long + 6, 5, H - 13, H - 8, "trim-dark", {
          c: 1,
          pos: [at, 0, OUT + 2],
          bottom: true,
        }),
        box(long, 2, H - 12, H - 9, "strip-light", {
          pos: [at, 0, OUT + 4.6],
          noTop: true,
          sideFit: true,
          bottom: "strip-light",
        }),
      );
    if (look.litTop)
      parts.push(
        box(long, 3, H + 1, H + 2.6, "strip-light", {
          top: "strip-light",
          pos: [at, 0, -3],
          c: 0.3,
        }),
      );
    return parts;
  };
  const size = (len) => [len, H + 2, 20];
  def("ledge-plain", size(64), "straight bay", run(64));
  def("ledge-light", size(64), "straight bay with a lamp under the lip", [
    ...run(64, 64),
    ...lamp(32, 36),
  ]);
  def("ledge-half", size(32), "half bay", run(32, 32));
  def("ledge-d-plain", size(DD), "bay for a 45 degree run", run(DD));
  def("ledge-d-light", size(DD), "the same with a lamp", [
    ...run(DD, 32),
    ...lamp(D, 54),
  ]);
  def("ledge-d-half", size(D), "half bay for a 45 degree run", run(D, 16));
  for (const io of ["in", "out"])
    for (const [k1, k2, turn, nm] of KINDS)
      def(
        `ledge-corner-${io}-${nm}`,
        size(64),
        `${io}ward corner, ${turn} degree turn`,
        corner("ledge", io, k1, k2, turn, [
          [foot, "run"],
          [face, "armour"],
          [lip, "run"],
          ...(look.nose ? [[noseProf(OUT), look.nose]] : []),
        ]),
      );
  // The sides of a ramp. "up" has the ramp on its left and goes up it, "down" the other way. Both have their origin at the low end.
  // A ramp that stands on the lower floor has a sloping side. One that is cut into the higher floor has a level one.
  const lower = (prof) => prof.map(([o, y, t]) => [o, y - H, t]);
  for (const [kind, len] of [
    ["o", 128],
    ["d", 3 * D],
  ])
    for (const [way, x, y, rise] of [
      ["up", 0, 0, H / len],
      ["down", -len, H, -H / len],
    ]) {
      const at = { pos: [x, y, 0], rise };
      def(
        `ramp-stand-${kind}-${way}`,
        size(len),
        "side of a ramp on the lower floor",
        [
          strip(rampFoot, "run", len, { pos: [x, 0, 0] }),
          strip(lower(leaning), "armour", len, at),
          strip(lower(lipFor(RAMP_LIP)), "run", len, at),
          ...nose(len, lower(noseProf(OUT)), at),
        ],
      );
      def(
        `ramp-cut-${kind}-${way}`,
        size(len),
        "side of a ramp cut into the higher floor",
        [
          strip(deepFace, "armour", len, { pos: [x, 0, 0] }),
          strip(lip, "run", len, { pos: [x, 0, 0] }),
          ...nose(len, noseProf(OUT), { pos: [x, 0, 0] }),
        ],
      );
    }
  def(
    "ledge-post-tall",
    [22, H + 13, 22],
    "post at the end of a ledge",
    post(H + 11),
  );
  def("ledge-post-low", [22, 13, 22], "post at the end of a lip", post(12));
  def(
    "wall-step",
    [34, H + 63, 34],
    "pier between a wall and the same wall one step higher",
    [
      oct(14, 0, H + 63, "buttress", { c: 3, top: "cap", sideFit: true }),
      ...[0, H].flatMap((y) => [
        oct(17, y, y + 9, "trim-dark", { c: 2.5, bottom: true }),
        oct(16, y + 44, y + 50, "trim", { c: 1.5, bottom: true }),
      ]),
    ],
  );
  return P;
}

// The same edges for a step in a roof. Nobody walks there, so it is as plain as the top of a wall.
export function roofPieces() {
  return Object.fromEntries(
    Object.entries(levelPieces(LOOKS.rim))
      .filter(([name]) => name.startsWith("ledge-") && !name.includes("post"))
      .map(([name, p]) => [name.replace("ledge", "roof"), p]),
  );
}

// Puts the sides and the four posts of each ramp.
export function placeRamps(ramps, cell, put) {
  for (const r of ramps) {
    const l = Math.hypot(...r.dir),
      [dx, dz] = r.dir.map((v) => v / l),
      kind = r.dir[0] && r.dir[1] ? "d" : "o",
      turn = (Math.atan2(-dz, dx) * 180) / Math.PI,
      w = r.width / 2;
    if (Math.abs(r.length - (kind === "o" ? 128 : 3 * D)) > 1)
      throw new Error("the sides of ramps come in one length");
    // across is above 0 on the right of the way up
    const at = (along, across) => [
      r.low[0] * cell + dx * along - dz * across,
      r.low[1] * cell + dz * along + dx * across,
    ];
    const name = `ramp-${r.cut ? "cut" : "stand"}-${kind}`,
      low = { y: r.from };
    put(`${name}-up`, ...at(0, r.cut ? -w : w), turn, low);
    put(`${name}-down`, ...at(0, r.cut ? w : -w), turn + 180, low);
    for (const s of [-w, w]) {
      put(`ledge-post-${r.cut ? "tall" : "low"}`, ...at(0, s), turn, low);
      put(`ledge-post-${r.cut ? "low" : "tall"}`, ...at(r.length, s), turn, {
        y: r.cut ? r.to : r.from,
      });
    }
  }
}
