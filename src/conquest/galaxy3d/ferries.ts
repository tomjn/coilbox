/**
 * Where a ferry terminal stands at each end of a long sea crossing: at the
 * landing point where the crossing's track meets the shore. Its apron sits
 * across the coastline, half on the land and half a platform over the water,
 * and its pier runs out from it straight down the shore's slope, which need
 * not be the route's way. A short hop over a strait has none. Pure, so it is
 * tested without a scene.
 */
import type { SeaLook } from "../planets";
import type { PlannedCrossing } from "./crossingPlan";
import type { MapPoint } from "./provinces";
import { CITY_RADIUS, type Town } from "./towns";

/**
 * The shortest stretch of open water, in world units, that has a pier at
 * each end: twice a city's radius. A first value, to tune on screen.
 */
export const FERRY_MIN_SEA = 2 * CITY_RADIUS;

/** How far out along the route a pier's direction is read, in world units. */
const FACING_REACH = 0.5;
/** The shortest and longest a pier reaches out from its apron, in world units. */
export const PIER_REACH: [number, number] = [1.0, 1.6];
/**
 * The apron on the shore behind a pier: how far back onto the land it runs
 * and how wide it is, in world units. About a town block.
 */
export const APRON: [number, number] = [0.7, 1.0];
/** How far the terminal stands out from its landing: half its apron, so the apron sits across the coast. */
const OUT = APRON[0] / 2;
/** How far either side of a landing the shore's slope is read, in world units. */
const SLOPE_REACH = 0.3;

/**
 * Whether a planet's long sea crossings have ferry terminals: only where the
 * sea is water and the towns are open. A basin, maria, lava, ice or acid sea
 * has none, and nor does a planet of sealed outposts.
 */
export const hasFerries = (look: SeaLook, sealedTowns: boolean): boolean =>
  look === "water" && !sealedTowns;

export interface FerryPier {
  /** Where the apron meets the pier, in world x and z. */
  x: number;
  z: number;
  /** The direction out to sea, in radians from world +x to +z. */
  facing: number;
  /** The landing point the crossing's track ends at, in world x and z. */
  landing: [number, number];
  /** How far its pier reaches out, within {@link PIER_REACH}. */
  reach: number;
  /** 0 to 1, different for every terminal, so no two are built alike. */
  seed: number;
  /** The crossing it serves, as `PlannedCrossing` names its ends. */
  a: string;
  b: string;
}

/**
 * A pier at both landings of every crossing in `crossings` whose curve over
 * the water is at least `minSea` long. `toWorld` turns a map point into world
 * x and z, and `height` gives the ground's height at a world point, whose
 * slope the pier runs down. Without it, or on flat ground, the pier runs out
 * along the route. A crossing from a location at sea has no landing at that
 * end.
 */
export function ferryPiers(
  crossings: Iterable<PlannedCrossing>,
  toWorld: (x: number, y: number) => [number, number],
  height?: (x: number, z: number) => number,
  minSea = FERRY_MIN_SEA,
): FerryPier[] {
  const out: FerryPier[] = [];
  for (const { a, b, route } of crossings) {
    if (!route || route.sea.length < 2) continue;
    const sea = route.sea.map(([x, y]) => toWorld(x, y));
    if (worldLength(sea) < minSea) continue;
    const ends: [[MapPoint, MapPoint], [number, number][]][] = [
      [route.jettyA, sea],
      [route.jettyB, [...sea].reverse()],
    ];
    for (const [jetty, line] of ends) {
      // A location at sea puts out from where it stands, with no landing.
      if (jetty[0][0] === jetty[1][0] && jetty[0][1] === jetty[1][1]) continue;
      const [x, z] = line[0];
      let toward = line[line.length - 1];
      for (const p of line)
        if (Math.hypot(p[0] - x, p[1] - z) >= FACING_REACH) {
          toward = p;
          break;
        }
      let facing = Math.atan2(toward[1] - z, toward[0] - x);
      if (height) {
        // Straight down the shore's slope, where it has one.
        const gx = height(x + SLOPE_REACH, z) - height(x - SLOPE_REACH, z);
        const gz = height(x, z + SLOPE_REACH) - height(x, z - SLOPE_REACH);
        if (Math.hypot(gx, gz) > 0) facing = Math.atan2(-gz, -gx);
      }
      const seed = unit(x, z);
      out.push({
        x: x + Math.cos(facing) * OUT,
        z: z + Math.sin(facing) * OUT,
        facing,
        landing: [x, z],
        reach: PIER_REACH[0] + (PIER_REACH[1] - PIER_REACH[0]) * unit(z, x),
        seed,
        a,
        b,
      });
    }
  }
  return out;
}

/** A 0 to 1 value from a world point, the same every time for the same point. */
function unit(a: number, b: number): number {
  const h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return h - Math.floor(h);
}

