// The test room of issue #7488: where everything stands, and the tables that the gadgets read.
// Shapes are in squares of 64 elmos, places in elmos. x is east and z is south.
import {
  CELL,
  diag,
  findChains,
  makeGrid,
  placeChains,
  rect,
  ST,
} from "../indoor-kit/world.js";

export const SQUARES = 64;
export const MAP = SQUARES * CELL;
export const FLOOR = 400;
export const DROP = 20;
export const MASS = 48;
export const CEILING = 57;
const at = (squares) => squares * CELL;

// ---------------- door lanes ----------------
/** The line that every door in a lane stands on. */
export const LANE_Z = 3456;
const LANES = [
  { id: 1, what: "open frame of 96", clear: 96, frame: true },
  { id: 2, what: "shut leaf that blocks as a feature", leaf: "leaf-14" },
  {
    id: 3,
    what: "the same, with blocking set again at frame 31",
    leaf: "leaf-14",
  },
  {
    id: 4,
    what: "ridge of one row at 48, leaf 14 thick",
    ridge: "row",
    height: 48,
    model: "shut-14",
  },
  {
    id: 5,
    what: "ridge of 48 with a flat top 24 wide, leaf 40 thick",
    ridge: "flat",
    height: 48,
    model: "shut-40",
  },
  {
    id: 6,
    what: "barrier, one row at 16",
    ridge: "row",
    height: 16,
    model: "sill-16",
  },
  {
    id: 7,
    what: "barrier, one row at 24",
    ridge: "row",
    height: 24,
    model: "sill-24",
  },
  {
    id: 8,
    what: "one row at 48, falling to the right",
    ridge: "falling",
    height: 48,
  },
  {
    id: 9,
    what: "one row at 48, falling to the left",
    ridge: "rising",
    height: 48,
  },
  {
    id: 10,
    what: "flat top 24 wide at 48, falling to the right",
    ridge: "falling-flat",
    height: 48,
  },
  {
    id: 11,
    what: "open frame of 192",
    clear: 192,
    hall: 256,
    frame: true,
  },
  {
    id: 13,
    what: "open cargo door of 320",
    clear: 320,
    hall: 384,
    frame: true,
  },
  { id: 12, what: "wall bays with no ridge, not blocking", bays: true },
];
{
  let square = 1;
  for (const lane of LANES) {
    lane.hall ??= 128;
    lane.x0 = at(square);
    lane.x1 = lane.x0 + lane.hall;
    lane.x = (lane.x0 + lane.x1) / 2;
    lane.z = LANE_Z;
    lane.north = at(49);
    lane.south = at(59);
    square += lane.hall / CELL + 1;
  }
}

export { LANES };

const LANES_END = LANES.at(-1).x1 / CELL + 1;

// ---------------- the shapes ----------------
/** Station A: two closed rooms, a hall with a door, and a wide way out to the south. */
const ROOM_1 = [
  [21, 18],
  [26, 18],
  [26, 26],
  [18, 26],
  [18, 21],
];
const A = { x0: 17, z0: 17, x1: 39, z1: 27 };
const ops = [
  { s: "mass", pts: rect(A.x0, A.z0, A.x1, A.z1) },
  { s: "floor", pts: ROOM_1 },
  { s: "floor", pts: rect(30, 18, 38, 26) },
  { s: "floor", pts: rect(26, 21, 30, 23) },
  { s: "floor", pts: rect(32, 26, 36, 27) },
  // B: three walls with solid behind, straight and at 45 degrees both ways.
  { s: "mass", pts: rect(45, 4, 55, 5) },
  { s: "mass", pts: diag(46, 9, 52, 15, 0.5) },
  { s: "mass", pts: diag(62, 9, 56, 15, 0.5) },
  // C: the lanes.
  { s: "mass", pts: rect(0, 49, LANES_END, 59) },
  ...LANES.map((l) => ({
    s: "floor",
    pts: rect(l.x0 / CELL, 49, l.x1 / CELL, 59),
  })),
  // D: a deck over a drop, with a bridge to the land in the east.
  { s: "void", pts: rect(2, 31, 22, 46) },
  { s: "floor", pts: rect(5, 34, 13, 42) },
  { s: "floor", pts: rect(13, 37, 22, 39) },
  // E: two patches of ground that is not drawn, each with a deck north of it.
  { s: "floor", pts: rect(25, 31, 33, 33) },
  { s: "void", pts: rect(25, 33, 33, 41) },
  { s: "floor", pts: rect(36, 31, 44, 33) },
  { s: "void", pts: rect(36, 33, 44, 41) },
  // G: samples of floor.
  { s: "floor", pts: rect(48, 47, 64, 59) },
];
export const grid = makeGrid({ size: [SQUARES, SQUARES], base: "rock", ops });

