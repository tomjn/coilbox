import { describe, expect, it } from "vitest";
import {
  defaultGroundDetail,
  type GroundDetail,
  groundReads,
  readSavedGroundDetail,
  splatChannels,
  tileScale,
  tileSizeOf,
} from "./groundDetail";

describe("tile size to splats.texScales", () => {
  it("is one over the elmos a tile covers", () => {
    expect(tileScale(100)).toBe(0.01);
    expect(tileScale(50)).toBe(0.02);
    expect(tileScale(400)).toBe(0.0025);
  });

  it("takes 100 elmos for an empty field and refuses nothing or less", () => {
    expect(tileSizeOf("")).toBe(100);
    expect(tileSizeOf("0")).toBeNaN();
    expect(tileSizeOf("-5")).toBeNaN();
    expect(tileSizeOf("wide")).toBeNaN();
  });

  it("keeps the default in the view while a field does not read", () => {
    const [first, ...rest] = defaultGroundDetail.layers;
    const ground = {
      ...defaultGroundDetail,
      layers: [{ ...first, tileSize: "0", strength: "-" }, ...rest],
    };
    expect(splatChannels(ground).texScales[0]).toBe(0.01);
    expect(splatChannels(ground).texMults[0]).toBe(1);
    expect(groundReads(ground)).toBe(false);
  });

  it("fills out a short saved section", () => {
    expect(readSavedGroundDetail(undefined)).toBeUndefined();
    // A draft saved before the author's whole map images (#6090) had none.
    const older = { layers: [], closeUp: "" } as unknown as GroundDetail;
    expect(readSavedGroundDetail(older)).toEqual(defaultGroundDetail);
  });
});
