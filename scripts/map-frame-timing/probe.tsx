// Frame time probe for the whole strategic map view. It mounts the real
// GalaxyView on a generated land map and times one frame of the whole scene.
// See README.md. Query:
//   probe.html?skin=territories|cities&planet=temperate|desert|ice|...
//             &seed=N&nodes=N&globe=1&perf=1&towns=1
//             &effects=1&emitters=N&burning=N&smouldering=N&run=1
import "@/index.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import { GalaxyView } from "@/conquest/galaxy3d/GalaxyView";
import { loadLocale } from "@/i18n";
import { registeredCanvases } from "@/lib/renderStats";
import {
  findSpots,
  POSES,
  type PoseName,
  pose,
  queryMap,
  r2,
  runChevrons,
  sleep,
  viewControls,
} from "./shared";

const q = new URLSearchParams(location.search);
const performanceMode = q.get("perf") === "1";
// Also time each pose over both spots with the 3D towns hidden.
const townCost = q.get("towns") === "1";
// Turn the effects on, and also time each pose with them hidden.
const effectCost = q.get("effects") === "1";

const {
  galaxy,
  terrainPixels,
  owners,
  capital,
  middle,
  genMs,
  pixelsMs,
  emitters,
  unrest,
  run,
} = queryMap(q);

/* ------------------------------ instrumentation --------------------------- */

type RenderFn = (s: THREE.Object3D, c: THREE.Camera) => void;
type Bake = { cpuMs: number; syncedMs: number };

let renderer: THREE.WebGLRenderer | undefined;
let scene: THREE.Scene | undefined;
let camera: THREE.Camera | undefined;
let origRender: RenderFn = () => {};
// Renders the view makes with some scene other than the map are the ground's
// bake, one tile a frame. Each is timed to the end of its GPU work.
const bake: Bake[] = [];
let firstMainFrameMs = Number.NaN;
// Milliseconds from the start of the page load, which includes making the land.
let timeToFirstMain = Number.NaN;

// WebGLRenderer assigns `render` in its constructor, so catch the assignment
// with a setter on the prototype and wrap the function there.
Object.defineProperty(THREE.WebGLRenderer.prototype, "render", {
  configurable: true,
  get() {
    return (this as { __render?: RenderFn }).__render;
  },
  set(fn: RenderFn) {
    origRender = fn;
    (this as { __render?: RenderFn }).__render = function (
      this: THREE.WebGLRenderer,
      s: THREE.Object3D,
      c: THREE.Camera,
    ) {
      const isMain = !!s.getObjectByName("terrain");
      if (isMain) {
        renderer = this;
        scene = s as THREE.Scene;
        camera = c;
        const t0 = performance.now();
        fn.call(this, s, c);
        if (Number.isNaN(firstMainFrameMs)) {
          firstMainFrameMs = performance.now() - t0;
          timeToFirstMain = performance.now();
        }
        if (townCost) recordTownShadowBytes(s as THREE.Scene);
        return;
      }
      if (bake.length > 400) {
        fn.call(this, s, c);
        return;
      }
      const gl = this.getContext() as WebGL2RenderingContext;
      const t0 = performance.now();
      fn.call(this, s, c);
      const cpuMs = performance.now() - t0;
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      bake.push({ cpuMs, syncedMs: performance.now() - t0 });
    };
  },
});
// The bytes of shadow texture the 3D towns hold, left on `window` to read by
// hand. The town layer bakes every shadow in its first `prepare`, which the
// view calls on its first frames, so a few main frames are enough to find the
// textures. After that a map with no 3D towns stops being traversed. Four bytes
// a texel for colour and four for depth.
const SHADOW_TRIES = 5;
let townShadowTries = 0;
let townShadowBytesSet = false;
function recordTownShadowBytes(root: THREE.Scene) {
  if (townShadowBytesSet || townShadowTries >= SHADOW_TRIES) return;
  townShadowTries++;
  const seen = new Set<THREE.Texture>();
  let bytes = 0;
  root.traverse((o) => {
    if (o.name !== "town-models") return;
    const material = (o as THREE.Mesh).material as
      | THREE.ShaderMaterial
      | undefined;
    const tex = material?.uniforms?.uShadow?.value as
      | THREE.Texture
      | null
      | undefined;
    if (!tex || seen.has(tex)) return;
    seen.add(tex);
    const image = tex.image as { width: number; height: number };
    bytes += image.width * image.height * 8;
  });
  if (bytes === 0) return;
  townShadowBytesSet = true;
  (window as unknown as { __townShadowBytes: number }).__townShadowBytes =
    bytes;
}

