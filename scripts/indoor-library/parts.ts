/**
 * Every part of the indoor library: its id, name, category, colourway, shape, connectors and what
 * it is made from (issue #7493).
 *
 * An id is a family and its sizes in elmos: across, high, deep. `d32` and `d64` are the diagonal
 * of a square of 32 and 64. A unit saves the id of a part, so once a release has the library an
 * id stays, and so do the size of its box, its connectors, its colourway and its shape.
 * `ids.lock.json` holds them. A part that turns out wrong gets the tag `old` and a new part.
 */

import type { Joints, SectionPoints } from "./connectors";
import {
  boxOutline,
  cutBoxOutline,
  type LatheArgs,
  octagonOutline,
  type PanelUse,
  type PrismArgs,
  type ProfilePoint,
  roundOutline,
  type ShapeArgs,
  type Vec2,
} from "./generators";

/**
 * How a part is turned from the space it is made in.
 *
 * - `lie`: what was up points along +x
 * - `rib`: an outline in x and z stands up, with its x to the front and its z upwards
 */
export type PartTurn = "lie" | "rib";

export interface Part {
  id: string;
  name: string;
  category: string;
  colourway: string;
  /** The family. A drag on a side of a part looks for other sizes in it. */
  shape: string;
  tags: string[];
  joints: Joints;
  args: ShapeArgs;
  turn?: PartTurn;
}

export const CATEGORIES = [
  { id: "wall", label: "Walls" },
  { id: "deck", label: "Deck edges" },
  { id: "hull", label: "Hull sides" },
  { id: "door", label: "Doors" },
  { id: "block", label: "Blocks and beams" },
  { id: "post", label: "Pillars and posts" },
  { id: "collar", label: "Collars and rings" },
  { id: "screen", label: "Screens and windows" },
  { id: "light", label: "Lamps" },
  { id: "pipe", label: "Pipes" },
  { id: "floor", label: "Floor plates" },
  { id: "roof", label: "Roof parts" },
  { id: "prop", label: "Props" },
  { id: "outside", label: "Ship and dock" },
  { id: "resource", label: "Metal and vents" },
];

/** What a colourway is called, its plain panel, and its round panel with the radius of the
 *  drawing on it, if it has one. */
export const COLOURWAYS: {
  id: string;
  label: string;
  plain: string;
  round?: { panel: string; radius: number };
}[] = [
  {
    id: "hull",
    label: "Hull",
    plain: "c-hull",
    round: { panel: "fan", radius: 31 },
  },
  { id: "face", label: "Wall", plain: "c-face" },
  {
    id: "trim",
    label: "Trim",
    plain: "c-trim",
    round: { panel: "nozzle", radius: 46.5 },
  },
  { id: "accent", label: "Accent", plain: "c-accent" },
  { id: "hazard", label: "Hazard stripes", plain: "c-hazard" },
  { id: "glass", label: "Glass", plain: "c-glass" },
  {
    id: "floor-light",
    label: "Light floor",
    plain: "c-floor-light",
    round: { panel: "med-a", radius: 94 },
  },
  {
    id: "floor-dark",
    label: "Dark floor",
    plain: "c-floor-dark",
    round: { panel: "pad", radius: 47 },
  },
  ...(
    [
      ["main", "Main light", "light"],
      ["energy", "Energy light", "energy"],
      ["amber", "Amber light", "warn"],
      ["red", "Red light", "red"],
      ["green", "Green light", "green"],
    ] as const
  ).map(([id, label, panel]) => ({
    id: `glow-${id}`,
    label,
    plain: `g-${panel}`,
    round: { panel: `lens-${panel}`, radius: 6 },
  })),
  { id: "ore", label: "Raw metal", plain: "ore" },
  { id: "team", label: "Team colour", plain: "team" },
  ...(
    [
      ["lode", "Violet light", "lode"],
      ["heat", "Orange light", "hot"],
    ] as const
  ).map(([id, label, panel]) => ({
    id: `glow-${id}`,
    label,
    plain: `g-${panel}`,
    round: { panel: `lens-${panel}`, radius: 6 },
  })),
];

/** The lights: the word in an id, the word in a name, and the word in the name of a panel. */
const LIGHTS = [
  ["main", "main", "light"],
  ["energy", "energy", "energy"],
  ["amber", "amber", "warn"],
  ["red", "red", "red"],
  ["green", "green", "green"],
  ["lode", "violet", "lode"],
  ["heat", "orange", "hot"],
] as const;

const DIAGONAL = { d32: 45.2548, d64: 90.5097 } as const;
/** The tangent of half the turn of a corner. */
const TANGENT = { 45: 0.41421356, 90: 1, 135: 2.41421356 } as const;
type Turn = keyof typeof TANGENT;

const FOOT: Joints = { kind: "foot" };
const BOX: Joints = { kind: "box" };
const ENDS: Joints = { kind: "ends" };
const TOP: Joints = { kind: "top" };

const parts: Part[] = [];
type Row = Omit<Part, "tags" | "name"> & { name?: string; tags?: string[] };
/** Without a name of its own, a part is called by its id in words. */
function add({ name, tags = [], ...row }: Row): void {
  parts.push({ ...row, name: name ?? row.id.replaceAll("-", " "), tags });
}

// ---------- what panels a part shows ----------

const plain = (panel: string): PanelUse => ({ panel, how: "plain" });
const along = (panel: string): PanelUse => ({ panel, how: "along" });
const middle = (panel: string): PanelUse => ({ panel, how: "middle" });
const whole = (panel: string): PanelUse => ({ panel, how: "whole" });

/** The plain panel in the material of a panel that has a drawing. */
const PLAIN_OF: Record<string, string> = {
  trim: "c-trim",
  "trim-dark": "c-hull",
  "trim-face": "c-face",
  "trim-accent": "c-accent",
  hazard: "c-hazard",
  buttress: "c-face",
  pilaster: "c-trim",
  "machine-front": "c-face",
  "door-blast": "c-face",
  armour: "c-face",
  "bay-vent": "c-face",
  "clamp-side": "c-face",
  "grille-strip": "c-hull",
  crate: "c-accent",
  window: "c-glass",
  "screen-a": "c-black",
  "screen-b": "c-black",
  pipe: "c-accent",
  cable: "c-hull",
  tank: "c-trim",
  glass: "c-glass",
  "g-energy": "g-energy",
  stack: "c-face",
  "strip-team": "team",
  ...Object.fromEntries(
    LIGHTS.map(([, , panel]) => [`strip-${panel}`, "c-black"]),
  ),
};
function plainOf(panel: string): string {
  const name = PLAIN_OF[panel];
  if (!name) throw new Error(`no plain panel for "${panel}"`);
  return name;
}

/** Three tenths of the smallest side, in halves. */
export function chamferOf(...sides: number[]): number {
  const smallest = Math.min(...sides);
  const wanted = Math.round(smallest * 0.6) / 2;
  return Math.min(3, smallest / 2, Math.max(0.4, wanted));
}

