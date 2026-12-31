// @vitest-environment happy-dom
/**
 * The map tools' Water and Wireframe panel and height note are for someone
 * building a map. The replay's 3D mode asks for them off (issue #5739), and
 * every other user of the preview keeps them.
 *
 * The real preview is rendered, with the canvas hook swapped for one that runs
 * the scene build against a stand-in renderer, since there is no WebGL here.
 */

import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useLayoutEffect, useRef } from "react";
import {
  type InstancedMesh,
  type Mesh,
  type MeshStandardMaterial,
  Raycaster,
  ShaderLib,
  Texture,
  TextureLoader,
  Vector3,
  WebGLCoordinateSystem,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import { setViewsHeld } from "@/lib/viewHold";
import type { MapAppearance } from "../../bindings";
import type { Painted } from "../../groundPaint";
import { createLiveHeights } from "../../liveHeights";
import type { ShownMaterials } from "../../materialLayers";
import { WATER_NAME } from "../../minimapRender";
import { heightsOf } from "../../playability";
import { MapPreview3D } from "./MapPreview3D";

const gl = vi.hoisted(() => ({ filtersFloats: false, copy: vi.fn() }));
vi.mock("../../imageCache", () => ({
  getImageInfo: async () => {
    throw new Error("broken");
  },
}));
vi.mock("@/lib/useCanvas3D", () => ({
  useCanvas3D: (
    hostRef: { current: HTMLElement | null },
    build: (canvas: unknown) => { dispose(): void } | undefined,
  ) => {
    const built = useRef(false);
    useLayoutEffect(() => {
      const host = hostRef.current;
      if (built.current || !host) return;
      built.current = true;
      const domElement = document.createElement("canvas");
      host.appendChild(domElement);
      const renderer = new Proxy(
        {
          domElement,
          coordinateSystem: WebGLCoordinateSystem,
          extensions: { has: () => gl.filtersFloats },
          capabilities: { maxTextureSize: 4096, getMaxAnisotropy: () => 16 },
          copyTextureToTexture: gl.copy,
        } as Record<string | symbol, unknown>,
        {
          get: (target, key) => (key in target ? target[key] : () => {}),
          set: () => true,
        },
      );
      build({ renderer, host, render: () => {}, resize: () => {} });
    });
  },
}));

const HEIGHTS = {
  words: new Uint16Array(16).fill(1000),
  width: 4,
  height: 4,
};

function preview(mapTools?: boolean, onScene?: (h: MapScene3D | null) => void) {
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MapPreview3D
        heightWords={HEIGHTS}
        minHeight={-20}
        maxHeight={300}
        worldWidth={512}
        worldHeight={512}
        showSky={false}
        showClouds={false}
        stillWater
        mapTools={mapTools}
        onScene={onScene}
      />
    </PersistentStoreProvider>,
  );
}

afterEach(cleanup);

it("ends full screen with Escape, unless it is told to keep it", () => {
  const view = (keepExpanded: boolean) => (
    <PersistentStoreProvider storage={memoryStorage()}>
      <MapPreview3D
        heightWords={HEIGHTS}
        minHeight={-20}
        maxHeight={300}
        worldWidth={512}
        worldHeight={512}
        showSky={false}
        showClouds={false}
        stillWater
        keepExpanded={keepExpanded}
      />
    </PersistentStoreProvider>
  );
  const { rerender } = render(view(true));
  fireEvent.click(screen.getByRole("button", { name: "Fullscreen preview" }));
  const isFull = () =>
    screen.queryByRole("button", { name: "Fullscreen preview" }) === null;
  expect(isFull()).toBe(true);
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(isFull()).toBe(true);
  rerender(view(false));
  // The rest of the press that left the tool.
  fireEvent.keyDown(document.body, { key: "Escape", repeat: true });
  expect(isFull()).toBe(true);
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(isFull()).toBe(false);
});

it("has its clouds over a view of a larger map, and lowers them again", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  let scene: MapScene3D | null = null;
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MapPreview3D
        heightWords={HEIGHTS}
        minHeight={-20}
        maxHeight={300}
        worldWidth={512}
        worldHeight={512}
        showSky={false}
        stillWater
        appearance={{ cloudColor: [1, 1, 1] } as never}
        onScene={(h) => {
          scene = h;
        }}
      />
    </PersistentStoreProvider>,
  );
  await waitFor(() => expect(scene).not.toBeNull());
  const { scene: all, cover } = scene as unknown as MapScene3D;
  const top = () => Math.max(...all.children.map(({ position }) => position.y));
  const own = top();
  cover?.({ x: 100, z: 0, width: 300, depth: 100 });
  expect(top()).toBeCloseTo(own + 700);
  cover?.(null);
  expect(top()).toBeCloseTo(own);
  vi.restoreAllMocks();
});

it("does not go on loading a texture that failed before the heights came", async () => {
  const view = (heights?: typeof HEIGHTS) => (
    <PersistentStoreProvider storage={memoryStorage()}>
      <MapPreview3D
        heightWords={heights}
        texturePath="/m/texture.png"
        minHeight={0}
        maxHeight={100}
        worldWidth={0}
        worldHeight={0}
      />
    </PersistentStoreProvider>
  );
  const { rerender } = render(view());
  expect(await screen.findByText("3D preview unavailable.")).toBeTruthy();
  rerender(view(HEIGHTS));
  await act(async () => {});
  expect(screen.queryByText("Loading map preview…")).toBeNull();
  expect(screen.getByText("3D preview unavailable.")).toBeTruthy();
});

