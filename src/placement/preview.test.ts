import { describe, expect, it } from "vitest";

import type { Ground } from "@/blueprint/buildable";
import {
  BUILD_SQUARE,
  buildGridSnap,
  footprintRect,
  snapToBuildGrid,
} from "@/blueprint/footprint";
import { turnPlacement } from "@/lib/scenarioEditing/editing";
import { scenarioPlacements } from "@/lib/scenarioEditing/placements";
import { newScenario } from "@/scenario/create";
import type { Scenario } from "@/scenario/model";
import { baseFootprints, type Placement } from "./placements";
import {
  draggedBuilding,
  layoutPreview,
  NUDGE_LIMIT,
  nudgedPreview,
  nudgeSentence,
  nudgeToFit,
  nudgeWords,
  placeKind,
  previewArmed,
  previewChecks,
  previewCount,
  previewMovable,
  previewNote,
  previewSentence,
  previewTrouble,
  sameCount,
  samePlace,
  turnedMarks,
  withoutBuilding,
} from "./preview";

/** Balanced Annihilation's own numbers, so the shapes below really exist. A
 *  fusion plant is 5 by 4, which is the rectangle worth turning: its two axes
 *  snap by different rules, so a quarter turn moves it. */
const units = [
  { name: "armsolar", footprintX: 5, footprintZ: 5, maxSlope: 20 },
  { name: "armlab", footprintX: 6, footprintZ: 6, maxSlope: 15 },
  { name: "armmex", footprintX: 3, footprintZ: 3, maxSlope: 40 },
  { name: "armfus", footprintX: 5, footprintZ: 4, maxSlope: 15 },
];

/** Ground at one height everywhere, which every building stands on. */
const flat: Ground = {
  cornerAt: () => 100,
  slack: 0,
  minHeight: 0,
  maxHeight: 500,
  hasWater: true,
};

/** A cliff along x: everything east of 400 elmos is 200 elmos higher. */
const cliff: Ground = {
  cornerAt: (x) => (x * 8 >= 400 ? 300 : 100),
  slack: 0,
  minHeight: 0,
  maxHeight: 500,
  hasWater: true,
};

const solarAt = (x: number, z: number) => ({
  def: "armsolar",
  pos: { x, z },
  facing: 0 as const,
});