type Body = Partial<Omit<PrismArgs, "kind" | "side" | "outline" | "height">>;
/** A prism, whose top and foot are plain unless they say otherwise. */
function solid(
  outline: Vec2[],
  height: number,
  side: PanelUse,
  { top, bottom, chamfer, ...rest }: Body = {},
): PrismArgs {
  const flat = side.how === "plain" ? side : plain(plainOf(side.panel));
  const wide = [0, 1].map(
    (k) =>
      Math.max(...outline.map((p) => p[k])) -
      Math.min(...outline.map((p) => p[k])),
  );
  return {
    kind: "prism",
    outline,
    height,
    side,
    top: top ?? flat,
    bottom: bottom ?? flat,
    chamfer: chamfer ?? chamferOf(...wide, height),
    ...rest,
  };
}
const box = (w: number, h: number, d: number, side: PanelUse, more?: Body) =>
  solid(boxOutline(w, d), h, side, more);
const cutBox = (
  w: number,
  h: number,
  d: number,
  cut: number,
  side: PanelUse,
  more?: Body,
) => solid(cutBoxOutline(w, d, cut), h, side, more);

/** The strip panels are 8 high. A side much higher than that would stretch one, so it is plain. */
const STRIP_REACH = 12;
const sideOf = (panel: string, height: number) =>
  height > STRIP_REACH ? plain(plainOf(panel)) : along(panel);

/** The four metals that blocks and beams come in, with the strip on their sides. */
const METALS = {
  hull: "trim-dark",
  face: "trim-face",
  trim: "trim",
  accent: "trim-accent",
} as const;
type Metal = keyof typeof METALS;

// ---------- walls, deck edges and hull sides ----------

interface StripFamily {
  shape: string;
  category: string;
  colourway: string;
  profile: ProfilePoint[];
  drawn: number;
  panel: string;
  plain: string;
  on: SectionPoints;
  tags: string[];
}

