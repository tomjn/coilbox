import { describe, expect, it } from "vitest";
import {
  manifestToJson,
  parseManifest,
  type ResolvedManifest,
} from "../handmade/manifest";
import {
  deleteLink,
  drawnLinks,
  hasLink,
  joinLocations,
  linkChoice,
  linkChoices,
  linkExists,
  type Pair,
  removeLink,
  setLinkChoice,
} from "./links";
import { mapSize, startingManifest } from "./newMap";

const AUTO_LAND = startingManifest({
  id: "shores",
  name: "Shores",
  game: "TG",
  kind: "land",
  picture: "picture.png",
  size: mapSize("land", { width: 2000, height: 1000 }),
});

/** Three painted provinces and a point location. North and south touch. East
 * touches neither, and the island is a point, so it touches nothing. */
const LAND: ResolvedManifest = (() => {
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
      { id: "east", name: "East", color: "#0000ff" },
    ],
    locations: [{ id: "island", name: "Island", pos: [100, 100] }],
  };
})();

const BORDERS: Pair[] = [["north", "south"]];

const STARMAP = startingManifest({
  id: "deep",
  name: "Deep",
  game: "TG",
  kind: "space",
  size: mapSize("space"),
});

/** A starmap of three stars, with no lanes. */
const STARS: ResolvedManifest = {
  ...STARMAP,
  locations: [
    ...STARMAP.locations,
    { id: "loc-2", name: "Location 2", pos: [200, 200] },
    { id: "loc-3", name: "Location 3", pos: [300, 300] },
  ],
};

/** Re-check a manifest as the page's change function would. */
const parsed = (m: ResolvedManifest) => parseManifest(manifestToJson(m));

/** The pairs in each of the three land lists, as sorted keys. */
const lists = (m: ResolvedManifest) => ({
  crossings: m.crossings.map((p) => [...p].sort().join("+")),
  roads: m.roads.map((p) => [...p].sort().join("+")),
  blockedBorders: m.blockedBorders.map((p) => [...p].sort().join("+")),
});

const NONE = { crossings: [], roads: [], blockedBorders: [] };

describe("a pair that touches", () => {
  const pairs: Pair[] = [
    ["north", "south"],
    ["south", "north"],
  ];

  it.each(pairs)("is a border until it is changed, as %s and %s", (a, b) => {
    expect(linkChoice(LAND, BORDERS, a, b)).toBe("border");
    expect(linkChoices(BORDERS, a, b)).toEqual([
      "border",
      "crossing",
      "road",
      "blocked",
    ]);
  });

  it.each(pairs)("becomes a crossing only, as %s and %s", (a, b) => {
    const next = setLinkChoice(LAND, BORDERS, a, b, "crossing");
    expect(lists(next)).toEqual({ ...NONE, crossings: ["north+south"] });
    expect(parsed(next).errors).toEqual([]);
  });

  it.each(pairs)("becomes a road only, as %s and %s", (a, b) => {
    const next = setLinkChoice(LAND, BORDERS, a, b, "road");
    expect(lists(next)).toEqual({ ...NONE, roads: ["north+south"] });
    expect(parsed(next).errors).toEqual([]);
  });

  it.each(pairs)("becomes blocked only, as %s and %s", (a, b) => {
    const next = setLinkChoice(LAND, BORDERS, a, b, "blocked");
    expect(lists(next)).toEqual({ ...NONE, blockedBorders: ["north+south"] });
    expect(parsed(next).errors).toEqual([]);
  });

  it.each(pairs)(
    "goes back to a border from each list, as %s and %s",
    (a, b) => {
      for (const from of ["crossing", "road", "blocked"] as const) {
        const set = setLinkChoice(LAND, BORDERS, "north", "south", from);
        const next = setLinkChoice(set, BORDERS, a, b, "border");
        expect(lists(next)).toEqual(NONE);
        expect(linkChoice(next, BORDERS, a, b)).toBe("border");
      }
    },
  );

  it("moves from one list to another without leaving the first", () => {
    const blocked = setLinkChoice(LAND, BORDERS, "north", "south", "blocked");
    const road = setLinkChoice(blocked, BORDERS, "south", "north", "road");
    expect(lists(road)).toEqual({ ...NONE, roads: ["north+south"] });
    expect(parsed(road).errors).toEqual([]);
  });

  it("leaves other pairs alone", () => {
    const withCrossing = setLinkChoice(
      LAND,
      BORDERS,
      "north",
      "south",
      "crossing",
    );
    const next = joinLocations(withCrossing, BORDERS, "east", "island");
    const road = setLinkChoice(
      next?.manifest ?? withCrossing,
      BORDERS,
      "north",
      "south",
      "road",
    );
    expect(lists(road)).toEqual({
      ...NONE,
      roads: ["north+south"],
      crossings: ["east+island"],
    });
  });
});