describe("layoutPreview", () => {
  it("stands each building where the engine would, not where it was asked", () => {
    const { footprintOf } = previewChecks(units, null);
    // A five square footprint centres in the middle of a build square, so a
    // point part way across one is pulled to that middle.
    const marks = layoutPreview([solarAt(100, 100)], footprintOf, []);
    expect(marks).toHaveLength(1);
    expect(marks[0].pos).toEqual({ x: 104, z: 104 });
    expect(marks[0].footprint).toEqual({ x: 5, z: 5 });
  });

  it("marks a building wanting ground something already standing wants", () => {
    const { footprintOf } = previewChecks(units, null);
    const standing = [
      { rect: footprintRect({ x: 104, z: 104 }, { x: 5, z: 5 }, 0) },
    ];
    const marks = layoutPreview(
      [solarAt(100, 100), solarAt(100 + 6 * BUILD_SQUARE, 100)],
      footprintOf,
      standing,
    );
    expect(marks[0].overlapping).toBe(true);
    expect(marks[1].overlapping).toBe(false);
  });

  it("marks two of its own buildings fighting over one piece of ground", () => {
    const { footprintOf } = previewChecks(units, null);
    const marks = layoutPreview(
      [solarAt(100, 100), solarAt(116, 100)],
      footprintOf,
      [],
    );
    expect(marks.map((mark) => mark.overlapping)).toEqual([true, true]);
  });

  it("says which nothing it has about the ground with no map to ask", () => {
    const { footprintOf, standingOf } = previewChecks(units, null);
    const marks = layoutPreview(
      [solarAt(100, 100)],
      footprintOf,
      [],
      standingOf,
    );
    expect(marks[0].standing).toBe("no-ground");
  });

  it("passes a building on flat ground and refuses one on a cliff", () => {
    const level = previewChecks(units, flat);
    const step = previewChecks(units, cliff);
    const at = solarAt(400, 100);
    expect(
      layoutPreview([at], level.footprintOf, [], level.standingOf)[0].standing,
    ).toBe("fine");
    expect(
      layoutPreview([at], step.footprintOf, [], step.standingOf)[0].standing,
    ).toBe("slope");
  });

  it("counts what is wrong and says it in words", () => {
    const { footprintOf } = previewChecks(units, null);
    const standing = [
      { rect: footprintRect({ x: 104, z: 104 }, { x: 5, z: 5 }, 0) },
    ];
    const clear = previewCount(
      layoutPreview([solarAt(1000, 1000)], footprintOf, standing),
    );
    expect(clear).toEqual({
      total: 1,
      clashes: 0,
      unstable: 0,
      tooDeep: 0,
      tooShallow: 0,
      unjudged: 1,
      absent: 0,
    });
    // Nothing asked about the ground here, so having room is all it may claim.
    expect(previewSentence(clear)).toBe(
      "1 building, and it has room here. It has not been checked against the ground.",
    );
    expect(previewTrouble(clear)).toBe(false);

    const fighting = previewCount(
      layoutPreview(
        [solarAt(100, 100), solarAt(1000, 1000)],
        footprintOf,
        standing,
      ),
    );
    expect(fighting.clashes).toBe(1);
    expect(previewSentence(fighting)).toBe(
      "1 of 2 wants ground another building has, in red. None of them has been checked against the ground.",
    );
    expect(previewTrouble(fighting)).toBe(true);
  });

  it("says both reasons the engine would refuse a building", () => {
    const both = {
      total: 12,
      clashes: 3,
      unstable: 2,
      tooDeep: 0,
      tooShallow: 0,
      unjudged: 0,
      absent: 0,
    };
    expect(previewSentence(both)).toBe(
      "3 of 12 want ground another building has, in red. 2 are on ground too steep for them, in amber.",
    );
    expect(
      previewSentence({
        total: 12,
        clashes: 0,
        unstable: 1,
        tooDeep: 0,
        tooShallow: 0,
        unjudged: 0,
        absent: 0,
      }),
    ).toBe("1 of 12 is on ground too steep for it, in amber.");
  });

  /**
   * Issue #1552. Both ends of the band are cyan, so the sentence is the only
   * thing that can say which way a building has to move.
   */
  it("says which way the water is wrong", () => {
    const none = {
      total: 12,
      clashes: 0,
      unstable: 0,
      tooDeep: 0,
      tooShallow: 0,
      unjudged: 0,
      absent: 0,
    };
    expect(previewSentence({ ...none, tooDeep: 1 })).toBe(
      "1 of 12 is in water too deep for it, in cyan.",
    );
    expect(previewSentence({ ...none, tooShallow: 2 })).toBe(
      "2 of 12 are not in deep enough water, in cyan.",
    );
    expect(previewSentence({ ...none, tooDeep: 1, tooShallow: 1 })).toBe(
      "1 of 12 is in water too deep for it, in cyan. 1 is not in deep enough water, in cyan.",
    );
    expect(previewTrouble({ ...none, tooShallow: 1 })).toBe(true);
    expect(previewMovable({ ...none, tooDeep: 1 })).toBe(true);
  });

  /**
   * Issue #1445. A layout carrying a unit this game has not got is worth saying
   * before the click as much as after it, because the click is the moment
   * somebody is choosing where to put somebody else's base.
   */
  it("counts the units this game has not got, and calls it trouble", () => {
    const some = {
      total: 12,
      clashes: 0,
      unstable: 0,
      tooDeep: 0,
      tooShallow: 0,
      unjudged: 0,
      absent: 2,
    };
    expect(previewSentence(some)).toBe(
      "2 of 12 are units this game has not got, in violet.",
    );
    expect(previewTrouble(some)).toBe(true);
  });

  /**
   * Issue #1491. A preview that says twelve buildings all have room, when three
   * of them were never checked against the ground, is the same false assurance
   * the map was giving. Said as a plain fact rather than in amber, because an
   * unknown is not a refusal.
   */
  it("says how many of them nothing judged", () => {
    expect(
      previewSentence({
        total: 12,
        clashes: 0,
        unstable: 0,
        tooDeep: 0,
        tooShallow: 0,
        unjudged: 3,
        absent: 0,
      }),
    ).toBe(
      "12 buildings, and they all have room here. 3 of them have not been checked against the ground.",
    );
    expect(
      previewTrouble({
        total: 12,
        clashes: 0,
        unstable: 0,
        tooDeep: 0,
        tooShallow: 0,
        unjudged: 3,
        absent: 0,
      }),
    ).toBe(false);
  });

  it("knows a frame that would draw the layout where it already is", () => {
    // What keeps a pointer move cheap: the origin is snapped, so most of the
    // pointer's travel lands the layout on the squares it is already on.
    const at = (x: number) =>
      [0, 96].map((offset) => ({
        def: "armsolar",
        pos: snapToBuildGrid({ x: x + offset, z: 100 }, { x: 5, z: 5 }, 0),
        facing: 0 as const,
      }));
    const near = at(100);
    const same = at(107);
    const along = at(140);
    expect(samePlace(near, same)).toBe(true);
    expect(samePlace(near, along)).toBe(false);
    expect(samePlace(near, near.slice(1))).toBe(false);
  });

  it("leaves a surface alone while the same thing is true", () => {
    const one = {
      total: 12,
      clashes: 1,
      unstable: 0,
      tooDeep: 0,
      tooShallow: 0,
      unjudged: 0,
      absent: 0,
    };
    expect(sameCount(one, { ...one })).toBe(true);
    expect(sameCount(one, { ...one, clashes: 2 })).toBe(false);
    // The moment the game's units arrive, the same layout stops being unjudged
    // and the sentence has to be redrawn.
    expect(sameCount(one, { ...one, unjudged: 12 })).toBe(false);
    expect(sameCount(one, null)).toBe(false);
    expect(sameCount(null, null)).toBe(true);
  });

  /**
   * Counted rather than timed, as the search below is, because a wall clock
   * budget fails on a busy machine. What the budget protected is that a pointer
   * move does a bounded amount of work: one pass over the layout, and one look
   * at each building on the map for each building in the layout.
   */
  it("is cheap enough to run on every pointer move (issue #1464)", () => {
    // Thirty buildings against a map already holding two hundred, which is a
    // bigger mission than anybody builds. The layout stands clear of them all,
    // so no comparison ends early and this is the most work there is.
    let corners = 0;
    const { footprintOf, standingOf } = previewChecks(units, {
      ...flat,
      cornerAt: () => {
        corners++;
        return 100;
      },
    });
    const layout = Array.from({ length: 30 }, (_, at) =>
      solarAt(1000 + at * 6 * BUILD_SQUARE, 2000),
    );
    let compared = 0;
    const standing = Array.from({ length: 200 }, (_, at) => {
      const rect = footprintRect(
        { x: 200 + (at % 20) * 96, z: 200 + Math.floor(at / 20) * 96 },
        { x: 5, z: 5 },
        0,
      );
      return {
        get rect() {
          compared++;
          return rect;
        },
      };
    });
    let measured = 0;
    let asked = 0;
    const marks = layoutPreview(
      layout,
      (def) => {
        measured++;
        return footprintOf(def);
      },
      standing,
      (mark) => {
        asked++;
        return standingOf(mark);
      },
    );
    expect(marks.some((mark) => mark.overlapping)).toBe(false);
    expect(measured).toBe(30);
    expect(asked).toBe(30);
    expect(compared).toBe(30 * 200);
    // A five square building covers ten heightmap squares each way. The slope
    // check reads the four corners of each, and the height it is built at reads
    // the four around its middle.
    expect(corners).toBe(30 * (4 * 10 * 10 + 4));
  });
});

