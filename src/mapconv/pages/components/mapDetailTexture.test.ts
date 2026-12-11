import { describe, expect, it, vi } from "vitest";

vi.mock("@/content/bindings", () => ({ unitsyncMapTexture: vi.fn() }));
vi.mock("../../bindings", () => ({ mcReadMapTexture: vi.fn() }));
vi.mock("@/play/config", () => ({ usePreferredTarget: () => ({}) }));

import {
  DEFAULT_SPLAT_CHANNELS,
  DETAIL_TEX_RES,
  detailTiling,
  type MapTextureReads,
  resolveMapSplats,
  resolveMapTexture,
} from "./mapDetailTexture";

const OWN = "data:image/png;base64,own";
const ENGINE = "data:image/png;base64,engine";

function reads(
  folder: string | null | Error,
  unitsync: string | null | Error,
): MapTextureReads & {
  folder: ReturnType<typeof vi.fn>;
  unitsync: ReturnType<typeof vi.fn>;
} {
  const answer = (v: string | null | Error) => () =>
    v instanceof Error
      ? Promise.reject(v)
      : Promise.resolve(
          v === null ? { errors: [] } : { dataUrl: v, errors: [] },
        );
  return {
    folder: vi.fn(answer(folder)),
    unitsync: vi.fn(answer(unitsync)),
  } as never;
}

const engine = { enginePath: "/engine", dataDir: "/data" };

describe("detailTiling", () => {
  it("repeats the texture once every 50 elmos, as the engine does", () => {
    expect(DETAIL_TEX_RES).toBe(0.02);
    expect(1 / DETAIL_TEX_RES).toBe(50);
    // A 16 by 8 map is 8192 by 4096 elmos.
    expect(detailTiling(8192, 4096)).toEqual([163.84, 81.92]);
  });
});

describe("resolveMapTexture", () => {
  it("reads an installed map's texture through unitsync by its name", async () => {
    const r = reads(null, OWN);
    await expect(
      resolveMapTexture("detailTex", { ...engine, mapName: "Tumult" }, r),
    ).resolves.toBe(OWN);
    expect(r.unitsync).toHaveBeenCalledWith({
      ...engine,
      mapName: "Tumult",
      resource: "detailTex",
    });
    expect(r.folder).not.toHaveBeenCalled();
  });

  it("prefers a map folder's own texture", async () => {
    const r = reads(OWN, ENGINE);
    await expect(
      resolveMapTexture("detailTex", { ...engine, folder: "/maps/x" }, r),
    ).resolves.toBe(OWN);
    expect(r.folder).toHaveBeenCalledWith({
      path: "/maps/x",
      resource: "detailTex",
    });
    expect(r.unitsync).not.toHaveBeenCalled();
  });

  it("asks for the engine's default when the folder names none", async () => {
    const r = reads(null, ENGINE);
    await expect(
      resolveMapTexture("detailTex", { ...engine, folder: "/maps/x" }, r),
    ).resolves.toBe(ENGINE);
    // No map name, so the worker reads the base content's texture.
    expect(r.unitsync).toHaveBeenCalledWith({
      ...engine,
      resource: "detailTex",
    });
  });

  it("treats a failed folder read as nothing found", async () => {
    const r = reads(new Error("gone"), ENGINE);
    await expect(
      resolveMapTexture("detailTex", { ...engine, folder: "/maps/x" }, r),
    ).resolves.toBe(ENGINE);
  });

  it("is null when nothing reads, so the preview draws its own grain", async () => {
    await expect(
      resolveMapTexture(
        "detailTex",
        { ...engine, mapName: "Tumult" },
        reads(null, new Error("worker died")),
      ),
    ).resolves.toBeNull();
    await expect(
      resolveMapTexture(
        "detailTex",
        { folder: "/maps/x" },
        reads(null, ENGINE),
      ),
    ).resolves.toBeNull();
  });
});

/** Unitsync reads answering per resource, as the worker does for an
 *  installed map. A resource left out reads as nothing. */
function unitsyncReads(
  answers: Record<string, Record<string, unknown>>,
): MapTextureReads {
  return {
    folder: vi.fn(() => Promise.resolve({})),
    unitsync: vi.fn(({ resource }: { resource: string }) =>
      Promise.resolve({ errors: [], ...answers[resource] }),
    ),
  } as never;
}

const PATTERNS = "data:image/png;base64,patterns";
const DISTRIBUTION = "data:image/png;base64,distribution";
const CHANNELS = {
  texScales: [0.004, 0.007, 0.003, 0.0018],
  texMults: [0.4, 0.4, 0.65, 0.9],
};
const map = { ...engine, mapName: "Green River Confluence v10" };

const colourOnly = (
  detailSrc: string,
  distribution: { src: string } & typeof CHANNELS,
) => ({
  colour: { detailSrc, distribution },
  normals: null,
  detailNormalSrc: null,
});

