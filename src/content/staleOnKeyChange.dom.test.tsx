// @vitest-environment happy-dom

/**
 * A hook keyed by game or map must not hand one key's result to another key
 * (issue #3772). The result lived in state that an effect replaced, so the render
 * where the key changed still returned the old key's result. The game page took
 * the start units from it and asked the new game for the old game's units.
 *
 * Every test reads the very first render after the key changes.
 */

import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bindings = vi.hoisted(() => ({
  unitsyncGameInfo: vi.fn(),
  unitsyncUnitDataset: vi.fn(),
  unitsyncMapInfo: vi.fn(),
  unitsyncUnitBuildpics: vi.fn(),
  unitsyncUnitModels: vi.fn(),
  unitsyncArchiveTree: vi.fn(),
  unitsyncArchiveFile: vi.fn(),
  unitsyncMinimap: vi.fn(),
  unitsyncHeightmap: vi.fn(),
  unitsyncHeightField: vi.fn(),
  unitsyncMetalField: vi.fn(),
  unitsyncMetalmap: vi.fn(),
  unitsyncMapSkybox: vi.fn(),
}));

vi.mock("./bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./bindings")>()),
  ...bindings,
}));

vi.mock("./mapAppearanceCache", async (importOriginal) => {
  const record = () => {};
  return {
    ...(await importOriginal<typeof import("./mapAppearanceCache")>()),
    useRecordMapAppearance: () => record,
  };
});

vi.mock("./modelFile", () => ({
  readCachedModel: vi.fn(async (file: string) => ({ path: file })),
}));

const {
  useUnitsyncArchiveFile,
  useUnitsyncArchiveTree,
  useUnitsyncGameInfo,
  useUnitsyncHeightField,
  useUnitsyncHeightmap,
  useUnitsyncMapInfo,
  useUnitsyncMapSkybox,
  useUnitsyncMetalField,
  useUnitsyncMetalmap,
  useUnitsyncMinimap,
  useUnitsyncUnitBuildpics,
  useUnitsyncUnitDataset,
  useUnitsyncUnitModel,
} = await import("./config");

let n = 0;
let dir = "";

beforeEach(() => {
  for (const fn of Object.values(bindings)) fn.mockReset();
  n += 1;
  dir = `/data-${n}`;
});

afterEach(cleanup);

/**
 * Render a hook and record every value it returns. `rerender` runs effects
 * before it returns, so `result.current` is the last render, not the first one
 * after the key changed. The first render after a key change is the one at the
 * index the list had just before it.
 */
function recorded<P, R>(hook: (props: P) => R, initialProps: P) {
  const renders: R[] = [];
  const view = renderHook(
    (props: P) => {
      const value = hook(props);
      renders.push(value);
      return value;
    },
    { initialProps },
  );
  return { ...view, renders };
}

/** A read that never lands, so the new key stays loading. */
const never = () => new Promise<never>(() => {});

const gameInfoA = {
  sides: [],
  unitCount: 1,
  units: [],
  options: [],
  checksum: "a",
  errors: [],
};