/**
 * Issue #1482. Seeing that a base does not fit is half an answer. The other
 * half is where it would, which is a search of the same question over the
 * squares around the pointer.
 */
describe("nudgeToFit", () => {
  const { footprintOf, standingOf } = previewChecks(units, flat);

  /** The ground a solar collector is already standing on at a point, for a
   *  layout to be dropped on top of. */
  const taken = (x: number, z: number) => ({
    rect: footprintRect(
      snapToBuildGrid({ x, z }, { x: 5, z: 5 }, 0),
      { x: 5, z: 5 },
      0,
    ),
  });

  /** A layout of terrain steps alone has no footprint to clash with anything,
   *  so it fits where it is (issue #4829). */
  it("offers where it is for a layout with no buildings", () => {
    const found = nudgeToFit([], footprintOf, [], standingOf);
    expect(found?.squares).toEqual({ x: 0, z: 0 });
    expect(found?.delta).toEqual({ x: 0, z: 0 });
  });

  it("offers where it is when the layout already fits", () => {
    const found = nudgeToFit(
      [solarAt(1000, 1000)],
      footprintOf,
      [],
      standingOf,
    );
    expect(found?.squares).toEqual({ x: 0, z: 0 });
    expect(found?.delta).toEqual({ x: 0, z: 0 });
  });

  /** Two five square buildings clear each other at five build squares and not
   *  before, so the nearest spot is five squares off, and north wins a tie. */
  it("moves the whole layout off ground another building has", () => {
    const found = nudgeToFit(
      [solarAt(1000, 1000)],
      footprintOf,
      [taken(1000, 1000)],
      standingOf,
    );
    expect(found?.squares).toEqual({ x: 0, z: -5 });
    expect(found?.delta).toEqual({ x: 0, z: -5 * BUILD_SQUARE });
  });

  /** A nudge that fixes the overlap and lands the base on a slope has not
   *  helped, so the ground is asked about every candidate as well. */
  it("passes over a spot that is clear and too steep", () => {
    const step: Ground = {
      cornerAt: (_x, z) => (z * 8 < 900 ? 300 : 100),
      slack: 0,
      minHeight: 0,
      maxHeight: 500,
      hasWater: true,
    };
    const on = previewChecks(units, step);
    const found = nudgeToFit(
      [solarAt(1000, 1000)],
      on.footprintOf,
      [taken(1000, 1000)],
      on.standingOf,
    );
    expect(found?.squares).toEqual({ x: -5, z: 0 });
  });

  /** Moving the base cannot conjure up a unit the game has not got, so an
   *  absent def is not something a spot is judged on. */
  it("does not hunt for a spot that would fix a missing unit", () => {
    const found = nudgeToFit(
      [{ def: "armnope", pos: { x: 1000, z: 1000 }, facing: 0 }],
      footprintOf,
      [],
      standingOf,
    );
    expect(found?.squares).toEqual({ x: 0, z: 0 });
  });

  /** A pointer move must not turn into a scan of the map, so the search stops
   *  and the offer is simply absent. */
  it("gives up rather than searching further than its bound", () => {
    const wall = Array.from({ length: 25 }, (_, at) =>
      taken(1000 + ((at % 5) - 2) * 80, 1000 + (Math.floor(at / 5) - 2) * 80),
    );
    expect(
      nudgeToFit([solarAt(1000, 1000)], footprintOf, wall, standingOf, 2),
    ).toBe(null);
  });

  it("says which way it would go, in build squares", () => {
    expect(nudgeWords({ x: 0, z: -2 })).toBe("2 squares north");
    expect(nudgeWords({ x: 1, z: 0 })).toBe("1 square east");
    expect(nudgeWords({ x: -3, z: 2 })).toBe("2 squares south and 3 west");
  });

  it("offers it in words, and says when there was nothing to offer", () => {
    expect(
      nudgeSentence({
        delta: { x: 0, z: -32 },
        squares: { x: 0, z: -2 },
      }),
    ).toBe(
      "Press N to put it down 2 squares north instead, outlined, where it fits.",
    );
    expect(nudgeSentence("nowhere")).toBe(
      `Nothing within ${NUDGE_LIMIT} squares of here fits.`,
    );
    expect(nudgeSentence(null)).toBe("");
  });

  /**
   * Issue #1543. A direction and a number of squares is something an author has
   * to picture. The spot itself is a shape, drawn beside the layout the pointer
   * is holding, and it has to be the same spot the key press takes.
   */
  describe("the spot it is offering", () => {
    it("stands the layout a whole nudge away from where the pointer has it", () => {
      const standing = [taken(1000, 1000)];
      const held = [solarAt(1000, 1000)];
      const found = nudgeToFit(held, footprintOf, standing, standingOf);
      if (!found) throw new Error("there is a spot five squares north");
      const here = layoutPreview(held, footprintOf, standing, standingOf);
      const there = nudgedPreview(
        held,
        found,
        footprintOf,
        standing,
        standingOf,
      );
      expect(there).toHaveLength(1);
      expect(there[0].pos).toEqual({
        x: here[0].pos.x + found.delta.x,
        z: here[0].pos.z + found.delta.z,
      });
    });

    /** The offer is only made where the whole layout fits, so what is drawn
     *  carries no refusal to read. */
    it("draws a spot with nothing wrong with it", () => {
      const standing = [taken(1000, 1000)];
      const held = [
        solarAt(1000, 1000),
        solarAt(1000 + 6 * BUILD_SQUARE, 1000),
      ];
      const found = nudgeToFit(held, footprintOf, standing, standingOf);
      if (!found) throw new Error("there is a spot for both of them");
      const there = nudgedPreview(
        held,
        found,
        footprintOf,
        standing,
        standingOf,
      );
      expect(there).toHaveLength(2);
      for (const mark of there) {
        expect(mark.overlapping).toBe(false);
        expect(mark.standing).toBe("fine");
      }
    });
  });

  /**
   * What makes the search cheap enough to run on a pointer move (issue #1576).
   *
   * Counted rather than timed. This runs in a suite of three hundred files at
   * once, so a wall clock budget here reports a busy machine as a performance
   * regression, and a failure that means "your laptop was busy" is a failure
   * people learn to ignore.
   *
   * The search is over a bounded space, so the work it does is a number: how
   * many spots it tries, and how much of the layout it stands at each. Both are
   * asked for through the lookups the caller passes in, which is where the cost
   * of the search actually lives.
   */
  it("tries each spot in its bound once, and gives up on one at the first building it cannot place", () => {
    // The worst case: thirty buildings on a map already holding two hundred,
    // where every square the search tries is refused, so it tries all of them.
    const layout = Array.from({ length: 30 }, (_, at) =>
      solarAt(1000 + (at % 6) * 96, 1000 + Math.floor(at / 6) * 96),
    );
    const standing = Array.from({ length: 200 }, (_, at) =>
      taken(200 + (at % 20) * 96, 200 + Math.floor(at / 20) * 96),
    );

    let stood = 0;
    let asked = 0;
    const found = nudgeToFit(
      layout,
      (def) => {
        stood++;
        return footprintOf(def);
      },
      standing,
      (mark) => {
        asked++;
        return standingOf(mark);
      },
    );

    expect(found).toBeNull();
    // Every spot within the bound, and nothing outside it.
    const spots = (2 * NUDGE_LIMIT + 1) ** 2;
    // One building stood per spot: each is refused by the first thing tried, so
    // the other twenty nine are never placed. Carrying on to the end of the
    // layout at every spot would be 8,670 of these instead.
    expect(stood).toBe(spots);
    // And the ground, which is the expensive question, is never asked about a
    // building that a rectangle has already refused.
    expect(asked).toBe(0);
  });
});

