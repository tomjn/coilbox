import { describe, expect, it } from "vitest";
import { STOREY } from "../landmarks/facade";
import { townPalette } from "../landmarks/palettes";
import { BUILDINGS, buildModel } from "./buildings";
import { dress, LIVERIES, liveryFor } from "./liveries";
import { model } from "./openTown";
import { column, rect } from "./parts";

/** Whether a vertex's openings value has windows: 1 punched or 2 ribbon. */
const glazing = (o: number) => o > 0.5 && o < 2.5;

const livery = (id: string) => {
  const found = LIVERIES.find((l) => l.id === id);
  if (!found) throw new Error(`no livery ${id}`);
  return found;
};

const tower = () => {
  const model = BUILDINGS.find((m) => m.id === "tower");
  if (!model) throw new Error("no tower");
  return buildModel(model, 0.21, 0.21, townPalette());
};

/** How many vertices of each kind a geometry has. */
const kinds = (g: ReturnType<typeof tower>) => {
  const out = new Map<number, number>();
  const kind = g.getAttribute("kind");
  for (let i = 0; i < kind.count; i++)
    out.set(kind.getX(i), (out.get(kind.getX(i)) ?? 0) + 1);
  return out;
};

describe("liveries", () => {
  it("deals out every livery a tower's height allows", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i++) seen.add(liveryFor(i / 1000, 1.2).id);
    const allowed = LIVERIES.filter(
      (l) => (l.from ?? 0) <= 1.2 && (l.to ?? 9) >= 1.2,
    );
    expect([...seen].sort()).toEqual(allowed.map((l) => l.id).sort());
  });

  it("matches liveries to a model's height before the snap to storeys", () => {
    const block = BUILDINGS.find((m) => m.id === "block");
    expect(block?.height).toBeLessThan(0.5);
    expect(block?.liveryHeight).toBe(0.5);
  });

  it("keeps glass off low buildings and red brick off towers", () => {
    for (let i = 0; i < 1000; i++) {
      expect(liveryFor(i / 1000, 0.18).wall.kind).not.toBe(3);
      expect(liveryFor(i / 1000, 2.4).wall.kind).not.toBe(1);
      expect(liveryFor(i / 1000, 2.4).alt.kind).not.toBe(1);
    }
    expect(liveryFor(0.999999, 3.6)).toBeDefined();
  });

  it("turns a tower's walls to glass and leaves its roofs and trim", () => {
    const plain = tower();
    const glass = tower();
    dress(glass, 1, livery("blue-glass"));
    const before = kinds(plain);
    const after = kinds(glass);
    expect(after.get(3)).toBeGreaterThan(0);
    // The dark band and the darker cast of the podium and head are not glass.
    expect(after.get(13)).toBe(before.get(13));
    expect(after.get(5)).toBe(before.get(5));
    // Some of the walls' own kind is left: their upward faces.
    expect(after.get(8)).toBeGreaterThan(0);
    const kind = glass.getAttribute("kind");
    const normal = glass.getAttribute("normal");
    for (let i = 0; i < kind.count; i++)
      if (kind.getX(i) === 3) expect(normal.getY(i)).toBeLessThanOrEqual(0.7);
  });

  it("gives a wall the livery's openings and never puts windows on plant", () => {
    const g = tower();
    const openings = g.getAttribute("openings");
    const before = Array.from({ length: openings.count }, (_, i) =>
      openings.getX(i),
    );
    const ribbon = livery("pale");
    dress(g, 1, { ...ribbon, wall: { ...ribbon.wall, openings: 2 } });
    const kind = g.getAttribute("kind");
    const normal = g.getAttribute("normal");
    let changed = 0;
    for (let i = 0; i < openings.count; i++) {
      if (!glazing(before[i])) expect(openings.getX(i)).toBe(before[i]);
      else if (kind.getX(i) === 8 && normal.getY(i) <= 0.7) {
        expect(openings.getX(i)).toBe(2);
        changed++;
      }
    }
    expect(changed).toBeGreaterThan(0);
  });

  it("puts windows on a model's walls and none on the plant added to its roof", () => {
    // A wall two storeys tall in a model of four, so its roof has room for plant.
    const h = 2 * STOREY;
    const block = model("test-block", [1, 1], 4 * STOREY, (t, w, d) =>
      t.wall(column(rect(w, d), 0, h)),
    );
    const w = 0.21;
    const g = buildModel(block, w, w, townPalette(), "close");
    const pos = g.getAttribute("position");
    const openings = g.getAttribute("openings");
    let plant = 0;
    let plainPlant = 0;
    for (let i = 0; i < pos.count; i++) {
      const onWall =
        Math.abs(Math.abs(pos.getX(i)) - w / 2) < 1e-6 ||
        Math.abs(Math.abs(pos.getZ(i)) - w / 2) < 1e-6 ||
        Math.abs(pos.getY(i) - h) < 1e-6 ||
        pos.getY(i) < 1e-6;
      if (glazing(openings.getX(i))) expect(onWall).toBe(true);
      if (pos.getY(i) > h + 1e-6) {
        expect(glazing(openings.getX(i))).toBe(false);
        if (openings.getX(i) === 3) plainPlant++;
        plant++;
      }
    }
    expect(plant).toBeGreaterThan(0);
    // The plant room's walls are drawn a storey at a time, without windows.
    expect(plainPlant).toBeGreaterThan(0);
    const walls = Array.from({ length: pos.count }, (_, i) =>
      openings.getX(i),
    ).filter((o) => o === 1);
    expect(walls.length).toBeGreaterThan(0);
  });

  it("puts no windows in a mass too thin to hold a room", () => {
    const windows = (thick: number) => {
      const fin = model("test-fin", [1, 1], 4 * STOREY, (t, w) =>
        t.wall(column(rect(thick, w), 0, 4 * STOREY)),
      );
      const g = buildModel(fin, 0.21, 0.21, townPalette(), "town");
      const openings = g.getAttribute("openings");
      let n = 0;
      for (let i = 0; i < openings.count; i++)
        if (glazing(openings.getX(i))) n++;
      return n;
    };
    expect(windows(0.9 * STOREY)).toBe(0);
    expect(windows(1.1 * STOREY)).toBeGreaterThan(0);
  });

  /** How many vertices of a one-mass model have windows. */
  const windowed = (foot: [number, number], tall: number, rooms?: boolean) => {
    const one = model("test-one", [1, 1], 4 * STOREY, (t) =>
      t.wall(column(rect(foot[0], foot[1]), 0, tall), { rooms }),
    );
    const g = buildModel(one, 0.21, 0.21, townPalette(), "town");
    const openings = g.getAttribute("openings");
    let n = 0;
    for (let i = 0; i < openings.count; i++) if (glazing(openings.getX(i))) n++;
    return n;
  };

  it("puts no windows in a mass under a storey tall", () => {
    expect(windowed([0.2, 0.2], 0.8 * STOREY)).toBe(0);
    expect(windowed([0.2, 0.2], 2 * STOREY)).toBeGreaterThan(0);
  });

  it("keeps windows in a thin mass its model says holds rooms", () => {
    expect(windowed([0.7 * STOREY, 0.2], 3 * STOREY)).toBe(0);
    expect(windowed([0.7 * STOREY, 0.2], 3 * STOREY, true)).toBeGreaterThan(0);
  });

  it("leaves a part without windows in its own finish under a glass livery", () => {
    const fin = model("test-fin", [1, 1], 4 * STOREY, (t, w) =>
      t.wall(column(rect(0.5 * STOREY, w), 0, 3 * STOREY)),
    );
    const g = buildModel(fin, 0.21, 0.21, townPalette(), "town");
    dress(g, 1, livery("blue-glass"));
    expect(kinds(g).get(3)).toBeUndefined();
  });

  it("only shades a copy that has no livery", () => {
    const plain = tower();
    const shaded = tower();
    dress(shaded, 0.5);
    expect(kinds(shaded)).toEqual(kinds(plain));
    const a = plain.getAttribute("color");
    const b = shaded.getAttribute("color");
    for (let i = 0; i < a.array.length; i++)
      expect(b.array[i]).toBeCloseTo(a.array[i] * 0.5, 6);
  });

  it("gives a livery's trim its own finish", () => {
    const plain = tower();
    const dressed = tower();
    dress(dressed, 1, livery("black-and-white"));
    expect(kinds(plain).get(13)).toBeGreaterThan(0);
    expect(kinds(dressed).get(13)).toBeUndefined();
  });

  it("gives every livery a unique id", () => {
    expect(new Set(LIVERIES.map((l) => l.id)).size).toBe(LIVERIES.length);
  });
});
