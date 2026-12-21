import { describe, expect, it } from "vitest";
import { starTypeForSpectral } from "../galaxy3d/GalaxyView";
import {
  manifestToJson,
  parseManifest,
  type ResolvedManifest,
} from "../handmade/manifest";
import {
  addLocation,
  clampPoint,
  deleteLocation,
  freePoint,
  isPaintedProvince,
  locationPoint,
  moveLocation,
  nextLocationNumber,
  renameLocation,
  STAR_CLASSES,
  setBlurb,
  setStarClass,
  starClassOf,
} from "./locations";
import { mapSize, startingManifest } from "./newMap";

const STARMAP = startingManifest({
  id: "deep",
  name: "Deep",
  game: "TG",
  kind: "space",
  size: mapSize("space"),
});

const AUTO_LAND = startingManifest({
  id: "shores",
  name: "Shores",
  game: "TG",
  kind: "land",
  picture: "picture.png",
  size: mapSize("land", { width: 2000, height: 1000 }),
});

/** A land map painted by hand: no `regions`, and provinces fixed by the paint. */
const PAINTED_LAND: ResolvedManifest = (() => {
  const { regions: _regions, ...rest } = AUTO_LAND;
  return {
    ...rest,
    files: { picture: "picture.png", provinces: "provinces.png" },
    provinces: [
      {
        id: "north",
        name: "North",
        color: "#ff0000",
        owner: "player",
        capital: true,
      },
      { id: "south", name: "South", color: "#00ff00" },
    ],
  };
})();

/** Re-check a manifest as the page's change function would. */
const parsed = (m: ResolvedManifest) => parseManifest(manifestToJson(m));

/** A starmap of three stars, the first the capital. */
function threeStars(): ResolvedManifest {
  return {
    ...STARMAP,
    locations: [
      {
        id: "loc-1",
        name: "One",
        pos: [100, 100],
        owner: "player",
        capital: true,
      },
      { id: "loc-2", name: "Two", pos: [200, 200] },
      { id: "loc-3", name: "Three", pos: [300, 300] },
    ],
  };
}

describe("ids", () => {
  it("takes the lowest number no location uses, with a gap in the numbers", () => {
    const m = threeStars();
    m.locations = m.locations.filter((l) => l.id !== "loc-2");
    expect(nextLocationNumber(m)).toBe(2);
    const added = addLocation(m, [5, 5]);
    expect(added.id).toBe("loc-2");
    expect(added.manifest.locations.at(-1)?.name).toBe("Location 2");
  });

  it("counts provinces and locations together", () => {
    const m: ResolvedManifest = {
      ...AUTO_LAND,
      locations: [{ id: "loc-2", name: "Point", pos: [1, 1] }],
    };
    expect(nextLocationNumber(m)).toBe(3);
  });
});

describe("adding a location", () => {
  it("adds a star to a starmap", () => {
    const { manifest, id } = addLocation(STARMAP, [10, 20]);
    expect(id).toBe("loc-2");
    expect(manifest.locations.at(-1)).toEqual({
      id: "loc-2",
      name: "Location 2",
      pos: [10, 20],
    });
    expect(parsed(manifest).manifest).toBeTruthy();
  });

  it("adds a province with an anchor and the next colour to a map with automatic regions", () => {
    const { manifest, id } = addLocation(AUTO_LAND, [100, 50]);
    const added = manifest.provinces.at(-1);
    expect(added).toMatchObject({ id, name: "Location 2", anchor: [100, 50] });
    expect(added?.color).not.toBe(AUTO_LAND.provinces[0].color);
    expect(manifest.locations).toEqual([]);
    expect(parsed(manifest).manifest).toBeTruthy();
  });

  it("adds a point location beside painted provinces", () => {
    const { manifest } = addLocation(PAINTED_LAND, [100, 50]);
    expect(manifest.provinces).toEqual(PAINTED_LAND.provinces);
    expect(manifest.locations).toEqual([
      { id: "loc-1", name: "Location 1", pos: [100, 50] },
    ]);
  });

  it("holds a position inside the map at each edge and rounds it", () => {
    const { width, height } = STARMAP.size;
    expect(clampPoint(STARMAP, [-5, -5])).toEqual([0, 0]);
    expect(clampPoint(STARMAP, [width + 5, height + 5])).toEqual([
      width,
      height,
    ]);
    expect(clampPoint(STARMAP, [1.23456, 2.00049])).toEqual([1.235, 2]);
    expect(
      addLocation(STARMAP, [-1, height + 1]).manifest.locations.at(-1)?.pos,
    ).toEqual([0, height]);
  });
});

describe("a free point", () => {
  it("steps 10 units right until no location holds the point", () => {
    const m = threeStars();
    m.locations[1].pos = [100, 100];
    m.locations[2].pos = [110, 100];
    expect(freePoint(m, [100, 100])).toEqual([120, 100]);
    expect(freePoint(m, [500, 500])).toEqual([500, 500]);
  });

  it("counts a province anchor on a map with automatic regions", () => {
    expect(
      freePoint(AUTO_LAND, AUTO_LAND.provinces[0].anchor ?? [0, 0]),
    ).toEqual([
      (AUTO_LAND.provinces[0].anchor?.[0] ?? 0) + 10,
      AUTO_LAND.provinces[0].anchor?.[1],
    ]);
  });

  it("ends when the row runs out", () => {
    const m: ResolvedManifest = {
      ...STARMAP,
      size: { width: 20, height: 20 },
      locations: [
        { id: "loc-1", name: "A", pos: [10, 10] },
        { id: "loc-2", name: "B", pos: [20, 10] },
      ],
    };
    const point = freePoint(m, [10, 10]);
    expect(
      m.locations.some((l) => l.pos[0] === point[0] && l.pos[1] === point[1]),
    ).toBe(false);
  });
});

