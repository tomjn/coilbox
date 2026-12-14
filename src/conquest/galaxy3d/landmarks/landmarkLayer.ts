/**
 * The landmarks that stand on a terrain map in place of a town: a stronghold,
 * a spire or a landing pad on every capital a faction holds, and an anomaly
 * or a depot where the map asks for one.
 *
 * Each is built once, placed on the ground, turned to its road and kept clear
 * of its neighbours. It follows its location's fog and selection the
 * way a town does, through {@link LandmarkLayer.setStyle}, and is never
 * picked: the location's own hit target carries the pointer.
 *
 * Towns could move onto this layer later. For now they keep their own.
 */
import * as THREE from "three";
import type { GalaxyDoc } from "../../model";
import type { PlanetId } from "../../planets";
import { hashString } from "../../rng";
import { bendObject, FLAT_RADIUS } from "../globe/bend";
import { TERRAIN_SUN, type TerrainSurface } from "../terrain";
import type { TerrainColorSource } from "../terrainMesh";
import type { TownStyle } from "../townLayer";
import { CAPITAL_NEIGHBOUR_SHARE, NEIGHBOUR_SHARE } from "../towns";
import { ANOMALY_REACH, ANOMALY_SHADOW_REACH, buildAnomaly } from "./anomalies";
import { buildDepot, DEPOT_REACH } from "./depot";
import {
  type AnomalyKind,
  type LandmarkKind,
  landmarkKinds,
  type RunLandmark,
} from "./kinds";
import type { Rgb } from "./kit";
import { buildLanding, LANDING_REACH } from "./landing";
import {
  glowMaterial,
  type LandmarkGlobe,
  landmarkMaterial,
  setLandmarkState,
} from "./material";
import {
  anomalyPalette,
  depotPalette,
  landingPalette,
  ruinPalette,
  SPIRE_LIVERIES,
  spirePalette,
  strongholdPalette,
} from "./palettes";
import { buildRuin, RUIN_REACH } from "./ruin";
import { createLandmarkShadow, groundDecal, RING_AT } from "./shadow";
import { type LandmarkSite, pickSite } from "./site";
import { buildSpire, SPIRE_REACH } from "./spire";
import { buildStronghold, STRONGHOLD_REACH } from "./stronghold";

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

export interface LandmarkLayer {
  /** The locations, by index into the galaxy's nodes, that got a landmark. */
  nodes: ReadonlySet<number>;
  /** Where each landmark stands, in map units, for the end markers to step aside. */
  anchors: { pos: [number, number] }[];
  /** The height of each landmark's top, in world units, by node index. */
  tops: ReadonlyMap<number, number>;
  /**
   * The ring each landmark's decal draws, by node index: its radius and its
   * centre in world units. A landmark stands on the flattest ground near its
   * location, so the centre is not the location's own position.
   */
  rings: ReadonlyMap<number, { radius: number; x: number; z: number }>;
  /** Show a location's fog and ring, as a town would. */
  setStyle(i: number, style: TownStyle): void;
  /** Call with the renderer before each draw. The first call draws the shadows. */
  prepare(renderer: THREE.WebGLRenderer): void;
}

interface Placed {
  materials: THREE.ShaderMaterial[];
  decal: ReturnType<typeof groundDecal>;
}

/**
 * The locations a landmark is expected to stand on, by node index. A planet
 * with no ruin, such as a moon, leaves a ruin out and the location its town.
 */
export function landmarkNodes(
  nodes: GalaxyDoc["nodes"],
  identities: Parameters<typeof landmarkKinds>[1],
  planet: PlanetId | undefined,
): Set<number> {
  const hasRuin = ruinPalette(planet) !== undefined;
  const out = new Set<number>();
  for (const [i, kind] of landmarkKinds(nodes, identities)) {
    if (kind === "ruin" && !hasRuin) continue;
    out.add(i);
  }
  return out;
}

type LandmarkIdentities =
  | ReadonlyMap<
      string,
      { landmark?: RunLandmark; landmarkGroup?: boolean; end?: string }
    >
  | undefined;