/* --------------------------------- api ------------------------------------ */

// `n` renders of the whole scene queued back to back and one wait at the end,
// so CPU and GPU overlap as they do in a running view. Best of `batches`.
// `draw` stands in for the scene's own render.
function still(n: number, batches: number, draw?: () => void) {
  if (!renderer || !scene || !camera) throw new Error("not ready");
  const [gl3, s, c] = [renderer, scene, camera];
  const frame = draw ?? (() => origRender.call(gl3, s, c));
  const gl = renderer.getContext();
  const one = new Uint8Array(4);
  const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
  for (let i = 0; i < 10; i++) frame();
  sync();
  const all: number[] = [];
  for (let b = 0; b < batches; b++) {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) frame();
    sync();
    all.push((performance.now() - t0) / n);
  }
  return { best: r2(Math.min(...all)), all: all.map(r2) };
}

// As `still`, with some of the scene shown and then hidden batch by batch, so
// both see the same machine. Its cost is the difference.
// `other` is a third way to draw the shown scene, which takes its turn too.
function paired(
  parts: THREE.Object3D[],
  n: number,
  batches: number,
  other?: () => void,
) {
  const show = (on: boolean) => {
    for (const p of parts) p.visible = on;
  };
  const whole: number[] = [];
  const hidden: number[] = [];
  const others: number[] = [];
  for (let b = 0; b < batches; b++) {
    show(true);
    whole.push(still(n, 1).best);
    if (other) others.push(still(n, 1, other).best);
    show(false);
    hidden.push(still(n, 1).best);
  }
  show(true);
  return {
    best: Math.min(...whole),
    hiddenBest: Math.min(...hidden),
    otherBest: other && Math.min(...others),
  };
}

function named(...names: string[]) {
  if (!scene) throw new Error("not ready");
  const found: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (names.includes(o.name)) found.push(o);
  });
  return found;
}

function pairedTowns(n: number, batches: number) {
  const meshes = named("town-models");
  // A map or mode with nothing to hide would read as towns that cost nothing.
  if (meshes.length === 0) throw new Error("no 3D towns to hide");
  const { best, hiddenBest } = paired(meshes, n, batches);
  return {
    best,
    hiddenBest,
    townMs: r2(best - hiddenBest),
    meshes: meshes.length,
  };
}

// The frame that takes the picture of the still map, which is the first after
// anything else has changed. Best of `tries`.
function pictureFrame(tries: number) {
  const [view] = registeredCanvases();
  if (!view?.renderEffects) return undefined;
  const gl = view.renderer.getContext();
  const one = new Uint8Array(4);
  const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < tries; i++) {
    view.render();
    sync();
    const t0 = performance.now();
    view.renderEffects();
    sync();
    best = Math.min(best, performance.now() - t0);
  }
  return r2(best);
}

function pairedEffects(n: number, batches: number) {
  const layers = named("map-particles", "map-cloud-shadows");
  if (run && scene) layers.push(...runChevrons(scene));
  if (layers.length === 0) throw new Error("no effects to hide");
  // The view hides the particles that have faded away at this distance. They
  // cost a player nothing, so they stay hidden here.
  const drawn = layers.filter((o) => o.visible);
  // Absent from the commits before the still map was reused (issue #5961).
  const [view] = registeredCanvases();
  const { best, hiddenBest, otherBest } = paired(
    drawn,
    n,
    batches,
    drawn.length > 0 ? view?.renderEffects : undefined,
  );
  return {
    best,
    hiddenBest,
    // A frame in which only the effects moved, as the view draws it.
    onlyEffectsMs: otherBest,
    pictureMs: drawn.length > 0 ? pictureFrame(batches) : undefined,
    effectMs: r2(best - hiddenBest),
    drawn: drawn.map((o) => o.name),
  };
}

