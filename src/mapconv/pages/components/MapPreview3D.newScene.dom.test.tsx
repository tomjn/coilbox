// @vitest-environment happy-dom
/**
 * A new sky, fog, cloud or water colour builds the 3D view's scene again. The ground keeps
 * its picture through that (issue #7011).
 *
 * The canvas hook is swapped for one that builds against a stand-in renderer whenever what
 * the scene is built from changes, since there is no WebGL here.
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
import { type DependencyList, useLayoutEffect } from "react";
import {
  DataTexture,
  type Fog,
  LinearSRGBColorSpace,
  type Mesh,
  type MeshStandardMaterial,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector3,
  WebGLCoordinateSystem,
} from "three";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import type { MapAppearance } from "../../bindings";
import { imageMoved } from "../../imageFiles";
import { MapPreview3D } from "./MapPreview3D";

const m = vi.hoisted(() => ({
  /** What the ground had on it in each frame that was drawn. */
  frames: [] as { scene: number; map: unknown; relief: unknown }[],
  scenes: 0,
  /** The sky behind the map each time its surroundings were drawn for the water. */
  skies: [] as unknown[],
  /** Whether any of those had fog in it. */
  mirroredFog: false,
  /** What reading the texture's file gives, or null where it cannot be read. */
  file: "data:ground" as string | null,
}));
vi.mock("../../bindings", () => ({
  mcFileStamps: async () => ({ stamps: ["1"] }),
  mcImageInfo: async () => {
    if (m.file === null) throw new Error("half a picture");
    return { width: 4, height: 4, thumb: m.file };
  },
}));

vi.mock("@/lib/useCanvas3D", () => ({
  useCanvas3D: (
    hostRef: { current: HTMLElement | null },
    build: (canvas: unknown) => { dispose(): void } | undefined,
    deps: DependencyList,
    ready = true,
  ) => {
    // biome-ignore lint/correctness/useExhaustiveDependencies: the real hook takes the caller's list too
    useLayoutEffect(() => {
      const host = hostRef.current;
      if (!host || !ready) return;
      const scene = ++m.scenes;
      const domElement = document.createElement("canvas");
      host.appendChild(domElement);
      const own: Record<string | symbol, unknown> = {
        domElement,
        coordinateSystem: WebGLCoordinateSystem,
        extensions: { has: () => false },
        capabilities: { maxTextureSize: 4096 },
        render: (drawn: { children: Mesh[] }) => {
          const ground = drawn.children?.find(
            (o) => o.type === "Mesh",
          )?.material;
          const { map, displacementMap } = ground as MeshStandardMaterial;
          m.frames.push({ scene, map, relief: displacementMap });
        },
      };
      const renderer = new Proxy(own, {
        get: (target, key) => (key in target ? target[key] : () => {}),
        set: () => true,
      });
      const built = build({
        renderer,
        host,
        render: () => {},
        resize: () => {},
      });
      return () => {
        built?.dispose();
        domElement.remove();
      };
    }, [ready, ...deps]);
  },
}));
// What the water mirrors is drawn by the renderer, which is not here.
vi.mock("three", async (original) => ({
  ...(await original<typeof import("three")>()),
  PMREMGenerator: class {
    fromScene = (scene: { background: unknown; fog: unknown }) => {
      m.skies.push(scene.background);
      m.mirroredFog ||= !!scene.fog;
      return { texture: null, dispose: () => {} };
    };
    dispose = () => {};
  },
}));

const HEIGHTS = {
  words: new Uint16Array(16).fill(1000),
  width: 4,
  height: 4,
};
const SPLATS = {
  colour: null,
  normals: {
    normalSrcs: ["data:n1", null, null, null],
    alpha: false,
    distribution: {
      src: "data:weights",
      texScales: [1, 1, 1, 1],
      texMults: [1, 1, 1, 1],
    },
  },
  detailNormalSrc: "data:bumps",
} as never;