describe("the map tools' controls on the 3D preview", () => {
  it("are gone in the replay's 3D mode, which turns them off", async () => {
    preview(false);
    // The fullscreen button shows the stage is up, so the rest has had its
    // chance to render.
    await screen.findByRole("button", { name: "Fullscreen preview" });
    expect(screen.queryByText("Water")).toBeNull();
    expect(screen.queryByText("Wireframe")).toBeNull();
    expect(screen.queryByText(/height -20/)).toBeNull();
  });

  it("stay for every other user of the preview, such as the map detail page", async () => {
    preview();
    await screen.findByRole("button", { name: "Fullscreen preview" });
    expect(screen.getByText("Water")).toBeTruthy();
    expect(screen.getByText("Wireframe")).toBeTruthy();
    expect(await screen.findByText(/height -20 → 300/)).toBeTruthy();
  });

  it("reads out the ground under the pointer, and the range once it leaves", async () => {
    let scene: MapScene3D | null = null;
    preview(true, (h) => {
      scene = h;
    });
    await waitFor(() => expect(scene).not.toBeNull());
    // Nothing renders here, which is what would bring the camera up to date.
    (scene as unknown as MapScene3D).camera.updateMatrixWorld();
    await screen.findByText(/height -20 → 300/);
    const canvas = document.querySelector("canvas") as HTMLCanvasElement;
    // The canvas has no size here, so the pointer reads as the middle of it,
    // which is where the camera looks.
    fireEvent.pointerMove(canvas, { clientX: 0, clientY: 0 });
    expect(
      await screen.findByText(/x \d+ · z \d+ · height -15 · slope 0°/),
    ).toBeTruthy();
    fireEvent.pointerLeave(canvas);
    expect(await screen.findByText(/height -20 → 300/)).toBeTruthy();
  });
});

it("follows the heights of a drag, which the page does not pass on", async () => {
  const live = createLiveHeights();
  let scene: MapScene3D | null = null;
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MapPreview3D
        heightWords={HEIGHTS}
        liveHeights={live}
        minHeight={-20}
        maxHeight={300}
        worldWidth={512}
        worldHeight={512}
        showSky={false}
        stillWater
        onScene={(h) => {
          scene = h;
        }}
      />
    </PersistentStoreProvider>,
  );
  await screen.findByText(/height -20 → 300/);
  const built = scene;
  const words = new Uint16Array(16).fill(65535);
  act(() => live.set(heightsOf({ words, width: 4, height: 4 }, -40, 500)));
  expect(screen.getByText(/height -40 → 500/)).toBeTruthy();
  const { ground } = scene as unknown as MapScene3D;
  expect(ground).toMatchObject({ minHeight: -40, maxHeight: 500 });
  expect([...(ground?.field.samples ?? [])]).toEqual(
    Array(16).fill(65535 / 65536),
  );
  act(() => live.set(null));
  expect(screen.getByText(/height -20 → 300/)).toBeTruthy();
  // The scene was not built again for it.
  expect(scene).toBe(built);
});

describe("the camera over a height range made shorter", () => {
  it("looks at the target from the orbit distance it had before", async () => {
    let scene: MapScene3D | null = null;
    const view = (maxHeight: number) => (
      <PersistentStoreProvider storage={memoryStorage()}>
        <MapPreview3D
          heightWords={HEIGHTS}
          minHeight={0}
          maxHeight={maxHeight}
          worldWidth={512}
          worldHeight={512}
          showSky={false}
          showClouds={false}
          stillWater
          onScene={(h) => {
            scene = h;
          }}
        />
      </PersistentStoreProvider>
    );
    const { rerender } = render(view(150));
    await waitFor(() => expect(scene).not.toBeNull());
    const { camera, controls } = scene as unknown as MapScene3D;
    const before = camera.position.clone();
    const facing = () =>
      camera
        .getWorldDirection(new Vector3())
        .dot(controls.target.clone().sub(camera.position).normalize());

    rerender(view(900));
    await waitFor(() => expect(camera.position.y).toBeGreaterThan(before.y));
    expect(facing()).toBeCloseTo(1);

    rerender(view(150));
    await waitFor(() => expect(camera.position.y).toBeCloseTo(before.y));
    expect(camera.position.distanceTo(before)).toBeCloseTo(0);
    expect(facing()).toBeCloseTo(1);
  });
});

/**
 * Draws a material as `getProgram` in three's WebGLRenderer does, and answers
 * which uniforms its program reads and was not given. A program is compiled
 * once and kept, but the uniforms are those of the last compile.
 */
function missingUniforms() {
  const programs = new Map<string, string>();
  let uniforms: object = {};
  return (material: MeshStandardMaterial) => {
    const key = `${material.customProgramCacheKey()}${!!material.map}`;
    if (!programs.has(key)) {
      const shader = {
        map: !!material.map,
        uniforms: { ...ShaderLib.standard.uniforms },
        vertexShader: ShaderLib.standard.vertexShader,
        fragmentShader: ShaderLib.standard.fragmentShader,
      } as unknown as WebGLProgramParametersWithUniforms;
      material.onBeforeCompile(shader, {} as WebGLRenderer);
      programs.set(key, `${shader.vertexShader}\n${shader.fragmentShader}`);
      uniforms = shader.uniforms;
    }
    const read = [
      ...(programs.get(key) ?? "").matchAll(/^uniform \w+ (\w+);/gm),
    ].map((m) => m[1]);
    return read.filter((name) => !(name in uniforms));
  };
}

