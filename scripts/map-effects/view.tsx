// A generated land map with its effects on, seen from a fixed camera, for
// screenshots. It mounts the real GalaxyView. See README.md for the query.
import "@/index.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import { GalaxyView } from "@/conquest/galaxy3d/GalaxyView";
import { loadLocale } from "@/i18n";
import { registeredCanvases } from "@/lib/renderStats";
import {
  findSpots,
  look,
  POSES,
  type PoseName,
  pose,
  queryMap,
  runChevrons,
  type Spot,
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

const {
  galaxy,
  terrainPixels,
  owners,
  capital,
  middle,
  emitters,
  unrest,
  run,
} = queryMap(q);
// A run's chevrons are at the capital, which not every pose looks at.
const over = run && "capital";

// The particle layer's clock at the last draw of the map, and how many
// particles that draw had.
let particles: { seconds: number; count: number } | undefined;
let map: THREE.Scene | undefined;
THREE.Scene.prototype.onBeforeRender = function (this: THREE.Scene) {
  if (this.getObjectByName("terrain")) map = this;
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
  const at = pose(poseName, over);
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

/**
 * Draws one moment twice, in full and from the saved picture of the still map,
 * and says how the two differ and what each took. See compare.mjs. All in one
 * task, so no effect moves between the draws.
 */
function compare(at: PoseName | Spot) {
  const [view] = registeredCanvases();
  if (!view?.renderEffects) throw new Error("the view saves no picture");
  if (run && map) runChevrons(map);
  const gl = view.renderer.getContext();
  /** What the last draw to the canvas took. */
  const cost = () => {
    const { calls, triangles } = view.renderer.info.render;
    return { calls, triangles };
  };
  const { width, height } = view.renderer.domElement;
  const read = (draw: () => void) => {
    draw();
    const rgba = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    return rgba;
  };
  if (typeof at === "string") pose(at, over);
  else look(at);
  const full = read(view.render);
  const fullCost = cost();
  const again = read(view.render);
  const first = read(view.renderEffects);
  const held = read(view.renderEffects);
  const heldCost = cost();
  const shown = new Uint8ClampedArray(full.length);
  const against = (other: Uint8Array, keep = false) => {
    const over = { 0: 0, 1: 0, 2: 0, 8: 0, 32: 0 };
    let largest = 0;
    for (let i = 0; i < full.length; i += 4) {
      let off = 0;
      for (let k = 0; k < 4; k++)
        off = Math.max(off, Math.abs(full[i + k] - other[i + k]));
      largest = Math.max(largest, off);
      for (const step of [0, 1, 2, 8, 32] as const)
        if (off > step) over[step]++;
      if (keep) shown.set([off * 8, off * 8, off * 8, 255], i);
    }
    return { largest, over };
  };
  /** The rows come back from the bottom up. */
  const png = (rgba: Uint8Array | Uint8ClampedArray) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const image = new ImageData(width, height);
    for (let y = 0; y < height; y++)
      image.data.set(
        rgba.subarray((height - 1 - y) * width * 4, (height - y) * width * 4),
        y * width * 4,
      );
    canvas.getContext("2d")?.putImageData(image, 0, 0);
    return canvas.toDataURL("image/png").split(",")[1];
  };
  return {
    pixels: width * height,
    fullCost,
    heldCost,
    fullAgain: against(again),
    first: against(first),
    held: against(held, true),
    pictures: { full: png(full), held: png(held), difference: png(shown) },
  };
}

// shoot.mjs waits for one of these, and compare.mjs then calls the last.
const page = window as unknown as {
  __mapReady?: string;
  __mapError?: string;
  __compare: typeof compare;
};
page.__compare = compare;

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
        {...run}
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
