/**
 * How the start positions of a map compare (issue #7424).
 *
 * One search goes out from each start over the cells a kind of unit can stand on
 * (`passableCells`), and gives the length of the way to every cell. The rest
 * follows from it: whose ground a cell is, which start gets to a metal spot first,
 * and how far the nearest enemy is.
 *
 * Nothing here may depend on the order in which starts or cells are looked at, or a
 * symmetric map would favour one side. So the lengths are whole numbers, which add
 * up to the same sum in any order, and a cell that two starts reach together is
 * neither's.
 *
 * Pure arithmetic on typed arrays, so it runs in a worker and in tests alike.
 */

import { field, flag, moveClassOf } from "@/workshop/moveClasses";
import {
  type BuildingSpec,
  buildablePositions,
  CELL,
  cornerHeights,
  floatsOnWater,
  type Heights,
  type MoveClassSpec,
  num,
  passableCells,
  passTest,
  slopeMap,
} from "./playability";

type Point = { x: number; z: number };

/** The lengths of a step to a cell beside and to one across a corner. 99 / 70 is
 *  the square root of 2 to within 0.006 percent. */
const STEP = 70;
const CORNER_STEP = 99;
/** A cell that nothing gets to. */
const FAR = 0x7fffffff;

const elmos = (length: number) => (length * CELL) / STEP;

/**
 * How much shorter a start's way has to be than any other's for it to get to a place
 * first, as a share of the longer way.
 *
 * The engine's slope is not the same for ground and for its mirror image, because
 * each square is cut into two triangles along the same diagonal. So the edge of a hill
 * can be a cell further out on one side, and the way round it a little longer.
 * Measured on 20 well known maps made symmetric in up to six ways and on 6 that are
 * symmetric as they come, with the units of two games: at 0.005 a spot in the middle
 * still went to one of two starts that are images of one another, and at 0.0075 none
 * did.
 */
export const FIRST_BY = 0.0075;

/**
 * The least that a start has to be behind another to be marked. On the same maps this
 * is the most that starts differed by which are images of one another, rounded up.
 */
export const MARKED_FROM = {
  /** A share of the other's metal. The maps' own metal maps differ by 0.0003. */
  metal: 0.001,
  /** Of the circle round the start. They differed by 0.0293. */
  building: 0.03,
  /** Of the map. They differed by 0.0064. */
  land: 0.007,
  /** A share of the shorter way. No two differed, but ways to other places did. */
  way: FIRST_BY,
};

export interface CompareJob {
  heights: Heights;
  /** In elmos. */
  starts: Point[];
  /** The side of each start. Starts with the same one are allies, and one with null
   *  has none. */
  sides: (number | null)[];
  /** The unit that takes land and metal spots. */
  walker: MoveClassSpec | null;
  /** The units that go to the enemy, null for a kind that the game does not have. */
  tank: MoveClassSpec | null;
  kbot: MoveClassSpec | null;
  /** What is built near a start, and how far from it, in elmos. */
  building: BuildingSpec | null;
  buildRadius: number;
  spots: (Point & { metal: number })[];
  /** How far from the middle of a spot its extractor may stand, in elmos. */
  extractorRadius: number;
}

/** The way to the nearest enemy, in elmos. */
export type EnemyWay = number | "blocked" | "noEnemy";

export interface StartFigures {
  /** The spots that this start gets to before any other, as indices into the job's,
   *  and the metal that they hold together. */
  spots: number[];
  metal: number;
  /** The share of the circle round the start where the building stands, 0..1. Null
   *  with no building. */
  building: number | null;
  /** Null for a kind of unit that the game does not have. */
  tank: EnemyWay | null;
  kbot: EnemyWay | null;
  /** The share of the map that this start gets to before any other, 0..1. */
  land: number;
}

export interface Comparison {
  starts: StartFigures[];
  cellsX: number;
  cellsZ: number;
  /** For each cell the index of the start that gets there first, or -1. */
  owner: Int16Array;
}

/** The cells that a point is in. One on the line between two cells is in both. */
function cellsAt(p: Point, cellsX: number, cellsZ: number): number[] {
  const along = (v: number, cells: number) => {
    const at = v / CELL;
    const low = Math.floor(at);
    return (at === low ? [low - 1, low] : [low]).filter(
      (c) => c >= 0 && c < cells,
    );
  };
  const xs = along(p.x, cellsX);
  return along(p.z, cellsZ).flatMap((z) => xs.map((x) => z * cellsX + x));
}

