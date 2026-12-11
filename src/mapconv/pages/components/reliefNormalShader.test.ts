import { describe, expect, it } from "vitest";
import { GROUND_NORMAL_CHUNK } from "./reliefNormalShader";

/** The conditions of the `if` blocks that enclose `at` in the shader source. */
function enclosingConditions(src: string, at: number): string[] {
  const open: string[] = [];
  const head = /if \(([^)]*)\) \{|\{|\}/g;
  for (let m = head.exec(src); m && m.index < at; m = head.exec(src)) {
    if (m[0] === "}") open.pop();
    else open.push(m[1]?.trim() ?? "");
  }
  return open;
}

describe("GROUND_NORMAL_CHUNK", () => {
  it("takes the ground's normal from the relief whether or not the map has detail normals", () => {
    const at = GROUND_NORMAL_CHUNK.indexOf("texture2D( reliefMap");
    expect(at).toBeGreaterThan(-1);
    expect(enclosingConditions(GROUND_NORMAL_CHUNK, at)).toEqual([
      "reliefOn > 0.5",
    ]);
  });

  it("sets the lit normal from the ground on every map", () => {
    const at = GROUND_NORMAL_CHUNK.indexOf("normal = normalize(");
    expect(at).toBeGreaterThan(-1);
    expect(enclosingConditions(GROUND_NORMAL_CHUNK, at)).toEqual([]);
  });

  it("mixes detail normals into the relief normal only when the map has them", () => {
    for (const mix of ["mix( ground, stn * ", "mix( ground, normalize( stn"]) {
      const at = GROUND_NORMAL_CHUNK.indexOf(mix);
      expect(at).toBeGreaterThan(-1);
      const conditions = enclosingConditions(GROUND_NORMAL_CHUNK, at);
      expect(conditions[0]).toBe("dntsOn > 0.5 || blendOn > 0.5");
    }
  });
});
