/**
 * What the panels of the indoor sheet are made of. A panel says which material is where, and
 * a style says what each material looks like. `styles.json` has the styles. The kit in
 * `scripts/indoor-kit/` reads it too.
 */

import styles from "./styles.json";

export type StyleName = keyof typeof styles;
export const STYLE_NAMES = Object.keys(styles) as StyleName[];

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
  /** Grime gathers in its hollows. */
  dirty: boolean;
}
export interface Style {
  /** From 0 to 1. */
  wear: number;
  grime: number;
  grimeRgb: readonly [number, number, number];
  edgeLight: number;
  /** By the number in `MAT`. */
  materials: Material[];
}

const rgb = (hex: string): [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

export function styleOf(name: StyleName): Style {
  const { wear, grime, grimeColour, edgeLight, materials } = styles[name];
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
    wear,
    grime,
    grimeRgb: rgb(grimeColour),
    edgeLight,
    materials: Object.keys(MAT).map((key) => {
      const one = all[key];
      return {
        rgb: rgb(one.colour),
        metal: one.metal,
        gloss: one.gloss,
        paint: one.paint ?? false,
        glow: one.glow ?? 1,
        uneven: one.uneven ?? 0,
        dirty: !(key in SAME),
      };
    }),
  };
}
