/**
 * The edges of rooms as the pieces on them see them (issue #7504): joined where only the far side
 * of an edge changes, and with what every corner is.
 */

import type { MapPoint } from "./mapDoc";
import { type Chain, edgeKind, isRampart, type Run } from "./roomGrid";
import { SQUARE } from "./roomShapes";

export const placeKey = ({ x, z }: MapPoint) => `${x},${z}`;

/** The way of a run in eighths of a turn, clockwise from east. */
export function wayOf({ from, to }: Pick<Run, "from" | "to">): number {
  const [x, z] = [Math.sign(to.x - from.x), Math.sign(to.z - from.z)];
  return (Math.round((Math.atan2(z, x) * 4) / Math.PI) + 8) % 8;
}

/** How a piece on a run is turned, in degrees: its inner side is on the right of the way. */
export const turnOf = (way: number) => (((8 - way) % 8) * 45 + 360) % 360;

/** The place `along` elmos down a way and `inward` to its right. */
export function placeAt(
  { x, z }: MapPoint,
  way: number,
  along: number,
  inward = 0,
): MapPoint {
  const angle = (way * Math.PI) / 4;
  const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
  return { x: x + dx * along - dz * inward, z: z + dz * along + dx * inward };
}

/** Whether two runs, one after the other, go on straight with the same pieces. */
const isOneRun = (a: Run, b: Run) =>
  wayOf(a) === wayOf(b) && isRampart(a) === isRampart(b);

/** One run in place of two that go on straight. */
const joined = (a: Run, b: Run): Run => ({
  ...a,
  to: b.to,
  steps: a.steps + b.steps,
  sides: [
    ...a.sides,
    ...b.sides.map((side) => ({ ...side, into: side.into + a.steps })),
  ],
});

/** A run in two, at one of its steps. */
function splitAt(run: Run, step: number, at: MapPoint): [Run, Run] {
  const part = (from: number, to: number) =>
    run.sides.flatMap((side) => {
      const low = Math.max(from, side.into);
      const high = Math.min(to, side.into + side.steps);
      if (high <= low) return [];
      const skipped = side.back
        ? side.into + side.steps - high
        : low - side.into;
      return [
        {
          ...{ ...side, at: side.at + skipped },
          ...{ steps: high - low, into: low - from },
        },
      ];
    });
  return [
    { ...run, to: at, steps: step, sides: part(0, step) },
    {
      ...{ ...run, from: at, steps: run.steps - step },
      sides: part(step, run.steps),
    },
  ];
}

/** The runs with every wall cut at `points`. */
function cutAt(chain: Chain, points: readonly MapPoint[]): Chain {
  if (edgeKind(chain.runs[0]) !== "wall") return chain;
  const runs = chain.runs.flatMap((run) => {
    const long = Math.hypot(run.to.x - run.from.x, run.to.z - run.from.z);
    const on = points
      .map((at) => ({
        at,
        near: Math.hypot(at.x - run.from.x, at.z - run.from.z),
        far: Math.hypot(at.x - run.to.x, at.z - run.to.z),
      }))
      .filter(({ near, far }) => near && far && near + far < long + 0.01)
      .toSorted((a, b) => b.near - a.near);
    // The last one first, so that the steps before it still count from the start.
    const parts = [run];
    for (const { at, near } of on)
      parts.splice(
        ...([0, 1] as const),
        ...splitAt(parts[0], Math.round(near / stepLength(run)), at),
      );
    return parts;
  });
  return { ...chain, runs };
}

/**
 * The chains as pieces go along them. Those are joined that are one edge to the eye: the hull goes
 * on where a drop turns to land, and a deck where the drop ends at the end of the map. Where a
 * wall or a deck starts or ends as well, the edge has an end there. A joined run keeps the
 * `outer` of its first part. A hull over a drop and one beside land stay two runs of a chain, also
 * where they go on straight, because each has pieces of its own.
 *
 * At `touching`, where two floors meet in a point, each wall goes on round the solid and not round
 * its floor. The two walls would go through each other otherwise.
 */