describe("a pair that does not touch", () => {
  it("is offered a crossing and a road only", () => {
    expect(linkChoices(BORDERS, "north", "east")).toEqual(["crossing", "road"]);
    expect(linkChoices(BORDERS, "island", "north")).toEqual([
      "crossing",
      "road",
    ]);
  });

  it("takes a crossing or a road, either way round", () => {
    for (const [a, b] of [
      ["north", "east"],
      ["east", "north"],
    ] as Pair[]) {
      const crossing = setLinkChoice(LAND, BORDERS, a, b, "crossing");
      expect(lists(crossing)).toEqual({ ...NONE, crossings: ["east+north"] });
      const road = setLinkChoice(crossing, BORDERS, b, a, "road");
      expect(lists(road)).toEqual({ ...NONE, roads: ["east+north"] });
      expect(parsed(road).errors).toEqual([]);
    }
  });

  it("is not offered Border or Blocked, so those change nothing", () => {
    expect(setLinkChoice(LAND, BORDERS, "north", "east", "blocked")).toBe(LAND);
    expect(setLinkChoice(LAND, BORDERS, "north", "island", "border")).toBe(
      LAND,
    );
  });

  it("is cleared from all three lists by Remove", () => {
    const messy: ResolvedManifest = {
      ...LAND,
      crossings: [["east", "north"]],
      roads: [["north", "east"]],
      blockedBorders: [["east", "north"]],
    };
    expect(lists(removeLink(messy, "north", "east"))).toEqual(NONE);
    expect(lists(removeLink(messy, "east", "north"))).toEqual(NONE);
  });

  it("keeps a block that no longer touches, and Remove clears it", () => {
    const stale: ResolvedManifest = {
      ...LAND,
      blockedBorders: [["north", "east"]],
    };
    expect(linkChoice(stale, BORDERS, "north", "east")).toBe("blocked");
    expect(hasLink(stale, BORDERS, "north", "east")).toBe(false);
    expect(linkExists(stale, BORDERS, "north", "east")).toBe(true);
    expect(lists(removeLink(stale, "north", "east"))).toEqual(NONE);
  });
});

describe("a road along a border", () => {
  it("wins over a crossing, and the pair is still a pair that touches", () => {
    const both: ResolvedManifest = {
      ...LAND,
      crossings: [["north", "south"]],
      roads: [["south", "north"]],
    };
    expect(linkChoice(both, BORDERS, "north", "south")).toBe("road");
    expect(linkChoices(BORDERS, "north", "south")).toContain("border");
  });
});

describe("drawnLinks", () => {
  it("draws each pair once, with a road over a crossing over a block", () => {
    const m: ResolvedManifest = {
      ...LAND,
      crossings: [["east", "north"]],
      roads: [["island", "east"]],
      blockedBorders: [["south", "north"]],
    };
    const drawn = drawnLinks(m, BORDERS).map((l) => [
      [l.a, l.b].sort().join("+"),
      l.kind,
    ]);
    expect(drawn).toEqual([
      ["north+south", "blocked"],
      ["east+north", "crossing"],
      ["east+island", "road"],
    ]);
  });

  it("draws a starmap's lanes", () => {
    const m: ResolvedManifest = { ...STARS, lanes: [["loc-1", "loc-2"]] };
    expect(drawnLinks(m, [])).toEqual([
      { a: "loc-1", b: "loc-2", kind: "lane" },
    ]);
  });
});

