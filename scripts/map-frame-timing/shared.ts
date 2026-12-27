// What probe.html and ../map-effects/view.html both do: make the generated land
// map the query asks for, and set the camera on it.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { generatedTerrainPixels, generateMap } from "@/conquest/mapStyle";
import type { GalaxyDoc } from "@/conquest/model";
import type { PlanetId } from "@/conquest/planets";

/** The map for `skin`, `planet`, `seed`, `nodes` and `globe` in the query. */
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
  return { galaxy, terrainPixels, owners, capital, genMs, pixelsMs };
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
 * Point the camera at the capital and remember where, for the close pose.
 * `focus` sets the view's `focusNodeId`.
 */
export async function findSpots(
  capitalId: string | undefined,
  focus: (nodeId: string) => void,
) {
  if (!controls) throw new Error("not ready");
  const centre = controls.target.clone();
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

export function pose(name: PoseName, over?: "centre" | "capital") {
  if (!controls || !spots) throw new Error("not ready");
  const p = POSES[name];
  const t = controls.target;
  t.copy(spots[over ?? p.over]);
  const off = new THREE.Vector3().setFromSphericalCoords(p.dist, p.polar, 0);
  controls.object.position.copy(t).add(off);
  controls.update();
  // The controls clamp to their limits, so report where the camera ended up.
  return {
    dist: r2(controls.object.position.distanceTo(t)),
    polar: r2(controls.getPolarAngle()),
  };
}