/**
 * Issue #1512. A building being dragged is a layout of one under the pointer,
 * so it is the same preview with the same marks, asked about one of the
 * document's own buildings instead of about one it has not got yet.
 */
describe("draggedBuilding", () => {
  const building = (over: Partial<Placement> = {}): Placement => ({
    key: "base:pf1#0",
    kind: "base",
    id: "pf1",
    index: 0,
    def: "armsolar",
    team: "p0",
    pos: { x: 504, z: 600 },
    facing: 0,
    ...over,
  });

  it("carries the building the drag picked up, as far as the drag has got", () => {
    const at = draggedBuilding([building()], "base:pf1#0", { x: 96, z: -32 });
    expect(at).toEqual({
      def: "armsolar",
      facing: 0,
      pos: { x: 600, z: 568 },
    });
  });

  /**
   * Issue #1517. What the author took hold of is the building on the map, which
   * stands on the square the grid drew rather than on the point its layout
   * names. The drop carries it from the same point, so a drag that has gone
   * nowhere shows the building where it already is.
   */
  it("shifts the square the grid drew, which is the building on the map", () => {
    const drawn = building({ pos: { x: 504, z: 600 } });
    const held = draggedBuilding([drawn], "base:pf1#0", { x: 0, z: 0 });
    expect(held?.pos).toEqual({ x: 504, z: 600 });
  });

  it("carries nothing for anything that has no footprint", () => {
    const mobile = building({ key: "actor:a1", kind: "actor", id: "a1" });
    const nowhere = { x: 0, z: 0 };
    expect(draggedBuilding([mobile], "actor:a1", nowhere)).toBe(null);
    expect(draggedBuilding([building()], "zone:z1", nowhere)).toBe(null);
  });
});