/** The length of the way between a point and the middle of a cell. */
function lengthTo(p: Point, cell: number, cellsX: number): number {
  const x = cell % cellsX;
  const z = (cell - x) / cellsX;
  const dx = (x + 0.5) * CELL - p.x;
  const dz = (z + 0.5) * CELL - p.z;
  return Math.round((Math.sqrt(dx * dx + dz * dz) / CELL) * STEP);
}

/** The passable cells that are the nearest to a point, all of them when several are
 *  as near, and none when they are farther than `radius`. */
function nearestCells(
  p: Point,
  pass: Uint8Array,
  cellsX: number,
  cellsZ: number,
  radius: number,
): number[] {
  const px = Math.floor(p.x / CELL);
  const pz = Math.floor(p.z / CELL);
  let best = radius * radius;
  let found: number[] = [];
  // The middle of a cell `ring` cells away is at least `ring - 0.5` cells off.
  for (
    let ring = 0;
    Math.max(0, ring - 0.5) * CELL <= Math.sqrt(best);
    ring++
  ) {
    if (ring > cellsX + cellsZ) break;
    for (let dz = -ring; dz <= ring; dz++) {
      const z = pz + dz;
      if (z < 0 || z >= cellsZ) continue;
      const step = Math.abs(dz) === ring ? 1 : 2 * ring;
      for (let dx = -ring; dx <= ring; dx += step) {
        const x = px + dx;
        if (x < 0 || x >= cellsX || !pass[z * cellsX + x]) continue;
        const away =
          ((x + 0.5) * CELL - p.x) ** 2 + ((z + 0.5) * CELL - p.z) ** 2;
        if (away > best) continue;
        if (away < best) found = [];
        best = away;
        found.push(z * cellsX + x);
      }
    }
  }
  return found;
}

/**
 * The length of the shortest way from a point to every cell, stepping to any of the
 * eight cells round one as `areas` does. A point on ground that is not passable gets
 * nowhere.
 *
 * Two queues stand in for a heap. Cells are finished nearest first, so the lengths
 * added to the queue of the short steps never go down, nor do those of the long ones.
 */
export function wayLengths(
  from: Point,
  pass: Uint8Array,
  cellsX: number,
  cellsZ: number,
): Int32Array {
  const n = pass.length;
  const length = new Int32Array(n).fill(FAR);
  const first = cellsAt(from, cellsX, cellsZ)
    .filter((i) => pass[i])
    .map((i) => ({ i, at: lengthTo(from, i, cellsX) }))
    .sort((a, b) => a.at - b.at);
  for (const { i, at } of first) length[i] = at;
  // A cell joins a queue only when its length gets shorter, and what a queue is
  // given never does, so no cell joins the same one twice.
  const straight = { cells: new Int32Array(n), at: new Int32Array(n), end: 0 };
  const across = { cells: new Int32Array(n), at: new Int32Array(n), end: 0 };
  let seed = 0;
  let s = 0;
  let a = 0;
  for (;;) {
    const bySeed = seed < first.length ? first[seed].at : FAR;
    const byS = s < straight.end ? straight.at[s] : FAR;
    const byA = a < across.end ? across.at[a] : FAR;
    const at = Math.min(bySeed, byS, byA);
    if (at === FAR) return length;
    let i: number;
    if (at === byS) i = straight.cells[s++];
    else if (at === byA) i = across.cells[a++];
    else i = first[seed++].i;
    // A shorter way to it was found after it joined.
    if (length[i] !== at) continue;
    const x = i % cellsX;
    const z = (i - x) / cellsX;
    for (let dz = -1; dz <= 1; dz++) {
      const nz = z + dz;
      if (nz < 0 || nz >= cellsZ) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= cellsX) continue;
        const j = nz * cellsX + nx;
        const corner = dx !== 0 && dz !== 0;
        const to = at + (corner ? CORNER_STEP : STEP);
        if (!pass[j] || length[j] <= to) continue;
        length[j] = to;
        const queue = corner ? across : straight;
        queue.cells[queue.end] = j;
        queue.at[queue.end++] = to;
      }
    }
  }
}

