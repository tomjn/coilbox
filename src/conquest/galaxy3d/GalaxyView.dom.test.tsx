// @vitest-environment happy-dom
/**
 * A land map with placed models opens once (issue #3996). The models' sources
 * arrive after the scene is built, and they are added to it instead of the
 * terrain being built again. Its ground detail is baked over the first frames
 * (issue #3992).
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { type ComponentProps, createRef, type RefObject } from "react";
import {
  AdditiveBlending,
  BoxGeometry,
  type BufferGeometry,
  Color,
  type InterleavedBufferAttribute,
  type Material,
  Mesh,
  MeshBasicMaterial,
  type PerspectiveCamera,
  type Scene,
  type ShaderMaterial,
  Sprite,
  Vector3,
  type WebGLRenderTarget,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setViewsHeld } from "../../lib/viewHold";
import type { GalaxyDoc } from "../model";
import { PLANETS, type PlanetId } from "../planets";
import type { Unrest } from "../unrest";
import type { CloudShadowLayer } from "./cloudShadowLayer";
import { fireEmitters } from "./fires";
import { EFFECT_FRAME_REFRESHES, LOST_FRAME_CHECK_MS } from "./frameDemand";
import type { GalaxyCapture, GalaxyDisplay } from "./GalaxyView";
import { HAZE_FADE, type HeatHazeLayer } from "./heatHazeLayer";
import type { ParticleEmitter, ParticleLayer } from "./particleLayer";
import type { PlacedModelSources } from "./placedModelLoaders";
import type { TerrainSurface } from "./terrain";
import { WEATHER } from "./weather";

const h = vi.hoisted(() => ({
  terrainBuilds: vi.fn(),
  gameRead: vi.fn(),
  rendererOptions: [] as unknown[],
  lost: vi.fn(),
  /** Whether a browser has taken a context back, by the renderer's number. */
  taken: new Set<number>(),
  made: 0,
  /** The camera of the last picture drawn. */
  camera: undefined as unknown,
  /** Where the camera stood for each picture drawn. */
  cameras: [] as { x: number; y: number; z: number }[],
  /** Each draw, with the render target it went into and where the camera stood. */
  draws: [] as {
    target: { width: number; height: number } | null;
    at: { x: number; y: number; z: number };
    selected: unknown;
    /** The layers the camera saw. 1 is an ordinary draw. */
    layers: number;
  }[],
  /** What the game has for each model asked for. */
  gameModels: new Map<string, unknown>(),
  /** Holds the shaders' compile until it is let go. */
  compiling: undefined as Promise<void> | undefined,
  /** The selection the scene was given, read at each draw. */
  selectedRef: undefined as { current: unknown } | undefined,
  /** The ownership rings' materials, one for each node. */
  ringMats: [] as MeshBasicMaterial[],
  /** Sets the pixels a read back returns. */
  fill: undefined as ((rgba: Uint8Array) => void) | undefined,
  /** The particle layers built. */
  particles: [] as ParticleLayer[],
  /** The cloud shadow layers built. */
  cloudShadows: [] as CloudShadowLayer[],
  /** The heat haze layers built. */
  heatHazes: [] as HeatHazeLayer[],
  sizes: 0,
  labelRenders: 0,
  /** Sees the scene at each draw, with the render target it goes into. */
  onRender: undefined as
    | ((target: { width: number } | null, scene: unknown) => void)
    | undefined,
}));

vi.mock("three", async (orig) => {
  const actual = await orig<typeof import("three")>();
  class FakeRenderer {
    constructor(options: unknown) {
      h.rendererOptions.push(options);
    }
    number = h.made++;
    getContext() {
      return {
        isContextLost: () => h.taken.has(this.number),
        getParameter: () => 4,
      };
    }
    initRenderTarget() {}
    copyTextureToTexture() {}
    size = [1, 1];
    getDrawingBufferSize(into: { set(x: number, y: number): unknown }) {
      return into.set(
        this.size[0] * this.pixelRatio,
        this.size[1] * this.pixelRatio,
      );
    }
    domElement = document.createElement("canvas");
    setClearColor() {}
    pixelRatio = 1;
    getPixelRatio() {
      return this.pixelRatio;
    }
    setPixelRatio(ratio: number) {
      this.pixelRatio = ratio;
    }
    setSize(...size: [number, number]) {
      this.size = size;
      h.sizes++;
    }
    capabilities = { maxTextureSize: 2048, maxSamples: 4 };
    getClearColor(into: unknown) {
      return into;
    }
    getClearAlpha() {
      return 0;
    }
    target: { width: number; height: number } | null = null;
    render(
      scene: unknown,
      camera?: {
        position: { clone(): { x: number; y: number; z: number } };
        layers: { mask: number };
      },
    ) {
      h.onRender?.(this.target, scene);
      h.camera = camera;
      if (camera) h.cameras.push(camera.position.clone());
      if (camera) {
        h.draws.push({
          target: this.target,
          at: camera.position.clone(),
          selected: h.selectedRef?.current,
          layers: camera.layers.mask,
        });
      }
    }
    compileAsync() {
      return h.compiling ?? Promise.resolve();
    }
    getRenderTarget() {
      return this.target;
    }
    setRenderTarget(target: { width: number; height: number } | null) {
      this.target = target;
    }
    readRenderTargetPixels(
      _target: unknown,
      _x: number,
      _y: number,
      _width: number,
      _height: number,
      rgba: Uint8Array,
    ) {
      if (h.fill) h.fill(rgba);
      else for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 7) % 251;
    }
    dispose() {}
    clear() {}
    forceContextLoss() {
      h.lost();
    }
  }
  return { ...actual, WebGLRenderer: FakeRenderer };
});
vi.mock("three/addons/renderers/CSS2DRenderer.js", async (orig) => {
  class FakeLabelRenderer {
    domElement = document.createElement("div");
    setSize() {}
    render() {
      h.labelRenders++;
    }
  }
  return {
    ...(await orig<typeof import("three/addons/renderers/CSS2DRenderer.js")>()),
    CSS2DRenderer: FakeLabelRenderer,
  };
});
vi.mock("./selection", async (orig) => {
  const actual = await orig<typeof import("./selection")>();
  return {
    ...actual,
    createSelection: (...args: Parameters<typeof actual.createSelection>) => {
      h.selectedRef = args[2];
      h.ringMats = args[7];
      return actual.createSelection(...args);
    },
  };
});
vi.mock("./particleLayer", async (orig) => {
  const actual = await orig<typeof import("./particleLayer")>();
  return {
    ...actual,
    buildParticleLayer: (
      ...args: Parameters<typeof actual.buildParticleLayer>
    ) => {
      const layer = actual.buildParticleLayer(...args);
      h.particles.push(layer);
      return layer;
    },
  };
});
vi.mock("./cloudShadowLayer", async (orig) => {
  const actual = await orig<typeof import("./cloudShadowLayer")>();
  return {
    ...actual,
    buildCloudShadowLayer: (
      ...args: Parameters<typeof actual.buildCloudShadowLayer>
    ) => {
      const layer = actual.buildCloudShadowLayer(...args);
      h.cloudShadows.push(layer);
      return layer;
    },
  };
});
vi.mock("./heatHazeLayer", async (orig) => {
  const actual = await orig<typeof import("./heatHazeLayer")>();
  return {
    ...actual,
    buildHeatHazeLayer: (
      ...args: Parameters<typeof actual.buildHeatHazeLayer>
    ) => {
      const layer = actual.buildHeatHazeLayer(...args);
      if (layer) h.heatHazes.push(layer);
      return layer;
    },
  };
});
vi.mock("./capture", async (orig) => ({
  ...(await orig<typeof import("./capture")>()),
  encodePicture: vi.fn(
    async (_rgba: Uint8Array, width: number, height: number) =>
      new Blob([`${width}x${height}`]),
  ),
}));
vi.mock("./terrainMesh", () => ({
  buildTerrainMesh: (...args: unknown[]) => h.terrainBuilds(...args),
}));
vi.mock("./placedModelLoaders", () => ({
  placedModelLoaders: () => ({
    game: async (names: string[]) => {
      h.gameRead(names);
      return h.gameModels;
    },
    file: async () => {
      throw new Error("no file");
    },
  }),
}));