const inBox = (b, x, z) =>
  x > at(b.x0) && x < at(b.x1) && z > at(b.z0) && z < at(b.z1);
/** Ground that is not drawn, so that the sky shows. */
export const unseen = (x, z) =>
  z > at(33) &&
  z < at(41) &&
  ((x > at(25) && x < at(33)) || (x > at(36) && x < at(44)));
/** The patch of it that stays as high as the floor. */
export const unseenHigh = (x, z) =>
  x > at(36) && x < at(44) && z > at(33) && z < at(41);

// ---------------- G: samples of floor ----------------
export const EXPONENTS = [2, 5, 10, 16];
export const METALS = [
  {
    name: "light steel",
    colour: [139, 141, 136],
    shine: 0.55,
    mirror: 0.3,
  },
  { name: "dark steel", colour: [66, 71, 77], shine: 0.75, mirror: 0.45 },
  { name: "concrete", colour: [163, 162, 153], shine: 0.12, mirror: 0.08 },
];
/** Twelve squares of 256. The east half of each has the sky's reflection too. */
export const SAMPLES = METALS.flatMap((metal, row) =>
  EXPONENTS.map((exponent, col) => ({
    x: at(48 + col * 4),
    z: at(47 + row * 4),
    size: 256,
    metal,
    exponent,
  })),
);

// ---------------- features ----------------
/** What a piece is called in the map. */
export const typeName = (piece, variant = "") =>
  `cis${variant}_${piece.replaceAll("-", "_")}`;

const features = [];
const put = (piece, x, z, rot, more = {}) =>
  features.push({
    type: typeName(piece, more.variant),
    x,
    z,
    rot: ((rot % 360) + 360) % 360,
    ...more,
  });

const STRAIGHT = ["plain-a", "light", "plain-b", "vent", "screen", "conduit"];
const EDGES = ["rail", "machine", "window", "low", "machine", "console"];
placeChains(
  findChains(grid),
  (name, x, z, rot) => {
    // The posts at the two ends of a deck's edge are over the drop, and the engine puts every
    // feature on the ground.
    if (name === "bollard" && grid.stateAt(x, z) === ST.void) return;
    put(name, x, z, rot);
  },
  (cat, kind, index, x, z) => {
    if (cat === "wall") {
      if (kind === "d") return index % 2 ? "wall-d-light" : "wall-d-plain";
      return `wall-${STRAIGHT[index % STRAIGHT.length]}`;
    }
    if (cat === "edge") {
      if (kind === "d") return index % 2 ? "edge-d-rail" : "edge-d-low";
      // A bridge gets rails alone.
      const bridge = x > at(13) && x < at(22) && z > at(36) && z < at(40);
      return `edge-${bridge ? "rail" : EDGES[index % EDGES.length]}`;
    }
    if (kind === "d") return "hull-d-plain";
    return index % 3 === 1 ? "hull-rib" : "hull-plain";
  },
);

/** Pieces that stand on a ridge have their origin this far in front of it. The engine puts a
 *  feature as high as the ground at its origin, and on the ridge that is 48 too high. */
export const FORWARD = 32;

const frame = (clear) =>
  clear === 320 ? "door-320-open" : `door-${clear}-open`;
for (const lane of LANES) {
  if (lane.frame) put(frame(lane.clear), lane.x, lane.z, 0);
  if (lane.leaf) {
    put("frame-96", lane.x, lane.z, 0);
    put(lane.leaf, lane.x, lane.z, 0, { lane: lane.id });
  }
  if (lane.model) put(lane.model, lane.x, lane.z + FORWARD, 0);
  if (lane.bays) {
    put("wall-plain-a", lane.x0, lane.z, 0);
    put("wall-plain-b", lane.x0 + 64, lane.z, 0);
  }
}