/** The share of the circle round a point where a building stands. One that is not
 *  square is tried both ways round. */
function buildableNear(
  { heights, building, buildRadius }: CompareJob,
  corners: Float64Array,
): (p: Point) => number | null {
  if (!building) return () => null;
  const { footprintX: x, footprintZ: z } = building;
  const turned = { ...building, footprintX: z, footprintZ: x };
  const ways = (x === z ? [building] : [building, turned]).map((spec) =>
    buildablePositions(heights, spec, corners),
  );
  return (p) => {
    let stands = 0;
    let all = 0;
    for (const { fine, across, down, fx, fz } of ways) {
      // The middle of a building that starts at build square `x` is at `x + fx / 2`.
      const range = (v: number, f: number) => [
        Math.ceil((v - buildRadius) / CELL - f / 2),
        Math.floor((v + buildRadius) / CELL - f / 2),
      ];
      const [x0, x1] = range(p.x, fx);
      const [z0, z1] = range(p.z, fz);
      for (let bz = z0; bz <= z1; bz++) {
        for (let bx = x0; bx <= x1; bx++) {
          const dx = (bx + fx / 2) * CELL - p.x;
          const dz = (bz + fz / 2) * CELL - p.z;
          if (dx * dx + dz * dz > buildRadius * buildRadius) continue;
          // Ground past the edge of the map is ground that the start does not have.
          all++;
          if (bx < 0 || bz < 0 || bx >= across || bz >= down) continue;
          stands += fine[bz * across + bx];
        }
      }
    }
    return all ? stands / all : 0;
  };
}

/** The first and the second shortest of the ways that the starts have to a place. */
const leads = (shortest: number, next: number) =>
  shortest < FAR && next - shortest > FIRST_BY * next;

/** Every figure for one map. */
export function compareStarts(job: CompareJob): Comparison {
  const { heights, starts, sides, spots } = job;
  const corners = cornerHeights(heights);
  const map = slopeMap(heights, corners);
  const { cellsX, cellsZ } = map;
  const total = cellsX * cellsZ;
  const cells = starts.map((s) => cellsAt(s, cellsX, cellsZ));

  const owner = new Int16Array(total).fill(-1);
  const land = starts.map(() => 0);
  const metal = starts.map(() => 0);
  const taken: number[][] = starts.map(() => []);

  const ways = new Map<string, EnemyWay[]>();
  /** Goes out from every start as one kind of unit. */
  const travel = (spec: MoveClassSpec, taking: boolean) => {
    const pass = passableCells(map, spec);
    const shortest = new Int32Array(taking ? total : 0).fill(FAR);
    const next = new Int32Array(taking ? total : 0).fill(FAR);
    const spotCells = taking
      ? spots.map((spot) =>
          nearestCells(spot, pass, cellsX, cellsZ, job.extractorRadius),
        )
      : [];
    const toSpot: number[][] = [];
    const toEnemy = starts.map((start, a): EnemyWay => {
      const length = wayLengths(start, pass, cellsX, cellsZ);
      const arrive = (at: number[], to: Point) =>
        at.reduce(
          (best, i) =>
            length[i] < FAR
              ? Math.min(best, length[i] + lengthTo(to, i, cellsX))
              : best,
          FAR,
        );
      if (taking) {
        for (let i = 0; i < total; i++) {
          const at = length[i];
          if (at < shortest[i]) {
            next[i] = shortest[i];
            shortest[i] = at;
            owner[i] = a;
          } else if (at < next[i]) next[i] = at;
        }
        toSpot.push(spots.map((spot, s) => arrive(spotCells[s], spot)));
      }
      const side = sides[a] ?? null;
      const enemies = starts.flatMap((_, b) =>
        b !== a && (side === null || sides[b] !== side) ? [b] : [],
      );
      if (enemies.length === 0) return "noEnemy";
      const best = Math.min(...enemies.map((b) => arrive(cells[b], starts[b])));
      return best < FAR ? elmos(best) : "blocked";
    });
    ways.set(passTest(spec), toEnemy);
    if (!taking) return;
    for (let i = 0; i < total; i++) {
      if (!leads(shortest[i], next[i])) owner[i] = -1;
      else land[owner[i]]++;
    }
    spots.forEach((spot, s) => {
      const order = starts
        .map((_, a) => ({ a, at: toSpot[a][s] }))
        .sort((p, q) => p.at - q.at);
      if (order.length === 0 || !leads(order[0].at, order[1]?.at ?? FAR))
        return;
      taken[order[0].a].push(s);
      metal[order[0].a] += spot.metal;
    });
  };
  if (job.walker) travel(job.walker, true);
  for (const spec of [job.tank, job.kbot])
    if (spec && !ways.has(passTest(spec))) travel(spec, false);

  const near = buildableNear(job, corners);
  const wayOf = (spec: MoveClassSpec | null, a: number) =>
    spec ? (ways.get(passTest(spec))?.[a] ?? null) : null;
  return {
    cellsX,
    cellsZ,
    owner,
    starts: starts.map((start, a) => ({
      spots: taken[a],
      metal: metal[a],
      building: near(start),
      tank: wayOf(job.tank, a),
      kbot: wayOf(job.kbot, a),
      land: total ? land[a] / total : 0,
    })),
  };
}