const { GalaxyView } = await import("./GalaxyView");
const { releaseKeptRenderers } = await import("../../lib/keptRenderer");
const { encodePicture } = await import("./capture");

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

beforeEach(() => {
  releaseKeptRenderers();
  h.terrainBuilds.mockReset();
  h.gameRead.mockReset();
  h.rendererOptions.length = 0;
  h.taken.clear();
  h.made = 0;
  h.cameras.length = 0;
  h.draws.length = 0;
  h.gameModels = new Map();
  h.compiling = undefined;
  h.selectedRef = undefined;
  h.fill = undefined;
  h.particles.length = 0;
  h.cloudShadows.length = 0;
  h.heatHazes.length = 0;
  h.sizes = 0;
  h.labelRenders = 0;
  h.onRender = undefined;
  vi.mocked(encodePicture).mockClear();
  h.lost.mockReset();
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  window.matchMedia = (() => ({ matches: true })) as never;
  // Each frame the view asks for is dropped, so no draw runs.
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const galaxy = {
  schemaVersion: 1,
  id: "shores",
  type: "conquest-galaxy",
  title: "Shores",
  description: "",
  game: { name: "g" },
  playerFactionId: "a",
  factions: [{ id: "a", name: "A", color: "#ff0000" }],
  nodes: [
    { id: "n1", name: "One", pos: [20, 20], owner: "a", difficulty: 1 },
    { id: "n2", name: "Two", pos: [80, 80], owner: "a", difficulty: 1 },
  ],
  links: [["n1", "n2"]],
  terrain: { image: "data:image/png;base64,AAAA", width: 100, height: 100 },
  models: [{ model: { game: "pinetree" }, pos: [10, 10] }],
} as unknown as GalaxyDoc;

const color = {
  width: 2,
  height: 2,
  data: new Uint8ClampedArray(16),
} as never;
const terrainPixels = { color };

describe("GalaxyView with a system selected", () => {
  it("draws the selected ring in a new owner's colour with ambient effects off", () => {
    const stars = {
      ...galaxy,
      factions: [
        { id: "a", name: "A", color: "#3366cc" },
        { id: "b", name: "B", color: "#cc3322" },
      ],
      terrain: undefined,
      models: undefined,
    } as unknown as GalaxyDoc;
    const view = (owners: Record<string, string>) => (
      <GalaxyView
        galaxy={stars}
        playerFactionId="a"
        owners={owners}
        selectedId="n1"
        display={{ reduceMotion: true, effects: false }}
      />
    );
    const { rerender } = render(view({ n1: "a", n2: "a" }));
    rerender(view({ n1: "b", n2: "a" }));
    expect(h.ringMats[0].color.getHex()).toBe(
      new Color("#cc3322").lerp(new Color(0xffffff), 0.3).getHex(),
    );
  });
});

describe("GalaxyView with placed models", () => {
  it("builds the terrain once when the model sources arrive after the scene", async () => {
    const pending: PlacedModelSources = { pending: true };
    const ready: PlacedModelSources = {
      game: { enginePath: "/e", dataDir: "/d", gameArchive: "g.sdz" },
    };
    const view = (sources: PlacedModelSources) => (
      <GalaxyView
        galaxy={galaxy}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        modelSources={sources}
        display={{ reduceMotion: true, effects: false }}
      />
    );
    const { rerender } = render(view(pending));
    expect(h.terrainBuilds).toHaveBeenCalledTimes(1);
    expect(h.gameRead).not.toHaveBeenCalled();

    await act(async () => {
      rerender(view(ready));
    });

    expect(h.terrainBuilds).toHaveBeenCalledTimes(1);
    expect(h.gameRead).toHaveBeenCalledTimes(1);
    expect(h.gameRead).toHaveBeenCalledWith(["pinetree"]);
  });

  it("keeps the scene it built when the player picks another faction", async () => {
    const view = (playerFactionId: string) => (
      <GalaxyView
        galaxy={galaxy}
        playerFactionId={playerFactionId}
        owners={{}}
        terrainPixels={terrainPixels}
        display={{ reduceMotion: true, effects: false }}
      />
    );
    const { rerender, container } = render(view("a"));
    const canvas = container.querySelector("canvas");
    expect(h.terrainBuilds).toHaveBeenCalledTimes(1);

    await act(async () => {
      rerender(view("b"));
    });

    expect(h.terrainBuilds).toHaveBeenCalledTimes(1);
    expect(container.querySelector("canvas")).toBe(canvas);
  });

  it("reads the models once when the sources are there from the start", async () => {
    const ready: PlacedModelSources = {
      game: { enginePath: "/e", dataDir: "/d", gameArchive: "g.sdz" },
    };
    await act(async () => {
      render(
        <GalaxyView
          galaxy={galaxy}
          playerFactionId="a"
          owners={{}}
          terrainPixels={terrainPixels}
          modelSources={ready}
          display={{ reduceMotion: true, effects: false }}
        />,
      );
    });
    expect(h.terrainBuilds).toHaveBeenCalledTimes(1);
    expect(h.gameRead).toHaveBeenCalledTimes(1);
  });

  // WebKit counts a context after it is given back, so a map rebuilt for every
  // galaxy it is shown made another view blank (issue #5348).
  it("keeps one renderer while it is shown one galaxy after another", async () => {
    const view = (n: number) => (
      <GalaxyView
        galaxy={{ ...galaxy, models: undefined, title: `Shores ${n}` }}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        display={{ reduceMotion: true, effects: false }}
      />
    );
    const { rerender, container, unmount } = render(view(0));
    const canvas = container.querySelector("canvas");
    for (let n = 1; n <= 3; n++) {
      await act(async () => {
        rerender(view(n));
      });
    }
    expect(h.terrainBuilds).toHaveBeenCalledTimes(4);
    expect(h.rendererOptions).toHaveLength(1);
    expect(container.querySelectorAll("canvas")).toHaveLength(1);
    expect(container.querySelector("canvas")).toBe(canvas);
    expect(h.lost).not.toHaveBeenCalled();
    unmount();
    // Parked for the next map rather than given back (issue #5351).
    expect(h.lost).not.toHaveBeenCalled();
    releaseKeptRenderers();
    expect(h.lost).toHaveBeenCalledTimes(1);
  });

  // WebKit counts a context until its canvas is collected, so a map opened
  // again and again, as the conquest page does each time it is visited, ran the
  // browser out at the 15th open and another view went blank (issue #5351).
  it("makes one renderer however many times the map is opened", async () => {
    const view = (
      <GalaxyView
        galaxy={{ ...galaxy, models: undefined }}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        display={{ reduceMotion: true, effects: false }}
      />
    );
    for (let open = 0; open < 3; open++) {
      const shown = render(view);
      expect(shown.container.querySelectorAll("canvas")).toHaveLength(1);
      shown.unmount();
    }
    expect(h.terrainBuilds).toHaveBeenCalledTimes(3);
    expect(h.rendererOptions).toHaveLength(1);
    expect(h.lost).not.toHaveBeenCalled();
  });

  it("does not take a renderer back that the browser has lost", () => {
    const view = (
      <GalaxyView
        galaxy={{ ...galaxy, models: undefined }}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        display={{ reduceMotion: true, effects: false }}
      />
    );
    render(view).unmount();
    h.taken.add(0);
    render(view).unmount();
    expect(h.rendererOptions).toHaveLength(2);
    expect(h.lost).toHaveBeenCalledTimes(1);
  });

  it("makes a new renderer when performance mode changes its antialiasing", async () => {
    const view = (performanceMode: boolean) => (
      <GalaxyView
        galaxy={{ ...galaxy, models: undefined }}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        display={{ reduceMotion: true, effects: false, performanceMode }}
      />
    );
    const { rerender, container } = render(view(false));
    await act(async () => {
      rerender(view(true));
    });
    expect(h.rendererOptions).toHaveLength(2);
    expect(h.rendererOptions[1]).toMatchObject({ antialias: false });
    // The antialiased one is kept for the next map that wants it.
    expect(h.lost).not.toHaveBeenCalled();
    expect(container.querySelectorAll("canvas")).toHaveLength(1);
    await act(async () => {
      rerender(view(false));
    });
    expect(h.rendererOptions).toHaveLength(2);
  });

  it("asks for the high performance GPU", () => {
    render(
      <GalaxyView
        galaxy={galaxy}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        modelSources={{ pending: true }}
        display={{ reduceMotion: true, effects: false }}
      />,
    );
    expect(h.rendererOptions).toHaveLength(1);
    expect(h.rendererOptions[0]).toMatchObject({
      powerPreference: "high-performance",
    });
  });
});

describe("GalaxyView baking the ground", () => {
  it("prepares the ground before each draw and asks for frames until it is done", async () => {
    const prepare = vi.fn();
    prepare.mockReturnValueOnce(true).mockReturnValueOnce(true);
    prepare.mockReturnValue(false);
    h.terrainBuilds.mockReturnValue({ prepare });
    const queued: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      queued.push(cb);
      return queued.length;
    });
    render(
      <GalaxyView
        galaxy={{ ...galaxy, models: undefined }}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        display={{ reduceMotion: true, effects: false }}
      />,
    );
    // Nothing draws until the shaders are compiled.
    expect(prepare).not.toHaveBeenCalled();
    await act(async () => {});
    // Each frame drawn runs whatever the last one asked for.
    for (let i = 0; i < 10 && queued.length > 0; i++) queued.shift()?.();
    expect(queued).toHaveLength(0);
    expect(prepare).toHaveBeenCalledTimes(3);
    const renderer = prepare.mock.calls[0][0];
    expect(renderer.render).toBeTypeOf("function");
    expect(h.terrainBuilds).toHaveBeenCalledTimes(1);
  });

  it("counts the bake's tiles on the loading screen, then gives way to the map", async () => {
    let next = 0;
    const total = 3;
    const prepare = vi.fn(() => ++next < total);
    h.terrainBuilds.mockReturnValue({
      prepare,
      bake: { progress: () => ({ done: next, total }) },
    });
    const queued: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      queued.push(cb);
      return queued.length;
    });
    render(
      <GalaxyView
        galaxy={{ ...galaxy, models: undefined }}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        display={{ reduceMotion: true, effects: false }}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Compiling shaders…",
    );
    await act(async () => {});
    act(() => queued.shift()?.());
    expect(screen.getByRole("status").textContent).toContain(
      "Painting the ground…",
    );
    expect(screen.getByRole("status").textContent).toContain("1 of 3");
    act(() => {
      for (let i = 0; i < 10 && queued.length > 0; i++) queued.shift()?.();
    });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("draws nothing while paused, and catches up once when let go", async () => {
    const prepare = vi.fn().mockReturnValue(false);
    h.terrainBuilds.mockReturnValue({ prepare });
    const queued: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      queued.push(cb);
      return queued.length;
    });
    const bare = { ...galaxy, models: undefined };
    const view = (paused: boolean) => (
      <GalaxyView
        galaxy={bare}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        display={{ reduceMotion: true, effects: false }}
        paused={paused}
      />
    );
    const { rerender } = render(view(true));
    await act(async () => {});
    expect(queued).toHaveLength(0);
    expect(prepare).not.toHaveBeenCalled();
    rerender(view(false));
    for (let i = 0; i < 10 && queued.length > 0; i++) queued.shift()?.();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(h.terrainBuilds).toHaveBeenCalledTimes(1);
  });

  it("draws nothing while a game holds 3D views, and catches up once", async () => {
    const prepare = vi.fn().mockReturnValue(false);
    h.terrainBuilds.mockReturnValue({ prepare });
    const queued: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      queued.push(cb);
      return queued.length;
    });
    setViewsHeld(true);
    try {
      render(
        <GalaxyView
          galaxy={{ ...galaxy, models: undefined }}
          playerFactionId="a"
          owners={{}}
          terrainPixels={terrainPixels}
          display={{ reduceMotion: true, effects: false }}
        />,
      );
      await act(async () => {});
      expect(queued).toHaveLength(0);
      expect(prepare).not.toHaveBeenCalled();
    } finally {
      setViewsHeld(false);
    }
    for (let i = 0; i < 10 && queued.length > 0; i++) queued.shift()?.();
    expect(prepare).toHaveBeenCalledTimes(1);
  });
});

