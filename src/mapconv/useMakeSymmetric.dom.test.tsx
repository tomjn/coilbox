// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMakeSymmetric } from "./useMakeSymmetric";

const m = vi.hoisted(() => ({ preview: vi.fn(), images: vi.fn() }));
vi.mock("./bindings", () => ({
  mcMirrorPreview: m.preview,
  mcMirrorImages: m.images,
  mcCancel: async () => {},
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("../lib/assetUrl", () => ({
  mapconvThumbUrl: (file: string) => `thumb:${file}`,
}));

type Props = Parameters<typeof useMakeSymmetric>[0];
const PROPS: Props = {
  symmetry: "eastWest",
  sources: {
    texture: "/m/texture.png",
    heightmap: "/m/heights.png",
    revision: "",
    others: [],
    features: "",
  },
  worldWidth: 8192,
  worldHeight: 8192,
  everyHeight: false,
};
const MADE = { picture: "p", heights: "h", width: 1, height: 1 };

beforeEach(() =>
  vi.stubGlobal("fetch", async () => new Response(new Uint16Array([1]))),
);
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("shows the preview if the map needs every height by the time it is made", async () => {
  let finish = (_: typeof MADE) => {};
  m.preview
    .mockReturnValueOnce(
      new Promise((done) => {
        finish = done;
      }),
    )
    .mockResolvedValue({ ...MADE, picture: "every" });
  const { result, rerender } = renderHook(useMakeSymmetric, {
    initialProps: PROPS,
  });
  let shown = Promise.resolve();
  act(() => {
    shown = result.current.show();
  });
  // As the first stroke on a map does once it is laid.
  rerender({ ...PROPS, everyHeight: true });
  await act(async () => {
    finish(MADE);
    await shown;
  });
  expect(result.current.preview?.textureSrc).toBe("thumb:every");
  expect(m.preview.mock.calls.map(([run]) => run.heightMax)).toEqual([
    513, 1025,
  ]);
  expect(result.current.busy).toBeNull();
});
