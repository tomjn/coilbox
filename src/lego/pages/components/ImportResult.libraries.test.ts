/** Which parts library a model that coilbox exported comes back in (#7490). */

import { afterEach, expect, it, vi } from "vitest";

import { twoLibraries } from "../../fixtures/secondLibrary";
import { newProject } from "../../model";
import type { LoadedPack } from "../../pack";
import { buildS3o } from "../../s3oBuild";

const answers = vi.hoisted(() => ({ model: {} as unknown }));
vi.mock("../../bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../bindings")>()),
  legoReadS3o: async () => answers.model,
}));
vi.mock("../../pack", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../pack")>()),
  loadLibraries: async () => twoLibraries(),
}));

import { readModel } from "./ImportResult";

const { all } = twoLibraries();

/** A unit of one part of this library, as its export reads back. */
function exported(pack: LoadedPack, texture1: string) {
  const project = newProject({
    id: "unit",
    rootPieceId: "base",
    name: "bay",
    packId: pack.manifest.id,
    packVersion: "1",
    now: "2026-12-30T00:00:00Z",
  });
  const [root] = project.pieces;
  const part = { ...root, id: "a", name: "a", parentId: "base" };
  const built = buildS3o(
    { ...project, pieces: [root, { ...part, partId: pack.parts[0].id }] },
    pack,
    null,
    { texture1 },
  );
  // The file holds 32 bit floats, and that is all a write and a read change.
  return JSON.parse(JSON.stringify(built), (_key, value: unknown) =>
    typeof value === "number" ? Math.fround(value) : value,
  );
}

afterEach(() => vi.clearAllMocks());

it.each([
  ["coilbox_indoor.png", "coilbox-indoor"],
  ["renamed.png", "coilbox-indoor"],
])("recovers an indoor model that names %s", async (texture, packId) => {
  const indoor = all[1];
  if (!indoor) throw new Error("no second library");
  answers.model = exported(indoor, texture);
  const stage = await readModel({ path: "/x/bay.s3o" });
  if (stage.state !== "recovered") throw new Error(stage.state);
  expect(stage.recovery.project.packId).toBe(packId);
  expect(stage.atlases[0].tex1).toBe("indoor.png");
});

it("recovers a model of the first library that names an unknown picture", async () => {
  answers.model = exported(all[0], "renamed.png");
  const stage = await readModel({ path: "/x/bay.s3o" });
  if (stage.state !== "recovered") throw new Error(stage.state);
  expect(stage.recovery.project.packId).toBe(all[0].manifest.id);
});