/** The land of a generated map on this planet. */
const landOn = (planet: PlanetId) => {
  const weights = new Uint8Array(16);
  return {
    color,
    biomes: { a: weights, b: weights, width: 2, height: 2, planet },
  };
};

/** A 64 pixel map with a round island in the middle of its lava. */
const withShore = (planet: PlanetId) => {
  const width = 64;
  const distance = Float32Array.from(
    { length: width * width },
    (_, i) => 16 - Math.hypot((i % width) - 31.5, Math.floor(i / width) - 31.5),
  );
  const image = {
    data: new Uint8ClampedArray(width * width * 4),
    width,
    height: width,
  };
  const heights = {
    data: new Float32Array(width * width),
    width,
    height: width,
  };
  const shore = { distance, depth: distance, width, height: width };
  return {
    ...landOn(planet),
    extension: { image, heights, margin: 0, shore },
  };
};

describe("GalaxyView with particles over a land map", () => {
  afterEach(() => vi.restoreAllMocks());

  /** Opens the map, and answers how to draw up to `most` more frames. */
  async function open(
    display: Partial<GalaxyDisplay> = {},
    doc: Partial<GalaxyDoc> = {},
    props: Partial<ComponentProps<typeof GalaxyView>> = {},
  ) {
    h.terrainBuilds.mockReturnValue({ prepare: () => false });
    const queued: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      queued.push(cb);
      return queued.length;
    });
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 100));
    render(
      <GalaxyView
        galaxy={{ ...galaxy, models: undefined, ...doc }}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        display={{
          reduceMotion: false,
          effects: true,
          performanceMode: false,
          ...display,
        }}
        {...props}
      />,
    );
    await act(async () => {});
    /** How many of the next `most` frames drew. */
    return (most: number) => {
      const before = h.draws.length;
      act(() => {
        for (let i = 0; i < most && queued.length > 0; i++) queued.shift()?.();
      });
      return h.draws.length - before;
    };
  }

  const smoke: ParticleEmitter = {
    kind: "point",
    pos: [20, 20],
    sprite: "puff",
    blend: "alpha",
    count: 4,
    life: 4,
    rise: 6,
    drift: 3,
    spread: 1,
    size: [1, 3],
    color: ["#444444", "#888888"],
    opacity: 0.5,
  };

  it("builds the layer, and stops drawing while it has no emitters", async () => {
    const draw = await open();
    expect(h.particles).toHaveLength(1);
    expect(draw(200)).toBeLessThan(200);
    expect(draw(200)).toBe(0);
  });

  it("keeps drawing while there is an emitter", async () => {
    const draw = await open();
    h.particles[0].setEmitters([smoke]);
    draw(200);
    expect(draw(EFFECT_FRAME_REFRESHES * 50)).toBe(50);
  });

  it("draws the emitters it is given, and new ones on the same scene", async () => {
    h.terrainBuilds.mockReturnValue({ prepare: () => false });
    const land = { ...galaxy, models: undefined };
    const view = (emitters: ParticleEmitter[]) => (
      <GalaxyView
        galaxy={land}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        emitters={emitters}
        display={{
          reduceMotion: false,
          effects: true,
          performanceMode: false,
        }}
      />
    );
    const { rerender } = render(view([smoke]));
    await act(async () => {});
    expect(h.particles).toHaveLength(1);
    expect(h.particles[0].count).toBe(4);

    rerender(view([smoke, { ...smoke, pos: [80, 80] }]));
    expect(h.particles[0].count).toBe(8);
    rerender(view([]));
    expect(h.particles[0].count).toBe(0);
    expect(h.terrainBuilds).toHaveBeenCalledTimes(1);
  });

  describe("over the locations being fought over", () => {
    const land = { ...galaxy, models: undefined };
    const [n1, n2] = land.nodes.map((n) => n.pos);
    const props = {
      galaxy: land,
      playerFactionId: "a",
      owners: {},
      terrainPixels,
      display: { reduceMotion: false, effects: true, performanceMode: false },
    };
    const both = new Map<string, Unrest>([
      ["n1", "burning"],
      ["n2", "smouldering"],
    ]);
    const countAt = (unrest: Unrest, ...places: (typeof n1)[]) =>
      places
        .flatMap((pos) =>
          fireEmitters([{ id: "n", pos }], new Map([["n", unrest]]), undefined),
        )
        .reduce((sum, e) => sum + e.count, 0);

    it("follows a change in who is fighting on the same scene", async () => {
      h.terrainBuilds.mockReturnValue({ prepare: () => false });
      const { rerender } = render(<GalaxyView {...props} unrest={both} />);
      await act(async () => {});
      expect(h.particles).toHaveLength(1);
      const [layer] = h.particles;
      expect(layer.count).toBe(
        countAt("burning", n1) + countAt("smouldering", n2),
      );

      rerender(
        <GalaxyView
          {...props}
          unrest={
            new Map([
              ["n1", "burning"],
              ["n2", "burning"],
            ])
          }
        />,
      );
      expect(layer.count).toBe(countAt("burning", n1, n2));
      rerender(<GalaxyView {...props} />);
      expect(layer.count).toBe(0);
      expect(h.particles).toHaveLength(1);
      expect(h.terrainBuilds).toHaveBeenCalledTimes(1);
    });

    it("does not move the smoke that was there when another place starts to burn", async () => {
      h.terrainBuilds.mockReturnValue({ prepare: () => false });
      const burning = (...ids: string[]) => (
        <GalaxyView
          {...props}
          unrest={new Map(ids.map((id) => [id, "burning"]))}
        />
      );
      /** Every number the shader is given for each particle, as text. */
      const particles = () => {
        const { data } = h.particles[0].object.geometry.getAttribute(
          "aStart",
        ) as InterleavedBufferAttribute;
        return Array.from({ length: data.count }, (_, i) =>
          data.array.slice(i * data.stride, (i + 1) * data.stride).join(),
        );
      };
      const { rerender } = render(burning("n2"));
      await act(async () => {});
      const before = particles();
      expect(before).toHaveLength(countAt("burning", n2));
      rerender(burning("n1", "n2"));
      expect(particles()).toHaveLength(countAt("burning", n1, n2));
      expect(particles()).toEqual(expect.arrayContaining(before));
    });

    it("shows none in the fog, and follows the fog as it lifts and falls", async () => {
      h.terrainBuilds.mockReturnValue({ prepare: () => false });
      const view = (...seen: string[]) => (
        <GalaxyView {...props} unrest={both} visibleIds={new Set(seen)} />
      );
      const { rerender } = render(view("n2"));
      await act(async () => {});
      const [layer] = h.particles;
      expect(layer.count).toBe(countAt("smouldering", n2));
      rerender(view("n1", "n2"));
      expect(layer.count).toBe(
        countAt("burning", n1) + countAt("smouldering", n2),
      );
      rerender(view());
      expect(layer.count).toBe(0);
      expect(h.terrainBuilds).toHaveBeenCalledTimes(1);
    });

    it("draws them beside the weather and the emitters it is given", async () => {
      await open(
        {},
        {},
        { terrainPixels: landOn("ice"), emitters: [smoke], unrest: both },
      );
      expect(h.particles[0].count).toBe(
        snowflakes +
          smoke.count +
          countAt("burning", n1) +
          countAt("smouldering", n2),
      );
    });
  });

  it.each([
    ["with effects off", { effects: false }],
    ["with reduce motion on", { reduceMotion: true }],
    ["in performance mode", { performanceMode: true }],
  ])("builds no layer %s", async (_, display) => {
    await open(display);
    expect(h.terrainBuilds).toHaveBeenCalledTimes(1);
    expect(h.particles).toHaveLength(0);
  });

  it("builds no layer on a Galaxy map", async () => {
    await open({}, { terrain: undefined });
    expect(h.particles).toHaveLength(0);
  });

  const snowflakes = WEATHER.ice.emitters.reduce((n, e) => n + e.count, 0);

  it("fills the air with snow on an Ice map, wherever the camera looks", async () => {
    // The view keeps its controls to itself, so catch them as they move.
    const target = vi.spyOn(OrbitControls.prototype, "update");
    const draw = await open({}, {}, { terrainPixels: landOn("ice") });
    draw(200);
    const [layer] = h.particles;
    expect(layer.count).toBe(snowflakes);
    const { uAim } = (layer.object.material as ShaderMaterial).uniforms;
    const controls = target.mock.contexts[0] as OrbitControls;
    for (const x of [-10, 10]) {
      controls.target.x = x;
      controls.update();
      draw(1);
      expect(uAim.value.x).toBeCloseTo(x, 5);
      expect(layer.count).toBe(snowflakes);
    }
    expect(h.particles).toHaveLength(1);
  });

  it("stops drawing an Ice map once its snow has faded away", async () => {
    const moved = vi.spyOn(OrbitControls.prototype, "update");
    const draw = await open({}, {}, { terrainPixels: landOn("ice") });
    draw(200);
    const controls = moved.mock.contexts[0] as OrbitControls;
    const lookFrom = (distance: number) => {
      controls.object.position.copy(controls.target);
      controls.object.position.y += distance;
      controls.update();
    };
    lookFrom(200);
    draw(200);
    expect(draw(50)).toBe(0);
    lookFrom(40);
    draw(200);
    expect(draw(EFFECT_FRAME_REFRESHES * 50)).toBe(50);
  });

  describe("on a Volcanic map", () => {
    const ash = WEATHER.volcanic.emitters.reduce((n, e) => n + e.count, 0);
    it("drops ash and raises nothing off the lava", async () => {
      await open({}, {}, { terrainPixels: withShore("volcanic") });
      expect(h.particles[0].count).toBe(ash);
    });

    it("only snows on an Ice map of the same land", async () => {
      await open({}, {}, { terrainPixels: withShore("ice") });
      expect(h.particles[0].count).toBe(snowflakes);
    });

    it.each(["desert", "red"] as const)(
      "blows only dust on a %s map of the same land",
      async (planet) => {
        await open({}, {}, { terrainPixels: withShore(planet) });
        expect(h.particles[0].count).toBe(
          WEATHER[planet].emitters.reduce((n, e) => n + e.count, 0),
        );
      },
    );

    it("lays mist on the sea of an Acid map of the same land", async () => {
      await open({}, {}, { terrainPixels: withShore("acid") });
      expect(h.particles[0].count).toBeGreaterThan(0);
    });

    it("drops ash alone where the map knows no shore", async () => {
      await open({}, {}, { terrainPixels: landOn("volcanic") });
      expect(h.particles[0].count).toBe(ash);
    });
  });

  it("draws the emitters it is given beside the weather", async () => {
    await open(
      {},
      {},
      { terrainPixels: landOn("ice"), emitters: [smoke, smoke] },
    );
    expect(h.particles[0].count).toBe(snowflakes + 8);
  });

  describe("on a hand-made map", () => {
    const named = (weather?: PlanetId) => ({
      terrain: { ...galaxy.terrain, weather } as GalaxyDoc["terrain"],
    });
    const particles = (planet: PlanetId) =>
      WEATHER[planet].emitters.reduce((n, e) => n + e.count, 0);

    it.each(["ice", "volcanic", "desert", "red"] as const)(
      "fills the air with %s weather when the map names it",
      async (planet) => {
        await open({}, named(planet));
        expect(h.particles[0].count).toBe(particles(planet));
        expect(h.cloudShadows).toHaveLength(0);
      },
    );

    it("lays mist when the map names acid", async () => {
      await open({}, named("acid"));
      expect(h.particles[0].count).toBeGreaterThan(0);
    });

    it("builds the shadows of clouds when the map names temperate", async () => {
      await open({}, named("temperate"));
      expect(h.cloudShadows).toHaveLength(1);
    });

    it.each([undefined, "moon"] as const)(
      "has no weather when the map names %s",
      async (weather) => {
        await open({}, named(weather));
        expect(h.particles[0].count).toBe(0);
        expect(h.cloudShadows).toHaveLength(0);
      },
    );

    it("leaves a generated map the weather of its planet", async () => {
      await open({}, named("volcanic"), { terrainPixels: landOn("ice") });
      expect(h.particles[0].count).toBe(snowflakes);
    });
  });

  describe("on a Temperate map", () => {
    const temperate = { terrainPixels: landOn("temperate") };

    it("builds the shadows of clouds, and an Ice map has none", async () => {
      await open({}, {}, temperate);
      expect(h.cloudShadows).toHaveLength(1);
      cleanup();
      await open({}, {}, { terrainPixels: landOn("ice") });
      expect(h.cloudShadows).toHaveLength(1);
    });

    it("keeps drawing from every distance", async () => {
      const moved = vi.spyOn(OrbitControls.prototype, "update");
      const draw = await open({}, {}, temperate);
      draw(200);
      const controls = moved.mock.contexts[0] as OrbitControls;
      for (const distance of [30, 200]) {
        controls.object.position.copy(controls.target);
        controls.object.position.y += distance;
        controls.update();
        draw(200);
        expect(draw(EFFECT_FRAME_REFRESHES * 50)).toBe(50);
      }
    });

    describe("on a display that refreshes 60 times a second", () => {
      const refresh = 1000 / 60;

      /** Opens the map, and answers how to run its frames and pan it. */
      async function openTimed() {
        const prepare = vi.fn((_: { pixelRatio: number }) => false);
        const moved = vi.spyOn(OrbitControls.prototype, "update");
        h.terrainBuilds.mockReturnValue({ prepare });
        let clock = 0;
        let handle = 0;
        const queued = new Map<number, (time: number) => void>();
        vi.spyOn(performance, "now").mockImplementation(() => clock);
        vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
          queued.set(++handle, cb);
          return handle;
        });
        vi.stubGlobal("cancelAnimationFrame", (n: number) => queued.delete(n));
        render(
          <GalaxyView
            galaxy={{ ...galaxy, models: undefined }}
            playerFactionId="a"
            owners={{}}
            display={{ reduceMotion: false, effects: true }}
            {...temperate}
          />,
        );
        await act(async () => {});
        const controls = moved.mock.contexts[0] as OrbitControls;
        /** Run `count` refreshes, each `ms` after the last. */
        const run = (count: number, ms = refresh) => {
          for (let i = 0; i < count; i++) {
            clock += ms;
            const due = [...queued.values()];
            queued.clear();
            act(() => {
              for (const cb of due) cb(clock);
            });
          }
        };
        const pan = (count: number, ms = refresh) => {
          for (let i = 0; i < count; i++) {
            controls.object.position.x += i % 2 ? 1 : -1;
            controls.update();
            run(1, ms);
          }
        };
        const ratio = () => prepare.mock.lastCall?.[0].pixelRatio;
        // Past the ease in on the opened map.
        run(400);
        return { run, pan, ratio };
      }

      it("lowers the resolution while a pan's frames run long", async () => {
        const { run, pan, ratio } = await openTimed();
        expect(ratio()).toBe(1);
        pan(10, refresh * 3);
        expect(ratio()).toBeLessThan(1);
        run(10);
        expect(ratio()).toBe(1);
      });

      it("keeps the resolution while only the shadows move, and as a pan starts", async () => {
        const { run, pan, ratio } = await openTimed();
        const ratios = new Set<number | undefined>();
        for (let i = 0; i < 20; i++) {
          run(1);
          ratios.add(ratio());
        }
        for (let i = 0; i < 20; i++) {
          pan(1);
          ratios.add(ratio());
        }
        expect([...ratios]).toEqual([1]);
      });
    });

    it.each([
      ["with effects off", { effects: false }],
      ["with reduce motion on", { reduceMotion: true }],
      ["in performance mode", { performanceMode: true }],
    ])("builds none %s", async (_, display) => {
      await open(display, {}, temperate);
      expect(h.terrainBuilds).toHaveBeenCalledTimes(1);
      expect(h.cloudShadows).toHaveLength(0);
    });
  });

  it.each([
    ["a Temperate map", landOn("temperate")],
    ["a map with no planet", terrainPixels],
  ])("has no particles on %s", async (_, land) => {
    await open({}, {}, { terrainPixels: land });
    expect(h.particles).toHaveLength(1);
    expect(h.particles[0].count).toBe(0);
  });
});

