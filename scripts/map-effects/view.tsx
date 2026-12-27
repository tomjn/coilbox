// A generated land map with its effects on, seen from a fixed camera, for
// screenshots. It mounts the real GalaxyView. See README.md for the query.
import "@/index.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import { GalaxyView } from "@/conquest/galaxy3d/GalaxyView";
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

const { galaxy, terrainPixels, owners, capital, middle, emitters, unrest } =
  queryMap(q);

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
