// @vitest-environment happy-dom
/**
 * The off-screen view that takes a missing picture (issue #6367): which map it
 * draws for each kind of operation, the key the picture is saved under and the
 * ways a map can fail to draw.
 */

import { cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Operation } from "../../operations";

const h = vi.hoisted(() => ({
  captureFails: false,
  terrain: { pending: false, error: undefined as string | undefined },
  doc: {} as Record<string, unknown>,
  blank: false,
  runMap: { loading: false } as Record<string, unknown>,
  runLocations: true,
  landError: undefined as string | undefined,
  galaxyViews: [] as Record<string, unknown>[],
  runViews: [] as Record<string, unknown>[],
  save: vi.fn(),
  read: vi.fn(),
}));

vi.mock("../../../conquest/bindings", () => ({
  operationPictureSave: h.save,
  operationPictureRead: h.read,
  operationPictureDelete: async () => ({}),
}));

function fakeCapture() {
  return {
    capture: async () => {
      if (h.captureFails) throw new Error("no picture");
      return new Blob(["jpeg"], { type: "image/jpeg" });
    },
  };
}

vi.mock("../../../conquest/galaxy3d/GalaxyView", () => ({
  GalaxyView: (props: {
    captureRef: (c: unknown) => void;
    [key: string]: unknown;
  }) => {
    h.galaxyViews.push(props);
    // biome-ignore lint/correctness/useExhaustiveDependencies: hands the capture over once, as the real view does
    useEffect(() => {
      props.captureRef(fakeCapture());
    }, []);
    return <div data-testid="galaxy-view" />;
  },
}));
vi.mock("../../../runlite/RunMapView", () => ({
  RunMapView: (props: {
    captureRef: (c: unknown) => void;
    onLandError: (message: string) => void;
    [key: string]: unknown;
  }) => {
    h.runViews.push(props);
    // biome-ignore lint/correctness/useExhaustiveDependencies: hands the capture over once, as the real view does
    useEffect(() => {
      if (h.landError) props.onLandError(h.landError);
      else props.captureRef(fakeCapture());
    }, []);
    return <div data-testid="run-view" />;
  },
}));
vi.mock("../../../conquest/pages/conquestView", () => ({
  randomSeed: () => 7,
  useConquestViewProps: (galaxy: { id: string }) => ({
    themedGalaxy: galaxy,
    owners: {},
    playerFactionId: "p",
    visibleIds: undefined,
    spaceMaps: new Set(),
    modelSources: undefined,
    terrain: h.terrain,
    display: { reduceMotion: true, effects: false, performanceMode: false },
  }),
  useHandmadeConquestDoc: () => h.doc,
}));
vi.mock("../../../conquest/conquests", () => ({
  useConquestState: () => ({ stateFor: () => undefined }),
}));
vi.mock("../../../conquest/handmade/conquest", () => ({
  blankLocations: () => (h.blank ? ["a"] : []),
}));
vi.mock("../../../conquest/generate", () => ({
  substituteExcludedMaps: (galaxy: unknown) => galaxy,
}));
vi.mock("../../../runlite/generate", () => ({
  substituteExcludedMaps: (run: unknown) => run,
}));
vi.mock("../../../runlite/handmadeMap", () => ({
  useRunHandmadeMap: () => h.runMap,
}));
vi.mock("../../../runlite/galaxyAdapter", () => ({
  runLocations: () => (h.runLocations ? new Map() : null),
}));
vi.mock("../../../content/config", () => ({
  useUnitsyncScan: () => ({ data: { games: [], maps: [] }, error: null }),
}));
vi.mock("../../../content/mapEligibility", () => ({
  useMapEligibility: () => ({ isExcluded: () => false }),
}));
vi.mock("../../../play/config", () => ({
  usePreferredTarget: () => ({ target: undefined }),
}));

const conquest = {
  kind: "conquest",
  key: "conquest:g1",
  galaxy: { id: "g1", playerFactionId: "p", nodes: [] },
  source: "local",
} as unknown as Operation;
const map = {
  kind: "map",
  key: "map:m1",
  map: { id: "m1" },
} as unknown as Operation;
const warpath = {
  kind: "warpath",
  key: "warpath:r1",
  id: "r1",
  run: { settings: { game: { shortname: "x" } } },
} as unknown as Operation;

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  h.captureFails = false;
  h.terrain = { pending: false, error: undefined };
  h.doc = {
    loading: false,
    stateLoading: false,
    failure: undefined,
    result: { ok: true },
    scanData: { maps: [] },
    scanError: null,
    map: { id: "m1" },
    battles: {},
    galaxy: { id: "m1", playerFactionId: "p", nodes: [] },
  };
  h.blank = false;
  h.runMap = { loading: false };
  h.runLocations = true;
  h.landError = undefined;
  h.galaxyViews.length = 0;
  h.runViews.length = 0;
  h.save.mockReset().mockResolvedValue({});
  h.read
    .mockReset()
    .mockResolvedValueOnce({ picture: null })
    .mockResolvedValue({ picture: "data:image/jpeg;base64,x" });
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  warn.mockRestore();
});

