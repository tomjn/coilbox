// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { MapDoc, Material } from "./mapDoc";
import { emptyMapDoc } from "./mapDoc";
import { useMaterials } from "./useMaterials";

const m = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock("./bindings", () => ({
  mcAddMaterial: m.add,
  mcCleanMaterials: async () => ({ removed: [] }),
}));
vi.mock("./useReadPictures", async (original) => ({
  ...(await original<object>()),
  readPicture: async (_: string, path: string) => ({
    ...{ image: { src: path }, width: 2048, height: 2048 },
  }),
}));

afterEach(cleanup);

it("gives the brush a Metal of the document as it is after Undo", async () => {
  m.add.mockResolvedValue({ picture: ".materials/new.png" });
  /** A document with a Metal from before that is not on the map. */
  const turned = (angle: number): MapDoc => {
    const former: Material = {
      ...{ id: "metal", builtIn: "metal", picture: ".materials/old.png" },
      ...{ tileSize: 512, angle, detail: "rock" },
    };
    return { ...emptyMapDoc(), materials: { list: [former] } };
  };
  const hook = renderHook(
    ({ doc }) =>
      useMaterials({
        ...{ folder: "/m", ready: true, revision: "1", doc },
        ...{ width: 1024, height: 1024, order: [], brush: "metal" },
        ...{ change: () => {}, whyNot: null },
      }),
    { initialProps: { doc: turned(60) } },
  );
  const brush = () => hook.result.current.brush;
  await waitFor(() => expect(brush()?.angle).toBe(60));
  hook.rerender({ doc: turned(30) });
  expect(brush()).toMatchObject({
    ...{ picture: ".materials/new.png", cells: 16, shine: true, angle: 30 },
  });
  // Its picture is copied once.
  expect(m.add).toHaveBeenCalledTimes(1);
});