describe("the Link tool on a land map", () => {
  it("selects the link a pair already has, and changes nothing", () => {
    const touching = joinLocations(LAND, BORDERS, "south", "north");
    expect(touching?.manifest).toBe(LAND);
    expect(touching?.link).toEqual(["south", "north"]);
    const road: ResolvedManifest = { ...LAND, roads: [["north", "east"]] };
    const existing = joinLocations(road, BORDERS, "east", "north");
    expect(existing?.manifest).toBe(road);
  });

  it("unblocks a pair that touches and is blocked, which leaves a border", () => {
    const blocked = setLinkChoice(LAND, BORDERS, "north", "south", "blocked");
    const joined = joinLocations(blocked, BORDERS, "south", "north");
    expect(joined && lists(joined.manifest)).toEqual(NONE);
    expect(
      joined && linkChoice(joined.manifest, BORDERS, "north", "south"),
    ).toBe("border");
    expect(joined && parsed(joined.manifest).errors).toEqual([]);
  });

  it("adds a crossing for a pair that does not touch and has no link", () => {
    const joined = joinLocations(LAND, BORDERS, "island", "east");
    expect(joined && lists(joined.manifest)).toEqual({
      ...NONE,
      crossings: ["east+island"],
    });
    expect(joined?.link).toEqual(["island", "east"]);
    expect(joined && parsed(joined.manifest).errors).toEqual([]);
  });

  it("replaces a block that no longer touches with the crossing", () => {
    const stale: ResolvedManifest = {
      ...LAND,
      blockedBorders: [["north", "east"]],
    };
    const joined = joinLocations(stale, BORDERS, "east", "north");
    expect(joined && lists(joined.manifest)).toEqual({
      ...NONE,
      crossings: ["east+north"],
    });
    expect(joined && parsed(joined.manifest).errors).toEqual([]);
  });

  it("refuses a location joined to itself or to one that is not there", () => {
    expect(joinLocations(LAND, BORDERS, "north", "north")).toBeUndefined();
    expect(joinLocations(LAND, BORDERS, "north", "nowhere")).toBeUndefined();
  });
});

describe("lanes on a starmap", () => {
  it("adds a lane, and does not add it again the other way round", () => {
    const first = joinLocations(STARS, [], "loc-1", "loc-2");
    expect(first?.manifest.lanes).toEqual([["loc-1", "loc-2"]]);
    const again = joinLocations(first?.manifest ?? STARS, [], "loc-2", "loc-1");
    expect(again?.manifest).toBe(first?.manifest);
    expect(again?.link).toEqual(["loc-2", "loc-1"]);
    expect(first && parsed(first.manifest).errors).toEqual([]);
  });

  it("removes a lane written either way round", () => {
    const m: ResolvedManifest = { ...STARS, lanes: [["loc-1", "loc-2"]] };
    expect(removeLink(m, "loc-2", "loc-1").lanes).toEqual([]);
    expect(deleteLink(m, [], "loc-1", "loc-2").lanes).toEqual([]);
  });

  it("refuses a star joined to itself or to one that is not there", () => {
    expect(joinLocations(STARS, [], "loc-1", "loc-1")).toBeUndefined();
    expect(joinLocations(STARS, [], "loc-1", "loc-9")).toBeUndefined();
  });
});

describe("Delete on a selected link", () => {
  it("sets a pair that touches to Blocked", () => {
    const next = deleteLink(LAND, BORDERS, "north", "south");
    expect(lists(next)).toEqual({ ...NONE, blockedBorders: ["north+south"] });
    expect(parsed(next).errors).toEqual([]);
  });

  it("changes nothing for a pair that is already blocked", () => {
    const blocked = deleteLink(LAND, BORDERS, "north", "south");
    expect(deleteLink(blocked, BORDERS, "south", "north")).toBe(blocked);
  });

  it("clears a pair that touches and is a road, into Blocked and not a border", () => {
    const road = setLinkChoice(LAND, BORDERS, "north", "south", "road");
    const next = deleteLink(road, BORDERS, "north", "south");
    expect(lists(next)).toEqual({ ...NONE, blockedBorders: ["north+south"] });
  });

  it("removes a pair that does not touch from all three lists", () => {
    const joined = joinLocations(LAND, BORDERS, "island", "east");
    const next = deleteLink(
      joined?.manifest ?? LAND,
      BORDERS,
      "east",
      "island",
    );
    expect(lists(next)).toEqual(NONE);
  });
});