async function draw(op: Operation) {
  const { OffscreenPicture } = await import("./OffscreenPicture");
  const onDone = vi.fn();
  const view = render(
    <OffscreenPicture key={op.key} op={op} onDone={onDone} />,
  );
  return { onDone, ...view };
}

describe("OffscreenPicture", () => {
  it("draws a conquest and saves its picture under the conquest's key", async () => {
    const { onDone } = await draw(conquest);
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith(conquest.key, true),
    );
    expect(h.save).toHaveBeenCalledWith(
      expect.objectContaining({ key: "conquest:g1" }),
    );
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("draws a hand-made map and saves its picture under the map's key", async () => {
    const { onDone } = await draw(map);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(map.key, true));
    expect(h.save).toHaveBeenCalledWith(
      expect.objectContaining({ key: "map:m1" }),
    );
  });

  it("draws a warpath run and saves its picture under the run's key", async () => {
    const { onDone } = await draw(warpath);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(warpath.key, true));
    expect(h.save).toHaveBeenCalledWith(
      expect.objectContaining({ key: "warpath:r1" }),
    );
  });

  it("keeps its view off screen, out of reach, and drawing no frames of its own", async () => {
    const { container, onDone } = await draw(conquest);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const box = container.firstElementChild as HTMLElement;
    expect(box.getAttribute("aria-hidden")).toBe("true");
    expect(box.hasAttribute("inert")).toBe(true);
    expect(Number.parseInt(box.style.left, 10)).toBeLessThan(0);
    expect(Number.parseInt(box.style.width, 10)).toBeGreaterThan(0);
    expect(h.galaxyViews[0]?.paused).toBe(true);
  });

  it("draws a run with nothing to pick and no frames of its own", async () => {
    const { onDone } = await draw(warpath);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(h.runViews[0]).toMatchObject({ inert: true, paused: true });
  });

  it("calls done with false when the picture cannot be taken", async () => {
    h.captureFails = true;
    const { onDone } = await draw(conquest);
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith(conquest.key, false),
    );
    expect(h.save).not.toHaveBeenCalled();
  });

  it("calls done with false when a conquest's land cannot be built, with no capture", async () => {
    h.terrain = { pending: false, error: "no land" };
    const { onDone } = await draw(conquest);
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith(conquest.key, false),
    );
    expect(h.galaxyViews).toHaveLength(0);
  });

  it("draws nothing while the land is being built", async () => {
    h.terrain = { pending: true, error: undefined };
    const { onDone } = await draw(conquest);
    expect(h.galaxyViews).toHaveLength(0);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("calls done with false when a run's land cannot be built", async () => {
    h.landError = "no land";
    const { onDone } = await draw(warpath);
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith(warpath.key, false),
    );
    expect(h.save).not.toHaveBeenCalled();
  });

  it("calls done with false for a run whose hand-made map is gone", async () => {
    h.runMap = { loading: false, problem: "gone" };
    const { onDone } = await draw(warpath);
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith(warpath.key, false),
    );
    expect(h.runViews).toHaveLength(0);
  });

  it("calls done with false for a run that no longer fits its map", async () => {
    h.runMap = { loading: false, map: { id: "m" } };
    h.runLocations = false;
    const { onDone } = await draw(warpath);
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith(warpath.key, false),
    );
  });

  it("calls done with false for a hand-made map that cannot be read", async () => {
    h.doc = { ...h.doc, result: { ok: false }, map: undefined };
    const { onDone } = await draw(map);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(map.key, false));
    expect(h.galaxyViews).toHaveLength(0);
  });

  it("calls done with false for a hand-made map with blank battles and no maps to fill them", async () => {
    h.blank = true;
    const { onDone } = await draw(map);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(map.key, false));
    expect(h.galaxyViews).toHaveLength(0);
  });

  it("waits while a hand-made map is still being read", async () => {
    h.doc = { ...h.doc, loading: true, galaxy: undefined, map: undefined };
    const { onDone } = await draw(map);
    expect(h.galaxyViews).toHaveLength(0);
    expect(onDone).not.toHaveBeenCalled();
  });
});
