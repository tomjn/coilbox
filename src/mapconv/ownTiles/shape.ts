/**
 * The heights of each piece of coilbox's own tile set, and what the painter has to know
 * about its form. Heights are above the water, which is at 0. Lengths and heights are
 * in elmos.
 */

import { hashString } from "../../conquest/rng";
import {
  clamp,
  mix,
  SIDE,
  type Side,
  type SideKind,
  type Sides,
  smooth,
  unit,
} from "./field";

export const LOW = 16;
export const HIGH = 80;
export const BED = -48;
const RIVER_BED = -30;
/** The middle of a slope, a cliff and a shore, along a side. */
const MIDDLE = SIDE / 2;
/** Where the grass ends on a beach, in elmos from the seabed's end of a shore. */
const GRASS_FROM = 384;
/** Where it ends beside a river, in elmos from the river's middle. */
const BANK = 112;

const slopeAt = (s: number) => HIGH - (HIGH - LOW) * smooth((s - 64) / 384);
const cliffAt = (s: number) => HIGH - (HIGH - LOW) * smooth((s - 236) / 40);
/** Two rises laid over each other, so the beach is gentler than the drop into the sea. */
function shoreAt(s: number) {
  const t = clamp((s - 48) / 400, 0, 1);
  return BED + 46 * smooth(t / 0.72) + 18 * smooth((t - 0.4) / 0.6);
}
/** At a distance from the middle of a river. */
const riverAt = (d: number) =>
  RIVER_BED + (LOW - RIVER_BED) * smooth((d - 30) / 100);
const fordAt = (d: number) => LOW - 22 + 22 * smooth((d - 20) / 170);

/** The height of a side at a distance from its first end. */
export function profile(kind: SideKind, s: number) {
  if (kind === "slope") return slopeAt(s);
  if (kind === "cliff") return cliffAt(s);
  if (kind === "shore") return shoreAt(s);
  if (kind === "bed") return BED;
  if (kind === "river") return riverAt(Math.abs(s - MIDDLE));
  return LOW;
}

type At = (x: number, z: number) => number;
export interface Shape {
  size: number;
  sides: Sides;
  height: At;
  /** Where rock is: elmos up the hill from the middle of the band, half its width, and
   *  how much of the band there is, from 0 to 1. */
  rock?: {
    up: At;
    half: At;
    keep: At /** How far the shading of the foot and the top goes. */;
    reach?: At;
    lip: boolean;
    /** From 0, a slope that units climb, to 1, a cliff that they cannot. */
    cliff?: At;
    /** How far the bare flank goes below and above the middle of the band. */
    flank?: readonly [At, At];
  };
  /** How much a place is part of a ramp. */
  ramp?: At;
  /** Worn or bare earth, from 0 to 1. */
  worn?: At;
  /** Loose stones, from 0 to 1. */
  stony?: At;
  /** Elmos inland from the end of the grass, less than 0 on a beach and in water. */
  inland?: At;
}

export type Kind =
  | "level"
  | "slope"
  | "slopeOuter"
  | "slopeInner"
  | "slopeOpposite"
  | "cliff"
  | "cliffOuter"
  | "cliffInner"
  | "cliffRamp"
  | "cliffRampBent"
  | "slopeIntoCliff"
  | "coast"
  | "coastOuter"
  | "coastInner"
  | "coastOpposite"
  | "sea"
  | "river"
  | "riverBend"
  | "riverFork"
  | "riverSpring"
  | "riverFord"
  | "riverMouth"
  | "hill"
  | "ridge"
  | "crater"
  | "craterRagged"
  | "pond"
  | "plateau"
  | "plateauTwo";

/** The same function, which remembers its last answer. The parts of a shape ask for the
 *  same place one after another. */
function once(at: At): At {
  let lastX = Number.NaN;
  let lastZ = Number.NaN;
  let value = 0;
  return (x, z) => {
    if (x !== lastX || z !== lastZ) {
      value = at(x, z);
      lastX = x;
      lastZ = z;
    }
    return value;
  };
}

const LEVEL: Side = { kind: "level" };
const all = (a: Side, b = a, c = a, d = a): Sides => [a, b, c, d];