describe("moving", () => {
  it("moves a star, clamped", () => {
    const moved = moveLocation(threeStars(), "loc-2", [-4, 5000]);
    expect(moved.locations[1].pos).toEqual([0, STARMAP.size.height]);
  });

  it("moves a province's anchor on a map with automatic regions", () => {
    const moved = moveLocation(AUTO_LAND, "loc-1", [10, 20]);
    expect(moved.provinces[0].anchor).toEqual([10, 20]);
  });

  it("leaves a painted province where it is", () => {
    expect(moveLocation(PAINTED_LAND, "north", [1, 1])).toEqual(PAINTED_LAND);
    expect(isPaintedProvince(PAINTED_LAND, "north")).toBe(true);
    expect(locationPoint(PAINTED_LAND, "north")).toBeUndefined();
    expect(isPaintedProvince(AUTO_LAND, "loc-1")).toBe(false);
  });
});

describe("renaming", () => {
  it("keeps the id", () => {
    const m = renameLocation(threeStars(), "loc-2", "Sirius");
    expect(m.locations[1]).toMatchObject({ id: "loc-2", name: "Sirius" });
  });

  it("renames a painted province", () => {
    expect(
      renameLocation(PAINTED_LAND, "south", "Deep south").provinces[1],
    ).toMatchObject({
      id: "south",
      name: "Deep south",
    });
  });

  it("leaves a blurb out when it is empty", () => {
    const withBlurb = setBlurb(threeStars(), "loc-2", "A cold place.");
    expect(withBlurb.locations[1].blurb).toBe("A cold place.");
    expect("blurb" in setBlurb(withBlurb, "loc-2", "").locations[1]).toBe(
      false,
    );
  });
});

describe("star class", () => {
  it("shows each choice as the look of the same name", () => {
    expect(STAR_CLASSES).toHaveLength(8);
    for (const choice of STAR_CLASSES) {
      expect(starTypeForSpectral(choice.spectral).name).toBe(choice.name);
      expect(starClassOf({ spectral: [choice.spectral] })).toBe(
        choice.spectral,
      );
    }
  });

  it("shows an imported full class as the choice with its look", () => {
    const choice = STAR_CLASSES.find((c) => c.name === "white star");
    expect(starClassOf({ spectral: ["A1.0 V"] })).toBe(choice?.spectral);
    expect(starClassOf(undefined)).toBeUndefined();
  });

  it("writes one entry in place of what was there, and removes star for none", () => {
    const m = threeStars();
    m.locations[1].star = { spectral: ["A1 V", "DA2"] };
    const set = setStarClass(m, "loc-2", "M III");
    expect(set.locations[1].star).toEqual({ spectral: ["M III"] });
    expect("star" in setStarClass(set, "loc-2", undefined).locations[1]).toBe(
      false,
    );
  });
});

describe("deleting", () => {
  it("removes the location and its pairs from all four lists, and the warpath", () => {
    const m: ResolvedManifest = {
      ...PAINTED_LAND,
      locations: [
        { id: "loc-1", name: "Gate", pos: [1, 1] },
        { id: "loc-2", name: "Port", pos: [2, 2] },
      ],
      crossings: [
        ["north", "loc-1"],
        ["north", "south"],
      ],
      roads: [
        ["loc-1", "loc-2"],
        ["north", "loc-2"],
      ],
      blockedBorders: [["north", "south"]],
      lanes: [["loc-1", "loc-2"]],
      warpath: { start: "north", goal: "loc-1" },
    };
    const result = deleteLocation(m, "loc-1");
    if (!("manifest" in result)) throw new Error(result.refused);
    const next = result.manifest;
    expect(next.locations.map((l) => l.id)).toEqual(["loc-2"]);
    expect(next.crossings).toEqual([["north", "south"]]);
    expect(next.roads).toEqual([["north", "loc-2"]]);
    expect(next.blockedBorders).toEqual([["north", "south"]]);
    expect(next.lanes).toEqual([]);
    expect("warpath" in next).toBe(false);
  });

  it("also removes the warpath when the location is its start", () => {
    const m = { ...threeStars(), warpath: { start: "loc-2", goal: "loc-3" } };
    const result = deleteLocation(m, "loc-2");
    expect("manifest" in result && "warpath" in result.manifest).toBe(false);
  });

  it("keeps a warpath that does not name it", () => {
    const m = { ...threeStars(), warpath: { start: "loc-1", goal: "loc-3" } };
    const result = deleteLocation(m, "loc-2");
    expect("manifest" in result && result.manifest.warpath).toEqual(m.warpath);
  });

  it("refuses a capital, naming the faction", () => {
    const result = deleteLocation(threeStars(), "loc-1");
    expect(result).toEqual({
      refused: expect.stringMatching(/capital of Player\. Move the capital/),
    });
  });

  it("refuses the last location", () => {
    const m: ResolvedManifest = {
      ...STARMAP,
      locations: [{ id: "loc-1", name: "Only", pos: [1, 1] }],
      factions: STARMAP.factions,
    };
    const result = deleteLocation(m, "loc-1");
    expect(result).toEqual({
      refused: expect.stringContaining("last location"),
    });
  });

  it("refuses a painted province", () => {
    const result = deleteLocation(PAINTED_LAND, "south");
    expect(result).toEqual({ refused: expect.stringContaining("painted") });
  });
});