const STRIPS: StripFamily[] = [
  {
    shape: "wall-foot",
    category: "wall",
    colourway: "face",
    panel: "run",
    plain: "c-trim",
    profile: [
      [10, 0, 0],
      [10, 5, 5],
      [7, 9, 10],
      [-3, 9, 20],
      [-3, 0],
    ],
    drawn: 3,
    on: { "+y": [-3, 9] },
    tags: ["base", "skirting"],
  },
  {
    shape: "wall-rim",
    category: "wall",
    colourway: "trim",
    panel: "run",
    plain: "c-trim",
    profile: [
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
    drawn: 15,
    on: { "-y": [-3, 40], "+y": [2, 57] },
    tags: ["top", "cornice"],
  },
  {
    shape: "deck-kerb",
    category: "deck",
    colourway: "hull",
    panel: "kerb",
    plain: "c-hull",
    profile: [
      [6, 0, 56],
      [6, 3, 54],
      [3, 6, 50],
      [-36, 6, 28],
      [-39, 3, 24],
      [-39, -52, 0],
      [-35, -52],
      [-35, 0],
    ],
    drawn: 5,
    on: { "+y": [-16, 6] },
    tags: ["edge", "ship"],
  },
  {
    // The ground under a deck falls from 2 to 26 outside its line, so the web is in front of it
    // however deep the drop is.
    shape: "deck-girder",
    category: "deck",
    colourway: "face",
    panel: "armour",
    plain: "c-hull",
    profile: [
      [-27, -59, 0],
      [-27, -82, 21],
      [-34, -87, 30],
      [-34, -95, 38],
      [-31, -98, 42],
      [-2, -98],
      [-2, -51],
      [-38, -51],
      [-38, -55],
    ],
    drawn: 4,
    on: { "+y": [-20, -51], "-y": [-16, -98] },
    tags: ["edge", "ship", "beam"],
  },
  {
    shape: "hull-rim",
    category: "hull",
    colourway: "trim",
    panel: "run",
    plain: "c-trim",
    profile: [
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
    drawn: 8,
    on: { "-y": [-11, 54], "+y": [9, 57] },
    tags: ["top", "ship", "bulwark"],
  },
  {
    shape: "hull-side",
    category: "hull",
    colourway: "face",
    panel: "armour",
    plain: "c-face",
    profile: [
      [-11, 54, 0],
      [-24, 16, 40],
      [-44, -18, 64],
      [-26, -70, 8],
    ],
    drawn: 3,
    on: { "+y": [-11, 54], "-y": [-26, -70] },
    tags: ["ship", "armour", "panel"],
  },
  // The outside of a base on land. Units walk beside it, so it stays within 18 of its line.
  {
    shape: "rampart-side",
    category: "hull",
    colourway: "face",
    panel: "armour",
    plain: "c-hull",
    profile: [
      [-10, 54, 0],
      [-8, 49, 5],
      [-13, 17, 38],
      [2, 17],
      [2, 54],
    ],
    drawn: 2,
    on: { "+y": [-4, 54], "-y": [-4, 17] },
    tags: ["base", "armour", "panel"],
  },
  {
    shape: "rampart-foot",
    category: "hull",
    colourway: "trim",
    panel: "run",
    plain: "c-trim",
    profile: [
      [-12, 21, 19],
      [-18, 15, 27],
      [-18, 1, 41],
      [-17, -30, 58],
      [2, -30],
      [2, 21],
    ],
    drawn: 3,
    on: { "+y": [-4, 21], "-y": [-8, -30] },
    tags: ["base", "plinth"],
  },
];

const wallPanel = (kind: string, panel: string): StripFamily => ({
  shape: `wall-panel-${kind}`,
  category: "wall",
  colourway: "face",
  panel,
  plain: "c-face",
  profile: [
    [-3, 9, 32],
    [-3, 40, 0],
    [-7, 40],
    [-7, 9],
  ],
  drawn: 1,
  on: { "-y": [-3, 9], "+y": [-3, 40], "+z": [-3, 24.5] },
  tags: ["panel"],
});

/** `mitre` is the way and the turn of the corner that a strip is cut for. */
function addStrip(
  family: StripFamily,
  size: string,
  mitre?: readonly ["in" | "out", Turn],
): void {
  const long = DIAGONAL[size as keyof typeof DIAGONAL] ?? Number(size);
  const base = mitre
    ? family.shape.replace(/^wall-panel-plain$/, "wall-panel")
    : family.shape;
  const shape = mitre ? `${base}-${mitre[0]}${mitre[1]}` : base;
  const words = size.startsWith("d") ? `diagonal ${size.slice(1)}` : size;
  const [way, degrees] = mitre ?? ["in", 0];
  const inwards = way === "in" ? 1 : -1;
  add({
    id: `${shape}-${size}`,
    name: `${base.replaceAll("-", " ")} ${mitre ? `mitre ${way} ${degrees} ` : ""}${words}`,
    category: family.category,
    colourway: family.colourway,
    shape,
    tags: mitre ? [...family.tags, "corner"] : family.tags,
    joints: {
      kind: "strip",
      length: long,
      lowest: Math.min(...family.profile.map(([, y]) => y)),
      turn: inwards * degrees,
      on: family.on,
    },
    args: {
      kind: "strip",
      profile: family.profile,
      drawn: family.drawn,
      length: long,
      panel: family.panel,
      plain: family.plain,
      // The cut end is at the panel's seam, so the two arms of a corner mirror each other. On the
      // wide panel the other end is at the middle, so the halves of a bay make one whole panel.
      ...(degrees
        ? {
            start: family.panel === WIDE_PLAIN ? 48 : 64 - long,
            shear: -inwards * TANGENT[degrees as Turn],
          }
        : {}),
      // Its front would run to a spike in front of the pillar.
      ...(way === "out" && degrees === 135 ? { blunt: true } : {}),
    },
  });
}
const WIDE_PLAIN = "bay-wide-plain";
const RUNS = ["16", "32", "64", "128", "d32", "d64"];
const MITRES: (readonly ["in" | "out", Turn])[] = [
  ["in", 45],
  ["in", 90],
  ["out", 45],
  ["out", 90],
];

/** Solid between two rooms can end in a point. The outside of solid never does
 *  (`solidGaps.ts`). */
const WALL_MITRES = [...MITRES, ["in", 135], ["out", 135]] as typeof MITRES;

for (const family of [...STRIPS, wallPanel("plain", "bay-plain-b")]) {
  const isPanel = family.shape.startsWith("wall-panel");
  // A diagonal bay has a panel of its own, because a panel of 64 would start again on it.
  const familyOf = (size: string) =>
    isPanel && size.startsWith("d") ? wallPanel("plain", WIDE_PLAIN) : family;
  for (const size of RUNS) addStrip(familyOf(size), size);
  const mitres = family.shape.startsWith("wall-") ? WALL_MITRES : MITRES;
  for (const mitre of mitres)
    for (const size of ["32", "d32"]) addStrip(familyOf(size), size, mitre);
}
for (const [kind, panel] of [
  ["ribbed", "bay-plain-a"],
  ["vent", "bay-vent"],
  ["screen", "bay-screen"],
  ["light", "bay-light"],
  ["pipes", "bay-conduit"],
  ["locker", "bay-locker"],
])
  addStrip(wallPanel(kind, panel), "64");
addStrip(wallPanel("light", "bay-wide-light"), "d64");

// ---------- blocks and beams ----------

function addBlock(metal: Metal | "team", w: number, h: number, d: number) {
  const size = `${w}x${h}x${d}`;
  add({
    id: `block-${size}-${metal}`,
    name: `${metal} block ${size}`,
    category: "block",
    colourway: metal,
    shape: "block",
    joints: BOX,
    args: box(
      w,
      h,
      d,
      metal === "team" ? plain("team") : sideOf(METALS[metal], h),
    ),
  });
}
/** Across and deep. The other way round is the same block, turned. */
const FOOTPRINTS = [8, 16, 32, 64].flatMap((w) =>
  [8, 16, 32, 64].filter((d) => d <= w).map((d) => [w, d] as const),
);
for (const metal of ["hull", "face", "trim"] as const)
  for (const [w, d] of FOOTPRINTS)
    for (const h of [2, 4, 8, 16, 32]) addBlock(metal, w, h, d);

for (const colour of ["hull", "face", "trim", "accent", "team"] as const)
  for (const thick of [2, 4])
    for (const long of [16, 32, 64, 128])
      add({
        id: `beam-${long}x${thick}-${colour}`,
        name: `${colour} beam ${long}x${thick}`,
        category: "block",
        colourway: colour,
        shape: "beam",
        joints: BOX,
        args: box(
          long,
          thick,
          thick,
          // The band in the team colour is in the middle of its strip, so all of it is shown.
          colour === "team" ? middle("strip-team") : along(METALS[colour]),
        ),
      });
for (const [w, d] of FOOTPRINTS)
  for (const h of [2, 4]) addBlock("team", w, h, d);

// Sizes that the pieces of the maps need.
for (const [metal, w, h, d] of [
  ["hull", 46, 2, 2],
  ["trim", 46, 3, 6],
  ["trim", 6, 26, 4],
  ["trim", 70, 3, 6],
  ["hull", 26, 14, 9],
  ["trim", 20, 5, 5],
  ["hull", 60, 8, 42],
  ["hull", 60, 4, 12],
  ["hull", 60, 3, 26],
  ["hull", 60, 6, 24],
  ["hull", 22, 22, 8],
  ["hull", 80, 8, 42],
  ["hull", 84, 4, 12],
  ["trim", 74, 5, 6],
  ["hull", 46, 5, 28],
  ["hull", 58, 7, 14],
  ["hull", 54, 4, 26],
  ["hull", 44, 26, 10],
  ["hull", 68, 3, 48],
  ["hull", 26, 9, 8],
  ["trim", 30, 34, 10],
  ["hull", 34, 4, 22],
] as const)
  addBlock(metal, w, h, d);

for (const [w, h, d, cut] of [
  [34, 10, 34, 8],
  [21, 11, 52, 4],
  [37, 11, 52, 4],
  [16, 8, 16, 4],
  [32, 12, 32, 7],
  [32, 6, 32, 8],
])
  add({
    id: `base-${w}x${h}x${d}`,
    name: `base ${w}x${h}x${d}`,
    category: "block",
    colourway: "hull",
    shape: "base",
    joints: FOOT,
    args: cutBox(w, h, d, cut, along("trim-dark")),
  });

// ---------- pipes ----------

/** A pipe along x. Its panel runs along it, so a clamp of the drawing goes round the pipe. */
const tube = (
  thick: number,
  long: number,
  sides: number,
  panel: string,
): LatheArgs => ({
  kind: "lathe",
  profile: [
    [thick / 2, 0],
    [thick / 2, long],
  ],
  sides,
  panel,
  lay: "long",
  shade: "round",
  foot: plain(plainOf(panel)),
  top: plain(plainOf(panel)),
});
for (const [thick, sides] of [
  [5, 6],
  [7, 8],
  [10, 8],
  [12, 8],
  [18, 10],
])
  for (const long of [16, 32, 64, 128])
    add({
      id: `pipe-${thick}x${long}`,
      name: `pipe ${thick} thick ${long}`,
      category: "pipe",
      colourway: "accent",
      shape: "pipe",
      tags: ["tube"],
      joints: ENDS,
      turn: "lie",
      args: tube(thick, long, sides, "pipe"),
    });
for (const long of [16, 32, 64, 128])
  add({
    id: `cable-4x${long}`,
    name: `cable 4 thick ${long}`,
    category: "pipe",
    colourway: "hull",
    shape: "cable",
    tags: ["pipe"],
    joints: ENDS,
    turn: "lie",
    args: tube(4, long, 6, "cable"),
  });
for (const metal of ["trim", "accent"] as const)
  for (const size of ["16", "32", "64", "128", "d64"])
    add({
      id: `rod-${size}-${metal}`,
      name: `${metal} rod ${size === "d64" ? "diagonal 64" : size}`,
      category: "pipe",
      colourway: metal,
      shape: "rod",
      tags: ["rail", "bar"],
      joints: ENDS,
      turn: "lie",
      args: tube(
        2.5,
        size === "d64" ? DIAGONAL.d64 : Number(size),
        6,
        METALS[metal],
      ),
    });
/** A pipe that stands and ends in a cap. */
for (const [thick, high] of [
  [9, 34],
  [10, 39],
])
  add({
    id: `pipe-stub-${high}`,
    category: "pipe",
    colourway: "accent",
    shape: "pipe-stub",
    tags: ["tube", "tank"],
    joints: FOOT,
    args: {
      kind: "lathe",
      profile: [
        [thick / 2, 0],
        [thick / 2, high - thick / 2],
        [thick / 3, high - 1],
        [0, high],
      ],
      sides: 8,
      panel: "pipe",
      lay: "round",
      shade: "round",
      foot: plain("c-accent"),
      top: plain("c-accent"),
    },
  });

// ---------- lamps ----------

for (const [id, word, panel] of LIGHTS) {
  // The two lights whose colour differs from style to style have a role for a name.
  const hue = { main: ["white"], energy: ["blue"] }[id as string] ?? [];
  for (const across of [6, 8, 10])
    add({
      id: `lens-${across}-${id}`,
      name: `${word} lens ${across}`,
      category: "light",
      colourway: `glow-${id}`,
      shape: "lens",
      tags: ["lamp", "light", ...hue],
      joints: FOOT,
      args: solid(octagonOutline(across), 1.2, along("trim"), {
        top: whole(`lens-${panel}`),
      }),
    });
  for (const long of [16, 32, 56, 80])
    add({
      id: `light-strip-${long}-${id}`,
      name: `${word} light strip ${long}`,
      category: "light",
      colourway: `glow-${id}`,
      shape: "light-strip",
      tags: ["lamp", ...hue],
      joints: FOOT,
      args: box(long, 1, 3, along(`strip-${panel}`), {
        top: whole(`strip-${panel}`),
      }),
    });
}
// The lit front of the red light bays of a dim base.
for (const long of [40, 64])
  add({
    id: `light-plate-${long}-red`,
    name: `red light plate ${long}`,
    category: "light",
    colourway: "glow-red",
    shape: "light-plate",
    tags: ["lamp"],
    joints: BOX,
    args: box(long, 10, 3, along("strip-red")),
  });
add({
  id: "lamp-cap-18",
  category: "light",
  colourway: "trim",
  shape: "lamp-cap",
  tags: ["light"],
  joints: FOOT,
  args: cutBox(18, 5, 18, 4, along("trim"), { top: whole("lens-light") }),
});
add({
  id: "lamp-head-20",
  category: "light",
  colourway: "hull",
  shape: "lamp-head",
  tags: ["light", "flood"],
  joints: FOOT,
  args: box(20, 6, 12, along("trim-dark"), { bottom: plain("g-light") }),
});
const lampPost = (
  profile: Vec2[],
  panel: "trim" | "trim-dark",
  lens: string,
): LatheArgs => ({
  kind: "lathe",
  profile,
  sides: 8,
  panel,
  lay: "round",
  shade: "round",
  foot: plain(plainOf(panel)),
  top: whole(lens),
});
add({
  id: "lamp-post-38",
  category: "light",
  colourway: "trim",
  shape: "lamp-post",
  tags: ["light"],
  joints: FOOT,
  args: lampPost(
    [
      [5, 0],
      [4.2, 3],
      [2.2, 5],
      [2.2, 31],
      [4.2, 33],
      [4.2, 38],
    ],
    "trim",
    "lens-light",
  ),
});
add({
  id: "lamp-post-22",
  name: "lamp post red 22",
  category: "light",
  colourway: "hull",
  shape: "lamp-post",
  tags: ["light", "emergency"],
  joints: FOOT,
  args: lampPost(
    [
      [5, 0],
      [4, 3],
      [2, 5],
      [2, 16],
      [4, 18],
      [4, 22],
    ],
    "trim-dark",
    "lens-red",
  ),
});

// ---------- doors ----------

for (const long of [32, 64, 96]) {
  add({
    id: `door-sill-${long}`,
    category: "door",
    colourway: "trim",
    shape: "door-sill",
    tags: ["floor"],
    joints: BOX,
    args: box(long, 0.6, 40, along("trim"), { top: whole("trim-dark") }),
  });
  add({
    id: `hazard-strip-${long}`,
    category: "door",
    colourway: "hazard",
    shape: "hazard-strip",
    tags: ["floor", "stripes"],
    joints: BOX,
    args: box(long, 1, 5, along("hazard"), {
      top: { panel: "hazard", how: "world", at: [long / 2, 4] },
    }),
  });
}
for (const wide of [32, 48, 64, 96, 160])
  add({
    id: `door-leaf-${wide}`,
    category: "door",
    colourway: "face",
    shape: "door-leaf",
    tags: ["blast"],
    joints: BOX,
    args: box(wide, 54, 40, middle("door-blast"), {
      top: plain("c-trim"),
      ends: plain("c-face"),
    }),
  });
const jamb = (w: number, d: number) =>
  cutBox(w, 66, d, 4, middle("buttress"), {
    top: whole("cap"),
    taper: [1, 0.88],
  });
for (const wide of [16, 32])
  add({
    id: `door-jamb-${wide}`,
    category: "door",
    colourway: "face",
    shape: "door-jamb",
    tags: ["post", "frame"],
    joints: FOOT,
    args: jamb(wide, 46),
  });
add({
  id: "door-filler-26",
  category: "door",
  colourway: "face",
  shape: "door-jamb",
  tags: ["post", "frame"],
  joints: FOOT,
  args: jamb(26.5, 40),
});

// ---------- longer things that come in three lengths ----------

for (const long of [32, 64, 128]) {
  add({
    id: `roof-duct-${long}`,
    category: "roof",
    colourway: "hull",
    shape: "roof-duct",
    tags: ["pipe", "vent"],
    joints: BOX,
    args: box(long, 10, 16, along("trim-dark"), { top: whole("grille-strip") }),
  });
  add({
    id: `armour-beam-${long}`,
    category: "hull",
    colourway: "face",
    shape: "armour-beam",
    tags: ["ship", "dock"],
    joints: BOX,
    args: box(long, 18, 22, along("armour"), { top: plain("c-hull") }),
  });
  add({
    id: `crane-beam-${long}`,
    category: "prop",
    colourway: "hazard",
    shape: "crane-beam",
    tags: ["crane", "stripes"],
    joints: BOX,
    args: box(long, 10, 9, along("hazard"), {
      top: whole("rail"),
      ends: plain("c-hazard"),
    }),
  });
  add({
    id: `cable-trunk-lit-${long}`,
    name: `cable trunk with lights ${long}`,
    category: "floor",
    colourway: "hull",
    shape: "cable-trunk-lit",
    tags: ["pipe", "lamp", "floor"],
    joints: FOOT,
    args: box(long, 1, 14, along("trim-dark"), {
      top: whole("cable-lode"),
    }),
  });
}

// ---------- everything else comes in one size ----------

const one = (
  category: string,
  colourway: string,
  id: string,
  args: ShapeArgs,
  more: Partial<Row> = {},
) =>
  add({
    id,
    category,
    colourway,
    shape: id.replace(/(-\d+(x\d+)*)?(-(trim|hull|accent|chart|trace))?$/, ""),
    joints: FOOT,
    args,
    ...more,
  });

one(
  "wall",
  "trim",
  "wall-pillar-31",
  box(12, 31, 8, middle("pilaster"), { ends: plain("c-trim") }),
  { tags: ["post"] },
);
one(
  "prop",
  "face",
  "console-shelf-44",
  box(44, 8, 9, along("trim-face"), {
    top: whole("console-top"),
    taper: [1, 0.55, 0, -2],
    chamfer: 0.5,
  }),
  { tags: ["screen"] },
);
one(
  "prop",
  "face",
  "ammo-shelf-40",
  box(40, 10, 9, along("trim-face"), { top: whole("ammo") }),
);
one(
  "post",
  "face",
  "buttress-61",
  box(20, 61, 30, middle("buttress"), {
    top: whole("cap"),
    taper: [1, 0.86, 0, -1],
  }),
  { tags: ["wall"] },
);
for (const [across, high] of [
  [26, 62],
  [18, 21],
  [24, 21],
])
  one(
    "post",
    "face",
    `octagon-pillar-${across}x${high}`,
    solid(octagonOutline(across), high, middle("buttress"), {
      top: whole("cap"),
    }),
    { tags: ["column"] },
  );
one(
  "post",
  "trim",
  "octagon-pillar-14x35-trim",
  solid(octagonOutline(14), 35, along("pilaster")),
  { name: "trim octagon pillar 14x35", tags: ["column"] },
);
for (const [metal, across, high] of [
  ["hull", 33, 9],
  ["trim", 30, 6],
  ["trim", 25, 3],
  ["accent", 16, 4],
  ["hull", 24, 5],
] as const)
  one(
    "collar",
    metal,
    `octagon-collar-${across}x${high}-${metal}`,
    solid(octagonOutline(across), high, along(METALS[metal])),
    { name: `${metal} octagon collar ${across}x${high}`, tags: ["ring"] },
  );
for (const [across, high] of [
  [21, 5],
  [40, 9],
  [36, 8],
])
  one(
    "collar",
    "trim",
    `decagon-collar-${across}x${high}-trim`,
    solid(roundOutline(across, 10), high, along("trim")),
    { name: `trim decagon collar ${across}x${high}`, tags: ["ring"] },
  );
one(
  "deck",
  "face",
  "deck-leg-293",
  cutBox(30, 293, 30, 7, along("armour"), {
    top: whole("cap"),
    taper: [1.5, 1.5],
  }),
  { joints: TOP, tags: ["ship", "tower"] },
);
one(
  "deck",
  "face",
  "deck-foot-112",
  cutBox(30, 112, 30, 7, along("armour"), {
    top: whole("cap"),
    taper: [1.5, 1.5],
  }),
  { joints: TOP, tags: ["ship", "support"] },
);
// It holds the skirt from outside, and leans back into the ground under the deck.
one(
  "deck",
  "face",
  "deck-strut-100",
  cutBox(20, 100, 24, 5, middle("buttress"), {
    top: whole("cap"),
    taper: [1.3, 1.15, 0, -14],
  }),
  { joints: BOX, tags: ["ship", "support", "bracket"] },
);
one(
  "post",
  "trim",
  "bollard-24",
  cutBox(14, 24, 14, 3, along("pilaster"), { top: whole("cap") }),
);
one(
  "post",
  "face",
  "tower-46",
  cutBox(28, 46, 28, 6, middle("buttress"), {
    top: whole("cap"),
    taper: [0.82, 0.82],
  }),
);
for (const high of [18, 14, 34])
  one(
    "deck",
    "trim",
    `rail-post-${high}`,
    cutBox(6, high, 8, 1.5, along("pilaster")),
    { tags: ["rail"] },
  );
one(
  "deck",
  "hull",
  "deck-post-62",
  cutBox(30, 62, 48, 5, plain("c-hull"), { top: whole("cap") }),
  { tags: ["post", "end"] },
);
one(
  "deck",
  "face",
  "deck-post-50",
  cutBox(26, 50, 40, 5, along("armour"), { top: plain("c-hull") }),
  { tags: ["post", "end", "support"] },
);
for (const wide of [60, 84])
  one(
    "deck",
    "face",
    `deck-bench-${wide}`,
    box(wide, 7, 14, along("trim-face"), { top: whole("grille-strip") }),
    { tags: ["ship"] },
  );
for (const [w, h, d, tapered] of [
  [54, 52, 36, true],
  [70, 46, 36, true],
  [24, 40, 42, false],
  [34, 12, 26, false],
] as const)
  one(
    "prop",
    "face",
    `machine-${w}x${h}`,
    box(w, h, d, middle("machine-front"), {
      top: whole("machine-top"),
      ...(tapered ? { taper: [0.94, 0.72, 0, -3] as const } : {}),
    }),
    { tags: ["server"] },
  );
one(
  "roof",
  "hull",
  "grille-box-22",
  box(22, 6, 14, along("grille-strip"), { top: plain("c-hull") }),
  { tags: ["vent"] },
);
one(
  "deck",
  "face",
  "armour-keel-60",
  box(40, 60, 16, along("armour"), {
    top: plain("c-hull"),
    taper: [0.8, 0.5, 0, 4],
  }),
  { tags: ["ship"] },
);
for (const [w, h, d] of [
  [8, 50, 16],
  [10, 58, 18],
])
  one(
    "post",
    "trim",
    `window-post-${h}`,
    box(w, h, d, middle("pilaster"), { top: whole("cap") }),
    { tags: ["window"] },
  );
for (const wide of [56, 38])
  one(
    "screen",
    "glass",
    `window-panel-${wide}x48`,
    box(wide, 48, 4, middle("window"), {
      top: plain("c-trim"),
      ends: plain("c-trim"),
      bottom: plain("c-trim"),
    }),
    { tags: ["window", "glass", "panel"] },
  );
one(
  "prop",
  "face",
  "console-desk-44",
  box(44, 16, 18, plain("c-face"), {
    top: whole("console-top"),
    taper: [1, 0.55, 0, -4],
    chamfer: 0.5,
  }),
  { tags: ["screen"] },
);
for (const [kind, panel] of [
  ["chart", "screen-a"],
  ["trace", "screen-b"],
])
  one(
    "screen",
    "glass",
    `screen-panel-40-${kind}`,
    box(40, 20, 2, middle(panel), { ends: plain("c-black") }),
    { name: `screen panel ${kind} 40`, tags: ["screen", "panel", "monitor"] },
  );
for (const high of [66])
  one(
    "post",
    "face",
    `mast-${high}`,
    cutBox(12, high, 12, 3, middle("buttress"), {
      top: whole("cap"),
      taper: [0.6, 0.6],
      chamfer: 1.5,
    }),
    { tags: ["lamp"] },
  );
const tank = (profile: Vec2[], sides: number, repeat: number): LatheArgs => ({
  kind: "lathe",
  profile,
  sides,
  repeat,
  panel: "tank",
  lay: "round",
  shade: "smooth",
  foot: plain("c-trim"),
  top: plain("c-trim"),
});
one(
  "prop",
  "glass",
  "tank-domed-39",
  tank(
    [
      [9, 0],
      [9, 34],
      [7, 38],
      [0, 39],
    ],
    10,
    2,
  ),
);
one(
  "prop",
  "glass",
  "tank-capsule-38",
  tank(
    [
      [10, 0],
      [11.5, 6],
      [11.5, 27],
      [8, 35],
      [0, 38],
    ],
    10,
    2,
  ),
);
one(
  "prop",
  "glass",
  "tank-tube-37",
  tank(
    [
      [15, 0],
      [15, 37],
    ],
    12,
    3,
  ),
);
for (const size of [24, 20, 28])
  one(
    "prop",
    "accent",
    `crate-${size}`,
    box(size, size, size, middle("crate"), {
      top: whole("crate"),
      chamfer: 1.5,
    }),
    { tags: ["box"] },
  );

const disc = (
  outline: Vec2[],
  height: number,
  panel: string,
  half?: number,
): PrismArgs =>
  solid(outline, height, along("trim"), {
    top: half
      ? { panel, how: "world", at: [half, half] }
      : { panel, how: "whole" },
  });
const plate = (
  size: number,
  height: number,
  top: string,
  side: PanelUse = along("trim-dark"),
) => box(size, height, size, side, { top: whole(top) });
one(
  "floor",
  "floor-light",
  "medallion-round-190",
  disc(roundOutline(190, 40), 1, "med-a", 96),
  { tags: ["round", "floor"] },
);
one(
  "floor",
  "floor-light",
  "medallion-round-320",
  disc(roundOutline(320, 48), 1, "med-a"),
  { tags: ["round", "floor"] },
);
one(
  "floor",
  "floor-light",
  "medallion-octagon-186",
  disc(roundOutline(186, 8), 1, "med-b", 96),
  { tags: ["floor"] },
);
one(
  "floor",
  "floor-light",
  "floor-ring-254",
  disc(roundOutline(254, 48), 1, "ring-set", 128),
  { tags: ["round"] },
);
one(
  "floor",
  "floor-dark",
  "floor-pad-95",
  disc(roundOutline(95, 24), 1, "pad", 48),
  { tags: ["round", "landing"] },
);
one("floor", "hull", "floor-hatch-96", plate(96, 1, "hatch"));
one("floor", "hull", "floor-hatch-192", plate(192, 1, "hatch"), {
  tags: ["lift"],
});
one("floor", "hull", "floor-grille-128", plate(128, 0.8, "grille"), {
  tags: ["vent"],
});
one("floor", "hull", "floor-grating-128", plate(128, 0.8, "grating"));
one(
  "floor",
  "floor-dark",
  "floor-emblem-96",
  plate(96, 0.3, "emblem", plain("c-floor-dark")),
  { tags: ["sign"] },
);
one(
  "floor",
  "hull",
  "cable-trunk-128",
  box(128, 1, 12, along("trim-dark"), { top: whole("cable") }),
  { tags: ["pipe", "floor"] },
);

// ---------- the pieces that fill the middle of a room ----------

one(
  "floor",
  "face",
  "silo-leaf-192",
  box(192, 1, 96, along("trim-face"), { top: whole("door-blast") }),
  { joints: BOX, tags: ["silo", "door", "blast"] },
);
one(
  "prop",
  "hull",
  "containment-foot-100",
  cutBox(100, 14, 100, 28, along("trim-dark"), {
    top: whole("machine-top"),
  }),
  { tags: ["base"] },
);
one(
  "prop",
  "glass",
  "containment-glass-54",
  tank(
    [
      [31, 0],
      [31, 54],
    ],
    16,
    4,
  ),
  { tags: ["tank", "window"] },
);
one("prop", "face", "containment-lid-26", {
  kind: "lathe",
  profile: [
    [36, 0],
    [42, 4],
    [42, 14],
    [30, 22],
    [18, 26],
  ],
  sides: 16,
  repeat: 4,
  panel: "armour",
  lay: "round",
  shade: "round",
  foot: plain("c-face"),
  top: whole("fan"),
});
one(
  "post",
  "face",
  "containment-clamp-92",
  box(22, 92, 26, middle("buttress"), {
    top: whole("cap"),
    taper: [0.8, 0.7, 0, 12],
  }),
  { tags: ["support", "column"] },
);

one("prop", "glow-energy", "crystal-148", {
  kind: "lathe",
  profile: [
    [0, 0],
    [26, 56],
    [30, 88],
    [12, 132],
    [0, 148],
  ],
  sides: 6,
  panel: "g-energy",
  lay: "round",
  shade: "flat",
  foot: plain("g-energy"),
  top: plain("g-energy"),
});
const ring = (
  profile: Vec2[],
  sides: number,
  panel: "trim" | "trim-accent",
): LatheArgs => ({
  kind: "lathe",
  ring: true,
  profile,
  sides,
  panel,
  lay: "round",
  shade: "round",
  foot: plain(plainOf(panel)),
  top: plain(plainOf(panel)),
});
one(
  "collar",
  "trim",
  "ring-100",
  ring(
    [
      [44, 0],
      [50, 0],
      [50, 8],
      [44, 8],
    ],
    16,
    "trim",
  ),
);
one(
  "collar",
  "accent",
  "ring-80-accent",
  ring(
    [
      [36, 0],
      [40, 0],
      [40, 6],
      [36, 6],
    ],
    16,
    "trim-accent",
  ),
  { name: "accent ring 80" },
);
one(
  "prop",
  "floor-dark",
  "table-round-60",
  solid(octagonOutline(60), 12, along("trim-face"), {
    top: whole("pad"),
    taper: [0.9, 0.9],
  }),
  { name: "projection table 60", tags: ["round", "screen"] },
);
one(
  "prop",
  "face",
  "ammo-rack-50",
  box(50, 18, 22, plain("c-face"), { top: whole("ammo") }),
);
one(
  "post",
  "face",
  "gantry-leg-76",
  cutBox(12, 76, 16, 3, middle("buttress")),
  { tags: ["crane"] },
);
one("prop", "hazard", "hook-block-10", box(10, 6, 10, along("hazard")), {
  joints: TOP,
  tags: ["crane"],
});
one(
  "post",
  "face",
  "pylon-84",
  cutBox(26, 84, 26, 6, middle("buttress"), {
    top: whole("cap"),
    taper: [0.55, 0.55],
  }),
  { tags: ["tower"] },
);
const needle = (profile: Vec2[], sides: number): LatheArgs => ({
  kind: "lathe",
  profile,
  sides,
  panel: "trim",
  lay: "round",
  shade: "round",
  foot: plain("c-trim"),
  top: plain("c-trim"),
});
one(
  "roof",
  "trim",
  "antenna-20",
  needle(
    [
      [1.2, 0],
      [0.8, 20],
    ],
    6,
  ),
  { tags: ["mast"] },
);
one(
  "roof",
  "trim",
  "antenna-70",
  needle(
    [
      [7, 0],
      [5, 5],
      [1.4, 8],
      [0.8, 68],
      [0, 70],
    ],
    6,
  ),
  { tags: ["mast"] },
);
one("roof", "accent", "antenna-dish-18", {
  kind: "lathe",
  profile: [
    [0.5, 0],
    [9, 5.2],
    [9, 6],
    [0, 1.2],
  ],
  sides: 10,
  panel: "trim-accent",
  lay: "round",
  shade: "round",
  foot: plain("c-accent"),
  top: plain("c-accent"),
});

// ---------- raised plates on a hull ----------

/** Outline, place on the hull panel, and height. */
const HULL_PLATES: [string, string, Vec2[], Vec2, number][] = [
  [
    "a",
    "seven sided",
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
    2.6,
  ],
  [
    "b",
    "ramped",
    [
      [-80, -60],
      [40, -60],
      [100, 0],
      [100, 70],
      [-20, 70],
      [-80, 10],
    ],
    [100, 100],
    3.4,
  ],
  [
    "c",
    "long",
    [
      [-150, -24],
      [110, -24],
      [150, 16],
      [150, 30],
      [-120, 30],
      [-150, 0],
    ],
    [190, 60],
    2,
  ],
  [
    "d",
    "eight sided",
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
    4,
  ],
  [
    "e",
    "stepped",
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
    3,
  ],
  [
    "f",
    "arrow",
    [
      [-70, -30],
      [-10, -90],
      [60, -20],
      [60, 40],
      [-70, 40],
    ],
    [250, 120],
    2.2,
  ],
  [
    "g",
    "narrow",
    [
      [-52, -16],
      [36, -16],
      [52, 0],
      [52, 16],
      [-40, 16],
      [-52, 4],
    ],
    [120, 200],
    2.4,
  ],
  [
    "h",
    "diamond",
    [
      [-30, 0],
      [0, -30],
      [30, 0],
      [0, 30],
    ],
    [320, 70],
    3.2,
  ],
];
for (const [letter, word, outline, at, height] of HULL_PLATES)
  one(
    "roof",
    "hull",
    `hull-plate-${letter}`,
    solid(outline, height, along("trim-dark"), {
      top: { panel: "hull", how: "world", at },
    }),
    { name: `hull plate ${word}`, tags: ["ship", "panel", "armour"] },
  );
one(
  "roof",
  "hull",
  "roof-fan-60",
  solid(roundOutline(60, 12), 7, along("trim-dark"), { top: whole("fan") }),
  { tags: ["vent"] },
);
one("roof", "hull", "roof-hatch-48", plate(48, 3, "hatch-s"));
one(
  "roof",
  "face",
  "roof-box-22",
  box(22, 12, 22, along("trim-face"), { top: whole("cap") }),
);
one("roof", "accent", "cooling-fin-44", box(4, 14, 44, plain("c-accent")), {
  tags: ["vent"],
});

// ---------- ship and dock ----------

one(
  "hull",
  "trim",
  "hull-rib-84",
  solid(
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
    6,
    along("trim"),
    { chamfer: 1 },
  ),
  { turn: "rib", tags: ["ship"] },
);
one(
  "hull",
  "face",
  "hull-post-134",
  solid(
    [
      [17, 42],
      [17, 56],
      [13, 60],
      [-12, 60],
      [-16, 55],
      [-28, 16],
      [-48, -18],
      [-30, -74],
      [-10, -74],
      [-10, 20],
      [0, 42],
    ],
    22,
    along("trim-face"),
    { chamfer: 1.5 },
  ),
  { turn: "rib", tags: ["ship", "end", "corner"] },
);
one(
  "hull",
  "face",
  "rampart-buttress-80",
  cutBox(26, 80, 26, 5, middle("buttress"), {
    top: whole("cap"),
    taper: [0.85, 0.7, 0, 5],
  }),
  { tags: ["base", "support", "corner"] },
);
one(
  "hull",
  "face",
  "rampart-post-92",
  cutBox(24, 92, 42, 5, middle("buttress"), { top: whole("cap") }),
  { tags: ["base", "end", "corner"] },
);
one(
  "hull",
  "accent",
  "rampart-plate-44",
  cutBox(44, 24, 6, 2, plain("c-accent"), { chamfer: 2 }),
  { joints: BOX, tags: ["base", "armour", "panel"] },
);
one(
  "hull",
  "face",
  "rampart-vent-52",
  box(52, 26, 7, middle("bay-vent"), {
    top: plain("c-hull"),
    bottom: plain("c-hull"),
    ends: plain("c-hull"),
    chamfer: 1.5,
  }),
  { joints: BOX, tags: ["base", "vent"] },
);
one(
  "outside",
  "face",
  "engine-mount-116",
  cutBox(44, 116, 128, 12, middle("armour"), { top: whole("machine-top") }),
  { joints: BOX, tags: ["ship", "support"] },
);
one(
  "outside",
  "face",
  "fin-root-36",
  cutBox(46, 36, 126, 12, middle("armour"), {
    top: plain("c-face"),
    taper: [0.7, 0.9],
  }),
  { joints: BOX, tags: ["ship", "support"] },
);
one(
  "outside",
  "face",
  "engine-nozzle-256",
  {
    kind: "lathe",
    profile: [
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
    sides: 16,
    repeat: 4,
    panel: "armour",
    lay: "round",
    shade: "round",
    foot: plain("c-face"),
    top: whole("nozzle"),
  },
  { turn: "lie", joints: ENDS, tags: ["ship"] },
);
one(
  "outside",
  "trim",
  "engine-band-140",
  ring(
    [
      [66.5, 0],
      [70, 2],
      [70, 14],
      [66.5, 16],
    ],
    16,
    "trim",
  ),
  { turn: "lie", joints: ENDS, tags: ["ship", "ring"] },
);
one(
  "outside",
  "accent",
  "engine-band-132-accent",
  ring(
    [
      [62.5, 0],
      [66, 4],
      [66, 22],
      [62.5, 26],
    ],
    16,
    "trim-accent",
  ),
  {
    name: "accent engine band 132",
    turn: "lie",
    joints: ENDS,
    tags: ["ship", "ring"],
  },
);
one(
  "outside",
  "trim",
  "engine-fin-160",
  solid(
    [
      [40, 60],
      [150, 66],
      [200, 92],
      [150, 100],
      [60, 86],
    ],
    8,
    along("trim"),
    { top: whole("fin"), bottom: whole("fin"), chamfer: 1.5 },
  ),
  { tags: ["ship"] },
);

/** The two curves of the fin, from its root to its tip: x, then the front and the back edge. */
const FIN: [number, number, number][] = [
  [0, -10, 92],
  [40, -22.6733, 73.0216],
  [80, -40.7507, 48.4972],
  [120, -60.8256, 21.8116],
  [160, -81.3505, -5.5164],
  [200, -101.1406, -32.3414],
  [240, -119.1986, -57.7236],
  [280, -134.6785, -80.9076],
  [320, -146.8849, -101.3611],
  [360, -155.2834, -118.9212],
  [400, -159.5117, -135.5117],
];
const finOutline = [
  ...FIN.map(([x, front]): Vec2 => [x, front]),
  ...FIN.map(([x, , back]): Vec2 => [x, back]).reverse(),
];
one(
  "outside",
  "trim",
  "hull-fin-400",
  solid(finOutline, 18, along("trim"), {
    top: whole("fin"),
    bottom: plain("c-hull"),
    chamfer: 2.5,
  }),
  { joints: BOX, tags: ["ship", "wing"] },
);
one(
  "outside",
  "accent",
  "hull-fin-inlay-220",
  solid(
    finOutline.map(([x, z]): Vec2 => [x * 0.55 + 14, z * 0.55 + 14]),
    5,
    along("trim-accent"),
  ),
  { tags: ["ship", "wing"] },
);
one("outside", "face", "dome-foot-168", {
  kind: "lathe",
  profile: [
    [70, 0],
    [84, 30],
    [84, 48],
    [72, 54],
  ],
  sides: 20,
  repeat: 4,
  panel: "armour",
  lay: "round",
  shade: "round",
  foot: plain("c-face"),
  top: plain("c-face"),
});
one(
  "outside",
  "glass",
  "dome-glass-144",
  {
    kind: "lathe",
    profile: [
      [72, 0],
      [68, 26],
      [52, 48],
      [28, 62],
      [0, 66],
    ],
    sides: 20,
    repeat: 10,
    panel: "glass",
    lay: "round",
    shade: "smooth",
    foot: plain("c-glass"),
    top: plain("c-glass"),
  },
  { tags: ["window"] },
);
one(
  "outside",
  "trim",
  "dome-band-184",
  ring(
    [
      [86, 0],
      [92, 2],
      [92, 8],
      [86, 10],
    ],
    20,
    "trim",
  ),
  { tags: ["ring"] },
);
one(
  "outside",
  "trim",
  "dome-buttress-22",
  box(10, 22, 30, middle("pilaster"), {
    top: whole("cap"),
    taper: [0.8, 0.5, 0, -6],
  }),
);
one(
  "outside",
  "face",
  "dock-pad-64",
  cutBox(64, 30, 64, 14, middle("buttress"), { top: whole("pad") }),
  { joints: BOX, tags: ["ship", "landing"] },
);

// ---------- metal and vents ----------

for (const kind of ["poor", "normal", "rich", "vent"])
  one(
    "resource",
    "hull",
    `socket-${kind}-152`,
    cutBox(152, 0.9, 152, 22, along("trim-dark"), {
      top: whole(`socket-${kind}`),
    }),
    {
      name: kind === "vent" ? "vent socket 152" : `metal socket ${kind} 152`,
      tags: ["floor", "ore"],
    },
  );
for (const [kind, words] of [
  ["1", "one light"],
  ["2", "two lights"],
  ["3", "three lights"],
  ["vent", "hazard"],
])
  one(
    "resource",
    "face",
    `clamp-head-${kind}${kind === "vent" ? "" : "-lit"}`,
    cutBox(25, 10, 25, 6, middle("clamp-side"), {
      top: whole(`clamp-${kind}`),
      taper: [0.8, 0.8, 0, 1.5],
    }),
    { name: `clamp head ${words}`, shape: `clamp-head-${kind}` },
  );
for (const [across, high] of [
  [24, 4],
  [32, 5],
  [40, 6],
])
  one(
    "resource",
    "hull",
    `lode-collar-${across}x${high}`,
    solid(octagonOutline(across), high, along("trim-dark"), {
      top: whole("collar"),
    }),
    { tags: ["ring", "ore"] },
  );
/** Across, high, deep. The depths differ so that a lump is not as wide from every side. */
for (const [across, high, deep] of [
  [6, 16, 6],
  [8, 20, 7],
  [10, 26, 9],
  [12, 30, 10],
  [13, 38, 12],
  [17, 50, 15],
])
  one(
    "resource",
    "ore",
    `ore-lump-${across}x${high}`,
    {
      kind: "lump",
      size: [across, high, deep],
      seed: high * 7919,
      panel: "ore",
    },
    { tags: ["rock", "metal"] },
  );
one(
  "resource",
  "face",
  "trunk-end-30",
  cutBox(30, 12, 18, 4, middle("clamp-side"), { top: plain("c-trim") }),
  { tags: ["pipe"] },
);
one("resource", "face", "vent-stack-30", {
  kind: "lathe",
  profile: [
    [8.5, 0],
    [6.5, 4],
    [6, 23],
    [8.5, 26],
    [8.5, 30],
  ],
  sides: 10,
  repeat: 2,
  panel: "stack",
  lay: "round",
  shade: "round",
  foot: plain("c-face"),
  top: whole("stack-top"),
});

/** In the order they are listed on screen: by category, with every size of a
 *  family side by side. */
function inOrder(all: Part[]): Part[] {
  const families = [...new Set(all.map((part) => part.shape))];
  const category = (part: Part) =>
    CATEGORIES.findIndex(({ id }) => id === part.category);
  return [...all].sort(
    (a, b) =>
      category(a) - category(b) ||
      families.indexOf(a.shape) - families.indexOf(b.shape),
  );
}

export const PARTS: readonly Part[] = inOrder(parts);