describe("GalaxyView with only effects moving", () => {
  afterEach(() => vi.restoreAllMocks());

  const weights = new Uint8Array(16);
  const temperate = {
    color,
    biomes: {
      a: weights,
      b: weights,
      width: 2,
      height: 2,
      planet: "temperate",
    },
  } as ComponentProps<typeof GalaxyView>["terrainPixels"];
  const land = { ...galaxy, models: undefined };
  const sources = (gameArchive: string): PlacedModelSources => ({
    game: { enginePath: "/e", dataDir: "/d", gameArchive },
  });

  /**
   * How the map was drawn: all of it to the screen, some of it into a picture,
   * or the effects over the picture.
   */
  const kindOf = ({ target, layers }: (typeof h.draws)[number]) => {
    if (target) return "picture";
    return layers === 1 ? "full" : "effects";
  };

  /** Opens a Temperate map, whose cloud shadows never stop. */
  async function open(first: Partial<ComponentProps<typeof GalaxyView>> = {}) {
    h.terrainBuilds.mockReturnValue({ prepare: () => false });
    const queued: { id: number; cb: () => void }[] = [];
    let id = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      queued.push({ id: ++id, cb });
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (cancelled: number) => {
      const at = queued.findIndex((frame) => frame.id === cancelled);
      if (at >= 0) queued.splice(at, 1);
    });
    const observed: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class extends FakeResizeObserver {
        constructor(changed: () => void) {
          super();
          observed.push(changed);
        }
      },
    );
    const moved = vi.spyOn(OrbitControls.prototype, "update");
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 100));
    const picture = createRef<GalaxyCapture>();
    const view = (more: Partial<ComponentProps<typeof GalaxyView>> = {}) => (
      <GalaxyView
        galaxy={land}
        captureRef={picture}
        playerFactionId="a"
        owners={{}}
        terrainPixels={temperate}
        display={display}
        {...first}
        {...more}
      />
    );
    const shown = render(view());
    await act(async () => {});
    /** The draws of the next `frames` frames due. */
    const next = (frames: number) => {
      const before = h.draws.length;
      act(() => {
        for (let i = 0; i < frames * EFFECT_FRAME_REFRESHES; i++)
          queued.shift()?.cb();
      });
      return h.draws.slice(before).map(kindOf);
    };
    // Past the ease in on the opened map.
    next(100);
    return {
      next,
      picture,
      unmount: shown.unmount,
      canvas: shown.container.querySelector("canvas") as HTMLCanvasElement,
      controls: moved.mock.contexts[0] as OrbitControls,
      resize: () => observed.forEach((changed) => void changed()),
      change: async (more: Partial<ComponentProps<typeof GalaxyView>>) => {
        await act(async () => shown.rerender(view(more)));
      },
    };
  }
  const display: GalaxyDisplay = {
    reduceMotion: false,
    effects: true,
    performanceMode: false,
  };
  type Opened = Awaited<ReturnType<typeof open>>;

  it("draws the still map once, then only the effects over it", async () => {
    const { next } = await open();
    const drawn = h.draws.map(kindOf);
    const last = drawn.lastIndexOf("full");
    expect(last).toBeGreaterThan(-1);
    // One picture of the whole, and what the marks in black take.
    expect(drawn.slice(last + 1, last + 5)).toEqual([
      ...["picture", "picture", "picture"],
      "effects",
    ]);
    expect(new Set(drawn.slice(last + 5))).toEqual(new Set(["effects"]));
    expect(next(4)).toEqual(["effects", "effects", "effects", "effects"]);
  });

  it.each<[string, (map: Opened) => unknown]>([
    [
      "the camera moves",
      ({ controls }) => {
        controls.object.position.x += 1;
        controls.update();
      },
    ],
    [
      "the pointer finds a location",
      ({ canvas }) => {
        vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(
          new DOMRect(0, 0, 100, 100),
        );
        const found = () => canvas.style.cursor === "pointer";
        for (let i = 0; i < 100 * 100 && !found(); i++)
          canvas.dispatchEvent(
            new PointerEvent("pointermove", {
              clientX: i % 100,
              clientY: Math.floor(i / 100),
            }),
          );
        expect(found()).toBe(true);
      },
    ],
    ["a location is selected", ({ change }) => change({ selectedId: "n1" })],
    ["an owner changes", ({ change }) => change({ owners: { n1: "b" } })],
    ["a burst plays", ({ change }) => change({ burstNodeId: "n1" })],
    ["the view changes size", ({ resize }) => resize()],
    [
      "a picture of the map is taken",
      async ({ picture }) => {
        await act(async () => void (await picture.current?.capture(64, 36)));
      },
    ],
  ])("draws all of the map again when %s", async (_, change) => {
    const map = await open();
    expect(map.next(1)).toEqual(["effects"]);
    const before = h.draws.length;
    await change(map);
    map.next(1);
    const drawn = h.draws.slice(before).filter((d) => !d.target);
    expect(kindOf(drawn[0])).toBe("full");
    // It settles back to the picture.
    map.next(30);
    expect(map.next(1)).toEqual(["effects"]);
  });

  it("draws all of the map again as scenery goes, and as it arrives", async () => {
    const map = await open({
      galaxy: { ...galaxy },
      modelSources: sources("a.sdz"),
    });
    expect(map.next(1)).toEqual(["effects"]);
    // The next game has no such model, so nothing arrives to ask for a frame.
    await map.change({ modelSources: sources("b.sdz") });
    expect(map.next(1)[0]).toBe("full");
    map.next(10);
    expect(map.next(1)).toEqual(["effects"]);

    const object = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    let arrive = () => {};
    const waiting = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    h.gameModels = waiting.then(
      () => new Map([["pinetree", { object, dispose: () => {} }]]),
    ) as never;
    await map.change({ modelSources: sources("c.sdz") });
    map.next(10);
    expect(map.next(1)).toEqual(["effects"]);
    await act(async () => arrive());
    expect(map.next(1)[0]).toBe("full");
  });

  const restore = ({ canvas }: Opened) =>
    act(() => void canvas.dispatchEvent(new Event("webglcontextrestored")));

  it("draws all of the map again when the context is restored", async () => {
    const map = await open();
    expect(map.next(1)).toEqual(["effects"]);
    restore(map);
    expect(map.next(1)[0]).toBe("full");
    map.unmount();
    map.next(5);
    restore(map);
    expect(map.next(5)).toEqual([]);
  });

  it("draws all of the map first when paused as the context came back", async () => {
    const map = await open();
    await map.change({ paused: true });
    restore(map);
    expect(map.next(5)).toEqual([]);
    await map.change({ paused: false });
    expect(map.next(1)[0]).toBe("full");
  });

  it("takes the picture again when the pixel ratio changes", async () => {
    const { next } = await open();
    vi.stubGlobal("devicePixelRatio", 2);
    expect(next(2)).toEqual([
      ...["picture", "picture", "picture"],
      ...["effects", "effects"],
    ]);
  });

  it.each([
    ["with effects off", { effects: false }],
    ["with reduce motion on", { reduceMotion: true }],
    ["in performance mode", { performanceMode: true }],
  ])("takes no picture %s", async (_, more) => {
    await open({ display: { ...display, ...more } });
    expect(new Set(h.draws.map(kindOf))).toEqual(new Set(["full"]));
  });

  describe("in a Warpath run", () => {
    /** A run with one choice, a battle, as RunMapView hands it over. */
    const run = {
      laneFlow: true,
      galaxy: {
        ...land,
        nodes: [land.nodes[0], { ...land.nodes[1], owner: "neutral" }],
      },
      choiceIds: new Set(["n2"]),
      emphasis: new Map([["n2", { flash: true }]]),
    };
    /** The objects called `name`, as the last draw found them. */
    let scene: Scene;
    const called = (name: string) => {
      const found: Mesh<BufferGeometry, Material>[] = [];
      scene.traverseVisible((object) => {
        if (object.name === name) found.push(object as (typeof found)[number]);
      });
      return found;
    };
    beforeEach(() => {
      h.onRender = (_, drawn) => {
        scene = drawn as Scene;
      };
    });
    const three = ["effects", "effects", "effects"];

    it("draws the chevrons over the picture, on every refresh", async () => {
      const { next } = await open(run);
      expect(called("route-chevron").length).toBeGreaterThan(0);
      // `next` counts in refreshes for the weather alone, one in three.
      expect(EFFECT_FRAME_REFRESHES).toBe(3);
      expect(next(1)).toEqual(three);
      const live = h.draws[h.draws.length - 1].layers;
      for (const { layers } of called("route-chevron")) {
        expect(layers.mask & live).not.toBe(0);
        // Not in the picture as well. Layer 0 is for picking.
        expect(layers.mask & ~live).toBe(1);
      }
    });

    it("draws the picture in performance mode too", async () => {
      const { next } = await open({
        ...run,
        display: { ...display, performanceMode: true },
      });
      expect(called("route-chevron").length).toBeGreaterThan(0);
      expect(next(1)).toEqual(three);
    });

    it.each([
      ["the choices", { choiceIds: new Set<string>() }],
      ["the battles", { emphasis: new Map() }],
    ])("draws all of the map again when %s change", async (_, more) => {
      const { next, change } = await open(run);
      expect(next(1)).toEqual(three);
      await change(more);
      expect(next(1)[0]).toBe("full");
      next(10);
      expect(new Set(next(1))).toEqual(new Set(["effects"]));
    });

    it("draws the chevrons over the heat haze", async () => {
      const { next } = await open({
        ...run,
        terrainPixels: withShore("volcanic"),
      });
      expect(next(1)).toEqual(three);
      const haze = h.heatHazes[0].object;
      expect(haze.visible).toBe(true);
      for (const { renderOrder } of called("route-chevron"))
        expect(renderOrder).toBeGreaterThan(haze.renderOrder);
    });
  });

  describe("with lava", () => {
    const volcanic = { terrainPixels: withShore("volcanic") };
    /** How far the haze bends the picture. */
    const bend = () =>
      (h.heatHazes[0].object.material as ShaderMaterial).uniforms.uStrength
        .value;
    /** Whether any draw since `from` could show the haze. */
    const seen = (from: number) =>
      h.draws
        .slice(from)
        .some(({ layers }) => (h.heatHazes[0].object.layers.mask & layers) > 0);

    it.each(PLANETS)(
      "builds the haze on no planet but Volcanic: %s",
      async (planet) => {
        await open({ terrainPixels: withShore(planet) });
        expect(h.heatHazes).toHaveLength(planet === "volcanic" ? 1 : 0);
      },
    );

    it.each([
      ["with effects off", { effects: false }],
      ["with reduce motion on", { reduceMotion: true }],
      ["in performance mode", { performanceMode: true }],
    ])("builds no haze %s", async (_, more) => {
      await open({ ...volcanic, display: { ...display, ...more } });
      expect(h.heatHazes).toHaveLength(0);
    });

    it("builds no haze where the map knows no shore", async () => {
      await open({ terrainPixels: landOn("volcanic") });
      expect(h.heatHazes).toHaveLength(0);
    });

    it("cuts the haze as the camera moves, and brings it in as it stops", async () => {
      const { next, controls } = await open(volcanic);
      const full = bend();
      expect(full).toBeGreaterThan(0);
      for (let i = 0; i < 4; i++) {
        const before = h.draws.length;
        controls.object.position.x += 1;
        controls.update();
        next(1 / EFFECT_FRAME_REFRESHES);
        expect(h.draws.length).toBeGreaterThan(before);
        expect(seen(before)).toBe(false);
        expect(bend()).toBe(0);
      }
      const before = h.draws.length;
      const back: number[] = [];
      for (let i = 0; i < 20; i++) {
        next(1);
        back.push(bend());
      }
      expect(seen(before)).toBe(true);
      expect(back).toEqual([...back].sort((a, b) => a - b));
      expect(new Set(back).size).toBeGreaterThan(3);
      expect(back[back.length - 1]).toBeCloseTo(full, 5);
    });

    it("lets the map rest once the haze has faded away", async () => {
      const { next, controls } = await open(volcanic);
      const lookFrom = (distance: number) => {
        controls.object.position.copy(controls.target);
        controls.object.position.y += distance;
        controls.update();
        next(50);
      };
      lookFrom(HAZE_FADE[1] + 5);
      expect(next(5)).toEqual([]);
      lookFrom(HAZE_FADE[0] - 5);
      expect(next(2)).toEqual(["effects", "effects"]);
    });
  });

  it("frees the picture as the view closes, and keeps the renderer", async () => {
    const { unmount } = await open();
    const target = h.draws.find((d) => d.target)?.target as WebGLRenderTarget;
    const gone = vi.fn();
    target.addEventListener("dispose", gone);
    unmount();
    expect(gone).toHaveBeenCalledTimes(1);
    expect(h.lost).not.toHaveBeenCalled();
    h.draws.length = 0;
    await open();
    expect(h.rendererOptions).toHaveLength(1);
  });
});

