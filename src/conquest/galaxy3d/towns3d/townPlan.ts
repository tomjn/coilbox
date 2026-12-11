/**
 * Each open town of a terrain map laid out once, on the levelled ground, for
 * everything drawn from it: its buildings, its streets, the roads that join
 * them and the forest kept off them. Pure, so it is tested without a scene.
 */
import { type PlanetId, planetOf } from "../../planets";
import type { RoadLine } from "../roadMask";
import type { TerrainSurface } from "../terrain";
import { buildableAt, type Town } from "../towns";
import { gridApproach, joinStreets } from "./approach";
import { modelsFor } from "./buildings";
import {
  layoutTown,
  OPEN_GRID,
  type Placement,
  type TownGrid,
  type TownGround,
  type TownLots,
} from "./layout";
import { isSealedPlanet } from "./outpostColourways";
import { groundRects, planStreets, type TownStreets } from "./streets";

/** The steps the ground's slope is judged over, in world units. */
const SLOPE_STEP = 0.25;
/** How far a road's end may lie from where its town's approach cuts, and still be joined. */
const CUT_SLACK = 0.02;
/** How many of the approach's bearings either side of a road's end are read. */
const CUT_BEARINGS = 2;

export interface OpenTownPlan {
  placements: Placement[];
  lots: TownLots;
  streets: TownStreets;
}

/** The grid an open town on `planet` is laid out on, or undefined where towns are sealed outposts. */
export function openTownGrid(
  planet: PlanetId | undefined,
): TownGrid | undefined {
  const style = planetOf(planet ?? "temperate").settlement.style;
  return style === "sealed" && isSealedPlanet(planet) ? undefined : OPEN_GRID;
}

/**
 * The ground towns are built on: fit where it is flat and dry, and not
 * `taken` by something else, such as a ferry terminal's apron.
 */
export function townGround(
  surface: Pick<
    TerrainSurface,
    "groundHeightAtWorld" | "heightScale" | "scale"
  >,
  riverEdge?: TownGround["riverEdge"],
  taken: (x: number, z: number) => boolean = () => false,
): TownGround {
  // A heightmap pixel of 1 in 255 is the lowest land, so half that is sea.
  const sea = (0.5 / 255) * surface.heightScale * surface.scale;
  const height = (x: number, z: number) => surface.groundHeightAtWorld(x, z);
  const fit = buildableAt(height, sea, SLOPE_STEP);
  return {
    buildable: (x, z) => (taken(x, z) ? 0 : fit(x, z)),
    riverEdge,
  };
}

/**
 * Lay out every town but those in `omit` on `planet`, by node index. Empty
 * where towns are sealed outposts, which are laid out as they are drawn.
 */
export function planOpenTowns(
  towns: Town[],
  omit: ReadonlySet<number>,
  planet: PlanetId | undefined,
  ground: TownGround,
): Map<number, OpenTownPlan> {
  const out = new Map<number, OpenTownPlan>();
  const grid = openTownGrid(planet);
  if (!grid) return out;
  const models = modelsFor(planetOf(planet ?? "temperate").settlement.style);
  for (const town of towns) {
    if (omit.has(town.node)) continue;
    const { placements, lots } = layoutTown(town, grid, models, ground);
    out.set(town.node, {
      placements,
      lots,
      streets: planStreets(lots, grid),
    });
  }
  return out;
}

/**
 * Join each road cut short of an open town in `plans` to the town's streets,
 * as `joinStreets` does. `roads` are in map units, which `surface` turns to
 * world units and back.
 */
export function joinTownRoads(
  roads: RoadLine[],
  towns: Town[],
  plans: ReadonlyMap<number, OpenTownPlan>,
  grid: TownGrid,
  surface: Pick<TerrainSurface, "mapToWorldXZ" | "worldToMap">,
): RoadLine[] {
  const open = towns.flatMap((town) => {
    const plan = plans.get(town.node);
    return plan ? [{ town, plan, approach: gridApproach(town, grid) }] : [];
  });
  const step = (2 * Math.PI) / 180;
  /** The way on into a town from a road's end at map point `p`, in map units. */
  const onward = (p: [number, number]): [number, number][] => {
    const [x, z] = surface.mapToWorldXZ(p[0], p[1]);
    for (const { town, plan, approach } of open) {
      const d = Math.hypot(x - town.x, z - town.z);
      if (d > approach.reach + CUT_SLACK) continue;
      const angle = Math.atan2(z - town.z, x - town.x);
      let low = Number.POSITIVE_INFINITY;
      let high = 0;
      for (let k = -CUT_BEARINGS; k <= CUT_BEARINGS; k++) {
        const stop = approach.stop(angle + k * step);
        low = Math.min(low, stop);
        high = Math.max(high, stop);
      }
      if (d < low - CUT_SLACK || d > high + CUT_SLACK) continue;
      return joinStreets(town, grid, plan.streets, [x, z]).map(([wx, wz]) =>
        surface.worldToMap(wx, wz),
      );
    }
    return [];
  };
  return roads.map((road) => {
    const { line } = road;
    if (line.length < 2) return road;
    const head = onward(line[0]);
    const tail = onward(line[line.length - 1]);
    if (head.length === 0 && tail.length === 0) return road;
    return { ...road, line: [...head.reverse(), ...line, ...tail] };
  });
}

/** A rectangle on the ground in world units, turned `turn` about its centre. */
export interface GroundRect {
  x: number;
  z: number;
  w: number;
  d: number;
  turn: number;
}

/** Every street and every built lot of every town in `plans`, for the forest to keep off. */
export function townClearings(
  towns: Town[],
  plans: ReadonlyMap<number, OpenTownPlan>,
  grid: TownGrid,
): GroundRect[] {
  return towns.flatMap((town) => {
    const plan = plans.get(town.node);
    if (!plan) return [];
    const cos = Math.cos(town.axis);
    const sin = Math.sin(town.axis);
    return groundRects(plan.lots, plan.streets, grid).map((r) => {
      const u = r.u + r.w / 2;
      const v = r.v + r.d / 2;
      return {
        x: town.x + u * cos - v * sin,
        z: town.z + u * sin + v * cos,
        w: r.w,
        d: r.d,
        turn: town.axis,
      };
    });
  });
}
