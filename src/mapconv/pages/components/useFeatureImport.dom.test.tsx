// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { onImageMoved } from "../../imageFiles";
import { useFeatureImport } from "./useFeatureImport";

vi.mock("../../bindings", () => ({
  mcImportFeatures: async () => ({
    features: [],
    errors: [],
    skippedLines: 0,
    skippedPixels: 0,
    offMap: 0,
    grass: true,
  }),
  mcWriteGrassMap: async () => ({ path: "/p/coilbox-grass.png" }),
}));

it("reads the grass map again that it saved over", async () => {
  const moved = vi.fn();
  onImageMoved(moved);
  const { result } = renderHook(() =>
    useFeatureImport({
      project: { folder: "/p", setGrassMap: () => {}, filesChanged: () => {} },
      worldWidth: 1024,
      worldHeight: 1024,
      add: () => {},
    }),
  );
  act(() => {
    result.current.setPath("/a/featuremap.png");
    result.current.setListPath("/a/list.txt");
  });
  await act(async () => result.current.run());
  await act(async () => result.current.saveGrass());
  expect(moved).toHaveBeenCalledWith("/p/coilbox-grass.png");
});
