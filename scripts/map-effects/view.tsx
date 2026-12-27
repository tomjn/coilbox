// A generated land map with its effects on, seen from a fixed camera, for
// screenshots. It mounts the real GalaxyView. See README.md for the query.
import "@/index.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import { GalaxyView } from "@/conquest/galaxy3d/GalaxyView";
import type { ParticleEmitter } from "@/conquest/galaxy3d/particleLayer";
import type { Unrest } from "@/conquest/unrest";
import { loadLocale } from "@/i18n";
import {
  findSpots,
  POSES,
  type PoseName,
  pose,
  queryMap,
  sleep,
  viewControls,
} from "../map-frame-timing/shared";

/** How long the particles have run, at least, before the page says ready. */
const PARTICLE_SECONDS = 3;

const q = new URLSearchParams(location.search);
const asked = q.get("pose") ?? "far";
// The third pose is `tilt` in the code map-frame-timing shares.
const poseName = (asked === "tilted" ? "tilt" : asked) as PoseName;
const performanceMode = q.get("perf") === "1";
const emitterCount = Number(q.get("emitters") ?? 0);

const { galaxy, terrainPixels, owners, capital, middle } = queryMap(q);

/** The capital, for the close pose, then the locations nearest the middle. */
function shownLocations() {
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
const locations = shownLocations();

function testEmitters(count: number): ParticleEmitter[] {
  return locations.slice(0, count).map((n) => ({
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
  }));
}
const emitters = testEmitters(emitterCount);

const burning = Number(q.get("burning") ?? 0);
const smouldering = Number(q.get("smouldering") ?? 0);
const unrest = new Map<string, Unrest>(
  locations
    .slice(0, burning + smouldering)
    .map((n, i) => [n.id, i < burning ? "burning" : "smouldering"]),
);

// The particle layer's clock at the last draw of the map, and how many
// particles that draw had.
let particles: { seconds: number; count: number } | undefined;
THREE.Scene.prototype.onBeforeRender = function (this: THREE.Scene) {
  const mesh = this.getObjectByName("map-particles") as THREE.Mesh | undefined;
  if (!mesh) return;
  // Weather that has faded away at this distance is not drawn.
  if (!mesh.visible) {
    particles = undefined;
    return;
  }
  particles = {
    seconds: (mesh.material as THREE.ShaderMaterial).uniforms.uTime.value,
    count: (mesh.geometry as THREE.InstancedBufferGeometry).instanceCount,
  };
};

/** Wait until `done` answers true, looking again each tenth of a second. */
async function until(done: () => boolean) {
  while (!done()) await sleep(100);
}

async function open(focus: (nodeId: string) => void) {
  if (!(poseName in POSES)) throw new Error(`unknown pose ${asked}`);
  // The view has finished building when its loading screen has gone.
  await until(
    () => !!viewControls() && !document.querySelector('[role="status"]'),
  );
  // It then eases out from the capital to the framed map, which is over once
  // the camera's target holds still.
  let last = "";
  let since = performance.now();
  await until(() => {
    const at = viewControls()?.target.toArray().join() ?? "";
    if (at !== last) since = performance.now();
    last = at;
    return performance.now() - since > 1000;
  });
  const spots = await findSpots(middle, capital?.id, focus);
  const at = pose(poseName);
  // With no particles to run, the page's clock stands in for theirs.
  const still = performanceMode || emitters.length + unrest.size === 0;
  const clock = () =>
    still ? performance.now() / 1000 : (particles?.seconds ?? 0);
  await until(() => clock() > 0);
  const from = clock();
  await until(() => clock() - from >= PARTICLE_SECONDS);
  const target = viewControls()
    ?.target.toArray()
    .map((v) => Math.round(v * 100) / 100);
  return {
    pose: asked,
    ...at,
    target,
    spots,
    particles: particles?.count ?? 0,
  };
}

// shoot.mjs waits for one of these.
const page = window as unknown as { __mapReady?: string; __mapError?: string };

function View() {
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  useEffect(() => {
    open(setFocusNodeId).then(
      (shown) => {
        page.__mapReady = JSON.stringify(shown);
      },
      (error) => {
        page.__mapError = String(error);
      },
    );
  }, []);
  return (
    <div style={{ position: "absolute", inset: 0 }}>
      <GalaxyView
        galaxy={galaxy}
        owners={owners}
        playerFactionId={galaxy.playerFactionId ?? "player"}
        terrainPixels={terrainPixels}
        // Opens with no intro. See `open`.
        easeOutFrom={capital?.id}
        focusNodeId={focusNodeId}
        emitters={emitters}
        unrest={unrest}
        display={{ performanceMode, reduceMotion: false, effects: true }}
        className="h-full w-full"
      />
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("no root");
// The view says what it is waiting on, as the app does.
await loadLocale("en");
createRoot(root).render(<View />);
