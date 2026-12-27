// @vitest-environment happy-dom
/** The flat view of an imported unit's texture (#7282), without WebGL. */

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useLayoutEffect } from "react";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { textureArrived } from "@/lib/textureArrival";

import type { LegoImported, LegoPiece } from "../../model";
import { getMeshGeometry } from "../../rawGeometry";
import { boxesMesh, geometryOf, meshPiece, unitOf } from "../../splitFixtures";

let camera: THREE.OrthographicCamera;
let scene: THREE.Scene;

// Builds the scene and keeps it, in place of a renderer.
vi.mock("@/lib/useCanvas3D", () => ({
  useCanvas3D: (
    _host: unknown,
    build: (canvas: unknown) => { render(): void; dispose(): void },
  ) => {
    // biome-ignore lint/correctness/useExhaustiveDependencies: built once
    useLayoutEffect(() => {
      let built: { render(): void; dispose(): void } | undefined;
      built = build({
        renderer: {
          render: (drawn: THREE.Scene, by: THREE.OrthographicCamera) => {
            scene = drawn;
            camera = by;
          },
        },
        render: () => built?.render(),
      });
      return () => built?.dispose();
    }, []);
  },
}));

const textures = new Map<string, THREE.Texture>();
const failed = new Set<THREE.Texture>();
vi.mock("@/lib/springTexture", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/springTexture")>()),
  springTexture: (url: string) => textures.get(url),
  springTextureFailed: (texture: THREE.Texture) => failed.has(texture),
}));
let alpha = true;
vi.mock("@/lib/textureAlpha", () => ({
  textureHasAlpha: async () => alpha,
}));
vi.mock("@/lib/assetUrl", () => ({ legoTextureUrl: (key: string) => key }));

import { TextureView } from "./TextureView";

function texture(key: string, loaded = true): THREE.Texture {
  const made = new THREE.Texture(
    loaded ? ({ width: 64, height: 64 } as never) : undefined,
  );
  if (loaded) made.needsUpdate = true;
  textures.set(key, made);
  return made;
}

const BOTH: LegoImported = {
  source: "/tmp/unit.s3o",
  texture: { key: "a.png", name: "skin.png" },
  texture2: { key: "b.png", name: "shine.png" },
};

const raw = geometryOf([boxesMesh("m", [{ at: [0, 0, 0], half: 1 }])]);
const unit = (over: Partial<LegoPiece> = {}) =>
  unitOf([meshPiece(raw, "hull", "m", over)]);

const onClose = vi.fn();

function view(
  imported: LegoImported = BOTH,
  project = unit(),
  selected: string[] = [],
) {
  return (
    <I18nProvider i18n={i18n}>
      <TextureView
        imported={imported}
        project={project}
        raw={raw}
        selectedIds={selected}
        onClose={onClose}
      />
    </I18nProvider>
  );
}

const channel = (name: string) =>
  fireEvent.click(screen.getByRole("radio", { name }));

type Drawn = THREE.Object3D & { geometry: THREE.BufferGeometry };
const picture = () => scene.children[0] as THREE.Group;
const plane = () =>
  picture().children[0] as THREE.Mesh<
    THREE.BufferGeometry,
    THREE.ShaderMaterial
  >;
const map = () => plane().material.uniforms.map.value as THREE.Texture | null;
const lines = () => picture().children[2].children as Drawn[];

function watch(thing: unknown) {
  const disposed = vi.fn();
  (thing as THREE.Texture).addEventListener("dispose", disposed);
  return disposed;
}

i18n.loadAndActivate({ locale: "en", messages: {} });

beforeEach(() => {
  textures.clear();
  failed.clear();
  alpha = true;
  onClose.mockReset();
  texture("a.png");
  texture("b.png");
});
afterEach(cleanup);

