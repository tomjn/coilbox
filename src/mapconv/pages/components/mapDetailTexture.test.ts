import { describe, expect, it, vi } from "vitest";

vi.mock("@/content/bindings", () => ({ unitsyncMapTexture: vi.fn() }));
vi.mock("../../bindings", () => ({ mcReadMapTexture: vi.fn() }));
vi.mock("@/play/config", () => ({ usePreferredTarget: () => ({}) }));

import {
  DETAIL_TEX_RES,
  detailTiling,
  type MapTextureReads,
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
