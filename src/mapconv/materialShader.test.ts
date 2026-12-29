import { Vector2 } from "three";
import { describe, expect, it } from "vitest";
import { materialLie } from "./materialShader";

const SQUARE = { width: 512, height: 512 };

/** The place in the picture, in its own sides, by the rule in the issue's contract. */
function byTheRule(x: number, z: number, tileSize: number, angle: number) {
  const turn = (angle * Math.PI) / 180;
  const down = (tileSize * 256) / 1024;
  return [
    (x * Math.cos(turn) + z * Math.sin(turn)) / tileSize,
    (-x * Math.sin(turn) + z * Math.cos(turn)) / down,
  ];
}

describe("how a material lies", () => {
  const at = (x: number, z: number, lie: ReturnType<typeof materialLie>) => {
    const [a, b, c, d] = lie.elements;
    const place = new Vector2(a * x + c * z, b * x + d * z);
    return [place.x, place.y];
  };

  it("is by the rule, for a picture that is not square too", () => {
    for (const angle of [0, 30, 90, 200])
      for (const tileSize of [100, 512]) {
        const wide = { width: 1024, height: 256 };
        const lie = materialLie({ tileSize, angle }, wide);
        const [u, v] = at(700.5, 90.5, lie);
        const wanted = byTheRule(700.5, 90.5, tileSize, angle);
        expect(u).toBeCloseTo(wanted[0], 9);
        expect(v).toBeCloseTo(wanted[1], 9);
      }
  });

  it("is exact at a quarter turn, where the picture turns clockwise", () => {
    const lie = materialLie({ tileSize: 512, angle: 90 }, SQUARE);
    // What is north in the picture is east on the map.
    expect(at(-1, 0, lie)).toEqual([0, 1 / 512]);
    expect(at(0, 1, lie)).toEqual([1 / 512, 0]);
  });
});