/** Where one landmark stands, and how much room it takes. */
export interface LandmarkPlacement {
  kind: LandmarkKind;
  reach: number;
  site: LandmarkSite;
}

/**
 * Pick the ground each landmark stands on, by node index. A location with
 * only sea round it gets none. Pure, so the sites are known before the scene
 * is built: the forest is planted round them.
 */
export function placeLandmarks(
  surface: TerrainSurface,
  galaxy: Pick<GalaxyDoc, "nodes" | "links">,
  identities: LandmarkIdentities,
  planet: PlanetId | undefined,
): Map<number, LandmarkPlacement> {
  const world = galaxy.nodes.map((n) =>
    surface.mapToWorldXZ(n.pos[0], n.pos[1]),
  );
  const index = new Map(galaxy.nodes.map((n, i) => [n.id, i]));
  const out = new Map<number, LandmarkPlacement>();
  const expected = landmarkNodes(galaxy.nodes, identities, planet);
  for (const [i, kind] of landmarkKinds(galaxy.nodes, identities)) {
    if (!expected.has(i)) continue;
    const capital =
      kind === "stronghold" || kind === "spire" || kind === "landing";
    // A stronghold, a spire and a landing pad take a capital's room, an
    // anomaly an ordinary town's.
    const reach =
      kind === "stronghold"
        ? STRONGHOLD_REACH
        : kind === "spire"
          ? SPIRE_REACH
          : kind === "ruin"
            ? RUIN_REACH
            : kind === "depot"
              ? DEPOT_REACH
              : kind === "landing"
                ? LANDING_REACH
                : ANOMALY_REACH;
    const node = galaxy.nodes[i];
    const link = galaxy.links.find(([a, b]) => a === node.id || b === node.id);
    const other = link && index.get(link[0] === node.id ? link[1] : link[0]);
    const site = pickSite(
      surface,
      world[i],
      world.filter((_, k) => k !== i),
      other === undefined ? undefined : world[other],
      reach,
      capital ? CAPITAL_NEIGHBOUR_SHARE : NEIGHBOUR_SHARE,
    );
    if (site) out.set(i, { kind, reach, site });
  }
  return out;
}

/**
 * Build every landmark on a terrain map into `scene`, on the sites
 * {@link placeLandmarks} picks.
 */
