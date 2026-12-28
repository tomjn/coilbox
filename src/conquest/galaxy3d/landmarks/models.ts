/**
 * The shape of every landmark on a map, made from plain data so a worker can
 * do it. Each one is tens of thousands of vertices coloured one by one, which
 * for a map with many of them held the page still for a second (issue #7219).
 * `landmarkLayer.ts` turns what this answers into meshes.
 */
import * as THREE from "three";
import type { GalaxyDoc } from "../../model";
import type { PlanetId } from "../../planets";
import { hashString } from "../../rng";
import { sendable } from "../landWork";
import {
  type SurfaceSheet,
  sheetOf,
  surfaceFrom,
  type TerrainSurface,
} from "../terrain";
import type { TerrainColorSource } from "../terrainMesh";
import { buildAnomaly } from "./anomalies";
import { buildDepot } from "./depot";
import type { AnomalyKind, LandmarkKind } from "./kinds";
import type { BuiltLandmark, Rgb } from "./kit";
import { buildLanding } from "./landing";
import type { LandmarkIdentities } from "./landmarkLayer";
import {
  anomalyPalette,
  depotPalette,
  landingPalette,
  ruinPalette,
  SPIRE_LIVERIES,
  spirePalette,
  strongholdPalette,
} from "./palettes";
import { buildRuin } from "./ruin";
import { groundUnder, type LandmarkSite } from "./site";
import { buildSpire } from "./spire";
import { buildStronghold } from "./stronghold";

type ColorPixels = Extract<TerrainColorSource, { data: unknown }>;

/** The ground's own colour at a world position, or undefined where unknown. */
export type TerrainColourReader = (
  worldX: number,
  worldZ: number,
) => Rgb | undefined;

/** Read the map picture's colour under a point, when it is held as raw pixels. */
export function terrainColourReader(
  color: Exclude<TerrainColorSource, string> | undefined,
  surface: TerrainSurface,
): TerrainColourReader | undefined {
  if (!color || !("data" in color)) return undefined;
  const { data, width, height } = color;
  return (worldX, worldZ) => {
    const [mx, my] = surface.worldToMap(worldX, worldZ);
    const px = Math.floor((mx / surface.width) * width);
    const py = Math.floor((my / surface.height) * height);
    if (px < 0 || py < 0 || px >= width || py >= height) return undefined;
    const at = (py * width + px) * 4;
    return [data[at], data[at + 1], data[at + 2]];
  };
}

/** One landmark to make: what it is, where it stands and what varies it. */
interface LandmarkPlan extends Omit<LandmarkSite, "ground"> {
  /** The location it stands for, by index into the galaxy's nodes. */
  node: number;
  kind: LandmarkKind;
  seed: number;
  /**
   * Node ids repeat from one map to the next, so where the node lies picks
   * the variation.
   */
  placedSeed: number;
  group?: boolean;
}

/** Everything the landmarks are made from, as data a worker can be sent. */
export interface LandmarkModelInput {
  sheet: SurfaceSheet;
  /** The map picture, when it is held as raw pixels. */
  color?: ColorPixels;
  planet?: PlanetId;
  plans: LandmarkPlan[];
}

/** A geometry's vertices, with no index. */
interface ModelPart {
  attributes: { name: string; itemSize: number; array: Float32Array }[];
}

/** One landmark's parts, as {@link BuiltLandmark} has them. */
export interface LandmarkModel {
  node: number;
  solid: ModelPart;
  soft: ModelPart | null;
  glow: ModelPart | null;
}

export function landmarkModelInput(
  surface: TerrainSurface,
  galaxy: Pick<GalaxyDoc, "nodes">,
  identities: LandmarkIdentities,
  planet: PlanetId | undefined,
  color: Exclude<TerrainColorSource, string> | undefined,
  sites: ReadonlyMap<number, { kind: LandmarkKind; site: LandmarkSite }>,
): LandmarkModelInput {
  return {
    sheet: sheetOf(surface),
    color: color && "data" in color ? sendable(color) : undefined,
    planet,
    plans: [...sites].map(([i, { kind, site }]) => {
      const { id, pos } = galaxy.nodes[i];
      const { x, y, z, scale, facing } = site;
      return {
        node: i,
        kind,
        x,
        y,
        z,
        scale,
        facing,
        seed: hashString(id),
        placedSeed: hashString(`${id}:${pos[0]}:${pos[1]}`),
        group: identities?.get(id)?.landmarkGroup,
      };
    }),
  };
}

/** Make every landmark of a map, in the order of `plans`. */
export function buildLandmarkModels(
  input: LandmarkModelInput,
): LandmarkModel[] {
  const surface = surfaceFrom(input.sheet);
  const colour = terrainColourReader(input.color, surface);
  return input.plans.map((plan) => {
    const { solid, soft, glow } = buildOne(plan, surface, input.planet, colour);
    return {
      node: plan.node,
      solid: partOf(solid),
      soft: soft && partOf(soft),
      glow: glow && partOf(glow),
    };
  });
}

function buildOne(
  site: LandmarkPlan,
  surface: TerrainSurface,
  planet: PlanetId | undefined,
  colour: TerrainColourReader | undefined,
): BuiltLandmark {
  const { kind, seed, placedSeed } = site;
  const ground = groundUnder(surface, site);
  const cos = Math.cos(site.facing);
  const sin = Math.sin(site.facing);
  const edge = colour
    ? (lx: number, lz: number) =>
        colour(
          site.x + (lx * cos + lz * sin) * site.scale,
          site.z + (-lx * sin + lz * cos) * site.scale,
        )
    : undefined;
  if (kind === "stronghold")
    return buildStronghold(ground, strongholdPalette(planet), seed, edge).built;
  if (kind === "spire")
    return buildSpire(
      ground,
      spirePalette(planet),
      SPIRE_LIVERIES[placedSeed % SPIRE_LIVERIES.length],
      placedSeed,
    ).built;
  const ruin = kind === "ruin" ? ruinPalette(planet) : undefined;
  if (ruin) return buildRuin(ground, ruin, seed, edge).built;
  if (kind === "depot")
    return buildDepot(ground, depotPalette(planet), placedSeed).built;
  if (kind === "landing")
    return buildLanding(ground, landingPalette(planet), placedSeed).built;
  return buildAnomaly(
    kind as Exclude<AnomalyKind, "ruin">,
    ground,
    anomalyPalette(planet),
    placedSeed,
    edge,
    site.group,
  ).built;
}

const partOf = (geometry: THREE.BufferGeometry): ModelPart => ({
  attributes: Object.entries(geometry.attributes).map(([name, attribute]) => ({
    name,
    itemSize: attribute.itemSize,
    array: attribute.array as Float32Array,
  })),
});

/** The geometry a part was made as. */
export function partGeometry(part: ModelPart): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  for (const { name, itemSize, array } of part.attributes)
    geometry.setAttribute(name, new THREE.BufferAttribute(array, itemSize));
  return geometry;
}