describe("the ground when its picture is replaced", () => {
  afterEach(() => vi.restoreAllMocks());

  it("still has what draws the picture (issue #6636)", async () => {
    vi.spyOn(TextureLoader.prototype, "loadAsync").mockImplementation(
      async () => new Texture(),
    );
    let scene: MapScene3D | null = null;
    const view = (textureSrc?: string) => (
      <PersistentStoreProvider storage={memoryStorage()}>
        <MapPreview3D
          heightWords={HEIGHTS}
          textureSrc={textureSrc}
          minHeight={-20}
          maxHeight={300}
          worldWidth={512}
          worldHeight={512}
          showSky={false}
          showClouds={false}
          stillWater
          onScene={(h) => {
            scene = h;
          }}
        />
      </PersistentStoreProvider>
    );
    const { rerender } = render(view("data:first"));
    await waitFor(() => expect(scene).not.toBeNull());
    const ground = (scene as unknown as MapScene3D).scene.children.find(
      (o) => ((o as Mesh).material as MeshStandardMaterial)?.displacementMap,
    ) as Mesh;
    const material = ground.material as MeshStandardMaterial;
    const missing = missingUniforms();

    await waitFor(() => expect(material.map).not.toBeNull());
    expect(missing(material)).toEqual([]);
    rerender(view());
    await waitFor(() => expect(material.map).toBeNull());
    expect(missing(material)).toEqual([]);
    rerender(view("data:second"));
    await waitFor(() => expect(material.map).not.toBeNull());
    expect(missing(material)).toEqual([]);
  });
});

describe("what stands on the points", () => {
  // Types the game does not know, drawn as posts, so no model has to be read.
  const set = (count: number) => ({
    placed: Array.from({ length: count }, (_, i) => ({
      type: "unknown",
      x: 100 + i,
      z: 100,
      rotation: 0,
    })),
    types: new Map(),
    models: new Map(),
  });
  const trees = set(2);

  function view() {
    let scene: MapScene3D | null = null;
    const element = (
      points: ReturnType<typeof set> | null,
      features = true,
    ) => (
      <PersistentStoreProvider storage={memoryStorage()}>
        <MapPreview3D
          heightWords={HEIGHTS}
          minHeight={-20}
          maxHeight={300}
          worldWidth={512}
          worldHeight={512}
          showSky={false}
          showClouds={false}
          stillWater
          features={features ? trees : null}
          pointFeatures={points}
          featurePosts
          onScene={(h) => {
            scene = h;
          }}
        />
      </PersistentStoreProvider>
    );
    const layers = () =>
      (scene as MapScene3D | null)?.scene.children.filter(
        (o) => o.name === "map-features",
      ) ?? [];
    const counts = () =>
      layers().map((l) => (l.children[0] as InstancedMesh | undefined)?.count);
    return { element, layers, counts };
  }

  it("is a layer of its own, so a change to it leaves the map's trees", async () => {
    const { element, layers, counts } = view();
    const { rerender } = render(element(set(1)));
    await waitFor(() => expect(counts()).toEqual([2, 1]));
    const [placed] = layers();
    const tree = placed.children[0];

    rerender(element(set(3)));
    await waitFor(() => expect(counts()).toEqual([2, 3]));
    expect(layers()[0]).toBe(placed);
    expect(placed.children[0]).toBe(tree);

    rerender(element(null));
    expect(layers()).toEqual([placed]);
  });

  it("stays when the view's Features switch hides the map's features", async () => {
    const { element, layers, counts } = view();
    render(element(set(1)));
    await waitFor(() => expect(counts()).toEqual([2, 1]));
    fireEvent.click(screen.getByRole("checkbox", { name: "Features" }));
    expect(layers().map((l) => l.visible)).toEqual([false, true]);
  });

  it("is drawn with no features of the map's own", async () => {
    const { element, counts } = view();
    render(element(set(1), false));
    await waitFor(() => expect(counts()).toEqual([1]));
    expect(screen.queryByRole("checkbox", { name: "Features" })).toBeNull();
  });
});

describe("the water of a map with no ground under the sea", () => {
  it.each([
    [-20, true],
    [0, false],
  ])("does not lie on ground that starts at %d", async (minHeight, level) => {
    let scene: MapScene3D | null = null;
    render(
      <PersistentStoreProvider storage={memoryStorage()}>
        <MapPreview3D
          heightWords={HEIGHTS}
          minHeight={minHeight}
          maxHeight={300}
          worldWidth={512}
          worldHeight={512}
          showSky={false}
          showClouds={false}
          onScene={(h) => {
            scene = h;
          }}
        />
      </PersistentStoreProvider>,
    );
    await waitFor(() => expect(scene).not.toBeNull());
    const water = (scene as unknown as MapScene3D).scene.getObjectByName(
      WATER_NAME,
    ) as Mesh;
    if (level) expect(water.position.y).toBe(0);
    else expect(water.position.y).toBeLessThan(0);
  });
});