export function joinedChains(
  chains: readonly Chain[],
  touching: readonly MapPoint[] = [],
): Chain[] {
  const after = new Map<Run, Run>();
  const runs: Run[] = [];
  const places = new Map<string, { into: Run[]; out: Run[] }>();
  const at = (point: MapPoint) => {
    const key = placeKey(point);
    const there = places.get(key) ?? { into: [], out: [] };
    places.set(key, there);
    return there;
  };
  for (const { closed, runs: own } of chains.map((one) =>
    cutAt(one, touching),
  )) {
    runs.push(...own);
    for (const [n, run] of own.entries()) {
      const next = own[n + 1] ?? (closed ? own[0] : undefined);
      if (next) after.set(run, next);
      // An open edge and a cliff have nothing on them.
      if (!["wall", "deck", "hull"].includes(edgeKind(run))) continue;
      at(run.from).out.push(run);
      at(run.to).into.push(run);
    }
  }
  for (const point of touching) {
    const isWall = (run: Run) => edgeKind(run) === "wall";
    const { into, out } = at(point);
    const [starts, ends] = [out.filter(isWall), into.filter(isWall)];
    if (starts.length !== ends.length) continue;
    // Clockwise from the way back, the first wall is the other side of the same solid.
    const past = (from: Run, to: Run) => (wayOf(to) - wayOf(from) + 11) % 8;
    for (const run of ends)
      after.set(
        run,
        starts.reduce((best, one) =>
          past(run, one) < past(run, best) ? one : best,
        ),
      );
  }
  for (const { into, out } of places.values()) {
    const [run, next] = [into[0], out[0]];
    if (into.length !== 1 || out.length !== 1 || after.has(run)) continue;
    if (edgeKind(run) === edgeKind(next)) after.set(run, next);
  }

  const hasBefore = new Set(after.values());
  const used = new Set<Run>();
  const chainFrom = (first: Run): Chain => {
    const own: Run[] = [];
    let run: Run | undefined = first;
    while (run && !used.has(run)) {
      used.add(run);
      const last = own.at(-1);
      if (last && isOneRun(last, run)) own[own.length - 1] = joined(last, run);
      else own.push(run);
      run = after.get(run);
    }
    const closed = run === first;
    const [start, last] = [own[0], own[own.length - 1]];
    if (closed && own.length > 1 && isOneRun(last, start))
      own.splice(0, own.length, joined(last, start), ...own.slice(1, -1));
    return { closed, runs: own };
  };
  const all: Chain[] = [];
  // A ring has no first run, so those with nothing before them go first.
  for (const isRing of [false, true])
    for (const run of runs)
      if (!used.has(run) && (isRing || !hasBefore.has(run)))
        all.push(chainFrom(run));
  return all;
}

/** Where one run of a chain goes on in the next. */
export interface Corner {
  /** In degrees. 0 where a hull goes on straight from a drop to land. */
  turn: number;
  /** Whether it turns to the inner side, so that the floor has a corner there. */
  isInward: boolean;
  /** The end of the name of its piece, such as `in-od45`. The first letter says whether the run
   *  before it is straight or slanted. */
  name: string;
}

export function cornerOf(before: Run, after: Run): Corner {
  const by = (wayOf(after) - wayOf(before) + 8) % 8;
  const isInward = by < 4;
  const turn = (isInward ? by : 8 - by) * 45;
  const letter = (run: Run) => (run.slanted ? "d" : "o");
  const both = letter(before) + letter(after);
  const letters = turn === 90 ? letter(before) : both;
  return {
    ...{ turn, isInward },
    name: `${isInward ? "in" : "out"}-${letters}${turn}`,
  };
}

/** How long a step of a run is, in elmos. */
export const stepLength = ({ slanted }: Pick<Run, "slanted">) =>
  slanted ? SQUARE * Math.SQRT1_2 : SQUARE / 2;