describe("useUnitsyncGameInfo", () => {
  it("returns no info and loading on the first render for a new game", async () => {
    bindings.unitsyncGameInfo.mockResolvedValueOnce(gameInfoA);
    bindings.unitsyncGameInfo.mockReturnValueOnce(never());
    const { result, rerender, renders } = recorded(
      ({ game }: { game?: string }) =>
        useUnitsyncGameInfo("/engine", dir, game),
      { game: "A.sdz" },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.info).toBe(gameInfoA);

    const before = renders.length;
    rerender({ game: "B.sdz" });
    const first = renders[before];
    expect(first.info).toBeNull();
    expect(first.status).toBe("loading");
    expect(first.loading).toBe(true);
    for (const render of renders.slice(before)) expect(render.info).toBeNull();
  });

  it("reports idle when the game goes away", async () => {
    bindings.unitsyncGameInfo.mockResolvedValue(gameInfoA);
    const { result, rerender, renders } = recorded(
      ({ game }: { game?: string }) =>
        useUnitsyncGameInfo("/engine", dir, game),
      { game: "A.sdz" } as { game?: string },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const before = renders.length;
    rerender({ game: undefined });
    expect(renders[before].info).toBeNull();
    expect(renders[before].status).toBe("idle");
  });
});

describe("useUnitsyncUnitDataset", () => {
  it("returns no dataset and loading on the first render for a new game", async () => {
    const datasetA = { units: [{ name: "a" }], checksum: "a", errors: [] };
    bindings.unitsyncUnitDataset.mockResolvedValueOnce(datasetA);
    bindings.unitsyncUnitDataset.mockReturnValueOnce(never());
    const { result, rerender, renders } = recorded(
      ({ game }: { game: string }) =>
        useUnitsyncUnitDataset("/engine", dir, game),
      { game: "A.sdz" },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.dataset).toBe(datasetA);
    const before = renders.length;
    rerender({ game: "B.sdz" });
    expect(renders[before].dataset).toBeNull();
    expect(renders[before].status).toBe("loading");
  });
});

describe("useUnitsyncMapInfo", () => {
  it("returns no info and loading on the first render for a new map", async () => {
    bindings.unitsyncMapInfo.mockResolvedValueOnce({
      options: [],
      checksum: "a",
    });
    bindings.unitsyncMapInfo.mockReturnValueOnce(never());
    const { result, rerender, renders } = recorded(
      ({ map }: { map: string }) => useUnitsyncMapInfo("/engine", dir, map),
      { map: "A" },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.loadedMap).toBe("A");
    const before = renders.length;
    rerender({ map: "B" });
    expect(renders[before].info).toBeNull();
    expect(renders[before].status).toBe("loading");
    expect(renders[before].loadedMap).toBeUndefined();
  });
});

describe("useUnitsyncUnitBuildpics", () => {
  it("returns no icons on the first render for a new game", async () => {
    const dataA = { units: { a: { name: "A" } }, errors: [] };
    bindings.unitsyncUnitBuildpics.mockResolvedValueOnce(dataA);
    bindings.unitsyncUnitBuildpics.mockReturnValueOnce(never());
    const { result, rerender, renders } = recorded(
      ({ game }: { game: string }) =>
        useUnitsyncUnitBuildpics("/engine", dir, game, ["a"]),
      { game: "A.sdz" },
    );
    await waitFor(() => expect(result.current).toBe(dataA));
    const before = renders.length;
    rerender({ game: "B.sdz" });
    expect(renders[before]).toBeNull();
  });
});

describe("useUnitsyncUnitModel", () => {
  it("returns no model and loading on the first render for a new unit", async () => {
    bindings.unitsyncUnitModels.mockResolvedValueOnce({
      models: { a: { file: "a.bin" } },
    });
    bindings.unitsyncUnitModels.mockReturnValueOnce(never());
    const { result, rerender, renders } = recorded(
      ({ object }: { object: string }) =>
        useUnitsyncUnitModel("/engine", dir, "A.sdz", object),
      { object: "a" },
    );
    await waitFor(() => expect(result.current.model).not.toBeNull());
    const before = renders.length;
    rerender({ object: "b" });
    expect(renders[before].model).toBeNull();
    expect(renders[before].loading).toBe(true);
    expect(renders[before].failed).toBe(false);
  });
});

describe("useUnitsyncArchiveTree", () => {
  it("returns no tree and loading on the first render for a new archive", async () => {
    const treeA = { entries: [], errors: [] };
    bindings.unitsyncArchiveTree.mockResolvedValueOnce(treeA);
    bindings.unitsyncArchiveTree.mockReturnValueOnce(never());
    const { result, rerender, renders } = recorded(
      ({ archive }: { archive: string }) =>
        useUnitsyncArchiveTree("/engine", dir, archive),
      { archive: "A.sdz" },
    );
    await waitFor(() => expect(result.current.tree).toBe(treeA));
    const before = renders.length;
    rerender({ archive: "B.sdz" });
    expect(renders[before].tree).toBeNull();
    expect(renders[before].loading).toBe(true);
  });

  it("shows a listed archive again at once when the next one never finished", async () => {
    const treeA = { entries: [], errors: [] };
    bindings.unitsyncArchiveTree.mockResolvedValueOnce(treeA);
    bindings.unitsyncArchiveTree.mockReturnValueOnce(never());
    const { result, rerender } = recorded(
      ({ archive }: { archive: string }) =>
        useUnitsyncArchiveTree("/engine", dir, archive),
      { archive: "A.sdz" },
    );
    await waitFor(() => expect(result.current.tree).toBe(treeA));
    rerender({ archive: "B.sdz" });
    expect(result.current.loading).toBe(true);
    rerender({ archive: "A.sdz" });
    expect(result.current).toEqual({ tree: treeA, loading: false });
  });

  it("is not loading when the archive goes away before it was listed", () => {
    bindings.unitsyncArchiveTree.mockReturnValueOnce(never());
    const { result, rerender } = recorded(
      ({ archive }: { archive?: string }) =>
        useUnitsyncArchiveTree("/engine", dir, archive),
      { archive: "A.sdz" } as { archive?: string },
    );
    expect(result.current.loading).toBe(true);
    rerender({ archive: undefined });
    expect(result.current).toEqual({ tree: null, loading: false });
  });
});

describe("useUnitsyncArchiveFile", () => {
  it("returns no file and loading on the first render for a new file", async () => {
    const fileA = { kind: "text", text: "a" };
    bindings.unitsyncArchiveFile.mockResolvedValueOnce(fileA);
    bindings.unitsyncArchiveFile.mockReturnValueOnce(never());
    const { result, rerender, renders } = recorded(
      ({ file }: { file: string }) =>
        useUnitsyncArchiveFile("/engine", dir, "A.sdz", file),
      { file: "a.txt" },
    );
    await waitFor(() => expect(result.current.data).toBe(fileA));
    const before = renders.length;
    rerender({ file: "b.txt" });
    expect(renders[before].data).toBeNull();
    expect(renders[before].loading).toBe(true);
  });

  it("shows a read file again at once when the next one never finished", async () => {
    const fileA = { kind: "text", text: "a" };
    bindings.unitsyncArchiveFile.mockResolvedValueOnce(fileA);
    bindings.unitsyncArchiveFile.mockReturnValueOnce(never());
    const { result, rerender } = recorded(
      ({ file }: { file: string }) =>
        useUnitsyncArchiveFile("/engine", dir, "A.sdz", file),
      { file: "a.txt" },
    );
    await waitFor(() => expect(result.current.data).toBe(fileA));
    rerender({ file: "b.txt" });
    expect(result.current.loading).toBe(true);
    rerender({ file: "a.txt" });
    expect(result.current).toEqual({ data: fileA, loading: false });
  });
});

describe("useUnitsyncMinimap", () => {
  it("returns no image and loading on the first render for a new map", async () => {
    bindings.unitsyncMinimap.mockResolvedValueOnce({
      dataUrl: "data:image/png;base64,AAAA",
      startPositions: [{ x: 1, z: 2 }],
      widthElmos: 8192,
      heightElmos: 4096,
    });
    bindings.unitsyncMinimap.mockReturnValueOnce(never());
    const { result, rerender, renders } = recorded(
      ({ map }: { map: string }) => useUnitsyncMinimap("/engine", dir, map),
      { map: "A" },
    );
    await waitFor(() => expect(result.current.url).not.toBeNull());
    expect(result.current.startPositions).toHaveLength(1);
    expect(result.current.widthElmos).toBe(8192);
    expect(result.current.heightElmos).toBe(4096);
    const before = renders.length;
    rerender({ map: "B" });
    expect(renders[before].url).toBeNull();
    expect(renders[before].startPositions).toEqual([]);
    expect(renders[before].widthElmos).toBeUndefined();
    expect(renders[before].heightElmos).toBeUndefined();
    expect(renders[before].appearance).toBeNull();
    expect(renders[before].loading).toBe(true);
  });
});

describe.each([
  ["useUnitsyncHeightmap", useUnitsyncHeightmap, bindings.unitsyncHeightmap],
  [
    "useUnitsyncHeightField",
    useUnitsyncHeightField,
    bindings.unitsyncHeightField,
  ],
  ["useUnitsyncMetalField", useUnitsyncMetalField, bindings.unitsyncMetalField],
  ["useUnitsyncMetalmap", useUnitsyncMetalmap, bindings.unitsyncMetalmap],
])("%s", (_name, useAsset, binding) => {
  it("returns no data, no url and loading on the first render for a new map", async () => {
    const answerA = { dataUrl: "data:image/png;base64,AAAA", errors: [] };
    binding.mockResolvedValueOnce(answerA);
    binding.mockReturnValueOnce(never());
    const { result, rerender, renders } = recorded(
      ({ map }: { map: string }) => useAsset("/engine", dir, map),
      { map: "A" },
    );
    await waitFor(() => expect(result.current.url).not.toBeNull());
    expect(result.current.data).toBe(answerA);
    const before = renders.length;
    rerender({ map: "B" });
    for (const render of renders.slice(before)) {
      expect(render.data).toBeNull();
      expect(render.url).toBeNull();
      expect(render.error).toBeNull();
    }
    expect(renders[before].loading).toBe(true);
  });

  it("returns nothing and not loading on the first render when the map goes away", async () => {
    binding.mockResolvedValue({ dataUrl: "data:image/png;base64,AAAA" });
    const { result, rerender, renders } = recorded(
      ({ map }: { map?: string }) => useAsset("/engine", dir, map),
      { map: "A" } as { map?: string },
    );
    await waitFor(() => expect(result.current.url).not.toBeNull());
    const before = renders.length;
    rerender({ map: undefined });
    expect(renders[before].data).toBeNull();
    expect(renders[before].url).toBeNull();
    expect(renders[before].loading).toBe(false);
  });

  it("drops the old map's error on the first render for a new map", async () => {
    binding.mockResolvedValueOnce({ errors: ["no such map"] });
    binding.mockReturnValueOnce(never());
    const { result, rerender, renders } = recorded(
      ({ map }: { map: string }) => useAsset("/engine", dir, map),
      { map: "A" },
    );
    await waitFor(() => expect(result.current.error).toBe("no such map"));
    const before = renders.length;
    rerender({ map: "B" });
    expect(renders[before].error).toBeNull();
    expect(renders[before].data).toBeNull();
  });
});

describe("useUnitsyncMapSkybox", () => {
  it("returns no skybox and loading on the first render for a new map", async () => {
    bindings.unitsyncMapSkybox.mockResolvedValueOnce({
      dataUrl: "data:application/octet-stream;base64,AAAA",
    });
    bindings.unitsyncMapSkybox.mockReturnValueOnce(never());
    const { result, rerender, renders } = recorded(
      ({ map }: { map: string }) => useUnitsyncMapSkybox("/engine", dir, map),
      { map: "A" },
    );
    await waitFor(() => expect(result.current.dataUrl).not.toBeNull());
    const before = renders.length;
    rerender({ map: "B" });
    for (const render of renders.slice(before)) {
      expect(render.dataUrl).toBeNull();
    }
    expect(renders[before].loading).toBe(true);
  });

  it("returns a cached skybox for a map seen before without showing the old one first", async () => {
    bindings.unitsyncMapSkybox.mockResolvedValueOnce({ dataUrl: "data:A" });
    bindings.unitsyncMapSkybox.mockResolvedValueOnce({ dataUrl: "data:B" });
    const { result, rerender, renders } = recorded(
      ({ map }: { map: string }) => useUnitsyncMapSkybox("/engine", dir, map),
      { map: "A" },
    );
    await waitFor(() => expect(result.current.dataUrl).toBe("data:A"));
    rerender({ map: "B" });
    await waitFor(() => expect(result.current.dataUrl).toBe("data:B"));
    const before = renders.length;
    rerender({ map: "A" });
    expect(renders[before].dataUrl).toBeNull();
    await waitFor(() => expect(result.current.dataUrl).toBe("data:A"));
  });
});

describe("the game page's build picture request", () => {
  it("never pairs a new game with the old game's start units", async () => {
    const side = (startUnit: string) => ({ name: startUnit, startUnit });
    bindings.unitsyncGameInfo.mockResolvedValueOnce({
      ...gameInfoA,
      sides: [side("armcom")],
    });
    bindings.unitsyncGameInfo.mockResolvedValueOnce({
      ...gameInfoA,
      checksum: "b",
      sides: [side("corcom")],
    });
    bindings.unitsyncUnitBuildpics.mockResolvedValue({ units: {}, errors: [] });
    // Mirrors GameDetailPage: start units come from the game info.
    const page = ({ game }: { game: string }) => {
      const { info } = useUnitsyncGameInfo("/engine", dir, game);
      const startUnits = (info?.sides ?? []).map((s) => s.startUnit as string);
      return useUnitsyncUnitBuildpics("/engine", dir, game, startUnits);
    };
    const { rerender } = renderHook(page, { initialProps: { game: "A.sdz" } });
    await waitFor(() =>
      expect(bindings.unitsyncUnitBuildpics).toHaveBeenCalledTimes(1),
    );
    rerender({ game: "B.sdz" });
    await waitFor(() =>
      expect(bindings.unitsyncUnitBuildpics).toHaveBeenCalledTimes(2),
    );
    const asked = bindings.unitsyncUnitBuildpics.mock.calls.map(
      ([args]) => `${args.gameArchive}:${args.units.join(",")}`,
    );
    expect(asked).toEqual(["A.sdz:armcom", "B.sdz:corcom"]);
  });
});
