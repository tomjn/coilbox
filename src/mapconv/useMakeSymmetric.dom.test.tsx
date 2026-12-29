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
    kinds: [],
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

it("asks for a slice of a ring, and keeps the numbers of kinds of ground", async () => {
  m.preview.mockResolvedValue(MADE);
  m.images.mockResolvedValue({ files: ["a", "b", "c", "d"] });
  const sources = {
    ...PROPS.sources,
    ...{
      others: ["/m/metal.png", "/m/types.png", ""],
      kinds: ["/m/types.png"],
    },
  };
  const { result, rerender } = renderHook(useMakeSymmetric, {
    initialProps: { ...PROPS, symmetry: "ring5", sources },
  });
  expect(result.current).toMatchObject({ slices: 5, slice: 0, ready: true });
  act(() => result.current.setSlice(4));
  await act(() => result.current.show());
  expect(m.preview.mock.calls[0][0].rule).toEqual({ sides: 5, slice: 4 });
  expect(result.current.preview).not.toBeNull();
  let kept: unknown;
  await act(async () => {
    kept = await result.current.write(async (rule) => rule);
  });
  expect(kept).toMatchObject({ own: { symmetry: "ring5", slice: 4 } });
  const [run] = m.images.mock.calls[0];
  expect(run.rule).toEqual({ sides: 5, slice: 4 });
  expect(run.sources).toEqual([
    { path: "/m/texture.png", heights: false },
    { path: "/m/metal.png", heights: false },
    { path: "/m/types.png", heights: false, kinds: true },
    { path: "/m/heights.png", heights: true },
  ]);
  // A slice that a ring of fewer sides does not have.
  rerender({ ...PROPS, symmetry: "ring3", sources });
  expect(result.current).toMatchObject({ slices: 3, slice: 0, preview: null });
  rerender({ ...PROPS, sources });
  await act(() => result.current.show());
  expect(m.preview.mock.lastCall?.[0].rule).toEqual({
    ...{ symmetry: "eastWest", keep: "west" },
  });
});

it("asks for a side of a line, which keeps its number as the line turns", async () => {
  m.preview.mockResolvedValue(MADE);
  const { result, rerender } = renderHook(useMakeSymmetric, {
    initialProps: { ...PROPS, symmetry: "line30" },
  });
  expect(result.current).toMatchObject({
    ...{ sides: ["northWest", "southEast"], keep: "northWest", ready: true },
    ...{ slices: null, keepsTiles: true },
  });
  act(() => result.current.setKeep("southEast"));
  expect(result.current.rule).toEqual({
    ...{ symmetry: "line30", side: 1, worldWidth: 8192, worldHeight: 8192 },
  });
  await act(() => result.current.show());
  expect(m.preview.mock.calls[0][0].rule).toEqual({ line: 30, side: 1 });
  expect(result.current.preview).not.toBeNull();
  rerender({ ...PROPS, symmetry: "line90" });
  expect(result.current).toMatchObject({
    ...{ keep: "south", preview: null, keepsTiles: false },
  });
});