describe("whether a map starts with water", () => {
  const optional = { forceRendering: false } as MapAppearance;
  const none = { voidWater: true } as MapAppearance;
  // Whether the view starts with it, and whether the minimap gets it.
  it.each([
    ["ground under the sea", { appearance: optional }, true, true],
    ["dry ground", { appearance: optional, minHeight: 0 }, false, false],
    ["voidWater", { appearance: none }, false, false],
    [
      "a wireframe",
      { appearance: optional, forceWireframe: true },
      false,
      true,
    ],
    [
      "water that is off",
      { appearance: optional, initialWater: false },
      false,
      true,
    ],
    ["water that is on", { appearance: none, initialWater: true }, true, false],
  ])("%s", async (_, props, inView, inMinimap) => {
    let scene: MapScene3D | null = null;
    render(
      <PersistentStoreProvider storage={memoryStorage()}>
        <MapPreview3D
          heightWords={HEIGHTS}
          minHeight={-20}
          maxHeight={300}
          worldWidth={512}
          worldHeight={512}
          showSky={false}
          showClouds={false}
          onScene={(h) => {
            scene = h;
          }}
          {...props}
        />
      </PersistentStoreProvider>,
    );
    await waitFor(() => expect(scene).not.toBeNull());
    const water = (scene as unknown as MapScene3D).scene.getObjectByName(
      WATER_NAME,
    ) as Mesh;
    await waitFor(() => expect(water.visible).toBe(inView));
    expect(water.userData.onMap).toBe(inMinimap);
  });
});

describe("the water while a game holds 3D views", () => {
  afterEach(() => {
    setViewsHeld(false);
    vi.unstubAllGlobals();
  });

  it("is not worked out again until the hold ends", async () => {
    let queued = new Map<number, FrameRequestCallback>();
    let ids = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      queued.set(++ids, cb);
      return ids;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => queued.delete(id));
    const frames = (count: number) => {
      for (let i = 0; i < count; i++) {
        const due = queued;
        queued = new Map();
        for (const cb of due.values()) cb(performance.now());
      }
    };
    let scene: MapScene3D | null = null;
    render(
      <PersistentStoreProvider storage={memoryStorage()}>
        <MapPreview3D
          heightWords={HEIGHTS}
          minHeight={-20}
          maxHeight={300}
          worldWidth={512}
          worldHeight={512}
          showSky={false}
          showClouds={false}
          onScene={(h) => {
            scene = h;
          }}
        />
      </PersistentStoreProvider>,
    );
    await waitFor(() => expect(scene).not.toBeNull());
    const water = (scene as unknown as MapScene3D).scene.getObjectByName(
      WATER_NAME,
    ) as Mesh;
    const version = () =>
      (water.geometry.attributes.normal as { version: number }).version;

    const start = version();
    frames(3);
    expect(version()).toBe(start + 3);
    setViewsHeld(true);
    frames(3);
    expect(version()).toBe(start + 3);
    setViewsHeld(false);
    frames(3);
    expect(version()).toBe(start + 6);
  });
});

describe("the textures the ground's shader reads", () => {
  afterEach(() => vi.restoreAllMocks());

  const channels = (src: string) => ({
    src,
    texScales: [1, 1, 1, 1],
    texMults: [1, 1, 1, 1],
  });
  const colour = {
    detailSrc: "patterns",
    distribution: channels("colour weights"),
  };
  const normals = {
    normalSrcs: ["bumps", null, null, null],
    alpha: false,
    distribution: channels("normal weights"),
  };

  it("are the ones of the detail that is drawn, and leave room for paint", async () => {
    vi.spyOn(TextureLoader.prototype, "loadAsync").mockImplementation(
      async (src) => {
        const tex = new Texture<HTMLImageElement>();
        tex.name = src;
        return tex;
      },
    );
    let scene: MapScene3D | null = null;
    const view = (splats: object | null) => (
      <PersistentStoreProvider storage={memoryStorage()}>
        <MapPreview3D
          heightWords={HEIGHTS}
          textureSrc="ground"
          detailSrc="grain"
          splats={splats as never}
          minHeight={-20}
          maxHeight={300}
          worldWidth={512}
          worldHeight={512}
          showSky={false}
          showClouds={false}
          stillWater
          onScene={(h) => {
            scene = h;
          }}
        />
      </PersistentStoreProvider>
    );
    const { rerender } = render(view(null));
    const ground = () =>
      (scene as MapScene3D | null)?.terrain?.material as
        | MeshStandardMaterial
        | undefined;
    await waitFor(() => expect(ground()?.map).toBeTruthy());
    const shader = {
      map: true,
      uniforms: { ...ShaderLib.standard.uniforms },
      vertexShader: ShaderLib.standard.vertexShader,
      fragmentShader: ShaderLib.standard.fragmentShader,
    } as unknown as WebGLProgramParametersWithUniforms;
    ground()?.onBeforeCompile(shader, {} as WebGLRenderer);
    // three adds the ground's picture and its light table. The rooms take the last of the
    // 16, because the heights that lift the ground are those of its relief.
    const own = (text: string) => text.match(/^uniform sampler.*$/gm) ?? [];
    expect(own(shader.fragmentShader)).toHaveLength(16 - 2);
    const [, body] = shader.vertexShader.split("void main() {");
    expect(body).not.toContain("displacementMap,");
    expect(body).not.toContain("#include <displacementmap_vertex>");
    expect(own(shader.fragmentShader)).toEqual(
      expect.arrayContaining(own(shader.vertexShader)),
    );

    const drawn = () => {
      const { dntsOn, splatOn, detailOn, detailMap, splatDistr } =
        shader.uniforms;
      const weights = splatDistr.value?.name;
      if (!detailOn.value) return [];
      if (dntsOn.value) return ["normals", weights];
      if (splatOn.value) return ["colour", detailMap.value.name, weights];
      return ["plain", detailMap.value.name];
    };
    const PLAIN = ["plain", "grain"];
    const COLOUR = ["colour", "patterns", "colour weights"];
    const NORMALS = ["normals", "normal weights"];
    const steps: [object | null, string[]][] = [
      [null, PLAIN],
      [{ colour, normals: null }, COLOUR],
      [{ colour, normals }, NORMALS],
      [{ colour: null, normals }, NORMALS],
      [{ colour, normals }, NORMALS],
      [{ colour, normals: null }, COLOUR],
      [null, PLAIN],
    ];
    for (const [splats, expected] of steps) {
      rerender(view(splats));
      await act(async () => {});
      await waitFor(() => expect(drawn()).toEqual(expected));
    }
  });
});

