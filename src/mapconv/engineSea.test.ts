import { describe, expect, it } from "vitest";
import type { TaImported } from "./bindings";
import {
  meanSea,
  otherPaint,
  outerSea,
  paintedSea,
  seaPaint,
  tileFloor,
} from "./engineSea";
import {
  defaultMapinfoDraft,
  toMapinfoForm,
  withFormAppearance,
} from "./mapinfoForm";
import { taMapinfo } from "./taProject";

const sea: NonNullable<TaImported["water"]> = {
  colour: [54, 80, 125],
  tint: [0, 28, 92],
  base: [1.5, 1.3, 1.1],
  alpha: 3,
  lava: false,
  damage: null,
};

/** The look the Compile page gives the 3D view of an imported map. */
const imported = (made: Partial<TaImported>) => {
  const info = taMapinfo({
    planet: "Green Planet",
    water: sea,
    skyBox: null,
    starts: [],
    spots: [],
    metalmap: null,
    typemap: null,
    ...made,
  } as unknown as TaImported);
  const draft = { ...defaultMapinfoDraft, ...info };
  return withFormAppearance(null, toMapinfoForm(draft), draft.other);
};

const near = (got: readonly number[] | null | undefined, want: number[]) => {
  expect(got).toHaveLength(3);
  got?.forEach((part, i) => {
    expect(Math.abs(part * 255 - want[i])).toBeLessThan(1);
  });
};

describe("outerSea", () => {
  it("is the colour of an imported map's water", () => {
    near(outerSea(imported({}), false), sea.colour);
    near(outerSea(imported({ skyBox: "space.dds" }), true), sea.colour);
  });

  it("is what the engine draws of any map's plane", () => {
    const app = {
      waterPlaneColor: [0, 0.4, 0] as [number, number, number],
      fogColor: [1, 1, 1] as [number, number, number],
      waterColor: [0.5, 0.5, 0.5] as [number, number, number],
      waterAlpha: 0,
    };
    // Half plane and half fog, a tenth of it under the surface at 0.4.
    near(outerSea(app, false), [0.47 * 255, 0.65 * 255, 0.47 * 255]);
    near(outerSea(app, true), [0.02 * 255, 0.38 * 255, 0.02 * 255]);
  });

  it("is nowhere on a map with no plane, or with void for water", () => {
    expect(outerSea(null, false)).toBeNull();
    expect(outerSea({ waterColor: [0, 0, 1] }, false)).toBeNull();
    expect(
      outerSea({ waterPlaneColor: [0, 0, 1], voidWater: true }, false),
    ).toBeNull();
  });
});

describe("meanSea", () => {
  const painted = {
    light: [2, 1, 1] as [number, number, number],
    tint: [0, 0, 1] as [number, number, number],
    cover: 0.5,
  };
  const pixels = new Uint8ClampedArray([
    ...[102, 51, 0, 255],
    ...[51, 51, 0, 255],
    ...[255, 255, 255, 255],
  ]);

  it("averages what is under water as the engine shows it", () => {
    const heights = [-50, -5, 0];
    // The second is half way to the full light, and the tint is full at 5.3.
    const cover = 0.1 + (0.4 * 5) / 5.3;
    near(
      meanSea(painted, pixels, 3, (x) => heights[x]),
      [
        (102 + 51 * 1.5 * (1 - cover)) / 2,
        (25.5 + 51 * (1 - cover)) / 2,
        (127.5 + 255 * cover) / 2,
      ],
    );
  });

  it("shows the sea of a terrain tile as it is in the tile's picture", () => {
    const art = new Uint8ClampedArray([40, 40, 160, 255]);
    const at = (level: number | null) =>
      meanSea(
        painted,
        art,
        1,
        () => -20,
        () => ({ level }),
      );
    near(at(0), [40, 40, 160]);
    // Land that is put in the sea is under the tint.
    near(at(null), [20, 20, 207.5]);
  });

  it("has no answer for a dry map", () => {
    expect(meanSea(painted, pixels, 3, () => 1)).toBeNull();
  });
});

describe("tileFloor", () => {
  const sea = {
    light: [1.5, 1, 0.5] as [number, number, number],
    tint: [0, 0.1, 0.4] as [number, number, number],
    cover: 0.3,
  };

  it("puts what Compile does under a tile's own sea and on its land", () => {
    // From `Paint::put_on` in `ta_water.rs`, 5 deep: half the light, and most of the
    // cover.
    const cover = 0.1 + (0.2 * 5) / 5.3;
    const art: [number, number, number] = [0.5, 0.5, 0.45];
    const [r, g, b] = [0.5, 0.5 - cover * 0.1, 0.45 - cover * 0.4];
    near(
      tileFloor(sea, { level: -5 }, 5, art),
      [r / 1.25, g, b / 0.75].map((part) => (part / (1 - cover)) * 255),
    );
    // Above the tile's sea level, and with no sea at all, it is land.
    const land = [0.5 / 1.25, 0.5, 0.45 / 0.75].map((part) => part * 255);
    near(tileFloor(sea, { level: -5.1 }, 5, art), land);
    near(tileFloor(sea, { level: null }, 5, art), land);
  });

  it("stops at black and white in a sea, and darkens land that is too bright", () => {
    near(tileFloor(sea, { level: 0 }, 50, [1, 0, 1]), [
      (255 / 0.7 / 1.5) * 1,
      0,
      255,
    ]);
    // White needs twice the blue. Half way to fitting that.
    near(tileFloor(sea, { level: null }, 50, [1, 1, 1]), [
      (255 / 1.5) * Math.SQRT1_2,
      255 * Math.SQRT1_2,
      255,
    ]);
  });
});

describe("otherPaint", () => {
  const paint = seaPaint(imported({}));
  if (!paint) throw new Error("no paint");

  it("is not that of another map of the same world", () => {
    const tint = paint.tint.map((part) => part + 4) as [number, number, number];
    expect(otherPaint(paint, { ...paint, tint })).toBe(false);
  });

  it("is that of another sea, or of water with no paint", () => {
    expect(otherPaint(paint, { ...paint, tint: [90, 30, 0] })).toBe(true);
    expect(otherPaint(paint, { ...paint, light: [1, 1, 1] })).toBe(true);
    expect(otherPaint(paint)).toBe(true);
  });
});

describe("paintedSea", () => {
  it("reads the tint and light the import painted the floor for", () => {
    const painted = paintedSea(imported({}));
    near(painted?.tint, sea.tint);
    near(
      painted?.light,
      sea.base.map((part) => part * 210),
    );
    expect(painted?.cover).toBeCloseTo(0.4);
    // Compile takes the tint from 0 to 255.
    seaPaint(imported({}))?.tint.forEach((part, i) => {
      expect(part).toBeCloseTo(sea.tint[i], 1);
    });
  });

  it("leaves every other map's floor alone", () => {
    expect(paintedSea(null)).toBeNull();
    expect(
      paintedSea({
        waterAlpha: 0.55,
        waterColor: [0, 0, 1],
        waterBaseColor: [0, 0, 1],
      }),
    ).toBeNull();
  });
});
