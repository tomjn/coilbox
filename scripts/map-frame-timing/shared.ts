// What probe.html and ../map-effects/view.html both do: make the generated land
// map the query asks for, and set the camera on it.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { ParticleEmitter } from "@/conquest/galaxy3d/particleLayer";
import { layoutStrategicMap } from "@/conquest/galaxy3d/terrain";
import { generatedTerrainPixels, generateMap } from "@/conquest/mapStyle";
import type { GalaxyDoc } from "@/conquest/model";
import type { PlanetId } from "@/conquest/planets";
import type { Unrest } from "@/conquest/unrest";

/** The capital, for the close pose, then the locations nearest the middle. */
function shownLocations(
  galaxy: GalaxyDoc,
  capital: GalaxyDoc["nodes"][number] | undefined,
) {
  const middle = [0, 1].map(
    (axis) =>
      galaxy.nodes.reduce((sum, n) => sum + n.pos[axis], 0) /
      galaxy.nodes.length,
  );
  const away = (pos: readonly number[]) =>
    Math.hypot(pos[0] - middle[0], pos[1] - middle[1]);
  const rest = galaxy.nodes
    .filter((n) => n !== capital)
    .sort((a, b) => away(a.pos) - away(b.pos));
  return capital ? [capital, ...rest] : rest;
}

const testEmitter = (n: GalaxyDoc["nodes"][number]): ParticleEmitter => ({
  kind: "point",
  pos: [n.pos[0], n.pos[1]],
  sprite: "puff",
  blend: "alpha",
  count: 40,
  life: 4,
  rise: 7,
  drift: 3,
  spread: 0.8,
  size: [1.2, 3],
  color: ["#ff7a1a", "#6b6b6b"],
  opacity: 0.85,
});

/**
 * The map for `skin`, `planet`, `seed`, `nodes` and `globe` in the query, with
 * the test emitters and fires that `emitters`, `burning` and `smouldering` ask
 * for. `run=1` shows it as a Warpath run at the capital, or at the location
 * `stand` names, with chevrons along the roads to its neighbours.
 */
export function queryMap(q: URLSearchParams) {
  const skin = (q.get("skin") ?? "territories") as "territories" | "cities";
  const planet = (q.get("planet") ?? "temperate") as PlanetId;
  const genStart = performance.now();
  const galaxy: GalaxyDoc = generateMap(
    {
      seed: Number(q.get("seed") ?? 54785),
      // biome-ignore lint/suspicious/noExplicitAny: only the name is read
      game: { name: "probe" } as any,
      maps: ["a", "b", "c", "d", "e", "f"].map((name) => ({ name })),
      nodeCount: Number(q.get("nodes") ?? 28),
      factionCount: 2,
      layout: "continents",
      skin,
      planet,
      projection: q.get("globe") === "1" ? "globe" : undefined,
    },
    "2026-11-08T00:00:00.000Z",
  );
  const genMs = performance.now() - genStart;
  const pixelsStart = performance.now();
  const terrainPixels = generatedTerrainPixels(galaxy);
  const pixelsMs = performance.now() - pixelsStart;
  const owners = Object.fromEntries(
    galaxy.nodes.map((n) => [n.id, n.owner ?? "neutral"]),
  );
  const capital = galaxy.nodes.find(
    (n) => n.kind === "capital" && n.owner === galaxy.playerFactionId,
  );
  // Halfway across the locations, in world units. The view opens its camera
  // on the player's own territory, which is not this.
  const middle = new THREE.Box3()
    .setFromPoints(
      [...layoutStrategicMap(galaxy).positions.values()].map(
        ([x, , z]) => new THREE.Vector3(x, 0, z),
      ),
    )
    .getCenter(new THREE.Vector3());
  const locations = shownLocations(galaxy, capital);
  const burning = Number(q.get("burning") ?? 0);
  const smouldering = Number(q.get("smouldering") ?? 0);
  const stand = q.get("stand") ?? capital?.id;
  // A run holds the place it stands at, which is how the view finds it.
  if (q.get("run") === "1" && stand)
    owners[stand] = galaxy.playerFactionId ?? "player";
  const choiceIds = new Set(
    galaxy.links
      .filter((link) => link.some((id) => id === stand))
      .flat()
      .filter((id) => id !== stand),
  );
  return {
    /** Props of `GalaxyView`. */
    run: q.get("run") === "1" ? { laneFlow: true, choiceIds } : undefined,
    galaxy,
    terrainPixels,
    owners,
    capital,
    middle,
    genMs,
    pixelsMs,
    emitters: locations
      .slice(0, Number(q.get("emitters") ?? 0))
      .map(testEmitter),
    unrest: new Map<string, Unrest>(
      locations
        .slice(0, burning + smouldering)
        .map((n, i) => [n.id, i < burning ? "burning" : "smouldering"]),
    ),
  };
}