describe("the ground with every height", () => {
  afterEach(() => {
    gl.filtersFloats = false;
    gl.copy.mockClear();
    vi.restoreAllMocks();
  });

  const SIDE = 1025;
  const WORLD = (SIDE - 1) * 8;
  const wordsOf = (change: [number, number][] = []) => {
    const words = Uint16Array.from(
      { length: SIDE * SIDE },
      (_, n) => n % 60000,
    );
    for (const [at, word] of change) words[at] = word;
    return heightsOf({ words, width: SIDE, height: SIDE }, 0, 100);
  };
  const OWN = wordsOf();
  type Ground = NonNullable<MapScene3D["terrain"]>;

  async function shown(props: Partial<Parameters<typeof MapPreview3D>[0]>) {
    let scene: MapScene3D | null = null;
    const view = (more: typeof props = {}) => (
      <PersistentStoreProvider storage={memoryStorage()}>
        <MapPreview3D
          everyHeight
          heightWords={OWN}
          minHeight={0}
          maxHeight={100}
          worldWidth={WORLD}
          worldHeight={WORLD}
          showSky={false}
          showClouds={false}
          stillWater
          onScene={(h) => {
            scene = h;
          }}
          {...props}
          {...more}
        />
      </PersistentStoreProvider>
    );
    const { rerender } = render(view());
    await waitFor(() => expect(scene).not.toBeNull());
    const handle = scene as unknown as MapScene3D;
    const image = () =>
      (handle.terrain as Ground).material.displacementMap?.image as {
        data: Float32Array;
        width: number;
        height: number;
      };
    return {
      handle,
      image,
      rerender: (more: typeof props) => rerender(view(more)),
    };
  }
  /** Where the texture has a sample of the words, which start at the north. */
  const turned = (at: number) =>
    (SIDE - 1 - Math.floor(at / SIDE)) * SIDE + (at % SIDE);
  const sameAs = (data: Float32Array, { words }: { words: Uint16Array }) =>
    words.every((word, at) => data[turned(at)] === word / 65536);

  it("has all of them in its texture, with a fine grid on the coarse one", async () => {
    gl.filtersFloats = true;
    const { handle, image } = await shown({});
    expect(image()).toMatchObject({ width: SIDE, height: SIDE });
    expect(sameAs(image().data, OWN)).toBe(true);
    expect(handle.heights).toMatchObject({ width: SIDE, height: SIDE });
    expect(handle.ground?.field.samples[SIDE + 3]).toBe((SIDE + 3) / 65536);
    const mesh = handle.fineGrid?.mesh;
    expect(mesh?.parent).toBe(handle.terrain);
    expect(mesh?.material).toBe(handle.terrain?.material);
    handle.render();
    const rect = () => handle.fineGrid?.uniforms.fineRect.value.toArray();
    expect([mesh?.visible, rect()]).toEqual([true, [0.25, 0.25, 0.75, 0.75]]);
    handle.heights?.near({ x: 0, z: 0 });
    handle.render();
    expect(rect()).toEqual([0, 0.5, 0.5, 1]);
    handle.heights?.near(null);
    handle.controls.target.set(50, 0, 50);
    handle.render();
    expect(rect()).toEqual([0.5, 0, 1, 0.5]);
  });

  it("has no fine grid and no hole for it in the wireframe", async () => {
    gl.filtersFloats = true;
    const { handle } = await shown({});
    handle.render();
    fireEvent.click(screen.getByRole("checkbox", { name: "Wireframe" }));
    const { mesh, uniforms } = handle.fineGrid ?? {};
    expect(mesh?.visible).toBe(false);
    expect(uniforms?.fineRect.value.toArray()).toEqual([0, 0, 0, 0]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Wireframe" }));
    expect(mesh?.visible).toBe(true);
  });

  it("uploads what a drag changes, and brings the old heights back after it", async () => {
    gl.filtersFloats = true;
    const live = createLiveHeights();
    const { image } = await shown({ liveHeights: live });
    const [a, b] = [5 * SIDE + 7, 9 * SIDE + 4];
    const dragged = wordsOf([
      [a, 1],
      [b, 2],
    ]);
    act(() => live.set(dragged));
    expect(sameAs(image().data, dragged)).toBe(true);
    const [, , rect] = gl.copy.mock.calls[0];
    expect([rect.min.toArray(), rect.max.toArray()]).toEqual([
      [4, SIDE - 10],
      [8, SIDE - 5],
    ]);
    act(() => live.set(null));
    expect(sameAs(image().data, OWN)).toBe(true);
    expect(gl.copy).toHaveBeenCalledTimes(2);
  });

  it("shows a stroke until new heights come, whichever they are", async () => {
    gl.filtersFloats = true;
    const { handle, image, rerender } = await shown({});
    const stroke = wordsOf([[3, 9]]);
    handle.heights?.show(stroke.words, { x0: 0, z0: 0, x1: 8, z1: 8 });
    expect(sameAs(image().data, stroke)).toBe(true);
    // The words of before, as after an undo.
    const undone = wordsOf();
    rerender({ heightWords: undone });
    expect(sameAs(image().data, undone)).toBe(true);
  });

  describe("the height under a pointer that is still (issue #7416)", () => {
    const ALL = { x0: 0, z0: 0, x1: SIDE, z1: SIDE };
    const level = (word: number) =>
      heightsOf(
        {
          words: new Uint16Array(SIDE * SIDE).fill(word),
          width: SIDE,
          height: SIDE,
        },
        0,
        100,
      );
    const LOW = level(16384);
    const HIGH = level(32768);
    async function pointed(props: Parameters<typeof shown>[0] = {}) {
      gl.filtersFloats = true;
      const view = await shown({ heightWords: LOW, ...props });
      view.handle.camera.updateMatrixWorld();
      const canvas = document.querySelector("canvas") as HTMLCanvasElement;
      fireEvent.pointerMove(canvas, { clientX: 0, clientY: 0 });
      await screen.findByText(/· height 25 ·/);
      return { ...view, canvas };
    }

    it("follows a stroke, and new heights and a new range after it", async () => {
      const { handle, rerender } = await pointed();
      act(() => handle.heights?.show(HIGH.words, ALL));
      await screen.findByText(/· height 50 ·/);
      // The stroke reaches the page, and is then undone.
      rerender({ heightWords: HIGH });
      await act(() => new Promise((done) => setTimeout(done, 400)));
      screen.getByText(/· height 50 ·/);
      rerender({ heightWords: LOW });
      await screen.findByText(/· height 25 ·/);
      rerender({ heightWords: LOW, maxHeight: 200 });
      await screen.findByText(/· height 50 ·/);
    });

    it("is the floor of a room where one hides the land", async () => {
      await pointed();
      cleanup();
      const view = await shown({
        heightWords: LOW,
        featuresStandOn: () => 80,
      });
      view.handle.camera.updateMatrixWorld();
      const canvas = document.querySelector("canvas") as HTMLCanvasElement;
      fireEvent.pointerMove(canvas, { clientX: 0, clientY: 0 });
      await screen.findByText(/· height 80 ·/);
    });

    it("follows a drag, and goes back with it", async () => {
      const live = createLiveHeights();
      await pointed({ liveHeights: live });
      act(() => live.set(HIGH));
      await screen.findByText(/· height 50 ·/);
      act(() => live.set(null));
      await screen.findByText(/· height 25 ·/);
    });

    it("is read once a frame, and not with the pointer off the ground", async () => {
      const { handle, canvas } = await pointed();
      const frames: FrameRequestCallback[] = [];
      vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) =>
        frames.push(f),
      );
      const cast = vi.spyOn(Raycaster.prototype, "setFromCamera");
      for (let n = 0; n < 3; n++) handle.heights?.show(HIGH.words, ALL);
      expect([frames.length, cast.mock.calls.length]).toEqual([1, 0]);
      act(() => frames[0](0));
      expect(cast).toHaveBeenCalledTimes(1);
      screen.getByText(/· height 50 ·/);
      fireEvent.pointerLeave(canvas);
      screen.getByText(/height 0 → 100/);
      handle.heights?.show(LOW.words, ALL);
      expect(frames).toHaveLength(1);
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });
  });

  it("gives its shader each uniform that it reads", async () => {
    gl.filtersFloats = true;
    vi.spyOn(TextureLoader.prototype, "loadAsync").mockImplementation(
      async () => new Texture(),
    );
    const { handle } = await shown({ textureSrc: "data:ground" });
    const material = handle.terrain?.material as MeshStandardMaterial;
    const missing = missingUniforms();
    await waitFor(() => expect(material.map).not.toBeNull());
    expect(missing(material)).toEqual([]);
  });

  it.each([
    ["the page does not ask", { everyHeight: false }, true],
    ["the graphics card reads no place between two heights", {}, false],
    ["it is a wireframe", { forceWireframe: true }, true],
    ["the heights are not one for each 8 elmos", { worldWidth: 4096 }, true],
  ])("is drawn as before where %s", async (_, props, filters) => {
    gl.filtersFloats = filters;
    const { handle, image } = await shown(props);
    expect(image()).toMatchObject({ width: 513, height: 513 });
    expect(handle.heights).toBeUndefined();
    handle.render();
    expect(handle.fineGrid?.mesh?.visible ?? false).toBe(false);
  });
});

