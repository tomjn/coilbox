import { Vector2 } from "three";
import { describe, expect, it } from "vitest";
import {
  CELLS_DEFINE,
  COVER_CHUNK,
  COVER_DEFINE,
  COVER_UNIFORMS,
  materialLie,
  PAINT_CHUNK,
  PAINT_DEFINE,
  RULES_DEFINE,
  WALLS_DEFINE,
} from "./materialShader";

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

/** The shader's own lines with these defined, with `materialAt` written out where it is a
 *  macro. */
function compiled(...defined: string[]): string {
  const kept: boolean[] = [];
  const lines: string[] = [];
  let macro = "";
  for (const line of (COVER_UNIFORMS + COVER_CHUNK + PAINT_CHUNK).split("\n")) {
    const [, word, rest = ""] = /^#(\w+)\s*(.*)$/.exec(line) ?? [];
    if (word === "ifdef") kept.push(defined.includes(rest));
    else if (word === "if")
      kept.push(defined.some((one) => rest.includes(`( ${one} )`)));
    else if (word === "else") kept.push(!kept.pop());
    else if (word === "endif") kept.pop();
    else if (kept.includes(false)) continue;
    else if (word === "define") macro = rest;
    else lines.push(line.trim());
  }
  const code = lines.join(" ").replaceAll(/\s+/g, " ");
  const [, names, body] = /^materialAt\((.*?)\) (.*)$/.exec(macro) ?? [];
  if (!body) return code;
  return code.replaceAll(/materialAt\( (.*?) \)/g, (_, given: string) => {
    const values = given.split(", ");
    return names
      .split(",")
      .reduce(
        (text, name, n) =>
          text.replaceAll(new RegExp(`\\b${name.trim()}\\b`, "g"), values[n]),
        body,
      );
  });
}

describe("the shader of a map with no cells", () => {
  const all = [COVER_DEFINE, RULES_DEFINE, PAINT_DEFINE];

  it("reads each material as it did before there were any", () => {
    const code = compiled(...all);
    expect(code).not.toMatch(/cell|materialAt/i);
    const reads = code.match(/textureGrad\( .*? \)\.rgb/g);
    expect(reads).toEqual([
      "textureGrad( materialMap, vec3( coverLie * groundPlace, coverLayer ), coverLie * groundStepX, coverLie * groundStepY ).rgb",
      "textureGrad( materialMap, vec3( lie * groundPlace, ruleLayers[ n ] ), lie * groundStepX, lie * groundStepY ).rgb",
      "textureGrad( materialMap, vec3( lie * groundPlace, paintLayers[ plane ] ), lie * groundStepX, lie * groundStepY ).rgb",
    ]);
  });

  it("adds what rooms make of the land to its height", () => {
    const own = /float ruleHeight\((.*?)\) \{ (.*?) \}/.exec(compiled(...all));
    expect(own?.[2]).toContain(
      "return seaFloor.x + own.x * seaFloor.y + own.y;",
    );
  });

  it("has nothing of materials on a map with none", () => {
    expect(compiled(CELLS_DEFINE).trim()).toBe("");
  });

  it("reads the material with cells by its cells, and the others as before", () => {
    const code = compiled(...all, CELLS_DEFINE);
    const own = /vec3 materialAt\((.*?)\) \{ (.*?) \}/.exec(code)?.[2];
    expect(own).toBe(
      "if ( layer == cellLayer ) return cellColour( lie * place * 16.0, lie * stepX * 16.0, lie * stepY * 16.0 ); return textureGrad( materialMap, vec3( lie * place, layer ), lie * stepX, lie * stepY ).rgb;",
    );
    // The cover, the rules and the paint.
    expect(code.match(/materialAt\( (?!float)\w+/g)).toEqual([
      "materialAt( coverLayer",
      "materialAt( ruleLayers",
      "materialAt( paintLayers",
    ]);
  });

  it("turns the one material that follows walls, and no other", () => {
    const code = compiled(...all, WALLS_DEFINE);
    const own = /vec3 materialAt\((.*?)\) \{ (.*?) \}/.exec(code)?.[2];
    expect(own).toBe(
      "if ( layer == wallLayer && isSlanted( place ) ) lie = slantedLie( lie ); return textureGrad( materialMap, vec3( lie * place, layer ), lie * stepX, lie * stepY ).rgb;",
    );
  });

  it("reads no more textures with cells or on walls than without", () => {
    const textures = (...defined: string[]) =>
      compiled(...defined).match(/uniform sampler\w+ \w+/g);
    expect(textures(...all, CELLS_DEFINE)).toEqual(textures(...all));
    expect(textures(...all, WALLS_DEFINE)).toEqual(textures(...all));
  });
});