// Station A.
export const HALL_DOOR = { x: at(28), z: at(22) };
export const SOUTH_DOOR = { x: at(34), z: at(26.5) };
put("door-96-open", HALL_DOOR.x, HALL_DOOR.z, 90);
put("door-192-open", SOUTH_DOOR.x, SOUTH_DOOR.z, 0);
put("medallion-round", at(22), at(22), 0);
put("ring-set", at(34), at(22), 0);
put("grille", at(20), at(24.5), 0);
put("crates", at(24.6), at(18.9), 20);
put("crates", at(25.2), at(24.8), -35);
put("console", at(37), at(19), 180);
put("console", at(37), at(24.5), 180);
for (const [x, z] of [
  [21.5, 18.7],
  [18.7, 25.3],
  [30.8, 18.8],
  [30.8, 25.2],
])
  put("light-post", at(x), at(z), 0);
/** The prop whose blocking the probe follows. */
export const PROP = { x: at(23.2), z: at(24.6) };
put("crates", PROP.x, PROP.z, 0, { prop: true });

// F: long features at eight headings, once from the map file and once from Lua.
export const LONG = [];
for (const by of ["map", "lua"])
  for (let n = 0; n < 8; n++) {
    const rot = n * 45;
    const x = at(49 + 4 * (n % 4));
    const z = at((by === "map" ? 32 : 40) + 4 * Math.floor(n / 4));
    LONG.push({ by, rot, x, z });
    put("fence", x, z, rot, { lua: by === "lua" });
  }

// H: one wall bay, one door and one console, each in five definitions.
export const VARIANTS = [
  { id: 1, what: "no custom keys" },
  { id: 2, what: "cuspbr, blue is roughness" },
  { id: 3, what: "cuspbr and normaltex, blue is roughness" },
  { id: 4, what: "cuspbr and normaltex, blue is gloss" },
  { id: 5, what: "no second texture" },
];
export const SHOWN = ["wall-plain-a", "door-96-open", "console"];
export const SHOW_Z = at(45);
VARIANTS.forEach((variant, n) => {
  const x = at(25.5 + 4.2 * n);
  variant.x = x + 128;
  put("wall-plain-a", x, SHOW_Z, 0, { variant: variant.id });
  put("door-96-open", x + 136, SHOW_Z, 0, { variant: variant.id });
  put("console", x + 226, SHOW_Z, 0, { variant: variant.id });
});

export { features };

// ---------------- the tables for Lua ----------------
const LETTER = {
  [ST.rock]: ".",
  [ST.floor]: "f",
  [ST.mass]: "s",
  [ST.void]: "d",
};
const QUARTERS = [
  [0.5, 0.2],
  [0.8, 0.5],
  [0.5, 0.8],
  [0.2, 0.5],
];

/** Doors as walls.lua reads them: the line across each opening. */
export const DOORS = [
  {
    id: "A-hall",
    x1: HALL_DOOR.x,
    z1: at(21),
    x2: HALL_DOOR.x,
    z2: at(23),
    state: "open",
    top: 54,
  },
  {
    id: "A-south",
    x1: at(32),
    z1: SOUTH_DOOR.z,
    x2: at(36),
    z2: SOUTH_DOOR.z,
    state: "open",
    top: 54,
  },
  ...LANES.filter((l) => l.id <= 7 && l.id !== 1).map((l) => ({
    id: `C${l.id}`,
    x1: l.x0,
    z1: l.z,
    x2: l.x1,
    z2: l.z,
    state: l.id >= 6 ? "barrier" : "shut",
    top: 54,
  })),
];

/** The floors of station A have a roof, and no others. */
function roomRows() {
  const rows = [];
  for (let j = 0; j < SQUARES; j++) {
    let row = "";
    for (let i = 0; i < SQUARES; i++)
      for (let q = 0; q < 4; q++) {
        const u = i + QUARTERS[q][0];
        const v = j + QUARTERS[q][1];
        const letter = LETTER[grid.S[(j * SQUARES + i) * 4 + q]];
        const x = u * CELL;
        const z = v * CELL;
        row += letter === "f" && inBox(A, x, z) ? "r" : letter;
      }
    rows.push(row);
  }
  return rows;
}

/** A building that is only in a table of its own, on the flat land in the north west, with a
 *  bay 600 wide that opens to the north. For the flights. */
export const BAY = { x0: 2, x1: 15.375, z0: 5, z1: 14, wall: 2 };
function bayRows() {
  const b = BAY;
  const letter = (u, v) => {
    if (u < b.x0 || u > b.x1 || v < b.z0 || v > b.z1) return ".";
    if (u > b.x0 + b.wall && u < b.x1 - b.wall && v < b.z1 - b.wall) return ".";
    return v > b.z1 - 1 ? "r" : "s";
  };
  return Array.from({ length: SQUARES }, (_, j) =>
    Array.from({ length: SQUARES * 4 }, (_, n) =>
      letter(Math.floor(n / 4) + QUARTERS[n % 4][0], j + QUARTERS[n % 4][1]),
    ).join(""),
  );
}

