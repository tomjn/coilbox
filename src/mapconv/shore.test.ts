import { describe, expect, it } from "vitest";
import { mulberry32 } from "@/conquest/rng";
import { heightsOf } from "./playability";
import { shoreNear, smooth } from "./shore";

/** Heights on a range of 0.01 elmos to a word, with the water in the middle. */
const ground = (
  width: number,
  height: number,
  at: (x: number, z: number) => number,
) =>
  heightsOf(
    {
      ...{ width, height },
      words: Uint16Array.from({ length: width * height }, (_, n) =>
        Math.round((at(n % width, Math.floor(n / width)) + 300) * 100),
      ),
    },
    -300,
    355.35,
  );
const ROW = [-6, -4, -2, 2, 4, 6, 8, 10, 12, 14, 16, 18];

describe("how close the waterline is", () => {
  it("is by the table of the contract, along a row and along a column", () => {
    const shares = [
      0, 0.5, 1, 1, 1, 1, 1, 0.957031, 0.683594, 0.316406, 0.042969, 0,
    ];
    const bytes = Array.from({ length: 22 }, (_, n) => {
      const [a, b] = [shares[n >> 1], shares[(n >> 1) + 1]];
      return Math.floor((a + (b - a) * (n % 2 ? 0.75 : 0.25)) * 255 + 0.5);
    });
    expect(bytes.slice(0, 8)).toEqual([32, 96, 159, 223, 255, 255, 255, 255]);
    const reach = { land: 64, water: 16 };
    const across = shoreNear({
      heights: ground(12, 3, (x) => ROW[x]),
      ...reach,
    });
    for (let row = 0; row < 4; row++)
      expect([...across.slice(row * 22, (row + 1) * 22)]).toEqual(bytes);
    const down = shoreNear({
      heights: ground(3, 12, (_, z) => ROW[z]),
      ...reach,
    });
    expect([...down].filter((_, n) => n % 4 === 1)).toEqual(bytes);
  });

  it("is that of the nearest sample of the other sort, however the shore runs", () => {
    const random = mulberry32(5);
    const [width, height] = [41, 33];
    // Few enough lakes that some places are out of reach.
    const wet = Array.from({ length: width * height }, () => random() < 0.006);
    const heights = ground(width, height, (x, z) =>
      wet[z * width + x] ? -9 : 9,
    );
    const [land, water] = [70, 20];
    const share = (x: number, z: number) => {
      const own = wet[z * width + x];
      let nearest = Number.POSITIVE_INFINITY;
      wet.forEach((other, n) => {
        if (other !== own)
          nearest = Math.min(
            nearest,
            Math.hypot((n % width) - x, Math.floor(n / width) - z),
          );
      });
      const reach = own ? water : land;
      return 1 - smooth(reach / 2, reach, 8 * nearest - 4);
    };
    const all = wet.map((_, n) => share(n % width, Math.floor(n / width)));
    const wanted = Array.from({ length: 80 * 64 }, (_, n) => {
      const [u, v] = [((n % 80) + 0.5) / 2, (Math.floor(n / 80) + 0.5) / 2];
      const [x, z] = [Math.floor(u), Math.floor(v)];
      const at = (i: number, j: number) => all[j * width + i];
      const along = (j: number) =>
        at(x, j) * (1 - (u - x)) + at(x + 1, j) * (u - x);
      return Math.floor(
        (along(z) * (1 - (v - z)) + along(z + 1) * (v - z)) * 255 + 0.5,
      );
    });
    expect(wanted).toContain(0);
    expect(wanted).toContain(255);
    expect([...shoreNear({ heights, land, water })]).toEqual(wanted);
  });

  it("is nowhere with no water, with nothing but water, and on a side with no reach", () => {
    const any = (job: Parameters<typeof shoreNear>[0]) =>
      shoreNear(job).some((byte) => byte > 0);
    const reach = { land: 64, water: 64 };
    expect(any({ heights: ground(9, 9, () => 0), ...reach })).toBe(false);
    expect(any({ heights: ground(9, 9, () => -1), ...reach })).toBe(false);
    const half = ground(12, 3, (x) => ROW[x]);
    const near = shoreNear({ heights: half, land: 0, water: 16 });
    // Between the last wet sample and the first dry one it fades out.
    expect([...near.slice(4, 8)]).toEqual([191, 64, 0, 0]);
  });
});

it("a step has no bend at its ends, and is hard where they are not apart", () => {
  expect([35, 40, 45].map((x) => smooth(35, 45, x))).toEqual([0, 0.5, 1]);
  expect([3, 4, 5].map((x) => smooth(4, 4, x))).toEqual([0, 1, 1]);
});