export type Figure = "metal" | "building" | "tank" | "kbot" | "land";

/**
 * How far a start is behind the best of the others in a figure, in the unit of the
 * figure, or null for one that is not. For a way it is how much longer it is in elmos,
 * and `"blocked"` when only others have one.
 */
export function behind(
  starts: readonly StartFigures[],
  index: number,
  figure: Figure,
): number | "blocked" | null {
  const own = starts[index][figure];
  if (figure === "tank" || figure === "kbot") {
    const best = Math.min(
      ...starts.map((s) => {
        const way = s[figure];
        return typeof way === "number" ? way : Number.POSITIVE_INFINITY;
      }),
    );
    if (own === "blocked") return Number.isFinite(best) ? "blocked" : null;
    if (typeof own !== "number") return null;
    return own - best > MARKED_FROM.way * best ? own - best : null;
  }
  if (typeof own !== "number") return null;
  const best = Math.max(...starts.map((s) => s[figure] ?? 0));
  const least = MARKED_FROM[figure] * (figure === "metal" ? best : 1);
  return best - own > least ? best - own : null;
}

/** What a game's units say about how to compare starts. */
export type GameMeasures = Pick<
  CompareJob,
  "walker" | "tank" | "kbot" | "buildRadius"
>;

/**
 * The movement class of each kind that stands for the game: the one whose limits most
 * of its units of that kind share, and the first such in the list. A class that no unit
 * uses is left out.
 *
 * A kbot takes the land, because a commander and the builders walk in most games. A
 * game without one, such as Splinter Faction, has tanks for that.
 *
 * Near a start is the circle with room for one of each of the game's buildings on land.
 */
export function gameMeasures(
  units: Record<string, Record<string, unknown>>,
  classes: MoveClassSpec[],
): GameMeasures {
  const users = new Map<string, number>();
  let area = 0;
  for (const def of Object.values(units)) {
    const name = moveClassOf(def).toLowerCase();
    if (name) {
      users.set(name, (users.get(name) ?? 0) + 1);
    } else if (!flag(field(def, "canfly")) && !floatsOnWater(def)) {
      const side = (key: string) => Math.max(0, num(field(def, key), 0));
      area += side("footprintx") * side("footprintz") * CELL * CELL;
    }
  }
  const byTest = new Map<string, number>();
  for (const spec of classes) {
    const count = users.get(spec.name.toLowerCase()) ?? 0;
    byTest.set(passTest(spec), (byTest.get(passTest(spec)) ?? 0) + count);
  }
  const usual = (kind: MoveClassSpec["kind"]) =>
    classes
      .filter((spec) => spec.kind === kind && byTest.get(passTest(spec)))
      .reduce<MoveClassSpec | null>(
        (best, spec) =>
          best &&
          (byTest.get(passTest(best)) ?? 0) >= (byTest.get(passTest(spec)) ?? 0)
            ? best
            : spec,
        null,
      );
  const tank = usual("tank");
  const kbot = usual("kbot");
  return {
    tank,
    kbot,
    walker: kbot ?? tank ?? usual("hover") ?? usual("ship"),
    buildRadius: Math.sqrt(area / Math.PI),
  };
}