/** The chevrons `run=1` shows in `scene`. A run without any proves nothing. */
export function runChevrons(scene: THREE.Object3D) {
  const chevrons = scene.getObjectsByProperty("name", "route-chevron");
  if (!chevrons.some((chevron) => chevron.visible))
    throw new Error("the run shows no chevrons");
  return chevrons;
}

// The view keeps its controls to itself, so they are caught on their first
// update. The camera they move is the view's.
let controls: OrbitControls | undefined;
const origUpdate = OrbitControls.prototype.update;
OrbitControls.prototype.update = function (dt?: number | null) {
  controls = this;
  return origUpdate.call(this, dt);
};

export const viewControls = () => controls;

export const r2 = (x: number) => Math.round(x * 100) / 100;
export const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

/* --------------------------------- poses ---------------------------------- */

// Camera poses, as distance from the target and angle from vertical in radians.
export const POSES = {
  far: { dist: 118, polar: 0.48, over: "centre" },
  close: { dist: 25, polar: 0.48, over: "capital" },
  tilt: { dist: 60, polar: 1.25, over: "centre" },
} as const;
export type PoseName = keyof typeof POSES;

let spots: { centre: THREE.Vector3; capital: THREE.Vector3 } | undefined;

/**
 * Remember the two places the poses look at: the `middle` of the map, and the
 * capital, found by pointing the camera at it. `focus` sets the view's
 * `focusNodeId`.
 */
export async function findSpots(
  middle: THREE.Vector3,
  capitalId: string | undefined,
  focus: (nodeId: string) => void,
) {
  if (!controls) throw new Error("not ready");
  // The view puts the target on the ground, so its height here does not matter.
  const centre = middle.clone();
  if (capitalId) {
    focus(capitalId);
    await sleep(3000);
  }
  const capitalTarget = controls.target.clone();
  spots = { centre, capital: capitalTarget };
  return {
    centre: centre.toArray().map(r2),
    capital: capitalTarget.toArray().map(r2),
  };
}

/** A place to look at from anywhere, for what the poses do not show. */
export interface Spot {
  x: number;
  z: number;
  /** As in {@link POSES}. The view allows no more than 1.25 of tilt. */
  dist: number;
  polar: number;
  /** Radians the camera stands round from due south of the place. */
  turn?: number;
}

export function pose(name: PoseName, over?: "centre" | "capital") {
  if (!spots) throw new Error("not ready");
  const at = spots[over ?? POSES[name].over];
  return look({ ...POSES[name], x: at.x, z: at.z }, at.y);
}

export function look(spot: Spot, y = 0) {
  if (!controls) throw new Error("not ready");
  const t = controls.target.set(spot.x, y, spot.z);
  const off = new THREE.Vector3().setFromSphericalCoords(
    spot.dist,
    spot.polar,
    spot.turn ?? 0,
  );
  controls.object.position.copy(t).add(off);
  controls.update();
  // The controls clamp to their limits, so report where the camera ended up.
  return {
    dist: r2(controls.object.position.distanceTo(t)),
    polar: r2(controls.getPolarAngle()),
  };
}
