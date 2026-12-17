import { describe, expect, it } from "vitest";
import out from "../src/data/engineMapInfoKeys.json";

// The script needs a RecoilEngine checkout, which CI does not have, so this
// checks what it wrote. The script itself throws on a read it cannot parse.
describe("the engine's mapinfo keys", () => {
  const entry = (key) => out.keys.find((k) => k.key === key);

  it("holds keys from a section and from the texture array, with a type", () => {
    expect(entry("grass.bladeWaveScale")).toEqual({
      key: "grass.bladeWaveScale",
      type: "number",
      default: 1,
    });
    expect(entry("resources.detailTex")).toEqual({
      key: "resources.detailTex",
      type: "text",
    });
  });

  it("types lists and switches, and leaves out a computed default", () => {
    expect(entry("grass.bladeColor").type).toBe("float3");
    expect(entry("splats.texScales").type).toBe("float4");
    expect(entry("voidGround")).toMatchObject({ type: "bool", default: false });
    expect(entry("water.fluidDensity")).not.toHaveProperty("default");
  });
});
