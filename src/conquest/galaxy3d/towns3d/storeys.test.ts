import type * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ELMO, STOREY } from "../landmarks/facade";
import { townPalette } from "../landmarks/palettes";
import type { Placed } from "./buildingDetail";
import { buildModel } from "./buildings";
import { OPEN_TOWN } from "./openTown";
import { OPEN_TOWN_DETAIL } from "./openTownDetail";
import { OPEN_TOWN_TALL } from "./openTownTall";
import { column, rect } from "./parts";
import { snapToStoreys, storeyLevels } from "./storeys";

const part = (
  finish: Placed["finish"],
  y0: number,
  y1: number,
  w = 0.2,
): Placed => ({ g: column(rect(w, w), y0, y1), finish });

const span = (g: THREE.BufferGeometry) => {
  g.computeBoundingBox();
  const b = g.boundingBox as THREE.Box3;
  return [b.min.y, b.max.y];
};

describe("storey snap", () => {
  const h = 0.375;
  const wall = part("wall", 0, 0.6 * h);
  const plate = part("alt", 0.6 * h, 0.62 * h, 0.1);

  it("puts a storey-tall part's top on the storey grid", () => {
    const map = storeyLevels([wall, plate], h);
    const top = map(0.6 * h) / STOREY;
    expect(top).toBeCloseTo(Math.round(top), 6);
  });

  it("keeps a thin plate on the part it sits on", () => {
    const placed = [part("wall", 0, 0.6 * h), part("alt", 0.6 * h, 0.62 * h)];
    snapToStoreys(placed, h);
    expect(span(placed[1].g)[0]).toBeCloseTo(span(placed[0].g)[1], 9);
  });

  it("keeps the model's own height", () => {
    const map = storeyLevels([wall, plate], h);
    expect(map(h)).toBeCloseTo(h, 9);
    expect(map(0)).toBe(0);
  });

  it("leaves a model with no storey-tall part alone", () => {
    const thin = [part("wall", 0, 0.5 * STOREY), part("alt", 0.5 * STOREY, h)];
    const map = storeyLevels([thin[0]], h);
    for (const y of [0, 0.1, 0.3 * STOREY, h]) expect(map(y)).toBeCloseTo(y, 9);
  });

  it("lifts a mass that starts just off the ground to the first floor", () => {
    const map = storeyLevels(
      [part("ribs", 0.4 * STOREY, 3 * STOREY)],
      4 * STOREY,
    );
    // Positions are float32, so the level is read to 6 places.
    expect(map(0.4 * STOREY)).toBeCloseTo(STOREY, 6);
  });

  it("lets a dark band round a mass cover a whole storey, not part of a window row", () => {
    const ring = part("dark", 6.5 * STOREY, 6.5 * STOREY + 31 * ELMO);
    const map = storeyLevels([part("wall", 0, 10 * STOREY), ring], 12 * STOREY);
    const lo = map(6.5 * STOREY) / STOREY;
    const hi = map(6.5 * STOREY + 31 * ELMO) / STOREY;
    expect(lo).toBeCloseTo(Math.round(lo), 6);
    expect(hi - lo).toBeCloseTo(1, 6);
  });

  it("counts a dark band exactly the spandrel's height as thin", () => {
    const y = 9.2 * STOREY;
    const ring = part("dark", y, y + 24 * ELMO);
    const map = storeyLevels([part("wall", 0, 12 * STOREY), ring], 14 * STOREY);
    expect(map(y + 24 * ELMO) - map(y)).toBeCloseTo(24 * ELMO, 6);
  });

  it("sets a thin dark band in the spandrel under a floor line", () => {
    const y = 9.2 * STOREY;
    const ring = part("dark", y, y + 20 * ELMO);
    const map = storeyLevels([part("wall", 0, 12 * STOREY), ring], 14 * STOREY);
    const floor = Math.round(map(y) / STOREY + 10 / 48) * STOREY;
    expect(map(y)).toBeCloseTo(floor - 10 * ELMO, 6);
    expect(map(y + 20 * ELMO) - map(y)).toBeCloseTo(20 * ELMO, 6);
  });

  it("keeps levels in order when two of them round to one storey", () => {
    // Two storey-tall parts whose tops are a fifth of a storey apart.
    const placed = [
      part("wall", 0, 2.1 * STOREY),
      part("ribs", 0, 2.3 * STOREY),
      part("alt", 2.3 * STOREY, 2.4 * STOREY),
    ];
    const map = storeyLevels(placed, 4 * STOREY);
    let last = -1;
    for (let i = 0; i <= 400; i++) {
      const y = map((i / 400) * 4 * STOREY);
      expect(y).toBeGreaterThan(last);
      last = y;
    }
  });

  it.each([...OPEN_TOWN, ...OPEN_TOWN_TALL, ...OPEN_TOWN_DETAIL])(
    "stands $id from the ground to a whole storey",
    (m) => {
      const g = buildModel(m, 0.5, 0.5, townPalette(), "close");
      const [lo, hi] = span(g);
      expect(lo).toBeCloseTo(0, 6);
      expect(hi).toBeCloseTo(m.height, 6);
      const storeys = m.height / STOREY;
      expect(Math.abs(storeys - Math.round(storeys))).toBeLessThan(1e-6);
    },
  );
});