export function shapeOf(
  set: string,
  id: string,
  kind: Kind,
  size: number,
): Shape {
  const seed = hashString(`${set}/${id}/shape`);
  const mid = size / 2;
  /** The smaller of two, with the crease between them rounded off. */
  const least = (a: number, b: number, round: number) => {
    const h = clamp(0.5 + (b - a) / (2 * round), 0, 1);
    return mix(b, a, h) - round * h * (1 - h);
  };
  /** Fades to nothing at the sides, where the profile has to be exact. */
  const inner = (x: number, z: number, over = 110) =>
    smooth(Math.min(x, size - x, z, size - z) / over);
  const noise = (x: number, z: number, cell: number, k: number) =>
    clamp(
      unit(x, z, cell, seed + k, 1) +
        0.12 * unit(x, z, cell / 3, seed + k + 5, 1),
      -1.7,
      1.7,
    );
  const wander = (x: number, z: number, much: number, cell: number, k = 0) =>
    inner(x, z) * much * noise(x, z, cell, k);

  /** The five ways a rise can lie in a tile, as elmos from its first end. */
  const straight: At = (_, z) => z;
  const outer: At = (x, z) => Math.sqrt(x * x + z * z);
  const innerCorner: At = (x, z) => SIDE - outer(SIDE - x, SIDE - z);
  const opposite: At = (x, z) =>
    Math.min(outer(x, z), outer(SIDE - x, SIDE - z));

  const rise = (from: At, type: "slope" | "cliff", sides: Sides): Shape => {
    const slope = type === "slope";
    // Where a slope is steeper it is shorter, and its rock is wider. At a side both are
    // as every other tile has them.
    const steep: At = once(
      (x, z) =>
        0.5 +
        inner(x, z, 130) * 0.5 * clamp(0.85 * noise(x, z, 130, 31), -1, 1),
    );
    const s: At = once(
      (x, z) =>
        from(x, z) + (slope ? wander(x, z, 9, 190) : wander(x, z, 24, 150)),
    );
    const at: At = (x, z) =>
      slope
        ? slopeAt(MIDDLE + (s(x, z) - MIDDLE) * (0.82 + 0.36 * steep(x, z)))
        : cliffAt(s(x, z));
    return {
      size,
      sides,
      height: at,
      rock: {
        up: (x, z) => MIDDLE - s(x, z),
        half: (x, z) =>
          slope
            ? mix(20, 62, steep(x, z))
            : 38 + 6 * inner(x, z) * noise(x, z, 120, 33),
        keep: (x, z) =>
          slope
            ? 1 -
              inner(x, z, 90) * clamp(0.32 + 0.4 * noise(x, z, 95, 34), 0, 0.75)
            : 1,
        cliff: () => (slope ? 0 : 1),
        flank: slope ? [() => 168, () => 150] : [() => 132, () => 84],
        reach: () => (slope ? 192 : 60),
        lip: true,
      },
    };
  };
  const slope: Side = { kind: "slope" };
  const cliff: Side = { kind: "cliff" };
  const shore: Side = { kind: "shore" };
  const bed: Side = { kind: "bed" };
  const river: Side = { kind: "river" };
  const flip = (side: Side): Side => ({ ...side, flip: true });

  /** Cuts a ramp through a cliff. `across` is the distance from the ramp's middle line,
   *  `along` goes from its top to its foot. */
  const withRamp = (base: Shape, across: At, along: At): Shape => {
    const much: At = once((x, z) => 1 - smooth((across(x, z) - 60) / 46));
    const rock = base.rock;
    if (!rock) return base;
    return {
      ...base,
      height: (x, z) =>
        mix(base.height(x, z), slopeAt(along(x, z)), much(x, z)),
      // The rock ends in boulders beside the ramp.
      rock: {
        ...rock,
        keep: (x, z) =>
          rock.keep(x, z) *
          (1 -
            0.95 *
              smooth((184 + 16 * noise(x, z, 60, 55) - across(x, z)) / 74)),
      },
      stony: (x, z) =>
        Math.max(
          base.stony?.(x, z) ?? 0,
          0.95 *
            smooth((178 - across(x, z)) / 40) *
            smooth((across(x, z) - 84) / 22) *
            smooth((74 - Math.abs(rock.up(x, z))) / 40),
        ),
      ramp: (x, z) => Math.max(base.ramp?.(x, z) ?? 0, much(x, z)),
      worn: (x, z) =>
        Math.max(
          base.worn?.(x, z) ?? 0,
          smooth((72 - across(x, z) + 24 * noise(x, z, 60, 51)) / 74) *
            smooth((along(x, z) - 30 + 40 * noise(x, z, 70, 52)) / 190) *
            smooth((SIDE - 30 - along(x, z) + 40 * noise(x, z, 70, 53)) / 190),
        ),
    };
  };

  const coast = (from: At, sides: Sides): Shape => {
    let off = 0;
    for (let i = 0; i < 8; i++) off += noise(96 + i * 46, 256, 170, 0) / 8;
    const s: At = once((x, z) =>
      clamp(
        from(x, z) + inner(x, z, 150) * 26 * (noise(x, z, 170, 0) - off),
        0,
        2 * SIDE,
      ),
    );
    return {
      size,
      sides,
      height: (x, z) => shoreAt(s(x, z)),
      inland: (x, z) => s(x, z) - GRASS_FROM,
    };
  };
  const water = (d: At, sides: Sides): Shape => ({
    size,
    sides,
    height: (x, z) => riverAt(d(x, z)),
    inland: (x, z) => d(x, z) - BANK,
  });
  const straightRiver: At = once((x, z) =>
    Math.abs(x - MIDDLE + wander(x, z, 34, 190)),
  );
  const bend: At = once((x, z) =>
    Math.abs(outer(SIDE - x, z) - MIDDLE + wander(x, z, 26, 190, 11)),
  );

  /** The distance from a rounded square in the middle, less than 0 inside it. */
  const box =
    (half: number, corner: number): At =>
    (x, z) => {
      const a = Math.abs(x - mid) - half + corner;
      const b = Math.abs(z - mid) - half + corner;
      return (
        Math.min(Math.max(a, b), 0) +
        outer(Math.max(a, 0), Math.max(b, 0)) -
        corner
      );
    };
  const plateau = (): Shape => {
    const d = once(box(318, 130));
    return withRamp(
      rise(
        (x, z) => MIDDLE + d(x, z) + 14 * noise(x, z, 210, 77),
        "cliff",
        all(LEVEL),
      ),
      (x, z) => (z > mid ? Math.abs(x - mid - 20) : SIDE),
      (_x, z) => clamp((z - mid - 160) * 1.18 + 64, 0, SIDE),
    );
  };

  switch (kind) {
    case "level":
      return { size, sides: all(LEVEL), height: () => LOW };
    case "slope":
      return rise(straight, "slope", [LEVEL, LEVEL, slope, slope]);
    case "slopeOuter":
      return rise(outer, "slope", [slope, LEVEL, slope, LEVEL]);
    case "slopeInner": {
      const one = rise(innerCorner, "slope", [LEVEL, slope, LEVEL, slope]);
      return {
        ...one,
        stony: (x, z) =>
          0.8 *
          smooth((outer(SIDE - x, SIDE - z) - 70) / 60) *
          smooth((250 - outer(SIDE - x, SIDE - z)) / 70) *
          inner(x, z, 90),
      };
    }
    case "slopeOpposite":
      return rise(opposite, "slope", [slope, flip(slope), slope, flip(slope)]);
    case "cliff":
      return rise(straight, "cliff", [LEVEL, LEVEL, cliff, cliff]);
    case "cliffOuter":
      return rise(outer, "cliff", [cliff, LEVEL, cliff, LEVEL]);
    case "cliffInner": {
      const one = rise(innerCorner, "cliff", [LEVEL, cliff, LEVEL, cliff]);
      return {
        ...one,
        stony: (x, z) =>
          0.8 *
          smooth((outer(SIDE - x, SIDE - z) - 120) / 60) *
          smooth((250 - outer(SIDE - x, SIDE - z)) / 40) *
          inner(x, z, 90),
      };
    }
    case "cliffRamp":
      return withRamp(
        rise(straight, "cliff", [LEVEL, LEVEL, cliff, cliff]),
        (x) => Math.abs(x - mid),
        straight,
      );
    case "cliffRampBent":
      return withRamp(
        rise(straight, "cliff", [LEVEL, LEVEL, cliff, cliff]),
        (x, z) => Math.abs(x - mid - 88 * (smooth(z / SIDE) - 0.5)),
        straight,
      );
    case "slopeIntoCliff": {
      const a = rise(straight, "slope", [LEVEL, LEVEL, slope, cliff]);
      const b = rise(straight, "cliff", [LEVEL, LEVEL, slope, cliff]);
      const t: At = (x) => smooth((x - 60) / (SIDE - 120));
      const join =
        (one: At, two: At): At =>
        (x, z) =>
          mix(one(x, z), two(x, z), t(x, z));
      if (!a.rock || !b.rock) return a;
      return {
        ...a,
        height: join(a.height, b.height),
        rock: {
          ...a.rock,
          up: join(a.rock.up, b.rock.up),
          half: join(a.rock.half, b.rock.half),
          keep: join(a.rock.keep, b.rock.keep),
          cliff: t,
          flank: [
            (x, z) => mix(168, 132, t(x, z)),
            (x, z) => mix(150, 84, t(x, z)),
          ],
          reach: (x, z) => mix(192, 60, t(x, z)),
        },
      };
    }
    case "coast":
      return coast(straight, [bed, LEVEL, shore, shore]);
    case "coastOuter":
      return coast(outer, [shore, LEVEL, shore, LEVEL]);
    case "coastInner":
      return coast(innerCorner, [bed, shore, bed, shore]);
    case "coastOpposite":
      return coast(opposite, [shore, flip(shore), shore, flip(shore)]);
    case "sea":
      return {
        size,
        sides: all(bed),
        height: (x, z) => BED + wander(x, z, 5, 150),
        inland: () => -SIDE,
      };
    case "river":
      return water(straightRiver, [river, river, LEVEL, LEVEL]);
    case "riverBend":
      return water(bend, [river, LEVEL, LEVEL, river]);
    case "riverFork":
      return water(
        (x, z) =>
          mix(
            Math.min(straightRiver(x, z), bend(x, z)),
            Math.max(0, least(straightRiver(x, z), bend(x, z), 46)),
            inner(x, z, 60),
          ),
        [river, river, LEVEL, river],
      );
    case "riverSpring": {
      const head: At = (x, z) => outer(x - mid, z - 236);
      const d: At = once((x, z) =>
        Math.max(
          0,
          (z > 236
            ? Math.abs(x - mid + wander(x, z, 24, 170) * smooth((z - 236) / 90))
            : head(x, z)) -
            22 * smooth((130 - head(x, z)) / 90) +
            9 * inner(x, z) * noise(x, z, 70, 3),
        ),
      );
      // Slabs and scree round the head, thinner down the banks and uneven.
      const much: At = once((x, z) =>
        clamp(
          smooth((330 - z) / 200) * (0.86 + 0.55 * noise(x, z, 70, 21)),
          0,
          1,
        ),
      );
      return {
        ...water(d, [LEVEL, river, LEVEL, LEVEL]),
        rock: {
          up: (x, z) => d(x, z) - 106,
          half: (x, z) => 36 * much(x, z),
          keep: (x, z) => much(x, z) - 3 * smooth((z - 330) / 60),
          lip: false,
        },
        stony: (x, z) =>
          0.9 *
          much(x, z) *
          smooth((178 - d(x, z)) / 50) *
          smooth((d(x, z) - 40) / 40),
      };
    }
    case "riverFord": {
      const at: At = (_, z) => 1 - smooth((Math.abs(z - mid) - 44) / 80);
      const base = water(straightRiver, [river, river, LEVEL, LEVEL]);
      return {
        ...base,
        height: (x, z) =>
          mix(
            riverAt(straightRiver(x, z)),
            fordAt(straightRiver(x, z)),
            at(x, z),
          ),
        stony: (x, z) => at(x, z) * smooth((150 - straightRiver(x, z)) / 60),
        worn: (x, z) =>
          1.3 *
          smooth((60 - Math.abs(z - mid - wander(x, z, 14, 120))) / 36) *
          smooth((236 + 40 * noise(x, z, 70, 61) - straightRiver(x, z)) / 100) *
          smooth((Math.min(x, size - x) - 14) / 50),
      };
    }
    case "riverMouth": {
      const sides: Sides = [bed, river, shore, shore];
      const sea = coast(straight, sides);
      const toSea: At = once((x, z) => (sea.inland?.(x, z) ?? 0) + GRASS_FROM);
      // The channel widens like a fan, and its bed comes up to the sea's by the middle of
      // the tile.
      const fan: At = once(
        (x, z) => straightRiver(x, z) / (1 + 1.15 * smooth((430 - z) / 190)),
      );
      // Elmos that the corner between the beach and the bank is cut back by, so the sand
      // ends in two rounded spits.
      const spit = once((x, z) => {
        const a = toSea(x, z) - 290;
        const b = fan(x, z) - 90;
        return (Math.min(a, b) - least(a, b, 190)) * inner(x, z, 90);
      });
      return {
        ...sea,
        height: (x, z) => {
          const back = spit(x, z);
          const channel = mix(
            riverAt(Math.max(0, fan(x, z) - back)),
            LOW,
            smooth((292 - toSea(x, z)) / 100),
          );
          const open = shoreAt(toSea(x, z) - back);
          return mix(
            Math.min(open, channel),
            least(open, channel, 12),
            inner(x, z, 60),
          );
        },
        inland: (x, z) =>
          Math.min(toSea(x, z) - GRASS_FROM, fan(x, z) - BANK) - spit(x, z),
      };
    }
    case "hill": {
      // One flank is rocky and the other is grass.
      const far = outer((seed % 97) - 48, ((seed >>> 8) % 97) - 48) + 1;
      const [fx, fz] = [
        ((seed % 97) - 48) / far,
        (((seed >>> 8) % 97) - 48) / far,
      ];
      const r: At = once(
        (x, z) =>
          outer((x - mid) * (0.86 + 0.0006 * (seed % 256)), z - mid) +
          wander(x, z, 17, 150),
      );
      return {
        size,
        sides: all(LEVEL),
        height: (x, z) => LOW + 46 * smooth((212 - r(x, z)) / 196),
        rock: {
          up: (x, z) => 112 - r(x, z),
          half: () => 24,
          keep: (x, z) =>
            clamp(
              0.4 +
                (0.75 * ((x - mid) * fx + (z - mid) * fz)) / 112 +
                0.25 * noise(x, z, 90, 41),
              0,
              1,
            ),
          lip: true,
          flank: [() => 92, () => 74],
        },
      };
    }
    case "ridge": {
      const d: At = once(
        (x, z) =>
          outer(
            Math.max(0, Math.abs(x - mid) - 74),
            z -
              mid -
              38 *
                unit(x, 9, 190, seed, 1) *
                smooth((mid - Math.abs(x - mid)) / 170),
          ) + wander(x, z, 12, 80, 3),
      );
      // The rock is on the crest, and the grass on both flanks.
      const end: At = (x) => smooth((Math.abs(x - mid) - 70) / 90);
      return {
        size,
        sides: all(LEVEL),
        height: (x, z) => LOW + 48 * smooth((170 - d(x, z)) / 166),
        rock: {
          up: (x, z) => -Math.max(0, d(x, z)),
          half: (x, z) => 30 + 12 * noise(x, z, 80, 9),
          keep: (x, z) => 1 - 0.6 * end(x, z),
          lip: true,
          flank: [() => 150, () => 1000],
        },
      };
    }
    case "crater":
    case "craterRagged": {
      const ragged = kind === "craterRagged";
      const radius = 104 + (seed % 5) * 11;
      const u: At = once(
        (x, z) =>
          outer(x - mid, z - mid) /
          (radius +
            (ragged
              ? wander(x, z, 21, 84) + wander(x, z, 7, 30, 12)
              : wander(x, z, 8, 110))),
      );
      const height: At = (x, z) => {
        const v = u(x, z);
        return (
          LOW +
          (v >= 1
            ? 11 * smooth((1.6 - v) / 0.6)
            : -13 + 24 * smooth((v - 0.5) / 0.5))
        );
      };
      return {
        size,
        sides: all(LEVEL),
        height,
        rock: {
          up: (x, z) => (u(x, z) - 0.8) * radius,
          half: (x, z) => radius * (0.17 + 0.05 * noise(x, z, 60, 9)),
          keep: (x, z) =>
            ragged ? clamp(0.72 + 0.4 * noise(x, z, 75, 15), 0.2, 1) : 0.93,
          lip: false,
        },
        worn: (x, z) =>
          u(x, z) < 0.8 ? 1 : 0.85 * smooth((1.5 - u(x, z)) / 0.6),
        stony: (x, z) =>
          u(x, z) < 0.8
            ? 0.25 + 0.6 * smooth((u(x, z) - 0.25) / 0.4)
            : 0.3 * smooth((1.4 - u(x, z)) / 0.4),
      };
    }
    case "pond": {
      const d: At = once((x, z) =>
        Math.max(
          0,
          outer(x - mid, (z - mid) * 1.15) + wander(x, z, 26, 130) - 34,
        ),
      );
      return water(d, all(LEVEL));
    }
    case "plateau":
      return plateau();
    case "plateauTwo":
      return withRamp(
        plateau(),
        (x, z) => (x < mid ? Math.abs(z - mid + 30) : SIDE),
        (x) => clamp((mid - x - 160) * 1.18 + 64, 0, SIDE),
      );
  }
}