describe("GalaxyView loading a land map", () => {
  // The picture is shaded from the heights, so the land needs both.
  const land = { color, height: color };

  /** The flat picture of the land behind the stages, as a map first opens. */
  function pictureFor(projection?: "globe") {
    h.terrainBuilds.mockReturnValue({ prepare: () => false, far: new Color() });
    render(
      <GalaxyView
        galaxy={{
          ...galaxy,
          models: undefined,
          terrain: { ...galaxy.terrain, projection } as GalaxyDoc["terrain"],
        }}
        playerFactionId="a"
        owners={{}}
        terrainPixels={land}
        display={{ reduceMotion: true, effects: false }}
      />,
    );
    return screen.getByRole("status").querySelector("canvas");
  }

  it("shows a flat land map's picture behind the stages", () => {
    expect(pictureFor()).not.toBeNull();
  });

  it("shows no flat square of a globe map's land", () => {
    expect(pictureFor("globe")).toBeNull();
  });
});

describe("GalaxyView beside a panel", () => {
  const panel = 336;

  afterEach(() => vi.restoreAllMocks());

  /** Where the sheet's corners and middle land across a view `width` wide. */
  async function acrossAt(width: number, frameLeft: number) {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(
      width,
    );
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800);
    h.terrainBuilds.mockReturnValue({ prepare: () => false });
    h.camera = undefined;
    const queued: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      queued.push(cb);
      return queued.length;
    });
    render(
      <GalaxyView
        galaxy={{ ...galaxy, models: undefined }}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        frameLeft={frameLeft}
        display={{ reduceMotion: true, effects: false }}
      />,
    );
    await act(async () => {});
    act(() => {
      for (let i = 0; i < 10 && queued.length > 0; i++) queued.shift()?.();
    });
    const camera = h.camera as PerspectiveCamera;
    camera.updateMatrixWorld();
    const { bounds } = h.terrainBuilds.mock.calls[0][2] as TerrainSurface;
    return [bounds.minX, bounds.maxX].flatMap((x) =>
      [bounds.minZ, bounds.maxZ].map((z) => {
        const at = new Vector3(x, 0, z).project(camera);
        return ((at.x + 1) / 2) * width;
      }),
    );
  }

  it.each([700, 1200, 2400])(
    "keeps the whole map right of it in a view %i wide",
    async (width) => {
      const across = await acrossAt(width, panel);
      expect(Math.min(...across)).toBeGreaterThan(panel);
      expect(Math.max(...across)).toBeLessThan(width);
    },
  );
});

