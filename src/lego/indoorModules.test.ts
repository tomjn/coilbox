import * as THREE from "three";
import { describe, expect, it } from "vitest";
import definitions from "../../src-tauri/indoorpieces/defs.json";
import { resolveConnections } from "./connectors";
import { indoorModules } from "./indoorModules";
import { featureName, INDOOR_PIECES } from "./indoorPieces";
import { newProject, parseLegoProjectJson } from "./model";
import { categoriesInUse, filterModules } from "./moduleFilter";
import { insertModule } from "./moduleMount";
import type { LoadedPack } from "./pack";
import { bakedPieces, buildS3o, unitBounds } from "./s3oBuild";
import { isBuiltInModule, starterModules } from "./starterModules";
import { bundledPack, INDOOR } from "./testPack";

const pack = bundledPack(INDOOR);
const modules = indoorModules(pack);

describe("the indoor pieces as compound parts", () => {
  it("are all there with the indoor library, and none with the first one", () => {
    expect(modules.map(({ id }) => id)).toEqual(
      INDOOR_PIECES.map(({ name }) => `builtin.indoor.${name}`),
    );
    expect(modules.every(isBuiltInModule)).toBe(true);
    expect(indoorModules(bundledPack())).toEqual([]);
  });

  it("leave out one whose parts the library does not all have", () => {
    const byId = new Map(pack.byId);
    byId.delete("console-desk-44");
    const less: LoadedPack = { ...pack, byId };
    expect(modules.length - indoorModules(less).length).toBe(2);
  });

  it("are not among the modules that the generator picks from", () => {
    expect(starterModules(bundledPack())).toHaveLength(9);
    for (const module of starterModules(bundledPack()))
      expect(module.id).not.toMatch(/^builtin\.indoor\./);
  });

  it("have the categories that an author looks for", () => {
    expect(categoriesInUse(modules)).toEqual([
      "Deck edge",
      "Door",
      "Floor",
      "Hull",
      "Metal",
      "Outside",
      "Prop",
      "Roof",
      "Wall",
    ]);
  });

  it("give the doors alone for a search for a door", () => {
    const found = filterModules(modules, "door", null);
    expect(found.length).toBeGreaterThan(0);
    expect(new Set(found.map((module) => module.category))).toEqual(
      new Set(["Door"]),
    );
  });

  it("are documents that coilbox reads back as they are", () => {
    for (const module of modules)
      expect(parseLegoProjectJson(JSON.stringify(module)), module.name).toEqual(
        module,
      );
  });

  it("have the size and the place of their feature", () => {
    const defs = definitions as unknown as Record<
      string,
      { collisionvolumescales?: number[] }
    >;
    let compared = 0;
    for (const [k, module] of modules.entries()) {
      const { name, open, vent } = INDOOR_PIECES[k];
      const size = defs[featureName(name)].collisionvolumescales;
      // An open piece and a vent have no box of their own size.
      if (open || vent || !size) continue;
      const bounds = unitBounds(module, pack, null);
      for (const [axis, v] of [
        bounds.sizeX,
        bounds.sizeY,
        bounds.sizeZ,
      ].entries())
        expect(Math.abs(v - size[axis]), name).toBeLessThan(0.01);
      compared++;
    }
    expect(compared).toBeGreaterThan(100);
  });

  it("turn and move as one, and go into a unit by their mount", () => {
    const unit = newProject({
      id: "unit",
      rootPieceId: "root",
      name: "base",
      packId: pack.manifest.id,
      packVersion: pack.manifest.version,
      now: "2026-12-30T00:00:00.000Z",
    });
    let n = 0;
    for (const module of modules) {
      expect(module.mount, module.name).toBeDefined();
      const { project } = insertModule(
        unit,
        module,
        "root",
        () => `new${n++}`,
        pack,
      );
      expect(project.pieces).toHaveLength(module.pieces.length + 1);
      expect(resolveConnections(project, pack).broken).toEqual([]);
      const [own, inUnit] = [module, project].map((document) =>
        unitBounds(document, pack, null),
      );
      expect(
        [own.sizeX, own.sizeY, own.sizeZ].map((v) => v.toFixed(2)).sort(),
        module.name,
      ).toEqual(
        [inUnit.sizeX, inUnit.sizeY, inUnit.sizeZ]
          .map((v) => v.toFixed(2))
          .sort(),
      );
    }
  });

  it("export with every face the right way out, the mirrored parts too", () => {
    const corner = modules.find(({ id }) => id.endsWith("corner-in-o90"));
    if (!corner) throw new Error("no corner");
    expect(buildS3o(corner, pack, null, { texture1: "a.png" })).not.toBeNull();
    for (const { vertices, indices } of bakedPieces(
      corner,
      pack,
      null,
    ).pieces.values())
      for (let k = 0; k < indices.length; k += 3) {
        const [a, b, c] = [0, 1, 2].map((q) => vertices[indices[k + q]]);
        const at = new THREE.Vector3(...a.pos);
        const out = new THREE.Vector3(...b.pos)
          .sub(at)
          .cross(new THREE.Vector3(...c.pos).sub(at));
        expect(out.dot(new THREE.Vector3(...a.normal))).toBeGreaterThan(0);
      }
  });
});
