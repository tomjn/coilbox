import { describe, expect, it } from "vitest";
import type { TaImported } from "./bindings";
import {
  engineSea,
  meanSea,
  otherPaint,
  outerFloor,
  outerSea,
  paintedSea,
  seaPaint,
  tileSeaTexel,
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

it("tells the shader of a tile's own water, with a sea in its picture or without", () => {
  expect(tileSeaTexel(null)).toEqual([0, 0]);
  expect(tileSeaTexel({ level: -15, hasSea: false })).toEqual([1, -15]);
  expect(tileSeaTexel({ level: 12, hasSea: true })).toEqual([2, 12]);
});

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

describe("outerFloor", () => {
  const app = {
    waterPlaneColor: [0, 0.4, 0] as [number, number, number],
    fogColor: [1, 1, 1] as [number, number, number],
  };

  it("is the plane, half in the fog under the engine's own sky", () => {
    near(outerFloor(app, false), [127.5, 0.7 * 255, 127.5]);
    near(outerFloor(app, true), [0, 0.4 * 255, 0]);
  });

  it("is nowhere on a map with no plane, or with void for water", () => {
    expect(outerFloor({}, false)).toBeNull();
    expect(outerFloor({ ...app, voidWater: true }, false)).toBeNull();
  });
});

describe("engineSea", () => {
  it("has the engine's defaults for what a map leaves out", () => {
    const { sky, ...rest } = engineSea({}) ?? {};
    near(sky, [0.4 * 255, 0.425 * 255, 0.75 * 255]);
    expect(rest).toEqual({
      base: [0, 0, 0],
      min: [0, 0, 0],
      absorb: [0, 0, 0],
      surface: [0.75, 0.8, 0.85],
      alpha: 0.55,
    });
    // The surface colour does not stand in for the light on the floor.
    expect(engineSea({ waterColor: [0, 0, 1] })?.base).toEqual([0, 0, 0]);
  });

  it("takes the map's own", () => {
    expect(
      engineSea({
        waterBaseColor: [0.3, 0.5, 0.5],
        waterMinColor: [0, 0.3, 0.3],
        waterAbsorb: [0.05, 0.005, 0.001],
        waterColor: [0.6, 0.8, 1],
        waterAlpha: 0,
        skyColor: [0, 0.5, 1],
        fogColor: [1, 0.5, 0],
      }),
    ).toEqual({
      base: [0.3, 0.5, 0.5],
      min: [0, 0.3, 0.3],
      absorb: [0.05, 0.005, 0.001],
      surface: [0.6, 0.8, 1],
      alpha: 0,
      sky: [0.5, 0.5, 0.5],
    });
  });

  it("leaves alone a painted floor, void water and a map nothing is known of", () => {
    expect(engineSea(imported({}))).toBeNull();
    expect(engineSea({ voidWater: true })).toBeNull();
    expect(engineSea(null)).toBeNull();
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

  it("leaves out the terrain tiles, which can be of another sea", () => {
    const own = meanSea(painted, pixels.slice(0, 4), 1, () => -50);
    const first = (x: number) => x > 0;
    expect(meanSea(painted, pixels, 3, () => -50, first)).toEqual(own);
    expect(
      meanSea(
        painted,
        pixels,
        3,
        () => -50,
        () => true,
      ),
    ).toBeNull();
  });

  it("has no answer for a dry map", () => {
    expect(meanSea(painted, pixels, 3, () => 1)).toBeNull();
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