describe("GalaxyView when the webview loses a frame", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** Opens a map and loses a frame in the middle of the opening move. */
  async function loseOne() {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    h.terrainBuilds.mockReturnValue({ prepare: () => false });
    const queued: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => queued.push(cb));
    const moved = vi.spyOn(OrbitControls.prototype, "update");
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 20));
    const shown = render(
      <GalaxyView
        galaxy={{ ...galaxy, models: undefined }}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        display={{ reduceMotion: false, effects: false }}
      />,
    );
    await act(async () => {});
    const frames = (count: number) =>
      act(() => {
        for (let i = 0; i < count && queued.length > 0; i++) queued.shift()?.();
      });
    frames(5);
    const controls = moved.mock.contexts[0] as OrbitControls;
    expect(controls.enabled).toBe(false);
    expect(queued).toHaveLength(1);
    queued.length = 0;
    return { frames, controls, unmount: shown.unmount };
  }

  it("ends the opening move with controls that work", async () => {
    const { frames, controls } = await loseOne();
    act(() => void vi.advanceTimersByTime(2 * LOST_FRAME_CHECK_MS));
    frames(1000);
    expect(controls.enabled).toBe(true);
  });

  it("leaves no timer behind when the view closes", async () => {
    const { unmount } = await loseOne();
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("GalaxyView opening on a node", () => {
  const bare = {
    ...galaxy,
    terrain: undefined,
    models: undefined,
  } as unknown as GalaxyDoc;

  /** Draws the view with motion on until it stops asking for frames. */
  async function draw(props: {
    focusNodeId?: string;
    startFocused?: boolean;
    focusBiasX?: number;
    easeOutFrom?: string;
    reduceMotion?: boolean;
    frameLeft?: number;
  }) {
    const { reduceMotion = false, ...rest } = props;
    const queued: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      queued.push(cb);
      return queued.length;
    });
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 100));
    render(
      <GalaxyView
        galaxy={bare}
        playerFactionId="a"
        owners={{}}
        display={{ reduceMotion, effects: true }}
        {...rest}
      />,
    );
    await act(async () => {});
    act(() => {
      for (let i = 0; i < 40 && queued.length > 0; i++) queued.shift()?.();
    });
    vi.restoreAllMocks();
    return h.cameras.map((c) => [c.x, c.y, c.z]);
  }

  it("ends an ease out on the view framed beside a panel", async () => {
    // `draw` restores every spy, so the view's size is set before each.
    const sized = (props: Parameters<typeof draw>[0]) => {
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(
        1200,
      );
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(
        800,
      );
      return draw({ frameLeft: 336, ...props });
    };
    const framed = (await sized({ reduceMotion: true })).at(-1) ?? [];
    cleanup();
    h.cameras.length = 0;
    const ended = (await sized({ easeOutFrom: "n1" })).at(-1) ?? [];
    expect(framed).toHaveLength(3);
    framed.forEach((v, i) => {
      expect(ended[i]).toBeCloseTo(v);
    });
  });

  it("flies in from further out when it opens on the overview", async () => {
    const shots = await draw({});
    expect(shots.length).toBeGreaterThan(2);
    expect(shots[0]).not.toEqual(shots.at(-1));
  });

  it("starts on the node, with no intro and no ease, when asked to", async () => {
    const overview = (await draw({})).at(-1);
    cleanup();
    h.cameras.length = 0;
    const shots = await draw({ focusNodeId: "n1", startFocused: true });
    expect(shots.length).toBeGreaterThan(0);
    for (const shot of shots) expect(shot).toEqual(shots[0]);
    expect(shots[0]).not.toEqual(overview);
  });

  it("looks off the node as the overview looks off its centre", async () => {
    const centred = (await draw({ focusNodeId: "n1", startFocused: true }))[0];
    cleanup();
    h.cameras.length = 0;
    const shifted = (
      await draw({ focusNodeId: "n1", startFocused: true, focusBiasX: -0.13 })
    )[0];
    // Looking further left puts the node right of centre, clear of a panel
    // on the left.
    expect(shifted[0]).toBeLessThan(centred[0]);
    expect(shifted[1]).toBeCloseTo(centred[1]);
  });

  it("does not stay on a node given at mount without being asked to", async () => {
    const shots = await draw({ focusNodeId: "n1" });
    expect(shots[0]).not.toEqual(shots.at(-1));
  });

  it("starts on the node it came from and eases out to the overview", async () => {
    const overview = (await draw({})).at(-1) as number[];
    cleanup();
    h.cameras.length = 0;
    const node = (await draw({ focusNodeId: "n1", startFocused: true }))[0];
    cleanup();
    h.cameras.length = 0;
    const shots = await draw({ easeOutFrom: "n1" });
    shots[0].forEach((v, i) => {
      expect(v).toBeCloseTo(node[i]);
    });
    expect(shots.length).toBeGreaterThan(2);
    shots.at(-1)?.forEach((v, i) => {
      expect(v).toBeCloseTo(overview[i]);
    });
    // Straight out: never further from the node than the overview is, as the
    // intro would be.
    const away = (s: number[]) => Math.hypot(...s.map((v, i) => v - node[i]));
    for (const shot of shots)
      expect(away(shot)).toBeLessThanOrEqual(away(overview) + 1e-6);
  });

  it("goes straight to the overview under reduce motion", async () => {
    const overview = (await draw({ reduceMotion: true }))[0];
    cleanup();
    h.cameras.length = 0;
    const shots = await draw({ easeOutFrom: "n1", reduceMotion: true });
    expect(shots.length).toBeGreaterThan(0);
    for (const shot of shots) expect(shot).toEqual(overview);
  });

  it("stays on the node until the loading screen has gone", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    h.terrainBuilds.mockReturnValue({
      prepare: () => false,
      bake: { progress: () => ({ done: 1, total: 1 }) },
    });
    const queued: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      queued.push(cb);
      return queued.length;
    });
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 100));
    render(
      <GalaxyView
        galaxy={{ ...galaxy, models: undefined }}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        easeOutFrom="n1"
        display={{ reduceMotion: false, effects: false }}
      />,
    );
    await act(async () => {});
    const frames = () =>
      act(() => {
        for (let i = 0; i < 20 && queued.length > 0; i++) queued.shift()?.();
      });
    frames();
    expect(screen.getByRole("status")).toBeTruthy();
    const held = h.cameras[0];
    for (const shot of h.cameras) expect(shot).toEqual(held);
    act(() => vi.runAllTimers());
    frames();
    expect(screen.queryByRole("status")).toBeNull();
    expect(h.cameras.at(-1)).not.toEqual(held);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
});

