import { describe, expect, it } from "vitest";
import { at, Builder, box, noise3, seeded } from "./kit";

describe("landmark kit", () => {
  it("merges parts and keeps their colour, kind and tag", () => {
    const b = new Builder();
    b.add(box(1, 1, 1), [128, 128, 128], at(0, 0, 0), { kind: 8 }, "tower");
    b.add(box(1, 1, 1), [128, 128, 128], at(3, 0, 0), { kind: 2 }, "crag");
    const built = b.build();
    expect(built.solid.getAttribute("kind")).toBeDefined();
    expect(built.solid.getAttribute("part")).toBeDefined();
    expect(built.bounds("tower")?.max.x).toBeCloseTo(0.5);
    expect(built.bounds("crag")?.min.x).toBeCloseTo(2.5);
    expect(built.bounds("mast")).toBeNull();
    expect(built.vertices("tower").length).toBeGreaterThan(0);
    expect(built.triangles).toBeGreaterThan(0);
  });

  it("carries each part's openings, 0 when its paint gives none", () => {
    const b = new Builder();
    b.add(box(1, 1, 1), [100, 100, 100], at(0, 0, 0), { openings: 2 });
    b.add(box(1, 1, 1), [100, 100, 100], at(3, 0, 0));
    const { solid } = b.build();
    const pos = solid.getAttribute("position");
    const openings = solid.getAttribute("openings");
    expect(openings.count).toBe(pos.count);
    for (let i = 0; i < pos.count; i++)
      expect(openings.getX(i)).toBe(pos.getX(i) < 1.5 ? 2 : 0);
  });

  it("measures the walls of a part with windows across their faces", () => {
    const b = new Builder();
    b.add(box(0.4, 1, 0.2), [100, 100, 100], at(0, 0, 0), { openings: 1 });
    b.add(box(0.4, 1, 0.2), [100, 100, 100], at(3, 0, 0));
    const { solid } = b.build();
    const pos = solid.getAttribute("position");
    const nor = solid.getAttribute("normal");
    const w = solid.getAttribute("faceW");
    const u = solid.getAttribute("faceU");
    for (let i = 0; i < pos.count; i++) {
      const plain = pos.getX(i) > 1.5 || Math.abs(nor.getY(i)) > 0.5;
      if (plain) expect(w.getX(i)).toBe(0);
      else if (Math.abs(nor.getZ(i)) > 0.5) {
        expect(w.getX(i)).toBeCloseTo(0.4, 6);
        expect(u.getX(i)).toBeGreaterThanOrEqual(-1e-6);
        expect(u.getX(i)).toBeLessThanOrEqual(0.4 + 1e-6);
      } else expect(w.getX(i)).toBeCloseTo(0.2, 6);
    }
  });

  it("pulls a vertex to the blend colour by its weight", () => {
    const b = new Builder();
    b.add(box(1, 1, 1), [0, 0, 0], at(0, 0, 0), {
      clean: true,
      blend: () => [255, 255, 255],
      blendWeight: () => 1,
    });
    const c = b.build().solid.getAttribute("color");
    expect(c.getX(0)).toBeCloseTo(1, 2);
  });

  it("leaves the colour alone when the blend gives none", () => {
    const b = new Builder();
    b.add(box(1, 1, 1), [0, 0, 0], at(0, 0, 0), {
      clean: true,
      blend: () => undefined,
      blendWeight: () => 1,
    });
    const c = b.build().solid.getAttribute("color");
    expect(c.getX(0)).toBeCloseTo(0, 2);
  });

  it("keeps parts with a fade apart, with an alpha channel", () => {
    const b = new Builder();
    b.add(box(1, 1, 1), [90, 90, 90], at(0, 0, 0));
    b.add(box(1, 1, 1), [90, 90, 90], at(2, 0, 0), { fade: () => 0.5 });
    const built = b.build();
    expect(built.soft?.getAttribute("color").itemSize).toBe(4);
    expect(built.solid.getAttribute("color").itemSize).toBe(3);
  });

  it("draws the same parts from the same seed", () => {
    const a = seeded(7);
    const b = seeded(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

describe("noise3", () => {
  it("gives a place the same value whichever places were asked about before", () => {
    // More cells than are kept, so most lose their place to another and are
    // worked out again. Both sides of zero.
    const places = Array.from({ length: 20000 }, (_, i) => {
      const t = i * 1.37;
      return [(t % 61) - 30, (t % 47) - 23, (t % 53) - 26] as const;
    });
    const forwards = places.map((p) => noise3(...p));
    const backwards = [...places].reverse().map((p) => noise3(...p));
    expect(backwards.reverse()).toEqual(forwards);
    // At a cell's corner the value is that corner's own hash.
    const s = Math.sin(3 * 127.1 - 2 * 311.7 + 5 * 74.7) * 43758.5453;
    expect(noise3(3, -2, 5)).toBe(s - Math.floor(s));
  });
});

describe("stains", () => {
  it("pull a part's colour towards the stain where it lies", () => {
    const red = (stained: boolean) => {
      const b = new Builder();
      b.add(box(1, 1, 1, 0, 1), [100, 100, 100], at(0, 0, 0), {
        stains: stained ? [{ colour: [255, 0, 0], at: () => 1 }] : [],
      });
      const col = b.build().solid.getAttribute("color");
      return col.getX(0) / Math.max(1e-6, col.getY(0));
    };
    expect(red(true)).toBeGreaterThan(red(false) * 5);
  });
});