describe("withoutBuilding", () => {
  const mark = (key: string) =>
    layoutPreview(
      [solarAt(100, 100)],
      previewChecks(units, null).footprintOf,
      [],
    ).map((one) => ({ ...one, key }))[0];

  /** The building being dragged is drawn where it is going rather than where it
   *  came from, so the ground it came from is nobody's while the drag lasts. */
  it("drops the ground the building being dragged came from", () => {
    const marks = [mark("base:pf1#0"), mark("base:pf1#1")];
    expect(withoutBuilding(marks, "base:pf1#0").map((one) => one.key)).toEqual([
      "base:pf1#1",
    ]);
  });

  it("hands back the same list when nothing is being dragged", () => {
    const marks = [mark("base:pf1#0")];
    expect(withoutBuilding(marks, null)).toBe(marks);
  });
});

/**
 * Issue #1541. A turn moves a building half a build square whenever one side of
 * its footprint is odd and the other even, and an author only found that out
 * after taking it. Every other edit of a building is drawn before it happens.
 */
describe("turnedMarks", () => {
  const { footprintOf, standingOf } = previewChecks(units, flat);
  const snap = buildGridSnap(units);

  /** One base with one building on its origin. A fusion plant is the rectangle
   *  worth turning, and a solar collector is the square that does not move. */
  const base = (def: string): Scenario => ({
    ...newScenario("test"),
    blueprints: [
      {
        id: "bp1",
        name: "The keep",
        buildings: [{ def, offset: { x: 0, z: 0 }, facing: 0 }],
      },
    ],
    bases: [
      {
        id: "b1",
        blueprint: "bp1",
        team: "p0",
        origin: { x: 2000, z: 2000 },
        buildings: [],
      },
    ],
  });

  const standing = (doc: Scenario) =>
    baseFootprints(scenarioPlacements(doc, snap), units, flat);

  it("draws the squares the turn will stand it on", () => {
    // A 5 by 4 on 2000, 2000 stands at 2008, 2000, and the quarter turn swaps
    // which axis snaps which way.
    const marks = turnedMarks(
      base("armfus"),
      "base:b1#0",
      footprintOf,
      [],
      standingOf,
    );
    expect(marks).toHaveLength(1);
    expect(marks[0].pos).toEqual({ x: 2000, z: 2008 });
    expect(marks[0].facing).toBe(1);
  });

  /** The whole point of drawing it: what is outlined is where the button puts
   *  it, on this turn and on the next one. */
  it("draws where the turn itself puts the building", () => {
    let doc = base("armfus");
    for (let turn = 0; turn < 4; turn++) {
      const drawn = turnedMarks(
        doc,
        "base:b1#0",
        footprintOf,
        [],
        standingOf,
      )[0];
      doc = turnPlacement(doc, "base:b1#0", 1);
      const landed = scenarioPlacements(doc, snap).find(
        (one) => one.key === "base:b1#0",
      );
      expect(drawn.pos).toEqual(landed?.pos);
      expect(drawn.facing).toBe(landed?.facing);
    }
  });

  /** Most buildings are square and a turn leaves them on the same ground. An
   *  outline over the square a building is already on says a move happened
   *  where none did, so nothing is drawn. */
  it("draws nothing for a turn that moves the building nowhere", () => {
    expect(
      turnedMarks(base("armsolar"), "base:b1#0", footprintOf, [], standingOf),
    ).toEqual([]);
  });

  /** The building's own ground is not ground it can clash with. Its two
   *  facings overlap heavily, so counting it would paint every turn red. */
  it("does not mark the turn against the square it is leaving", () => {
    const doc = base("armfus");
    const marks = turnedMarks(
      doc,
      "base:b1#0",
      footprintOf,
      standing(doc),
      standingOf,
    );
    expect(marks[0].overlapping).toBe(false);
  });

  /** A rectangle turned on its side reaches one build square further along the
   *  other axis, so a turn can walk a building into a neighbour it is not
   *  touching. Which is the news. */
  it("marks a turn that will land the building in a neighbour", () => {
    const doc = base("armfus");
    // A solar collector one square clear of the fusion plant's south edge: the
    // plant reaches it once it is on its side and not before.
    const neighbour = layoutPreview(
      [{ def: "armsolar", pos: { x: 2000, z: 2072 }, facing: 0 as const }],
      footprintOf,
      [],
      standingOf,
    ).map((one) => ({ ...one, key: "base:b2#0" }));
    const occupied = [...standing(doc), ...neighbour];
    expect(occupied.every((one) => !one.overlapping)).toBe(true);

    const marks = turnedMarks(
      doc,
      "base:b1#0",
      footprintOf,
      occupied,
      standingOf,
    );
    expect(marks[0].overlapping).toBe(true);
  });

  it("has nothing to draw for anything but a base's building", () => {
    const doc = base("armfus");
    for (const key of ["actor:a1", "group:g1#0", "base:b9#0", "nonsense"]) {
      expect(turnedMarks(doc, key, footprintOf, [], standingOf)).toEqual([]);
    }
  });
});