it("covers the ground with a material, and turns it without a new texture", async () => {
  vi.spyOn(TextureLoader.prototype, "loadAsync").mockImplementation(
    async () => new Texture<HTMLImageElement>(),
  );
  const image = { width: 512, height: 512 } as HTMLImageElement;
  const pictures = [{ image, width: 512, height: 512 }];
  let scene: MapScene3D | null = null;
  const view = (angle: number | null, cells?: number, turns?: true) => (
    <PersistentStoreProvider storage={memoryStorage()}>
      <MapPreview3D
        heightWords={HEIGHTS}
        textureSrc="ground"
        materials={
          angle === null
            ? null
            : {
                pictures,
                list: [
                  {
                    ...{ tileSize: 256, angle },
                    ...(cells && { cells }),
                    ...(turns && { turns }),
                  },
                ],
                cover: 0,
                planes: [],
                names: [],
              }
        }
        minHeight={-20}
        maxHeight={300}
        worldWidth={512}
        worldHeight={512}
        showSky={false}
        showClouds={false}
        stillWater
        onScene={(h) => {
          scene = h;
        }}
      />
    </PersistentStoreProvider>
  );
  const ground = () =>
    (scene as MapScene3D | null)?.terrain?.material as MeshStandardMaterial;
  const { rerender } = render(view(0));
  await waitFor(() => expect(ground()?.defines).toHaveProperty("GROUND_COVER"));
  const shader = {
    map: true,
    uniforms: {},
    vertexShader: "",
    fragmentShader: "",
  } as unknown as WebGLProgramParametersWithUniforms;
  ground().onBeforeCompile(shader, {} as WebGLRenderer);
  const { coverLie, materialMap } = shader.uniforms;
  const { value: map } = materialMap;
  expect(coverLie.value.elements).toEqual([1 / 256, -0, 0, 1 / 256]);
  rerender(view(90));
  await waitFor(() => expect(coverLie.value.elements[0]).toBe(0));
  expect(materialMap.value).toBe(map);
  expect(ground().defines).not.toHaveProperty("GROUND_CELLS");
  rerender(view(90, 16));
  await waitFor(() => expect(ground().defines).toHaveProperty("GROUND_CELLS"));
  expect(materialMap.value.image.depth).toBe(16);
  rerender(view(90));
  await waitFor(() =>
    expect(ground().defines).not.toHaveProperty("GROUND_CELLS"),
  );
  expect(ground().defines).not.toHaveProperty("GROUND_WALLS");
  rerender(view(90, undefined, true));
  await waitFor(() => expect(ground().defines).toHaveProperty("GROUND_WALLS"));
  rerender(view(null));
  await waitFor(() =>
    expect(ground().defines).not.toHaveProperty("GROUND_COVER"),
  );
  expect(ground().defines).not.toHaveProperty("GROUND_WALLS");
  vi.restoreAllMocks();
});