const api = {
  pose,
  ready: () => !!(renderer && scene && camera && viewControls()),
  settle() {
    const set = (window as unknown as { probeSet: (p: object) => void })
      .probeSet;
    return findSpots(middle, capital?.id, (id) => set({ focusNodeId: id }));
  },
  info() {
    const gl = renderer?.getContext() as WebGL2RenderingContext | undefined;
    const dbg = gl?.getExtension("WEBGL_debug_renderer_info");
    let tris = 0;
    const controls = viewControls();
    scene?.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry) return;
      const idx = m.geometry.index;
      const c = idx
        ? idx.count
        : (m.geometry.getAttribute("position")?.count ?? 0);
      const inst = (m as THREE.InstancedMesh).isInstancedMesh
        ? (m as THREE.InstancedMesh).count
        : 1;
      tris += (c / 3) * inst;
    });
    const size = new THREE.Vector2();
    renderer?.getDrawingBufferSize(size);
    return {
      gpu: dbg && gl ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : "?",
      buffer: size.toArray(),
      dpr: devicePixelRatio,
      pixelRatio: renderer?.getPixelRatio(),
      tris: Math.round(tris),
      nodes: galaxy.nodes.length,
      // Absent from the commits before rivers were drawn.
      riverLines: (
        terrainPixels as { extension?: { rivers?: { lines: unknown[] } } }
      )?.extension?.rivers?.lines.length,
      objects: (scene?.children ?? []).map((o) => o.name || o.type),
      limits: controls && {
        min: r2(controls.minDistance),
        max: r2(controls.maxDistance),
        maxPolar: r2(controls.maxPolarAngle),
      },
      perf: performanceMode,
      effects: effectCost,
    };
  },
  // The steady frame at each pose: best of `batches` batches of `n` renders.
  async frames(n = 30, batches = 6) {
    const out: Record<string, unknown> = {};
    if (townCost) {
      for (const over of ["centre", "capital"] as const) {
        for (const name of Object.keys(POSES) as PoseName[]) {
          const at = pose(name, over);
          await sleep(100);
          out[`${name}@${over}`] = { ...pairedTowns(n, batches), ...at };
        }
      }
      return out;
    }
    for (const name of Object.keys(POSES) as PoseName[]) {
      // A run's chevrons are at the capital, which not every pose looks at.
      const at = pose(name, run && "capital");
      await sleep(100);
      out[name] = {
        ...(effectCost ? pairedEffects(n, batches) : still(n, batches)),
        ...at,
      };
    }
    return out;
  },
  // Time the page took to make the map, and the bake as the view drew it.
  startup() {
    return {
      generateMs: r2(genMs),
      pixelsMs: r2(pixelsMs),
      firstMainFrameMs: r2(firstMainFrameMs),
      timeToFirstMainMs: r2(timeToFirstMain),
      bakeTiles: bake.length,
      bakeCpuMs: r2(bake.reduce((a, b) => a + b.cpuMs, 0)),
      bakeSyncedMs: r2(bake.reduce((a, b) => a + b.syncedMs, 0)),
      bakeWorstTileMs: r2(Math.max(0, ...bake.map((b) => b.syncedMs))),
      bakeTileMs: bake.map((b) => r2(b.syncedMs)),
    };
  },
};
(window as unknown as { probe: typeof api }).probe = api;

// The whole measurement, left on `window.__result` for the runner to wait on.
(window as unknown as { probeGo: () => Promise<void> }).probeGo = async () => {
  let seen = -1;
  while (bake.length !== seen || !api.ready()) {
    seen = bake.length;
    await sleep(1000);
  }
  const startup = api.startup();
  const spots = await api.settle();
  let frames: unknown;
  try {
    frames = await api.frames();
  } catch (e) {
    // Hand the runner the reason rather than leaving it to time out.
    (window as unknown as { __result: unknown }).__result = JSON.stringify({
      error: String(e),
    });
    return;
  }
  (window as unknown as { __result: unknown }).__result = JSON.stringify({
    query: location.search,
    info: api.info(),
    startup,
    spots,
    frames,
  });
};

function Probe() {
  const [props, setProps] = useState<{
    focusNodeId: string | null;
  }>({ focusNodeId: null });
  (window as unknown as { probeSet: unknown }).probeSet = (p: object) =>
    setProps((old) => ({ ...old, ...p }));
  return (
    <div style={{ position: "absolute", inset: 0 }}>
      <GalaxyView
        galaxy={galaxy}
        owners={owners}
        playerFactionId={galaxy.playerFactionId ?? "player"}
        terrainPixels={terrainPixels}
        emitters={emitters}
        unrest={unrest}
        {...run}
        display={{ performanceMode, effects: effectCost }}
        className="h-full w-full"
        {...props}
      />
    </div>
  );
}
const root = document.getElementById("root");
if (!root) throw new Error("no root");
// The view says what it is waiting on, as the app does.
await loadLocale("en");
createRoot(root).render(<Probe />);
