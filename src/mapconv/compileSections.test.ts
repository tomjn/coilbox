import { describe, expect, it } from "vitest";
import { endsGroup, readOpenSections, SECTION_KEYS } from "./compileSections";

describe("the sections of the map settings panel", () => {
  it("are twenty-three, each once, with the last ending a group", () => {
    expect(new Set(SECTION_KEYS).size).toBe(23);
    expect(SECTION_KEYS).toHaveLength(23);
    expect(SECTION_KEYS.filter(endsGroup)).toEqual([
      "size",
      "starts",
      "water",
      "mapOptions",
      "other",
      "compression",
    ]);
  });

  it("open as they were kept, without what is not known", () => {
    expect(readOpenSections(["gone", "water", "metal"])).toEqual([
      "metal",
      "water",
    ]);
    expect(readOpenSections([])).toEqual([]);
  });

  it("have Map info open alone where nothing was kept", () => {
    expect(readOpenSections(undefined)).toEqual(["mapinfo"]);
    expect(readOpenSections("water")).toEqual(["mapinfo"]);
  });
});
