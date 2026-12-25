// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { DamagedTile, ProjectSet, TileInfo } from "./bindings";
import { useProjectTiles } from "./useProjectTiles";

const m = vi.hoisted(() => ({
  sets: [] as ProjectSet[],
  forget: vi.fn(),
}));
vi.mock("./bindings", () => ({
  mcProjectTiles: async () => ({ sets: m.sets }),
}));
vi.mock("./tilePictures", () => ({ forgetViews: m.forget }));

afterEach(() => {
  cleanup();
  m.forget.mockReset();
});

const placed = (set: string, tile: string) => ({
  id: "t1",
  set,
  tile,
  x: 0,
  z: 0,
  height: 0,
});

it("forgets the pictures of a project that was left", async () => {
  const { result, rerender, unmount } = renderHook(
    ({ folder }) => useProjectTiles(folder, ""),
    { initialProps: { folder: "/one" } },
  );
  await waitFor(() => expect(result.current.ready).toBe(true));
  m.forget.mockReset();
  rerender({ folder: "/two" });
  expect(m.forget).toHaveBeenCalledWith("/one");
  await waitFor(() => expect(result.current.ready).toBe(true));
  m.forget.mockReset();
  unmount();
  expect(m.forget).toHaveBeenCalledWith("/two");
});

it("says what is wrong with a tile by the names in the tray, and what to do", async () => {
  const bad = (rest: Partial<DamagedTile>): DamagedTile => ({
    why: "sizeX must be a multiple of 128.",
    name: "Hill 01",
    part: null,
    missing: false,
    size: [256, 128],
    ...rest,
  });
  m.sets = [
    {
      id: "demo",
      set: {
        id: "demo",
        name: "Demo hills",
        tiles: [{ id: "ok" } as TileInfo],
      },
      damaged: {
        gone: bad({ part: "picture", missing: true }),
        cut: bad({ part: "picture" }),
        flat: bad({ part: "heights" }),
        odd: bad({}),
      },
    },
    { id: "lost", error: "tileset.json is missing." },
  ];
  const { result } = renderHook(() => useProjectTiles("/one", ""));
  await waitFor(() => expect(result.current.ready).toBe(true));
  const says = (set: string, tile: string) =>
    result.current.faultOf(placed(set, tile));
  const mend = "Delete it or place it again.";
  expect(says("demo", "ok")).toBeNull();
  expect(says("demo", "gone")).toBe(
    `The tile Hill 01 from Demo hills is missing its picture. ${mend}`,
  );
  expect(says("demo", "cut")).toBe(
    `The picture of the tile Hill 01 from Demo hills is damaged. ${mend}`,
  );
  expect(says("demo", "flat")).toBe(
    `The heights of the tile Hill 01 from Demo hills are damaged. ${mend}`,
  );
  expect(says("demo", "odd")).toBe(
    "The tile Hill 01 from Demo hills cannot be used: sizeX must be a multiple of 128.",
  );
  expect(says("demo", "never")).toBe(
    `The project has no copy of the tile never from Demo hills. ${mend}`,
  );
  expect(says("lost", "x")).toBe(
    "The tile x from lost cannot be used: tileset.json is missing.",
  );
  expect(result.current.sizeOf(placed("demo", "cut"))).toEqual({
    sizeX: 256,
    sizeZ: 128,
  });
  // Its own record of it is what is left once the project's copy is lost.
  const lost = { ...placed("lost", "x"), sizeX: 512, sizeZ: 384 };
  expect(result.current.sizeOf(lost)).toMatchObject({
    sizeX: 512,
    sizeZ: 384,
  });
  // One that no tile can have would make an outline without end.
  for (const [sizeX, sizeZ] of [
    [1e12, 128],
    [32_768, 32_768],
    [500, 128],
    [-128, 128],
    [0, 128],
  ])
    expect(result.current.sizeOf({ ...lost, sizeX, sizeZ })).toEqual({
      sizeX: 128,
      sizeZ: 128,
      guessed: true,
    });
  // Each of the three is as the tile is stored, and turns with it.
  const turned = { sizeX: 128, sizeZ: 256 };
  const cut = placed("demo", "cut");
  expect(result.current.sizeOf({ ...cut, turn: 1 })).toEqual(turned);
  expect(result.current.sizeOf({ ...cut, turn: 2 })).toEqual({
    sizeX: 256,
    sizeZ: 128,
  });
  const stored = { ...lost, sizeX: 256, sizeZ: 128, turn: 3, mirror: true };
  expect(result.current.sizeOf(stored)).toEqual(turned);
});