describe("resolveMapSplats", () => {
  it("pairs the map's patterns with its distribution and splats table", async () => {
    const r = unitsyncReads({
      splatDetailTex: { dataUrl: PATTERNS },
      splatDistrTex: { dataUrl: DISTRIBUTION, splats: CHANNELS },
    });
    await expect(resolveMapSplats(map, r)).resolves.toEqual(
      colourOnly(PATTERNS, { src: DISTRIBUTION, ...CHANNELS }),
    );
  });

  it("is null with only the patterns, so the plain detail texture stays", async () => {
    const r = unitsyncReads({ splatDetailTex: { dataUrl: PATTERNS } });
    await expect(resolveMapSplats(map, r)).resolves.toBeNull();
  });

  it("is null with only the distribution", async () => {
    const r = unitsyncReads({
      splatDistrTex: { dataUrl: DISTRIBUTION, splats: CHANNELS },
    });
    await expect(resolveMapSplats(map, r)).resolves.toBeNull();
  });

  it("takes the engine's defaults when the read carries no splats table", async () => {
    expect(DEFAULT_SPLAT_CHANNELS).toEqual({
      texScales: [0.02, 0.02, 0.02, 0.02],
      texMults: [1, 1, 1, 1],
    });
    const r = unitsyncReads({
      splatDetailTex: { dataUrl: PATTERNS },
      splatDistrTex: { dataUrl: DISTRIBUTION },
    });
    await expect(resolveMapSplats(map, r)).resolves.toEqual(
      colourOnly(PATTERNS, { src: DISTRIBUTION, ...DEFAULT_SPLAT_CHANNELS }),
    );
  });

  it("reads a map folder's own splats table", async () => {
    const r = {
      folder: vi.fn(({ resource }: { resource: string }) =>
        Promise.resolve(
          resource === "splatDistrTex"
            ? { dataUrl: DISTRIBUTION, splats: CHANNELS }
            : resource === "splatDetailTex"
              ? { dataUrl: PATTERNS }
              : {},
        ),
      ),
      unitsync: vi.fn(),
    } as never as MapTextureReads;
    await expect(resolveMapSplats({ folder: "/maps/x" }, r)).resolves.toEqual(
      colourOnly(PATTERNS, { src: DISTRIBUTION, ...CHANNELS }),
    );
  });
});

const normal = (n: number) => `data:image/png;base64,normal${n}`;
const NORMAL_MAP = "data:image/png;base64,detailNormalTex";

describe("resolveMapSplats with detail normals", () => {
  it("reads one texture per slot the map lists, up to four", async () => {
    for (const count of [1, 2, 3, 4]) {
      const answers: Record<string, Record<string, unknown>> = {
        splatDistrTex: {
          dataUrl: DISTRIBUTION,
          splats: CHANNELS,
          detailNormals: { count, alpha: false },
        },
      };
      for (let i = 1; i <= count; i++)
        answers[`splatDetailNormalTex${i}`] = { dataUrl: normal(i) };
      const r = unitsyncReads(answers);
      await expect(resolveMapSplats(map, r)).resolves.toEqual({
        colour: null,
        normals: {
          normalSrcs: Array.from({ length: count }, (_, i) => normal(i + 1)),
          alpha: false,
          distribution: { src: DISTRIBUTION, ...CHANNELS },
        },
        detailNormalSrc: null,
      });
      expect(r.unitsync).not.toHaveBeenCalledWith(
        expect.objectContaining({
          resource: `splatDetailNormalTex${count + 1}`,
        }),
      );
    }
  });

  it("carries the alpha flag on and off", async () => {
    for (const alpha of [true, false]) {
      const r = unitsyncReads({
        splatDistrTex: {
          dataUrl: DISTRIBUTION,
          detailNormals: { count: 1, alpha },
        },
        splatDetailNormalTex1: { dataUrl: normal(1) },
      });
      const splats = await resolveMapSplats(map, r);
      expect(splats?.normals?.alpha).toBe(alpha);
    }
  });

  it("wins over colour splats, which are then not read", async () => {
    const r = unitsyncReads({
      splatDetailTex: { dataUrl: PATTERNS },
      splatDistrTex: {
        dataUrl: DISTRIBUTION,
        detailNormals: { count: 1, alpha: true },
      },
      splatDetailNormalTex1: { dataUrl: normal(1) },
    });
    const splats = await resolveMapSplats(map, r);
    expect(splats?.colour).toBeNull();
    expect(splats?.normals?.normalSrcs).toEqual([normal(1)]);
    expect(r.unitsync).not.toHaveBeenCalledWith(
      expect.objectContaining({ resource: "splatDetailTex" }),
    );
  });

  it("keeps a slot whose file will not read, and a distribution that will not", async () => {
    const r = unitsyncReads({
      splatDistrTex: { detailNormals: { count: 2, alpha: false } },
      splatDetailNormalTex2: { dataUrl: normal(2) },
    });
    await expect(resolveMapSplats(map, r)).resolves.toEqual({
      colour: null,
      normals: {
        normalSrcs: [null, normal(2)],
        alpha: false,
        distribution: { src: null, ...DEFAULT_SPLAT_CHANNELS },
      },
      detailNormalSrc: null,
    });
  });

  it("reads the detail normal texture with or without splats", async () => {
    const r = unitsyncReads({ detailNormalTex: { dataUrl: NORMAL_MAP } });
    await expect(resolveMapSplats(map, r)).resolves.toEqual({
      colour: null,
      normals: null,
      detailNormalSrc: NORMAL_MAP,
    });
  });
});