const lua = (value) => {
  if (Array.isArray(value)) return `{ ${value.map(lua).join(", ")} }`;
  if (value && typeof value === "object")
    return `{ ${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${k} = ${lua(v)}`)
      .join(", ")} }`;
  return JSON.stringify(value);
};

export { lua };

const roomsTable = (rows, doors) =>
  `return {
	cell = ${CELL},
	across = ${SQUARES},
	down = ${SQUARES},
	height = ${FLOOR},
	ceiling = ${CEILING},
	doors = {
${doors.map((d) => `\t\t${lua(d)},`).join("\n")}
	},
	rows = {
${rows.map((r) => `\t\t"${r}",`).join("\n")}
	},
}
`;
export const roomsLua = () => roomsTable(roomRows(), DOORS);
export const bayLua = () => roomsTable(bayRows(), []);

/** R: ridges on the land in the south that shots and buildings change (#7524). `top` is how wide
 *  the flat top of a ridge is: 48 is what a wall of 64 has, 24 what a shut door has. Soft ground
 *  has hardness 1. All other ground of the map has the hardness that stops craters. `step` is by
 *  how much half of the floor south of a ridge is higher. */
export const RIDGE_Z = 3936;
export const RIDGE_LONG = 256;
export const RIDGES = [
  { id: "soft wall", x: 320, top: 48, soft: true, step: 0 },
  { id: "hard wall", x: 960, top: 48, soft: false, step: 0 },
  { id: "soft door", x: 1600, top: 24, soft: true, step: 0 },
  { id: "hard door", x: 2240, top: 24, soft: false, step: 4 },
  {
    id: "wall by a floor that is not flat",
    x: 2880,
    top: 48,
    soft: false,
    step: 4,
  },
];
/** Whether a place has soft ground. */
export const softAt = (x, z) =>
  z > 3776 && RIDGES.some((r) => r.soft && Math.abs(x - r.x) < 280);
export const SOFT_TYPE = 10;

/** The places that the probe needs. */
export const stations = {
  floor: FLOOR,
  drop: DROP,
  A: {
    room1: { x: at(22), z: at(22) },
    room2: { x: at(34), z: at(22) },
    hallDoor: HALL_DOOR,
    southDoor: SOUTH_DOOR,
    x0: at(A.x0),
    z0: at(A.z0),
    x1: at(A.x1),
    z1: at(A.z1),
  },
  B: [
    { id: "straight", x: at(50), z: at(4.5), nx: 0, nz: 1, half: 32 },
    {
      id: "falling",
      x: at(49),
      z: at(12),
      nx: Math.SQRT1_2,
      nz: -Math.SQRT1_2,
      half: 45.25,
    },
    {
      id: "rising",
      x: at(59),
      z: at(12),
      nx: Math.SQRT1_2,
      nz: Math.SQRT1_2,
      half: 45.25,
    },
  ],
  C: LANES.map(
    ({ id, what, x, z, hall, clear, height, ridge, north, south }) => ({
      id,
      what,
      x,
      z,
      hall,
      clear: clear ?? 96,
      height: height ?? 0,
      ridge: ridge ?? "none",
      north,
      south,
    }),
  ),
  D: {
    x0: at(5),
    z0: at(34),
    x1: at(13),
    z1: at(42),
    bridge: { x0: at(13), x1: at(22), z: at(38) },
  },
  E: [
    { id: "lowered", x: at(29), z: at(37), deckZ: at(32), height: DROP },
    { id: "high", x: at(40), z: at(37), deckZ: at(32), height: FLOOR },
  ],
  F: LONG,
  G: SAMPLES.map((s) => ({
    x: s.x + 128,
    z: s.z + 128,
    metal: s.metal.name,
    exponent: s.exponent,
  })),
  H: VARIANTS.map(({ id, what, x }) => ({ id, what, x, z: SHOW_Z })),
  R: RIDGES.map((r) => ({ ...r, z: RIDGE_Z, long: RIDGE_LONG })),
  prop: PROP,
  bay: {
    x0: at(BAY.x0),
    x1: at(BAY.x1),
    z0: at(BAY.z0),
    z1: at(BAY.z1),
    x: at((BAY.x0 + BAY.x1) / 2),
    z: at((BAY.z0 + BAY.z1 - BAY.wall) / 2),
  },
};