describe("when there is nothing to show", () => {
  it("says there is no second texture", () => {
    render(view({ ...BOTH, texture2: undefined }));
    channel("Glow");
    expect(screen.getByText("This unit has no second texture.")).toBeTruthy();
    channel("Reflectivity");
    expect(screen.getByText("This unit has no second texture.")).toBeTruthy();
    expect(picture().visible).toBe(false);
  });

  it("names a texture that was not found", () => {
    render(view({ ...BOTH, texture: undefined, missingTexture: "lost.dds" }));
    expect(screen.getByText("lost.dds was not found.")).toBeTruthy();
  });

  it("says there is no texture", () => {
    render(view({ ...BOTH, texture: undefined }));
    expect(screen.getByText("This unit has no texture.")).toBeTruthy();
  });

  it("says a texture without alpha marks no team colour", async () => {
    alpha = false;
    render(view());
    channel("Team colour");
    expect(
      await screen.findByText(
        "skin.png has no alpha channel, so it marks no team colour.",
      ),
    ).toBeTruthy();
  });

  it("says it is opening, and then that it cannot", () => {
    const slow = texture("a.png", false);
    render(view());
    expect(screen.getByText("Opening the texture.")).toBeTruthy();
    failed.add(slow);
    act(() => textureArrived());
    expect(
      screen.getByText("Coilbox cannot draw a preview of this texture."),
    ).toBeTruthy();
  });
});

describe("the picture and its lines", () => {
  it("uses the second texture for glow and reflectivity, with one copy", () => {
    render(view());
    const gone = watch(map());
    channel("Glow");
    const own = map();
    expect(own?.source).toBe(textures.get("b.png")?.source);
    expect(gone).toHaveBeenCalled();
    channel("Reflectivity");
    expect(map()).toBe(own);
    expect(plane().material.uniforms.channel.value).toBe(3);
  });

  it("shows a new texture and frees the old copy", () => {
    const shown = render(view());
    const gone = watch(map());
    const next = texture("c.png");
    shown.rerender(
      view({ ...BOTH, texture: { key: "c.png", name: "new.png" } }),
    );
    expect(map()?.source).toBe(next.source);
    expect(gone).toHaveBeenCalled();
  });

  it("redraws a flipped piece and leaves the zoom", () => {
    const shown = render(view());
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    const edge = camera.left;
    const before = lines()[0].geometry;
    shown.rerender(view(BOTH, unit({ uvFlip: true })));
    expect(lines()[0].geometry).not.toBe(before);
    expect(camera.left).toBe(edge);
  });

  it("builds nothing for a selection", () => {
    const shown = render(view());
    const before = lines()[0].geometry;
    shown.rerender(view(BOTH, unit(), ["hull"]));
    expect(lines()).toHaveLength(2);
    shown.rerender(view());
    expect(lines()[0].geometry).toBe(before);
  });

  // three.js draws the back of what a mirrored parent holds, and a wide line
  // has no back.
  it("draws both sides of a wide line, as the picture is turned over", () => {
    render(view(BOTH, unit(), ["hull"]));
    expect(picture().scale.y).toBeLessThan(0);
    const drawn = lines() as unknown as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.Material
    >[];
    expect(drawn.map((line) => line.material.side)).toEqual([
      THREE.DoubleSide,
      THREE.DoubleSide,
    ]);
  });

  it("frees its own things on closing, and not the shared ones", () => {
    const shown = render(view());
    const own = watch(map());
    const built = watch(lines()[0].geometry);
    const shared = watch(textures.get("a.png"));
    const mesh = watch(getMeshGeometry(raw, "m"));
    shown.unmount();
    expect(own).toHaveBeenCalled();
    expect(built).toHaveBeenCalled();
    expect(shared).not.toHaveBeenCalled();
    expect(mesh).not.toHaveBeenCalled();
  });
});

describe("Escape", () => {
  it("closes the view, except while a field is typed in", () => {
    render(view());
    const field = document.createElement("input");
    document.body.append(field);
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    field.remove();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
