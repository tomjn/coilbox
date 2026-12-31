/**
 * What the panels of the indoor sheet are made of. A panel says which material is where, and
 * a style says what each material looks like. `styles.json` has the styles. The kit in
 * `scripts/indoor-kit/` reads it too.
 */

import type { RawAtlasManifest } from "../pack";
import { PPE } from "./field";
import layout from "./layout.json";
import styles from "./styles.json";

export type StyleName = keyof typeof styles;
export const STYLE_NAMES = Object.keys(styles) as StyleName[];

/** The folder that a style ships in, under `legoparts/packs/`. The military style is the
 *  library's own. */
export const packFolder = (name: StyleName) =>
  name === "military" ? "indoor" : `indoor-${name}`;

/** Its colour, its second texture and the smaller copies of that. */
export const picturesOf = (name: StyleName) => [
  `indoor-${name}.png`,
  `indoor-${name}-tex2.png`,
  `indoor-${name}-tex2-mips.png`,
];

/** The manifest of a style that is an atlas pack for the library. */
export function stylePack(name: StyleName): RawAtlasManifest {
  const [tex1, tex2] = picturesOf(name);
  const side = layout.elmos * PPE;
  return {
    schemaVersion: 1,
    id: `coilbox-indoor-${name}`,
    reskins: "coilbox-indoor",
    version: "1",
    licence: "CC0-1.0",
    atlas: { width: side, height: side },
    textures: { tex1, tex2 },
  };
}

/** The numbers that panels are drawn with. */
export const MAT = {
  hull: 0,
  face: 1,
  trim: 2,
  accent: 3,
  recess: 4,
  black: 5,
  glass: 6,
  hazard: 7,
  light: 8,
  energy: 9,
  warn: 10,
  inlay: 11,
  bare: 12,
  floorL: 13,
  floorD: 14,
  white: 15,
  red: 16,
  green: 17,
  ore: 18,
  lode: 19,
  hot: 20,
  team: 21,
  plate: 22,
  vein: 23,
};

interface StyleMaterial {
  colour: string;
  /** From 0 to 1. */
  metal: number;
  /** From 0, dull, to 1, a mirror. */
  gloss: number;
  /** Paint wears off at edges, down to `bare`. */
  paint?: boolean;
  /** How strong its light is, 1 if left out. */
  glow?: number;
  /** How much smoother a lighter plate of it is than a darker one. */
  uneven?: number;
  /** How much its gloss changes from place to place, for metal that is rubbed by hand. */
  burnished?: number;
}

/** Raw metal and its light, heat, and the team colour are the same in every style. The
 *  player's colour covers `team`, so its grey shows only where a game has no team. */
const SAME: Record<string, StyleMaterial> = {
  // Lumps of raw metal, and the flat plates of it on a socket. A lump shows the player its
  // sides, which reflect the dark horizon, so it is lighter and less of a mirror.
  ore: { colour: "#a6a7ab", metal: 0.7, gloss: 0.55, uneven: 0.05 },
  plate: { colour: "#8c8d8f", metal: 1, gloss: 0.68, uneven: 0.07 },
  // The light that comes out between them. It is deeper than that of the lamps, so that it
  // stays violet where it is strong.
  vein: { colour: "#6c3cf2", metal: 0, gloss: 0.5 },
  lode: { colour: "#b08cff", metal: 0, gloss: 0.5 },
  hot: { colour: "#ff7420", metal: 0, gloss: 0.5 },
  team: { colour: "#b4b8bc", metal: 0.15, gloss: 0.45 },
};

export interface Material {
  rgb: readonly [number, number, number];
  metal: number;
  gloss: number;
  paint: boolean;
  glow: number;
  uneven: number;
  burnished: number;
  /** Grime gathers in its hollows. */
  dirty: boolean;
}
export interface Style {
  /** From 0 to 1. */
  wear: number;
  grime: number;
  grimeRgb: readonly [number, number, number];
  edgeLight: number;
  /** How uneven its colour and gloss are, where 1 is worn paint and 0 is a clean glaze. */
  grain: number;
  /** How much of it is under water. */
  wet: number;
  /** How bright its outer walls are beside the same paint inside, where there is less light. */
  outside: number;
  /** By the number in `MAT`. */
  materials: Material[];
}

const rgb = (hex: string): [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

export function styleOf(name: StyleName): Style {
  const { grimeColour, materials, ...numbers } = styles[name];
  const all: Record<string, StyleMaterial> = { ...materials, ...SAME };
  // The lights of a base in lockdown are weaker.
  if (name === "dim")
    for (const [light, glow] of [
      ["lode", 0.8],
      ["vein", 0.5],
      ["hot", 0.8],
    ] as const)
      all[light] = { ...all[light], glow };
  return {
    ...numbers,
    grimeRgb: rgb(grimeColour),
    materials: Object.keys(MAT).map((key) => {
      const one = all[key];
      return {
        rgb: rgb(one.colour),
        metal: one.metal,
        gloss: one.gloss,
        paint: one.paint ?? false,
        glow: one.glow ?? 1,
        uneven: one.uneven ?? 0,
        burnished: one.burnished ?? 0,
        dirty: !(key in SAME),
      };
    }),
  };
}
