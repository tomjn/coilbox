/**
 * A terrain map laid out on ground that is level under its towns, so the
 * buildings stand on it. The roads are routed and the towns planned on the
 * map's own heights, then the ground is levelled under the towns and the map
 * is laid out again on the result. No GPU work happens here.
 */

import type { GalaxyDoc } from "../model";
import { type PlanetId, planetOf } from "../planets";
import { type CrossingPlan, planCrossings } from "./crossingPlan";
import {
  type FerryPier,
  ferryPiers,
  hasFerries,
  onApron,
  TERMINAL_LEVEL,
  terminalSite,
} from "./ferries";
import { type GroundPlan, planGround } from "./groundLayer";
import {
  type HeightGrid,
  layoutStrategicMap,
  type StrategicLayout,
} from "./terrain";
import type { TerrainExtension } from "./terrainMesh";
import { townsOnRoads } from "./townLayer";
import type { Town } from "./towns";
import { riverEdgeReader } from "./towns3d/layout";
import { levelGround } from "./towns3d/level";
import {
  joinTownRoads,
  type OpenTownPlan,
  openTownGrid,
  planOpenTowns,
  townGround,
} from "./towns3d/townPlan";

export interface LevelledMap {
  /** Built from the levelled heights. */
  layout: StrategicLayout;
  /** Levelled, or the very grid passed in. */
  heights: HeightGrid | undefined;
  extension: TerrainExtension | undefined;
  crossingPlan: CrossingPlan | undefined;
  /** Set for a terrain map. */
  plan: GroundPlan | undefined;
  /** Set when towns are drawn. */
  towns: Town[] | undefined;
  /** Each open town's layout, by node index. Empty where none is drawn. */
  plans: ReadonlyMap<number, OpenTownPlan>;
  /** A ferry terminal at each end of every long sea crossing. See ferries.ts. */
  piers: FerryPier[];
}

export function layoutLevelledMap(
  galaxy: GalaxyDoc,
  heights: HeightGrid | undefined,
  extension: TerrainExtension | undefined,
  opts: {
    maxSegments: number;
    drawTowns: boolean;
    /** Leave rivers out of road routing, as performance mode does. */
    routeRivers: boolean;
    /** Locations not to level, by node index. */
    skip: ReadonlySet<number>;
    /** The planet the towns stand on, which decides how they are laid out. */
    planet?: PlanetId;
  },
): LevelledMap {
  const first = layoutStrategicMap(galaxy, heights, opts.maxSegments);
  const surface = first.surface;
  if (!surface) {
    return {
      layout: first,
      heights,
      extension,
      crossingPlan: undefined,
      plan: undefined,
      towns: undefined,
      plans: new Map(),
      piers: [],
    };
  }
  const grid = openTownGrid(opts.planet);

  const crossingPlan = planCrossings(galaxy, surface);
  // Levelling leaves the sea where it was, so the terminals stand where the
  // first layout puts them. Only a sea of water with open towns has any, so
  // the town plan keeps no land clear for a terminal that is never drawn.
  const piers = hasFerries(
    planetOf(opts.planet ?? "temperate").sea.look,
    grid === undefined,
  )
    ? ferryPiers(
        crossingPlan.crossings.values(),
        (x, y) => surface.mapToWorldXZ(x, y),
        (x, z) => surface.groundHeightAtWorld(x, z),
      )
    : [];
  const planned: { towns?: Town[] } = {};
  const plan = planGround(
    galaxy,
    surface,
    heights,
    crossingPlan.tracks,
    opts.drawTowns
      ? (roads) => {
          const shaped = townsOnRoads(galaxy, surface, roads, grid, opts.skip);
          planned.towns = shaped.towns;
          return shaped.roads;
        }
      : undefined,
    opts.drawTowns,
    crossingPlan.landLinks,
    opts.routeRivers ? extension : undefined,
  );
  const towns = planned.towns;

  if (!heights || !towns) {
    return {
      layout: first,
      heights,
      extension,
      crossingPlan,
      plan,
      towns,
      plans: new Map(),
      piers,
    };
  }
  const levelledTowns = towns.filter((town) => !opts.skip.has(town.node));
  const levelled = levelGround(
    { heights, extension },
    // And under each ferry terminal's apron, cut flat near the sea's level.
    [...levelledTowns, ...piers.map(terminalSite)],
    { worldWidth: surface.worldWidth, worldDepth: surface.worldDepth },
    [...levelledTowns.map(() => undefined), ...piers.map(() => TERMINAL_LEVEL)],
  );
  const layout = layoutStrategicMap(galaxy, levelled.heights, opts.maxSegments);
  // Each open town laid out on the levelled ground, as it is drawn, and the
  // roads cut short of it joined to its streets.
  const level = layout.surface;
  const rivers = levelled.extension;
  const plans =
    level && grid
      ? planOpenTowns(
          towns,
          opts.skip,
          opts.planet,
          townGround(
            level,
            rivers
              ? riverEdgeReader(
                  rivers.rivers,
                  rivers.image,
                  rivers.margin,
                  level,
                )
              : undefined,
            onApron(piers),
          ),
        )
      : new Map<number, OpenTownPlan>();
  return {
    layout,
    heights: levelled.heights,
    extension: levelled.extension,
    crossingPlan,
    plan:
      plan && level && grid
        ? {
            ...plan,
            roads: joinTownRoads(plan.roads, towns, plans, grid, level),
          }
        : plan,
    towns,
    plans,
    piers,
  };
}