/** The length of a line of world x and z points. */
function worldLength(line: [number, number][]): number {
  let length = 0;
  for (let k = 1; k < line.length; k++)
    length += Math.hypot(
      line[k][0] - line[k - 1][0],
      line[k][1] - line[k - 1][1],
    );
  return length;
}

/** Where the pier at `pier` ends, out over the water, in world x and z. */
export function pierEnd(pier: FerryPier): [number, number] {
  return [
    pier.x + Math.cos(pier.facing) * pier.reach,
    pier.z + Math.sin(pier.facing) * pier.reach,
  ];
}

/** How far from a pier's end the route bends back onto its curve, in world units. */
const BLEND = 1.5;
/** Points on the bend from a pier's end back onto the route. */
const BLEND_POINTS = 12;

/**
 * A crossing's curve over the water, in map units, starting at the end of
 * `first`'s pier and ending at the end of `last`'s, where each has one. From
 * a pier's end it leaves along the pier's line and bends smoothly back onto
 * the curve {@link BLEND} on. `toWorld` and `toMap` turn map points into
 * world x and z and back.
 */
export function seaFromPiers(
  sea: MapPoint[],
  first: FerryPier | undefined,
  last: FerryPier | undefined,
  toWorld: (x: number, y: number) => [number, number],
  toMap: (x: number, z: number) => [number, number],
): MapPoint[] {
  /** `line` from the end of `pier`'s pier on. */
  const from = (line: MapPoint[], pier: FerryPier): MapPoint[] => {
    const end = pierEnd(pier);
    const [sx, sz] = toWorld(...line[0]);
    const reach = Math.hypot(end[0] - sx, end[1] - sz);
    // The curve past the pier's end, and past the bend back onto it.
    const rest = line.filter((p) => {
      const [x, z] = toWorld(...p);
      return (
        Math.hypot(x - sx, z - sz) > reach &&
        Math.hypot(x - end[0], z - end[1]) > BLEND
      );
    });
    if (rest.length === 0) return [toMap(...end)];
    // A quadratic bend, leaving the pier's end along the pier.
    const join = toWorld(...rest[0]);
    const pull = Math.hypot(join[0] - end[0], join[1] - end[1]) / 2;
    const control = [
      end[0] + Math.cos(pier.facing) * pull,
      end[1] + Math.sin(pier.facing) * pull,
    ];
    const bend: MapPoint[] = [];
    for (let k = 0; k < BLEND_POINTS; k++) {
      const t = k / BLEND_POINTS;
      const u = 1 - t;
      bend.push(
        toMap(
          u * u * end[0] + 2 * u * t * control[0] + t * t * join[0],
          u * u * end[1] + 2 * u * t * control[1] + t * t * join[1],
        ),
      );
    }
    return [...bend, ...rest];
  };
  let out = sea;
  if (first && out.length > 0) out = from(out, first);
  if (last && out.length > 0) out = from([...out].reverse(), last).reverse();
  return out;
}

/** A rectangle on the ground in world units, `w` along `turn` and `d` across it. */
export interface TerminalRect {
  x: number;
  z: number;
  w: number;
  d: number;
  turn: number;
}

/** The apron of the terminal at `pier`, behind its pier, across the coast. */
export function terminalApron(pier: FerryPier): TerminalRect {
  return {
    x: pier.x - (Math.cos(pier.facing) * APRON[0]) / 2,
    z: pier.z - (Math.sin(pier.facing) * APRON[0]) / 2,
    w: APRON[0],
    d: APRON[1],
    turn: pier.facing,
  };
}

/** Whether world `x, z` lies on the apron of any terminal at `piers`. */
export function onApron(
  piers: readonly FerryPier[],
): (x: number, z: number) => boolean {
  const aprons = piers.map(terminalApron);
  return (x, z) =>
    aprons.some((r) => {
      const dx = x - r.x;
      const dz = z - r.z;
      const along = dx * Math.cos(r.turn) + dz * Math.sin(r.turn);
      const across = -dx * Math.sin(r.turn) + dz * Math.cos(r.turn);
      return Math.abs(along) <= r.w / 2 && Math.abs(across) <= r.d / 2;
    });
}

/** The radius of ground levelled under a terminal's apron: its half diagonal, a little over. */
const LEVEL_RADIUS = 0.65;

/**
 * The patch of ground levelled under the terminal at `pier`, as a town the
 * levelling takes: a circle over its apron. It is levelled to
 * {@link TERMINAL_LEVEL}, so the apron is cut flat into a rising shore. The
 * levelling leaves the sea alone, so its half over the water stays water.
 */
export function terminalSite(pier: FerryPier): Town {
  const { x, z } = terminalApron(pier);
  return {
    node: -1,
    x,
    z,
    radius: LEVEL_RADIUS,
    capital: false,
    seed: 0,
    axis: 0,
    aspect: 1,
    waves: [0, 0, 0],
  };
}

/** The level a terminal's ground is cut to, as a heightmap value: the lowest land. */
export const TERMINAL_LEVEL = 1 / 255;
