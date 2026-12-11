import { describe, expect, it } from "vitest";
import { townPalette } from "../landmarks/palettes";
import { BUILDINGS, buildModel, modelsFor } from "./buildings";
import { dress, LIVERIES } from "./liveries";

describe("building inventory", () => {
  it("gives every model a unique id", () => {
    const ids = BUILDINGS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(BUILDINGS)("stands $id on the ground inside its footprint", (m) => {
    const g = buildModel(m, 0.5, 0.3, townPalette());
    g.computeBoundingBox();
    const b = g.boundingBox as NonNullable<typeof g.boundingBox>;
    expect(b.min.y).toBeCloseTo(0, 6);
    expect(b.max.y).toBeCloseTo(m.height, 6);
    expect(b.min.x).toBeGreaterThanOrEqual(-0.25 - 1e-6);
    expect(b.max.x).toBeLessThanOrEqual(0.25 + 1e-6);
    expect(b.min.z).toBeGreaterThanOrEqual(-0.15 - 1e-6);
    expect(b.max.z).toBeLessThanOrEqual(0.15 + 1e-6);
  });

  it("lays the court's lawn low, inside a stone kerb", () => {
    const court = BUILDINGS.find((m) => m.id === "court");
    if (!court) throw new Error("no court");
    const g = buildModel(court, 0.21, 0.21, townPalette(), "close");
    const pos = g.getAttribute("position");
    const kind = g.getAttribute("kind");
    let lawn = 0;
    let top = 0;
    for (let i = 0; i < pos.count; i++)
      if (kind.getX(i) === 2) {
        lawn++;
        top = Math.max(top, pos.getY(i));
      }
    expect(lawn).toBeGreaterThan(0);
    expect(top).toBeLessThanOrEqual(4 / 512 + 1e-6);
  });

  it("glazes the atrium's sloped hall under a glass livery", () => {
    const atrium = BUILDINGS.find((m) => m.id === "atrium");
    if (!atrium) throw new Error("no atrium");
    const g = buildModel(atrium, 0.21, 0.21, townPalette(), "close");
    const strip = LIVERIES.find((l) => l.id === "strip-glass");
    if (!strip) throw new Error("no strip-glass");
    dress(g, 1, strip);
    const nor = g.getAttribute("normal");
    const kind = g.getAttribute("kind");
    let glazed = 0;
    for (let i = 0; i < nor.count; i++)
      if (nor.getY(i) > 0.2 && nor.getY(i) < 0.5 && kind.getX(i) === 3)
        glazed++;
    expect(glazed).toBeGreaterThan(0);
  });

  it("has a single-lot model for an open town", () => {
    expect(
      modelsFor("organic").some((m) => m.lots[0] === 1 && m.lots[1] === 1),
    ).toBe(true);
  });

  it("leaves a sealed outpost's structures to their own inventory", () => {
    expect(modelsFor("sealed")).toEqual([]);
  });
});