/** Issue #2285: which of the map's notes belongs over the terrain, and how many
 *  of them at once. */
describe("previewNote", () => {
  const clean = {
    total: 2,
    clashes: 0,
    unstable: 0,
    tooDeep: 0,
    tooShallow: 0,
    unjudged: 0,
    absent: 0,
  };
  const clashing = { ...clean, clashes: 1 };

  it("says nothing when the pointer is carrying nothing", () => {
    expect(previewNote(null, null, false)).toBeNull();
  });

  it("says what the squares mean, and is not a warning when they are fine", () => {
    expect(previewNote(clean, null, false)).toEqual({
      text: "2 buildings, and they all have room here.",
      trouble: false,
    });
  });

  it("carries the offer of a better spot in the same sentence", () => {
    expect(
      previewNote(
        clashing,
        { delta: { x: 32, z: 0 }, squares: { x: 2, z: 0 } },
        false,
      ),
    ).toEqual({
      text: "1 of 2 wants ground another building has, in red. Press N to put it down 2 squares east instead, outlined, where it fits.",
      trouble: true,
    });
  });

  it("says so when the search found nowhere, still in one sentence", () => {
    expect(previewNote(clashing, "nowhere", false)).toEqual({
      text: `1 of 2 wants ground another building has, in red. Nothing within ${NUDGE_LIMIT} squares of here fits.`,
      trouble: true,
    });
  });

  /** The click that is coming answers the question rather than placing what the
   *  pointer holds, so a sentence about where that would land is about a click
   *  nobody is about to make. */
  it("stands down while the map is waiting for a point", () => {
    expect(previewNote(clean, null, true)).toBeNull();
    expect(previewNote(clashing, "nowhere", true)).toBeNull();
  });
});