it("lays the rules, with where they are kept off and the shore in one layer after the paint", async () => {
  vi.spyOn(TextureLoader.prototype, "loadAsync").mockImplementation(
    async () => new Texture<HTMLImageElement>(),
  );
  gl.copy.mockClear();
  const image = { width: 512, height: 512 } as HTMLImageElement;
  const pictures = [{ image, width: 512, height: 512 }];
  const list = [{ tileSize: 256, angle: 0 }];
  const rules: ShownMaterials["rules"] = {
    ...{ materials: [0, -1, 0], slopes: [35, 45], shore: [12, 20] },
  };
  let scene: MapScene3D | null = null;
  const view = (
    more: Partial<Parameters<typeof MapPreview3D>[0]>,
    planes: number[] = [],
    own: ShownMaterials["rules"] | null = rules,
  ) => (
    <PersistentStoreProvider storage={memoryStorage()}>
      <MapPreview3D
        heightWords={HEIGHTS}
        textureSrc="ground"
        materials={{
          pictures,
          list,
          cover: -1,
          ...{ planes, names: planes.map(String) },
          ...(own && { rules: own }),
        }}
        minHeight={-20}
        maxHeight={300}
        worldWidth={1024}
        worldHeight={1024}
        showSky={false}
        showClouds={false}
        stillWater
        onScene={(h) => {
          scene = h;
        }}
        {...more}
      />
    </PersistentStoreProvider>
  );
  const handle = () => scene as MapScene3D | null;
  const ground = () => handle()?.terrain?.material as MeshStandardMaterial;
  /** The corner and the layer of each part that was written, and its first value. The same
   *  array holds the next part. */
  const parts: unknown[][] = [];
  gl.copy.mockImplementation((from, _, __, to) => {
    const { width, height, data } = from.image;
    parts.push([...to.toArray(), width, height, [...data.slice(0, 4)]]);
  });
  const written = () => parts.splice(0);
  const near = new Uint8Array(256 * 256);
  near[130] = 9;
  near[128 * 256] = 7;
  const { rerender } = render(view({ shoreNear: near }));
  await waitFor(() => expect(ground()?.defines).toHaveProperty("GROUND_RULES"));
  expect(ground().defines).not.toHaveProperty("GROUND_PAINT");
  // Only the squares with a shore. The first value of the second is not at it.
  expect(written()).toEqual([
    [128, 0, 0, 128, 128, [0, 0, 0, 0]],
    [0, 128, 0, 128, 128, [0, 0, 0, 7]],
  ]);
  const missing = missingUniforms();
  await waitFor(() => expect(ground().map).not.toBeNull());
  expect(missing(ground())).toEqual([]);

  const rulesOff = new Map([["0,1", new Uint8Array(128 * 128).fill(200)]]);
  rerender(view({ shoreNear: near, rulesOff }));
  await waitFor(() =>
    expect(written()).toEqual([[0, 128, 0, 128, 128, [200, 0, 0, 7]]]),
  );
  // A stroke of the brush leaves the shore, and is put back when it is given up.
  const rect = { x0: 130, z0: 0, x1: 132, z1: 1 };
  handle()?.paint?.show(new Map(), rect, "rulesOff");
  expect(written()).toEqual([[130, 0, 0, 2, 1, [0, 0, 0, 9]]]);
  handle()?.paint?.drop();
  expect(written()).toHaveLength(1);

  // Paint has the first layers.
  rerender(view({ shoreNear: near, rulesOff }, [0]));
  await waitFor(() => expect(ground().defines?.GROUND_PAINT).toBe(1));
  expect(written().map(([x, z, layer]) => [x, z, layer])).toEqual([
    [0, 128, 1],
    [128, 0, 1],
  ]);
  rerender(view({}, [0], null));
  await waitFor(() =>
    expect(ground().defines).not.toHaveProperty("GROUND_RULES"),
  );
  gl.copy.mockReset();
  vi.restoreAllMocks();
});

