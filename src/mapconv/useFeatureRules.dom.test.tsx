// @vitest-environment happy-dom
/** What the page has of Automatic features while they are worked out (issue #7426). */
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { newRule } from "./featureRuleEdits";
import { NO_PAINT } from "./groundPaint";
import { emptyMapDoc } from "./mapDoc";
import { heightsOf } from "./playability";
import { featuresOffThread } from "./playabilityJobs";
import { useFeatureRules } from "./useFeatureRules";

vi.mock("./playabilityJobs", () => ({ featuresOffThread: vi.fn() }));
const make = vi.mocked(featuresOffThread);
afterEach(cleanup);

const MAP = { width: 1024, height: 1024 };
const RULE = {
  ...newRule(emptyMapDoc(), "trees", MAP, 1),
  ...{ id: "a", types: ["fir"], materials: [] },
};
const FIR = { name: "fir", x: 8, z: 8, rot: 0 };
const level = () =>
  heightsOf({ words: new Uint16Array(9), width: 3, height: 3 }, 0, 100);
const asked = {
  ...{ folder: "/m", rules: [RULE], waits: false },
  ground: {
    ...{ rulesOff: NO_PAINT.squares, tiles: null, floorIsPainted: false },
    ...{ landforms: NO_PAINT, paint: NO_PAINT },
  },
  ...{ roads: [], metal: [], starts: [], placed: [] },
  off: NO_PAINT.squares,
  symmetry: "none" as const,
};

it("keeps the last features where the next cannot be worked out", async () => {
  make.mockResolvedValue({ features: [[FIR]], tooMany: false });
  const { result, rerender } = renderHook(useFeatureRules, {
    initialProps: { ...asked, heights: level() },
  });
  await waitFor(() => expect(result.current.all).toEqual([FIR]));
  make.mockRejectedValue(new Error("out of memory"));
  rerender({ ...asked, heights: level() });
  await waitFor(() => expect(result.current.error).toBe("out of memory"));
  expect(result.current).toMatchObject({ all: [FIR], busy: false });
  expect(result.current.byRule.get("a")).toEqual([FIR]);
  // Another project has none of them.
  rerender({ ...asked, heights: level(), folder: "/other" });
  await waitFor(() => expect(result.current.error).toBe("out of memory"));
  expect(result.current.all).toEqual([]);
});
