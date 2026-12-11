/**
 * Where a ferry terminal stands at each end of a long sea crossing: on the
 * landing point where the crossing's track meets the shore, its apron back
 * on the land and its pier out along the route over the water. A short hop
 * over a strait has none. Pure, so it is tested without a scene.
 */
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
/** How far a pier reaches out from its landing, in world units. */
export const PIER_REACH = 1.25;
/**
 * The apron on the shore behind a pier: how far back onto the land it runs
 * and how wide it is, in world units. About a town block.
 */
export const APRON: [number, number] = [0.7, 1.0];

export interface FerryPier {
  /** The landing point, in world x and z. */
  x: number;
  z: number;
  /** The direction out to sea, in radians from world +x to +z. */
  facing: number;
  /** The crossing it serves, as `PlannedCrossing` names its ends. */
  a: string;
  b: string;
}

/**
 * A pier at both landings of every crossing in `crossings` whose curve over
 * the water is at least `minSea` long. `toWorld` turns a map point into world
 * x and z. A crossing from a location at sea has no landing at that end.
 */
export function ferryPiers(
  crossings: Iterable<PlannedCrossing>,
  toWorld: (x: number, y: number) => [number, number],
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
      out.push({
        x,
        z,
        facing: Math.atan2(toward[1] - z, toward[0] - x),
        a,
        b,
      });
    }
  }
  return out;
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

/**
 * A crossing's curve over the water, in map units, with the stretch under a
 * pier cut off each end that has one, so its line starts where the pier
 * ends. `jettyA` and `jettyB` are the route's, which say whether an end has
 * a landing. A crossing too short for piers comes back as it was.
 */
export function seaPastPiers(
  sea: MapPoint[],
  jettyA: [MapPoint, MapPoint],
  jettyB: [MapPoint, MapPoint],
  toWorld: (x: number, y: number) => [number, number],
  minSea = FERRY_MIN_SEA,
): MapPoint[] {
  if (sea.length < 2) return sea;
  const world = (line: MapPoint[]) => line.map(([x, y]) => toWorld(x, y));
  if (worldLength(world(sea)) < minSea) return sea;
  const landed = ([p, q]: [MapPoint, MapPoint]) =>
    p[0] !== q[0] || p[1] !== q[1];
  /** `line` with its first {@link PIER_REACH} world units cut off. */
  const cut = (line: MapPoint[]): MapPoint[] => {
    const points = world(line);
    let left = PIER_REACH;
    for (let k = 1; k < points.length; k++) {
      const step = Math.hypot(
        points[k][0] - points[k - 1][0],
        points[k][1] - points[k - 1][1],
      );
      if (step > left) {
        const t = left / step;
        const [p, q] = [line[k - 1], line[k]];
        return [
          [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t],
          ...line.slice(k),
        ];
      }
      left -= step;
    }
    return line.slice(-1);
  };
  let out = sea;
  if (landed(jettyA)) out = cut(out);
  if (landed(jettyB)) out = cut([...out].reverse()).reverse();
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

/** The apron of the terminal at `pier`, on the land behind its landing. */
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
 * {@link TERMINAL_LEVEL}, so the apron is cut flat into a rising shore.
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
