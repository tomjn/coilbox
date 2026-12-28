import { describe, expect, it } from "vitest";
import { readMapVersions } from "@/hub/maps/versions";
import { publishedFileName } from "./publishName";

describe("publishedFileName", () => {
  it("gives each version a name of its own", () => {
    expect(publishedFileName("tumbledown", "1.3", "sdz")).toBe(
      "tumbledown_1.3.sdz",
    );
    expect(publishedFileName("tumbledown", "2 beta/a", "sdz")).toBe(
      "tumbledown_2_beta_a.sdz",
    );
  });

  it("adds nothing for no version, or one the name already ends in", () => {
    const sdz = (suffix: string, version: string) =>
      publishedFileName(suffix, version, "sdz");
    expect(sdz("tumbledown", " ")).toBe("tumbledown.sdz");
    expect(sdz("tumbledown_V2", "v2")).toBe("tumbledown_V2.sdz");
    expect(sdz("tumbledown-2", "2")).toBe("tumbledown-2.sdz");
    expect(sdz("tumbledown12", "2")).toBe("tumbledown12_2.sdz");
  });

  it("keeps the format of the archive", () => {
    expect(publishedFileName("tumbledown", "1.3", "sd7")).toBe(
      "tumbledown_1.3.sd7",
    );
  });
});

describe("readMapVersions", () => {
  it("keeps this map's versions and no other map's", () => {
    const maps = [
      { map_name: "Tumbledown 1.10", map_version: "1.10" },
      { map_name: "Tumbledown 1.2", map_version: "1.2" },
      { map_name: "Tumbledown Remake 2", map_version: "2" },
      { map_name: "Tumbledown", map_version: null },
    ];
    expect(readMapVersions({ maps }, "tumbledown")).toEqual(["1.2", "1.10"]);
    expect(readMapVersions({}, "tumbledown")).toBeNull();
  });

  it("finds a version with a capital letter in it, as the hub wrote it", () => {
    const maps = [{ map_name: "Delta Siege V3", map_version: "V3" }];
    expect(readMapVersions({ maps }, "Delta Siege")).toEqual(["V3"]);
  });
});