/**
 * Issue #2349. The ghost that is armed to place is a different thing from
 * `previewNote`'s sentence, but both stand down for the same reason: the
 * click that is coming answers the outstanding question rather than placing
 * what is armed. This pins that `previewArmed` uses the very flag
 * `previewNote` does, so the two cannot drift into disagreeing about it.
 */
describe("previewArmed", () => {
  const clean = {
    total: 1,
    clashes: 0,
    unstable: 0,
    tooDeep: 0,
    tooShallow: 0,
    unjudged: 0,
    absent: 0,
  };

  it("carries what is armed while nothing is waiting for a point", () => {
    expect(previewArmed("a ghost", false)).toBe("a ghost");
    expect(previewArmed(null, false)).toBeNull();
  });

  it("stands down whatever is armed while the map is waiting for a point", () => {
    expect(previewArmed("a ghost", true)).toBeNull();
  });

  it("agrees with previewNote about the same click, in both directions", () => {
    for (const answering of [false, true]) {
      const drawsGhost = previewArmed("a ghost", answering) !== null;
      const saysSentence = previewNote(clean, null, answering) !== null;
      expect(drawsGhost).toBe(saysSentence);
    }
  });
});

/**
 * Issue #2359. `placeKind` is the one rule `ScenarioMapScene` derives
 * `answering` from (which stands the ghost and the sentence down) and hands
 * the keyboard so Enter can name what a click would actually do. Pinning the
 * priority here is what keeps all three from drifting into naming three
 * different clicks.
 */