export function buildLandmarkLayer(
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  surface: TerrainSurface,
  galaxy: Pick<GalaxyDoc, "nodes" | "links">,
  identities: LandmarkIdentities,
  planet: PlanetId | undefined,
  colour: TerrainColourReader | undefined,
  sites: ReadonlyMap<number, LandmarkPlacement> = placeLandmarks(
    surface,
    galaxy,
    identities,
    planet,
  ),
  globe?: LandmarkGlobe,
): LandmarkLayer {
  const radius = globe?.radius ?? FLAT_RADIUS;
  const sun = new THREE.Vector3(...TERRAIN_SUN);
  const placed = new Map<number, Placed>();
  const anchors: { pos: [number, number] }[] = [];
  const tops = new Map<number, number>();
  const rings = new Map<number, { radius: number; x: number; z: number }>();
  const bakes: (() => void)[] = [];
  let renderer: THREE.WebGLRenderer | null = null;

  for (const [i, { kind, reach, site }] of sites) {
    const stronghold = kind === "stronghold";
    const spire = kind === "spire";
    const depot = kind === "depot";
    const landing = kind === "landing";
    const ruin = kind === "ruin" ? ruinPalette(planet) : undefined;
    const node = galaxy.nodes[i];

    const cos = Math.cos(site.facing);
    const sin = Math.sin(site.facing);
    const edge = colour
      ? (lx: number, lz: number) =>
          colour(
            site.x + (lx * cos + lz * sin) * site.scale,
            site.z + (-lx * sin + lz * cos) * site.scale,
          )
      : undefined;
    const seed = hashString(node.id);
    // Node ids repeat from one map to the next, so where the node lies picks
    // the variation.
    const placedSeed = hashString(`${node.id}:${node.pos[0]}:${node.pos[1]}`);
    const { built } = stronghold
      ? buildStronghold(site.ground, strongholdPalette(planet), seed, edge)
      : spire
        ? buildSpire(
            site.ground,
            spirePalette(planet),
            SPIRE_LIVERIES[placedSeed % SPIRE_LIVERIES.length],
            placedSeed,
          )
        : ruin
          ? buildRuin(site.ground, ruin, seed, edge)
          : depot
            ? buildDepot(site.ground, depotPalette(planet), placedSeed)
            : landing
              ? buildLanding(site.ground, landingPalette(planet), placedSeed)
              : buildAnomaly(
                  kind as Exclude<AnomalyKind, "ruin">,
                  site.ground,
                  anomalyPalette(planet),
                  placedSeed,
                  edge,
                  identities?.get(node.id)?.landmarkGroup,
                );

    const group = new THREE.Group();
    group.position.set(site.x, site.y, site.z);
    group.rotation.y = site.facing;
    group.scale.setScalar(site.scale);
    const materials: THREE.ShaderMaterial[] = [];
    const add = (
      geometry: THREE.BufferGeometry,
      material: THREE.ShaderMaterial,
    ) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.raycast = () => {};
      group.add(mesh);
      materials.push(material);
      disposables.push(geometry, material);
    };
    add(built.solid, landmarkMaterial({ globe }));
    if (built.soft)
      add(built.soft, landmarkMaterial({ transparent: true, globe }));
    if (built.glow) add(built.glow, glowMaterial(radius));
    bendObject(group, radius);
    scene.add(group);
    group.updateMatrixWorld(true);

    // A standing anomaly is far taller than it is wide, and so is its shadow.
    // A depot's mast and a landing pad's tower are as tall. A spire stands as
    // tall as a stronghold on a smaller foot, so its shadow falls as far.
    const decal = groundDecal(
      surface,
      site,
      reach,
      null,
      stronghold || ruin
        ? reach
        : spire
          ? STRONGHOLD_REACH
          : ANOMALY_SHADOW_REACH,
      { radius },
    );
    bendObject(decal.mesh, radius);
    scene.add(decal.mesh);
    disposables.push(
      decal.mesh.geometry,
      decal.mesh.material as THREE.Material,
    );

    built.solid.computeBoundingBox();
    const bounds = (built.solid.boundingBox as THREE.Box3)
      .clone()
      .applyMatrix4(group.matrixWorld);
    const shadow = createLandmarkShadow(bounds, sun);
    disposables.push(
      shadow.target,
      shadow.target.depthTexture as THREE.Texture,
    );
    bakes.push(() => {
      if (!renderer || shadow.baked) return;
      // The crag lies on the ground, as the terrain does, so it casts nothing.
      shadow.bake(renderer, [
        { geometry: built.solid, matrix: group.matrixWorld },
      ]);
      for (const m of materials)
        if (m.uniforms.uShadow) {
          m.uniforms.uShadow.value = shadow.target.depthTexture;
          m.uniforms.uShadowMatrix.value.copy(shadow.matrix);
          m.uniforms.uShadowOn.value = 1;
        }
      decal.takeShadow(shadow);
    });

    placed.set(i, { materials, decal });
    tops.set(i, bounds.max.y);
    rings.set(i, {
      radius: reach * RING_AT * site.scale,
      x: site.x,
      z: site.z,
    });
    anchors.push({ pos: surface.worldToMap(site.x, site.z) });
  }

  return {
    nodes: new Set(placed.keys()),
    anchors,
    tops,
    rings,
    setStyle(i, style) {
      const at = placed.get(i);
      if (!at) return;
      const state = { hidden: style.hidden };
      for (const m of at.materials) setLandmarkState(m, state);
      at.decal.setHidden(style.hidden);
      at.decal.setRing(style.ring);
    },
    prepare(r) {
      renderer = r;
      for (const bake of bakes) bake();
    },
  };
}