describe("GalaxyView handing back a picture", () => {
  const bare = { ...galaxy, models: undefined };

  function setUp(props: Partial<ComponentProps<typeof GalaxyView>> = {}) {
    h.terrainBuilds.mockReturnValue({ prepare: () => false });
    const picture = createRef<GalaxyCapture>();
    const view = (more: Partial<ComponentProps<typeof GalaxyView>> = {}) => (
      <GalaxyView
        galaxy={bare}
        captureRef={picture}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        display={{ reduceMotion: true, effects: false }}
        {...props}
        {...more}
      />
    );
    return { picture, view };
  }

  /** Asks for a picture and lets everything it waits for happen. */
  async function take(picture: RefObject<GalaxyCapture | null>, w = 640) {
    let taken: Blob | undefined;
    await act(async () => {
      taken = await picture.current?.capture(w, 360);
    });
    return taken;
  }

  it("draws through a render target of the size asked for", async () => {
    const { picture, view } = setUp();
    render(view());
    const taken = await take(picture);
    expect(await taken?.text()).toBe("640x360");
    expect(h.draws).toHaveLength(1);
    expect(h.draws[0].target).toMatchObject({ width: 640, height: 360 });
    expect(encodePicture).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      640,
      360,
    );
  });

  it("holds the size to what the graphics card draws", async () => {
    const { picture, view } = setUp();
    render(view());
    expect(await (await take(picture, 5000))?.text()).toBe("2048x360");
  });

  it("changes nothing on the canvas on screen", async () => {
    const { picture, view } = setUp();
    const { container } = render(view());
    await act(async () => {});
    const canvas = container.querySelector("canvas");
    const sizes = h.sizes;
    await take(picture);
    expect(h.sizes).toBe(sizes);
    expect(container.querySelector("canvas")).toBe(canvas);
    // Nothing was drawn to the canvas itself.
    expect(h.draws.every((d) => d.target)).toBe(true);
  });

  it("does not draw the names", async () => {
    const { picture, view } = setUp();
    render(view());
    await act(async () => {});
    const before = h.labelRenders;
    await take(picture);
    expect(h.labelRenders).toBe(before);
  });

  it("draws from the view the map opens on", async () => {
    const queued: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      queued.push(cb);
      return queued.length;
    });
    const { picture, view } = setUp();
    render(view());
    await act(async () => {});
    act(() => {
      for (let i = 0; i < 10 && queued.length > 0; i++) queued.shift()?.();
    });
    const live = h.draws[0];
    expect(live.target).toBeNull();
    await take(picture);
    const shot = h.draws.find((d) => d.target);
    expect(shot?.at.x).toBeCloseTo(live.at.x);
    expect(shot?.at.y).toBeCloseTo(live.at.y);
    expect(shot?.at.z).toBeCloseTo(live.at.z);
  });

  it("waits for the shaders to compile", async () => {
    let release = () => {};
    h.compiling = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { picture, view } = setUp();
    render(view());
    let taken: Blob | undefined;
    const asked = picture.current?.capture(640, 360).then((b) => {
      taken = b;
    });
    await act(async () => {});
    expect(h.draws).toHaveLength(0);
    expect(taken).toBeUndefined();
    await act(async () => {
      release();
      await asked;
    });
    expect(h.draws).toHaveLength(1);
    expect(taken).toBeDefined();
  });

  it("paints the ground itself when no frame will", async () => {
    let tiles = 0;
    const prepare = vi.fn(() => ++tiles < 4);
    h.terrainBuilds.mockReturnValue({
      prepare,
      bake: { progress: () => ({ done: tiles, total: 4 }) },
    });
    const picture = createRef<GalaxyCapture>();
    render(
      <GalaxyView
        galaxy={bare}
        captureRef={picture}
        playerFactionId="a"
        owners={{}}
        terrainPixels={terrainPixels}
        display={{ reduceMotion: true, effects: false }}
      />,
    );
    await take(picture);
    // Every frame the view asks for is dropped, as in a hidden window.
    expect(prepare).toHaveBeenCalledTimes(4);
    expect(h.draws).toHaveLength(1);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("draws a selected location with nothing selected, then selects it again", async () => {
    const { picture, view } = setUp({ selectedId: "n1" });
    render(view());
    await take(picture);
    expect(h.draws[0].selected).toBeNull();
    expect(h.selectedRef?.current).toBe("n1");
  });

  it("draws with a win burst hidden, then lets it play on", async () => {
    const queued: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      queued.push(cb);
      return queued.length;
    });
    // The burst's flare and ring are the additive sprites drawn last.
    const bursting = (scene: unknown) =>
      (scene as Scene).children.filter(
        (it): it is Sprite =>
          it instanceof Sprite &&
          it.renderOrder === 6 &&
          it.material.blending === AdditiveBlending &&
          it.visible,
      ).length;
    const seen: { target: boolean; bursts: number }[] = [];
    h.onRender = (target, scene) =>
      seen.push({ target: target !== null, bursts: bursting(scene) });
    const { picture, view } = setUp({
      burstNodeId: "n1",
      display: { reduceMotion: false, effects: false },
    });
    render(view());
    await act(async () => {});
    act(() => {
      for (let i = 0; i < 10 && queued.length > 0; i++) queued.shift()?.();
    });
    const playing = seen.findLast((it) => !it.target)?.bursts ?? 0;
    expect(playing).toBeGreaterThanOrEqual(2);

    seen.length = 0;
    await take(picture);
    expect(seen).toEqual([{ target: true, bursts: playing - 2 }]);

    // The next frame draws it again, as it was.
    act(() => {
      for (let i = 0; i < 10 && queued.length > 0; i++) queued.shift()?.();
    });
    expect(seen.findLast((it) => !it.target)?.bursts).toBe(playing);
  });

  it("refuses a picture that is one colour, and can take another", async () => {
    const { picture, view } = setUp();
    render(view());
    h.fill = (rgba) => rgba.fill(0);
    await act(async () => {
      await expect(picture.current?.capture(64, 64)).rejects.toThrow(
        /single colour/,
      );
    });
    expect(encodePicture).not.toHaveBeenCalled();
    h.fill = undefined;
    expect(await take(picture)).toBeDefined();
  });

  it("answers from the scene that replaces the one it waited on", async () => {
    let release = () => {};
    h.compiling = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { picture, view } = setUp();
    const { rerender } = render(view());
    const asked = picture.current?.capture(640, 360);
    await act(async () => {
      rerender(view({ galaxy: { ...bare, title: "Elsewhere" } }));
    });
    await act(async () => {
      release();
      await asked;
    });
    expect(h.terrainBuilds).toHaveBeenCalledTimes(2);
    expect(h.draws).toHaveLength(1);
  });

  it("rejects a picture still waiting when the view goes", async () => {
    h.compiling = new Promise<void>(() => {});
    const { picture, view } = setUp();
    const { unmount } = render(view());
    const asked = picture.current?.capture(640, 360);
    const outcome = expect(asked).rejects.toThrow(/closed/);
    unmount();
    await outcome;
  });
});