describe("placeKind", () => {
  const clean = {
    total: 1,
    clashes: 0,
    unstable: 0,
    tooDeep: 0,
    tooShallow: 0,
    unjudged: 0,
    absent: 0,
  };

  it("is a path being drawn first, whatever else is also outstanding", () => {
    expect(
      placeKind({ groupId: "g1", order: 0 }, "b1", { message: "pick" }),
    ).toEqual({ kind: "path", groupId: "g1", order: 0 });
  });

  it("is a base being moved next, when no path is being drawn", () => {
    expect(placeKind(null, "b1", { message: "pick" })).toEqual({
      kind: "moving",
      baseId: "b1",
    });
  });

  it("is a panel's question last, when neither a path nor a base is outstanding", () => {
    expect(placeKind(null, null, { message: "pick" })).toEqual({
      kind: "picking",
    });
  });

  it("is whatever is armed when nothing is outstanding", () => {
    expect(placeKind(null, null, null)).toEqual({ kind: "arm" });
  });

  it("agrees with previewArmed and previewNote about whether a click is spoken for", () => {
    for (const [drawingPath, moving, picking] of [
      [{ groupId: "g1", order: 0 }, null, null],
      [null, "b1", null],
      [null, null, { message: "pick" }],
      [null, null, null],
    ] as const) {
      const answering = placeKind(drawingPath, moving, picking).kind !== "arm";
      const drawsGhost = previewArmed("a ghost", answering) !== null;
      const saysSentence = previewNote(clean, null, answering) !== null;
      expect(drawsGhost).toBe(!answering);
      expect(saysSentence).toBe(!answering);
    }
  });
});