/** The materials of the planes of the paint. */
const NAMES = ["a", "b", "c", "d", "e"];

it("paints the ground, and writes only the squares that changed", async () => {
  vi.spyOn(TextureLoader.prototype, "loadAsync").mockImplementation(
    async () => new Texture<HTMLImageElement>(),
  );
  gl.copy.mockClear();
  const image = { width: 512, height: 512 } as HTMLImageElement;
  const pictures = [{ image, width: 512, height: 512 }];
  const list = [{ tileSize: 256, angle: 0 }];
  let scene: MapScene3D | null = null;
  const view = (
    squares: ReadonlyMap<string, Uint8Array>,
    planes: readonly number[],
    landformPaint: Painted | null = null,
  ) => (
    <PersistentStoreProvider storage={memoryStorage()}>
      <MapPreview3D
        heightWords={HEIGHTS}
        textureSrc="ground"
        materials={{
          ...{ pictures, list, cover: -1, planes },
          names: NAMES.slice(0, planes.length),
        }}
        groundPaint={squares}
        landformPaint={landformPaint}
        minHeight={-20}
        maxHeight={300}
        worldWidth={1024}
        worldHeight={1024}
        showSky={false}
        showClouds={false}
        stillWater
        onScene={(h) => {
          scene = h;
        }}
      />
    </PersistentStoreProvider>
  );
  const handle = () => scene as MapScene3D | null;
  const ground = () => handle()?.terrain?.material as MeshStandardMaterial;
  /** The corner and the layer of each part that was written since the last time. */
  const written = () => {
    const calls = gl.copy.mock.calls.map(([from, , , to]) => [
      ...to.toArray(),
      ...[from.image.width, from.image.height],
    ]);
    gl.copy.mockClear();
    return calls;
  };
  const [one, two] = [1, 2].map((n) => new Uint8Array(128 * 128).fill(n));
  const { rerender } = render(view(new Map([["1,0", one]]), [0]));
  await waitFor(() => expect(ground()?.defines?.GROUND_PAINT).toBe(1));
  expect(ground().defines).not.toHaveProperty("GROUND_COVER");
  expect(written()).toEqual([[128, 0, 0, 128, 128]]);
  const next = new Map([
    ["1,0", one],
    ["0,1", two],
  ]);
  rerender(view(next, [0]));
  await waitFor(() => expect(written()).toEqual([[0, 128, 0, 128, 128]]));

  // What a stroke drew is put back when it is given up.
  const rect = { x0: 200, z0: 5, x1: 210, z1: 9 };
  handle()?.paint?.show(new Map([["1,0", two]]), rect);
  expect(written()).toEqual([[200, 5, 0, 10, 4]]);
  handle()?.paint?.drop();
  expect(written()).toEqual([[128, 0, 0, 128, 128]]);

  // A road goes under the paint, in the plane of its material.
  const road = {
    order: ["b"],
    squares: new Map([["1,0", new Uint8Array(128 * 128).fill(255)]]),
  };
  const amounts = () => {
    const [from] = gl.copy.mock.calls.at(-1) ?? [];
    return from && [...from.image.data.slice(0, 4)];
  };
  rerender(view(next, [0, 0], road));
  await waitFor(() => expect(gl.copy).toHaveBeenCalled());
  expect(amounts()).toEqual([1, 254, 0, 0]);
  expect(written()).toEqual([[128, 0, 0, 128, 128]]);
  // While it is dragged, and put back after that.
  handle()?.paint?.under({
    ...road,
    squares: new Map([["0,0", new Uint8Array(128 * 128).fill(9)]]),
  });
  expect(amounts()).toEqual([0, 9, 0, 0]);
  expect(written()).toHaveLength(2);
  handle()?.paint?.under(null);
  expect(written()).toHaveLength(2);
  // A stroke over it.
  handle()?.paint?.show(new Map([["1,0", two]]), rect);
  expect(amounts()).toEqual([2, 253, 0, 0]);
  handle()?.paint?.drop();
  written();
  // Its material gets another plane once the paint has more.
  rerender(view(next, [0, 0, 0], { ...road, order: ["c"] }));
  await waitFor(() => expect(gl.copy).toHaveBeenCalled());
  expect(amounts()).toEqual([1, 0, 254, 0]);
  expect(written()).toHaveLength(1);
  rerender(view(next, [0]));
  await waitFor(() => expect(written()).toHaveLength(1));

  // A fifth material needs another layer, which gets all squares again. One whose picture
  // cannot be read has no layer to show.
  rerender(view(next, [0, 0, 0, 0, -1]));
  await waitFor(() => expect(ground().defines?.GROUND_PAINT).toBe(2));
  expect(written()).toHaveLength(4);
  const shader = {
    map: true,
    uniforms: {},
    vertexShader: "",
    fragmentShader: "",
  } as unknown as WebGLProgramParametersWithUniforms;
  ground().onBeforeCompile(shader, {} as WebGLRenderer);
  expect(shader.uniforms.paintLayers.value).toEqual([
    0, 0, 0, 0, -1, -1, -1, -1,
  ]);
  expect(shader.uniforms.paintLies.value).toHaveLength(32);
  rerender(view(new Map(), []));
  await waitFor(() =>
    expect(ground().defines).not.toHaveProperty("GROUND_PAINT"),
  );
  vi.restoreAllMocks();
});
