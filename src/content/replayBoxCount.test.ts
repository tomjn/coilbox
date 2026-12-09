/** Counting what is inside a box on the replay's unit map (#5643). */
import { describe, expect, it } from "vitest";
import type { ReplayTrackHeader, ReplayTrackUnitType } from "./bindings";
import { boxFromCorners, countInBox, unitCosts } from "./replayBoxCount";
import type { UnitMark } from "./replayTrack";

const type = (metalCost: number) => ({ metalCost }) as ReplayTrackUnitType;

function header(over: Partial<ReplayTrackHeader> = {}): ReplayTrackHeader {
  return {
    firstFrame: 0,
    unitDefs: ["tank", "bot", "factory"],
    unitTypes: [type(100), type(50), type(1000)],
    teams: [
      {
        id: 0,
        allyTeam: 0,
        isAi: false,
        colour: [0, 0, 0],
        side: "",
        leader: "a",
      },
      {
        id: 1,
        allyTeam: 0,
        isAi: false,
        colour: [0, 0, 0],
        side: "",
        leader: "b",
      },
      {
        id: 2,
        allyTeam: 1,
        isAi: true,
        colour: [0, 0, 0],
        side: "",
        leader: "c",
      },
    ],
    features: {
      def: [],
      team: [],
      x: [],
      z: [],
      rotation: [],
      first: [],
      last: [],
      metal: [],
      wreck: [],
    },
    ...over,
  } as ReplayTrackHeader;
}

const unit = (
  team: number,
  def: number,
  x: number,
  z: number,
  build = 1,
): UnitMark => ({
  serial: 0,
  def,
  team,
  x,
  z,
  fx: 0,
  fz: 1,
  health: 1,
  build,
  flags: 0,
  stockpile: 0,
  shield: 0,
  params: 0,
  sight: 3,
});

function track(h: ReplayTrackHeader, units: UnitMark[], ready = true) {
  return {
    header: h,
    forEachUnit(_frame: number, visit: (u: UnitMark) => void) {
      if (!ready) return false;
      for (const u of units) visit(u);
      return true;
    },
  };
}

const box = boxFromCorners({ x: 500, z: 500 }, { x: 100, z: 100 });

describe("countInBox", () => {
  it("counts each side's units inside the box and leaves out those outside", () => {
    const h = header();
    const got = countInBox(
      track(h, [
        unit(0, 0, 200, 200),
        unit(1, 0, 300, 300),
        unit(1, 1, 400, 150),
        unit(2, 1, 250, 450),
        unit(0, 0, 600, 200),
        unit(2, 2, 50, 50),
      ]),
      10,
      box,
      unitCosts(h),
    );
    expect(got?.sides).toEqual([
      {
        allyTeam: 0,
        units: 3,
        value: 250,
        unpriced: 0,
        types: [
          { def: 0, count: 2 },
          { def: 1, count: 1 },
        ],
      },
      {
        allyTeam: 1,
        units: 1,
        value: 50,
        unpriced: 0,
        types: [{ def: 1, count: 1 }],
      },
    ]);
  });

  it("counts a half built unit for half its cost", () => {
    const h = header();
    const got = countInBox(
      track(h, [unit(2, 2, 200, 200, 0.5)]),
      10,
      box,
      unitCosts(h),
    );
    expect(got?.sides[0]).toMatchObject({ units: 1, value: 500 });
  });

  it("counts wrecks that appeared during the match with their metal", () => {
    const h = header({
      firstFrame: 5,
      features: {
        def: [0, 0, 0, 0],
        team: [255, 255, 255, 255],
        x: [200, 300, 200, 900],
        z: [200, 300, 200, 900],
        rotation: [0, 0, 0, 0],
        // A tree from the start, two wrecks, one outside.
        first: [5, 8, 9, 8],
        last: [99, 99, 99, 99],
        metal: [0, 40, 60, 70],
        wreck: [false, true, true, true],
      },
    });
    const got = countInBox(track(h, []), 10, box, unitCosts(h));
    expect(got).toEqual({ sides: [], wrecks: 2, wreckMetal: 100 });
  });

  it("has no wreck metal for a track from before it was recorded", () => {
    const h = header({
      features: {
        def: [0],
        team: [255],
        x: [200],
        z: [200],
        rotation: [0],
        first: [3],
        last: [99],
        metal: [null],
        wreck: [true],
      },
    });
    const got = countInBox(track(h, []), 10, box, unitCosts(h));
    expect(got).toMatchObject({ wrecks: 1, wreckMetal: null });
  });

  it("is null while the frame's window is not loaded", () => {
    const h = header();
    expect(countInBox(track(h, [], false), 10, box, unitCosts(h))).toBeNull();
  });
});

describe("unitCosts", () => {
  it("takes the track's own costs", () => {
    expect(unitCosts(header())).toEqual([100, 50, 1000]);
  });

  it("falls back to the match stats file's unit types by name", () => {
    const h = header({ unitTypes: [] });
    const stats = {
      name: ["BOT", "tank"],
      class: [],
      metal: [55, 110],
      energy: [],
      icon: [],
    };
    expect(unitCosts(h, stats)).toEqual([110, 55, null]);
  });

  it("leaves an unknown cost out of the value and says how many", () => {
    const h = header({ unitTypes: [] });
    const got = countInBox(
      track(h, [unit(0, 0, 200, 200)]),
      10,
      box,
      unitCosts(h, null),
    );
    expect(got?.sides[0]).toMatchObject({ units: 1, value: 0, unpriced: 1 });
  });
});