const view = (
  fog: number,
  textureSrc: string | undefined = "data:ground",
  texturePath?: string,
) => (
  <PersistentStoreProvider storage={memoryStorage()}>
    <MapPreview3D
      heightWords={HEIGHTS}
      textureSrc={texturePath ? undefined : textureSrc}
      texturePath={texturePath}
      detailSrc="data:detail"
      splats={SPLATS}
      appearance={{ fogColor: [fog, 0, 0] } as MapAppearance}
      minHeight={-20}
      maxHeight={300}
      worldWidth={512}
      worldHeight={512}
      showSky={false}
      stillWater
    />
  </PersistentStoreProvider>
);

/** Every picture asked for, with how often it was freed. */
let loaded: { src: string; tex: Texture<HTMLImageElement>; freed: number }[] =
  [];

beforeEach(() => {
  loaded = [];
  m.frames = [];
  m.skies = [];
  m.mirroredFog = false;
  m.scenes = 0;
  m.file = "data:ground";
  vi.spyOn(TextureLoader.prototype, "loadAsync").mockImplementation(
    async (src) => {
      const one = { src, tex: new Texture<HTMLImageElement>(), freed: 0 };
      one.tex.addEventListener("dispose", () => {
        one.freed++;
      });
      loaded.push(one);
      return one.tex;
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SOURCES = [
  "data:bumps",
  "data:detail",
  "data:ground",
  "data:n1",
  "data:weights",
];
const last = () => m.frames.at(-1);
const sources = () => loaded.map(({ src }) => src).sort();

it("draws a new scene with the ground's picture at once, and loads nothing again", async () => {
  const { rerender } = render(view(0));
  await waitFor(() => expect(last()?.map).toBeTruthy());
  const ground = loaded.find(({ src }) => src === "data:ground")?.tex;
  expect(sources()).toEqual(SOURCES);

  for (let change = 1; change <= 50; change++) {
    m.frames = [];
    rerender(view(change / 100));
    // Nothing is waited for: this is what is on screen with the new colour.
    expect(last()).toMatchObject({ scene: change + 1, map: ground });
    expect(last()?.relief).toBeTruthy();
    expect(screen.queryByText(/^Loading/)).toBeNull();
  }
  await act(async () => {});
  expect(sources()).toEqual(SOURCES);
  expect(loaded.map(({ freed }) => freed)).toEqual([0, 0, 0, 0, 0]);
});

it("frees each picture once, when the view goes", async () => {
  const { rerender, unmount } = render(view(0));
  await waitFor(() => expect(last()?.map).toBeTruthy());
  rerender(view(0.5));
  unmount();
  await act(async () => {});
  expect(loaded.map(({ freed }) => freed)).toEqual([1, 1, 1, 1, 1]);
});

it("frees a replaced picture, and draws nothing with it after", async () => {
  const { rerender } = render(view(0));
  await waitFor(() => expect(last()?.map).toBeTruthy());
  const old = loaded.find(({ src }) => src === "data:ground");
  let framesWhenFreed = -1;
  old?.tex.addEventListener("dispose", () => {
    framesWhenFreed = m.frames.length;
  });
  rerender(view(0, "data:other"));
  await waitFor(() => expect(last()?.map).toBeTruthy());
  const other = loaded.find(({ src }) => src === "data:other");
  expect(last()?.map).toBe(other?.tex);
  expect(old?.freed).toBe(1);
  expect(other?.freed).toBe(0);
  expect(
    m.frames.slice(framesWhenFreed).filter(({ map }) => map === old?.tex),
  ).toEqual([]);
});

it("frees a picture that arrives after another was asked for", async () => {
  const waiting: (() => void)[] = [];
  const make = vi.mocked(TextureLoader.prototype.loadAsync);
  const now = make.getMockImplementation();
  make.mockImplementation(async (src, ...rest) => {
    if (src === "data:ground")
      await new Promise<void>((done) => waiting.push(done));
    return (now as typeof TextureLoader.prototype.loadAsync)(src, ...rest);
  });
  const { rerender } = render(view(0));
  await waitFor(() => expect(waiting).toHaveLength(1));
  rerender(view(0, "data:other"));
  await waitFor(() => expect(last()?.map).toBeTruthy());
  await act(async () => waiting[0]());
  const late = loaded.find(({ src }) => src === "data:ground");
  expect(late?.freed).toBe(1);
  expect(last()?.map).toBe(loaded.find(({ src }) => src === "data:other")?.tex);
});

const fromFile = (path: string) => view(0, undefined, path);
const drawn = () => loaded.find(({ tex }) => tex === last()?.map)?.src;

it("draws a texture that could not be read, once its file is replaced", async () => {
  m.file = null;
  render(fromFile("/m/broken.png"));
  await screen.findByText("3D preview unavailable.");
  m.file = "data:whole";
  act(() => imageMoved("/m/broken.png"));
  await waitFor(() => expect(drawn()).toBe("data:whole"));
  // In a canvas that is on the page, not the one the error replaced.
  expect(document.querySelector("canvas")).not.toBeNull();
});

it("loads a changed texture into the same scene", async () => {
  render(fromFile("/m/changed.png"));
  await waitFor(() => expect(drawn()).toBe("data:ground"));
  const scenes = m.scenes;
  m.file = "data:new";
  act(() => imageMoved("/m/changed.png"));
  await waitFor(() => expect(drawn()).toBe("data:new"));
  expect(m.scenes).toBe(scenes);
});

const page = (fog: number, onScene: (on: MapScene3D | null) => void) => (
  <PersistentStoreProvider storage={memoryStorage()}>
    <MapPreview3D
      wholeMap
      heightWords={HEIGHTS}
      appearance={{ fogColor: [fog, 0, 0] } as MapAppearance}
      minHeight={-20}
      maxHeight={300}
      worldWidth={512}
      worldHeight={512}
      showSky={false}
      stillWater
      onScene={onScene}
    />
  </PersistentStoreProvider>
);
const button = (name: string) => screen.getByRole("button", { name });

it("has the buttons that move the view on the Compile page only", async () => {
  const { rerender } = render(view(0));
  await screen.findByRole("button", { name: "Fullscreen preview" });
  expect(screen.queryByRole("button", { name: "Look from above" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Show the whole map" }),
  ).toBeNull();
  rerender(page(0, () => {}));
  expect(button("Show the whole map")).toBeTruthy();
  expect(button("Look from above").getAttribute("aria-pressed")).toBe("false");
});

it("still looks from above in a new scene, and goes back from there", async () => {
  const scenes: MapScene3D[] = [];
  const onScene = (on: MapScene3D | null) => {
    if (on) scenes.push(on);
  };
  const { rerender } = render(page(0, onScene));
  await waitFor(() => expect(scenes).toHaveLength(1));
  const slanted = scenes[0].camera.position.clone();
  const down = ({ camera }: MapScene3D) =>
    camera.getWorldDirection(new Vector3()).y;
  expect(down(scenes[0])).toBeGreaterThan(-0.9);
  fireEvent.click(button("Look from above"));
  expect(button("Look from above").getAttribute("aria-pressed")).toBe("true");
  expect(down(scenes[0])).toBeCloseTo(-1);
  const above = scenes[0].camera.position.clone();
  rerender(page(0.5, onScene));
  await waitFor(() => expect(scenes.length).toBeGreaterThan(1));
  const next = scenes.at(-1) as MapScene3D;
  expect(next.camera).not.toBe(scenes[0].camera);
  expect(button("Look from above").getAttribute("aria-pressed")).toBe("true");
  expect(down(next)).toBeCloseTo(-1);
  expect(next.camera.position.distanceTo(above)).toBeCloseTo(0);
  fireEvent.click(button("Look from above"));
  expect(button("Look from above").getAttribute("aria-pressed")).toBe("false");
  expect(next.camera.position.distanceTo(slanted)).toBeCloseTo(0);
});

it("takes land away for as long as rooms ask for it", async () => {
  let scene: MapScene3D | null = null;
  render(
    page(0, (on) => {
      scene = on;
    }),
  );
  await waitFor(() => expect(scene).not.toBeNull());
  const { cutLand, terrain } = scene as unknown as MapScene3D;
  const isCut = () => "ROOMS_CUT" in (terrain?.material.defines ?? {});
  const cut = () => ({ mask: new DataTexture(null, 1, 1), bottom: 20 });
  expect(isCut()).toBe(false);
  const before = terrain?.material.version ?? 0;
  const first = cutLand?.(cut());
  expect(isCut()).toBe(true);
  // The next one comes before the last one goes, and compiles nothing again.
  const second = cutLand?.(cut());
  first?.();
  expect(isCut()).toBe(true);
  expect(terrain?.material.version).toBe(before + 1);
  second?.();
  expect(isCut()).toBe(false);
});

it("draws the sky and the fog in the colours of the map as they are", async () => {
  let scene: MapScene3D | null = null;
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MapPreview3D
        heightWords={HEIGHTS}
        appearance={{
          skyColor: [0.16, 0.13, 0.1],
          fogColor: [0.2, 0.4, 0.6],
        }}
        minHeight={-20}
        maxHeight={300}
        worldWidth={512}
        worldHeight={512}
        stillWater
        onScene={(on) => {
          scene = on;
        }}
      />
    </PersistentStoreProvider>,
  );
  await waitFor(() => expect(m.skies.length).toBeGreaterThan(0));
  const { scene: shown, reflections } = scene as unknown as MapScene3D;
  const sky = shown.background as Texture;
  expect(sky.colorSpace).toBe(SRGBColorSpace);
  const { r, g, b } = (shown.fog as Fog).color.getRGB(
    { r: 0, g: 0, b: 0 },
    SRGBColorSpace,
  );
  expect([r, g, b].map((c) => +c.toFixed(4))).toEqual([0.2, 0.4, 0.6]);
  expect(m.skies.at(-1)).toBe(sky);

  // Metal in a minimap mirrors the lighter sky it always did.
  const back = reflections?.forMinimap();
  expect((m.skies.at(-1) as Texture).colorSpace).toBe(LinearSRGBColorSpace);
  expect(shown.background).toBe(sky);
  back?.();
});

it("puts the haze where Fog start and Fog end say, for each view of the map", async () => {
  const scenes: MapScene3D[] = [];
  const hazy = (appearance: MapAppearance) => (
    <PersistentStoreProvider storage={memoryStorage()}>
      <MapPreview3D
        heightWords={HEIGHTS}
        appearance={appearance}
        minHeight={-20}
        maxHeight={300}
        worldWidth={512}
        worldHeight={512}
        stillWater
        onScene={(on) => {
          if (on) scenes.push(on);
        }}
      />
    </PersistentStoreProvider>
  );
  /** Where the haze starts and is full, in elmos, from `up` elmos over the middle. */
  const from = (up: number) => {
    const { camera, controls, scale, scene, render } = scenes.at(
      -1,
    ) as MapScene3D;
    controls.maxDistance = Number.POSITIVE_INFINITY;
    controls.target.set(0, 0, 0);
    camera.position.set(0, up * scale, 0.001);
    controls.update();
    render();
    const fog = scene.fog as Fog | null;
    return fog && [fog.near, fog.far].map((at) => Math.round(at / scale));
  };
  const { rerender } = render(hazy({}));
  await waitFor(() => expect(m.skies.length).toBeGreaterThan(0));
  // The engine sees twice as far as the camera is high from there.
  expect(from(2000)).toEqual([400, 4000]);
  expect(from(3000)).toEqual([600, 6000]);
  rerender(hazy({ fogStart: 0.8 }));
  expect(from(2000)).toEqual([3200, 4000]);
  rerender(hazy({ fogStart: 0.1, fogEnd: 0.5 }));
  expect(from(2000)).toEqual([400, 2000]);
  rerender(hazy({ fogStart: 1, fogEnd: 1.5 }));
  expect(from(2000)).toBeNull();
  expect(m.mirroredFog).toBe(false);
});
