import { describe, expect, it } from "vitest";
import type { TaImported } from "./bindings";
import { meanSea, outerSea, paintedSea } from "./engineSea";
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
    // The second is half way to the full light, and at five sixths of the tint.
    const cover = 0.1 + (0.4 * 5) / 6;
    near(
      meanSea(painted, pixels, 3, (x) => heights[x]),
      [
        (102 + 51 * 1.5 * (1 - cover)) / 2,
        (25.5 + 51 * (1 - cover)) / 2,
        (127.5 + 255 * cover) / 2,
      ],
    );
  });

  it("has no answer for a dry map", () => {
    expect(meanSea(painted, pixels, 3, () => 1)).toBeNull();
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
