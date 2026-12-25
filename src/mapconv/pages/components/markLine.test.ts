/** What tells the marks on the stage apart, and that they show on any ground (issue #6696). */
import * as THREE from "three";
import type { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { describe, expect, it } from "vitest";
import { allyPaletteColor } from "@/lib/allyPalette";
import type { MapScene3D } from "@/lib/mapScene";
import {
  dashesAlong,
  dashScale,
  MARKS,
  type MarkName,
  markLine,
  piecesOf,
} from "./markLine";

const handle = { scale: 1 } as MapScene3D;
const names = Object.keys(MARKS) as MarkName[];

describe("the marks", () => {
  it("each lie on an unbroken dark edge", () => {
    for (const name of names) {
      const [edge, ...over] = MARKS[name].strokes as readonly {
        colour: number | null;
        width: number;
        dashed?: boolean;
      }[];
      expect(edge.colour).toBe(0x111111);
      expect(edge.dashed).toBeFalsy();
      for (const { width } of over) expect(edge.width).toBeGreaterThan(width);
    }
  });

  it("each differ from every other in more than colour", () => {
    const looks = names.map((name) => {
      const mark: { strokes: readonly object[]; dash?: object; also?: string } =
        MARKS[name];
      const strokes = mark.strokes.map((stroke) => ({ ...stroke, colour: 0 }));
      return JSON.stringify([strokes, mark.dash, mark.also]);
    });
    expect(new Set(looks).size).toBe(names.length);
  });

  it("have a contrast of 3 or more with ground of any colour", () => {
    const light = (colour: number) => {
      const { r, g, b } = new THREE.Color(colour);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: number, b: number) => {
      const [low, high] = [light(a), light(b)].sort((x, y) => x - y);
      return (high + 0.05) / (low + 0.05);
    };
    const grounds = {
      ...{ pale: 0xdbd9e6, green: 0x6b7a3a, red: 0xa03a20 },
      ...{ dark: 0x171b20, lava: 0xb21c00 },
    };
    const teams = Array.from({ length: 9 }, (_, n) =>
      new THREE.Color(allyPaletteColor(n)).getHex(),
    );
    for (const name of names)
      for (const team of teams)
        for (const [ground, under] of Object.entries(grounds)) {
          const best = Math.max(
            ...MARKS[name].strokes.map(({ colour }) =>
              contrast(colour ?? team, under),
            ),
          );
          expect(best, `${name} on ${ground}`).toBeGreaterThanOrEqual(3);
        }
  });
});

describe("the dashes", () => {
  const along = (xs: number[]) => piecesOf(xs.map((x) => [x, 0, 0]));

  it("go on over the pieces of a line, and start again with another", () => {
    const two = [...along([0, 8, 16, 32]), ...along([100, 164])];
    const { counts, fewest } = dashesAlong(two, 8);
    expect([...counts]).toEqual([0, 1, 1, 2, 2, 4, 0, 8]);
    expect(fewest).toBe(4);
  });

  it("are a power of two of them, so that a ring closes", () => {
    const { counts } = dashesAlong(along([0, 50, 100]), 15);
    expect([...counts]).toEqual([0, 4, 4, 8]);
  });

  it("grow with the distance, up to one along the shortest line", () => {
    expect(dashScale(40, 14, 8)).toBe(1);
    expect(dashScale(10, 14, 8)).toBe(1 / 2);
    expect(dashScale(1, 14, 8)).toBe(1 / 8);
  });

  it("are drawn over an edge that has none", () => {
    const { object } = markLine(handle, "copy", along([0, 80]));
    const lines = object.children as LineSegments2[];
    expect(lines.map(({ material }) => material.dashed)).toEqual([false, true]);
    expect(lines[1].geometry.attributes.instanceDistanceEnd.getX(0)).toBe(2);
    // The line of three's shader that cuts the ends off is still there to be taken out.
    const [{ material: whole }, { material: dashed }] = lines;
    expect(dashed.fragmentShader).not.toBe(whole.fragmentShader);
  });
});
