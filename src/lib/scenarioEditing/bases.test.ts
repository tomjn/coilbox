import { describe, expect, it } from "vitest";
import { BUILD_SQUARE, buildingFootprints } from "@/blueprint/footprint";
import type { BaseBlueprint } from "@/blueprint/model";
import { onBuildGrid } from "@/blueprint/offGrid";
import {
  type SubstitutionPlan,
  substituteBlueprint,
} from "@/blueprint/substitution";
import type { UnitDatasetEntry } from "@/content/bindings";
import { newScenario } from "@/scenario/create";
import {
  baseBuildings,
  parseScenarioJson,
  type Scenario,
  type ScenarioBase,
} from "@/scenario/model";
import {
  addBase,
  addBuilding,
  buildableBy,
  buildingUnits,
  copyName,
  editBase,
  editBaseLayout,
  type LayoutEdit,
  moveBuilding,
  movedQueued,
  normaliseQueue,
  placeBlueprint,
  plusQueued,
  removeBase,
  removeBlueprint,
  removeBuilding,
  renameBlueprint,
  replaceBlueprint,
  setBlueprintOrdered,
  setOrigin,
  setQueue,
  sharingLayout,
  strayDefs,
  substituteQueues,
  withoutQueued,
} from "./bases";

const layout: BaseBlueprint = {
  id: "bp1",
  name: "The keep",
  buildings: [
    { def: "armlab", offset: { x: 0, z: 0 }, facing: 0 },
    { def: "armsolar", offset: { x: 128, z: 64 }, facing: 1 },
  ],
};

const base: ScenarioBase = {
  id: "b1",
  blueprint: "bp1",
  team: "p1",
  origin: { x: 1000, z: 2000 },
  buildings: [],
};

function document(): Scenario {
  return {
    ...newScenario("test"),
    blueprints: [structuredClone(layout)],
    bases: [structuredClone(base)],
  };
}

/** What a base is made of, which is the two halves read together. */
const buildingsOf = (scenario: Scenario, id = "b1") =>
  baseBuildings(
    scenario.blueprints,
    scenario.bases.find((b) => b.id === id) as ScenarioBase,
  );

const units: UnitDatasetEntry[] = [
  {
    name: "armlab",
    fullName: "Bot Lab",
    mobile: false,
    buildOptions: ["armpw", "armck"],
  },
  { name: "armsolar", fullName: "Solar Collector", mobile: false },
  { name: "armpw", fullName: "Pawn", mobile: true },
  { name: "armck", fullName: "Construction Bot", mobile: true },
];

describe("adding a base", () => {
  it("rounds the origin and every offset", () => {
    const next = addBase(newScenario("test"), "b2", "bp2", {
      team: "p0",
      origin: { x: 10.6, z: 20.2 },
      buildings: [{ def: "armsolar", offset: { x: 3.7, z: -1.2 }, facing: 2 }],
    });
    expect(next.bases[0].origin).toEqual({ x: 11, z: 20 });
    expect(next.blueprints[0].buildings[0].offset).toEqual({ x: 4, z: -1 });
  });

  /** The point of the split: what is put down is a layout plus a placement of
   *  it, so the layout is already the thing a later issue can save and reuse. */
  it("writes the layout and the placement that names it", () => {
    const next = addBase(newScenario("test"), "b2", "bp2", {
      team: "p0",
      origin: { x: 10, z: 20 },
      buildings: [
        { id: "lab", def: "armlab", offset: { x: 0, z: 0 }, facing: 0 },
      ],
    });
    expect(next.blueprints[0].buildings).toEqual([
      { def: "armlab", offset: { x: 0, z: 0 }, facing: 0 },
    ]);
    expect(next.bases[0].blueprint).toBe("bp2");
    expect(next.bases[0].buildings).toEqual([{ id: "lab" }]);
  });

  /** Issue #1315. A layout drawn by eye on one map's terrain is a layout that
   *  says something about that map, so which one it was is worth keeping. */
  it("records the map the layout was drawn on", () => {
    const next = addBase(newScenario("test"), "b2", "bp2", {
      team: "p0",
      origin: { x: 10, z: 20 },
      designedFor: "Comet Catcher Remake 1.8",
      buildings: [],
    });
    expect(next.blueprints[0].designedFor).toBe("Comet Catcher Remake 1.8");
  });

  it("records no map when there is none", () => {
    const next = addBase(newScenario("test"), "b2", "bp2", {
      team: "p0",
      origin: { x: 10, z: 20 },
      designedFor: "",
      buildings: [],
    });
    expect(next.blueprints[0].designedFor).toBeUndefined();
  });
});

describe("adding a building", () => {
  it("appends it to the layout with a rounded offset", () => {
    const next = addBuilding(document(), "b1", {
      def: "armwin",
      offset: { x: -63.5, z: 12.4 },
      facing: 3,
    });
    expect(next.blueprints[0].buildings).toHaveLength(3);
    expect(next.blueprints[0].buildings[2]).toEqual({
      def: "armwin",
      offset: { x: -63, z: 12 },
      facing: 3,
    });
  });

  /** The two lists are read by position, so an id landing on the wrong building
   *  is how a trigger ends up watching the wrong thing. */
  it("lines a new building's own fields up with the layout", () => {
    const next = addBuilding(document(), "b1", {
      id: "third",
      def: "armwin",
      offset: { x: 0, z: 0 },
      facing: 0,
    });
    expect(next.bases[0].buildings).toEqual([{}, {}, { id: "third" }]);
    expect(buildingsOf(next).map((b) => b.id)).toEqual([
      undefined,
      undefined,
      "third",
    ]);
  });

  it("hands the same document back when no base has that id", () => {
    const before = document();
    const after = addBuilding(before, "nope", {
      def: "armwin",
      offset: { x: 0, z: 0 },
      facing: 0,
    });
    expect(after).toBe(before);
  });
});

describe("moving a base", () => {
  it("moves it in whole build squares, leaving the offsets alone", () => {
    // 1000 to 500 is 500 elmos, which is 31 build squares and a bit. Moving the
    // bit as well would take every building in the base off the grid it was
    // built on, so the base stops on the square instead of on the click.
    const next = setOrigin(document(), "b1", { x: 500.4, z: 600.6 });
    expect(next.bases[0].origin).toEqual({ x: 504, z: 608 });
    expect(next.blueprints[0].buildings[1].offset).toEqual({ x: 128, z: 64 });
  });

  it("keeps every building on the ground it stood on", () => {
    const before = document();
    const next = setOrigin(before, "b1", { x: 1234, z: 5678 });
    const moved = {
      x: next.bases[0].origin.x - before.bases[0].origin.x,
      z: next.bases[0].origin.z - before.bases[0].origin.z,
    };
    expect(moved.x % BUILD_SQUARE).toBe(0);
    expect(moved.z % BUILD_SQUARE).toBe(0);
  });

  it("hands the same document back when no base has that id", () => {
    const before = document();
    expect(setOrigin(before, "nope", { x: 0, z: 0 })).toBe(before);
  });
});

describe("the base itself", () => {
  it("changes the team", () => {
    expect(editBase(document(), "b1", { team: "p2" }).bases[0].team).toBe("p2");
  });

  it("removes the whole base and leaves the layout it placed", () => {
    const next = removeBase(document(), "b1");
    expect(next.bases).toEqual([]);
    expect(next.blueprints.map((b) => b.id)).toEqual(["bp1"]);
  });

  it("hands the same document back when removing one that is not there", () => {
    const before = document();
    expect(removeBase(before, "nope")).toBe(before);
  });
});

describe("removing a building", () => {
  it("takes it out of both halves at once", () => {
    const withIds = setQueue(document(), "b1", 1, ["armpw"], false);
    const next = removeBuilding(withIds, "b1", 0);
    expect(next.blueprints[0].buildings.map((b) => b.def)).toEqual([
      "armsolar",
    ]);
    expect(next.bases[0].buildings).toEqual([{ queue: ["armpw"] }]);
  });

  it("takes the base with the last building and leaves the layout", () => {
    const one = removeBuilding(document(), "b1", 1);
    const none = removeBuilding(one, "b1", 0);
    expect(none.bases).toEqual([]);
    expect(none.blueprints.map((b) => b.id)).toEqual(["bp1"]);
  });

  it("hands the same document back for a building that is not there", () => {
    const before = document();
    expect(removeBuilding(before, "b1", 7)).toBe(before);
  });
});

describe("a layout two bases share", () => {
  /** The same layout placed twice, which is what a library blueprint dropped
   *  into a mission twice looks like. */
  function shared(): Scenario {
    const doc = document();
    return {
      ...doc,
      bases: [
        ...doc.bases,
        { ...structuredClone(base), id: "b2", origin: { x: 5000, z: 6000 } },
      ],
    };
  }

  const layoutOf = (scenario: Scenario, id: string) =>
    scenario.blueprints.find(
      (b) => b.id === scenario.bases.find((p) => p.id === id)?.blueprint,
    ) as BaseBlueprint;

  it("says which other bases are placed from it", () => {
    expect(sharingLayout(shared(), "b1")).toEqual(["b2"]);
    expect(sharingLayout(shared(), "b2")).toEqual(["b1"]);
    expect(sharingLayout(document(), "b1")).toEqual([]);
  });

  it("gives the edited base a layout of its own", () => {
    const next = addBuilding(shared(), "b1", {
      def: "armllt",
      offset: { x: 32, z: 32 },
      facing: 0,
    });
    expect(next.blueprints).toHaveLength(2);
    expect(next.bases[0].blueprint).not.toBe("bp1");
    expect(next.bases[1].blueprint).toBe("bp1");
    expect(layoutOf(next, "b1").buildings.map((b) => b.def)).toEqual([
      "armlab",
      "armsolar",
      "armllt",
    ]);
    expect(layoutOf(next, "b2").buildings.map((b) => b.def)).toEqual([
      "armlab",
      "armsolar",
    ]);
  });

  it("names the copy after the layout it was made from", () => {
    const once = addBuilding(shared(), "b1", {
      def: "armllt",
      offset: { x: 32, z: 32 },
      facing: 0,
    });
    expect(layoutOf(once, "b1").name).toBe("The keep copy");
  });

  it("takes a building out of the copy alone", () => {
    const next = removeBuilding(shared(), "b1", 0);
    expect(layoutOf(next, "b1").buildings.map((b) => b.def)).toEqual([
      "armsolar",
    ]);
    expect(layoutOf(next, "b2").buildings.map((b) => b.def)).toEqual([
      "armlab",
      "armsolar",
    ]);
  });

  it("writes through to every base when the author asked for that", () => {
    const next = addBuilding(
      shared(),
      "b1",
      { def: "armllt", offset: { x: 32, z: 32 }, facing: 0 },
      "shared",
    );
    expect(next.blueprints).toHaveLength(1);
    expect(layoutOf(next, "b2").buildings).toHaveLength(3);
  });

  it("edits a layout nothing else places in place", () => {
    const next = addBuilding(document(), "b1", {
      def: "armllt",
      offset: { x: 32, z: 32 },
      facing: 0,
    });
    expect(next.blueprints).toHaveLength(1);
    expect(next.bases[0].blueprint).toBe("bp1");
  });

  it("keeps the layout when one of the bases sharing it goes", () => {
    const next = removeBase(shared(), "b1");
    expect(next.bases.map((b) => b.id)).toEqual(["b2"]);
    expect(next.blueprints.map((b) => b.id)).toEqual(["bp1"]);
  });

  it("keeps the layout when a shared base loses its last building", () => {
    const one = removeBuilding(shared(), "b1", 1);
    const gone = removeBuilding(one, "b1", 0);
    expect(gone.bases.map((b) => b.id)).toEqual(["b2"]);
    expect(layoutOf(gone, "b2").buildings).toHaveLength(2);
  });
});

/**
 * Issue #6771. A base's ids and queues are read by position, so an edit that
 * moves the buildings of a layout several bases use has to move every one of
 * those bases' lists.
 */
describe("what each base says about its buildings", () => {
  const roles = (id: string) => [
    {},
    { id: `${id}-lab`, queue: [`${id}-unit`], repeat: true },
    { id: `${id}-wind` },
  ];

  /** Two bases on one layout of a solar, a factory and a wind generator, each
   *  with its own ids and queue on the last two. */
  function two(): Scenario {
    return {
      ...newScenario("test"),
      blueprints: [
        {
          id: "bp1",
          name: "The keep",
          buildings: [
            { def: "armsolar", offset: { x: 0, z: 0 }, facing: 0 },
            { def: "armlab", offset: { x: 128, z: 0 }, facing: 0 },
            { def: "armwin", offset: { x: 256, z: 0 }, facing: 0 },
          ],
        },
      ],
      bases: [
        { ...structuredClone(base), buildings: roles("b1") },
        { ...structuredClone(base), id: "b2", buildings: roles("b2") },
      ],
    };
  }

  /** Each building's def with the id and queue that go with it. */
  const named = (doc: Scenario, id: string) =>
    buildingsOf(doc, id).map((b) => [b.def, b.id, b.queue?.[0]]);
  const SOLAR = ["armsolar", undefined, undefined];
  const lab = (id: string) => ["armlab", `${id}-lab`, `${id}-unit`];
  const wind = (id: string) => ["armwin", `${id}-wind`, undefined];

  it("stays on its building in every base when a shared one is deleted", () => {
    const next = removeBuilding(two(), "b1", 0, "shared");
    expect(named(next, "b1")).toEqual([lab("b1"), wind("b1")]);
    expect(named(next, "b2")).toEqual([lab("b2"), wind("b2")]);
  });

  it("goes with the building that was deleted, in every base", () => {
    const next = removeBuilding(two(), "b1", 1, "shared");
    expect(named(next, "b1")).toEqual([SOLAR, wind("b1")]);
    expect(named(next, "b2")).toEqual([SOLAR, wind("b2")]);
  });

  it("stays on its building in every base when the shared order changes", () => {
    const next = moveBuilding(two(), "b1", 0, 1, "shared");
    expect(named(next, "b1")).toEqual([lab("b1"), SOLAR, wind("b1")]);
    expect(named(next, "b2")).toEqual([lab("b2"), SOLAR, wind("b2")]);
  });

  it("leaves the other base alone when only one base is edited", () => {
    const doc = two();
    const removed = removeBuilding(doc, "b1", 0);
    expect(named(removed, "b1")).toEqual([lab("b1"), wind("b1")]);
    expect(removed.bases[1]).toBe(doc.bases[1]);
    const moved = moveBuilding(doc, "b1", 0, 1);
    expect(named(moved, "b1")).toEqual([lab("b1"), SOLAR, wind("b1")]);
    expect(moved.bases[1]).toBe(doc.bases[1]);
  });

  it("leaves a base placed from another layout alone", () => {
    const doc = two();
    doc.blueprints.push({ ...structuredClone(doc.blueprints[0]), id: "bp2" });
    doc.bases.push({
      ...structuredClone(base),
      id: "b3",
      blueprint: "bp2",
      buildings: roles("b3"),
    });
    const next = removeBuilding(doc, "b1", 0, "shared");
    expect(next.bases[2]).toBe(doc.bases[2]);
  });

  it("moves past the end of a list that stops short", () => {
    const doc = two();
    doc.bases[1].buildings = roles("b2").slice(0, 2);
    const next = moveBuilding(doc, "b1", 1, 1, "shared");
    expect(named(next, "b2")).toEqual([
      SOLAR,
      ["armwin", undefined, undefined],
      lab("b2"),
    ]);
  });

  it("keeps a base that says nothing the same object", () => {
    const doc = two();
    doc.bases[1].buildings = [];
    expect(moveBuilding(doc, "b1", 0, 1, "shared").bases[1]).toBe(doc.bases[1]);
  });

  describe("when the layout is edited on its own", () => {
    const replaced = (from: (number | undefined)[] | undefined) => {
      const doc = two();
      const old = doc.blueprints[0].buildings;
      const buildings = (from ?? [0, 1, 2]).map((at) =>
        at === undefined
          ? { def: "armllt", offset: { x: 512, z: 0 }, facing: 0 as const }
          : old[at],
      );
      const next = replaceBlueprint(
        doc,
        { ...doc.blueprints[0], buildings },
        from,
      );
      return { doc, next };
    };

    it("follows a deleted, a moved and an added building in every base", () => {
      for (const id of ["b1", "b2"]) {
        expect(named(replaced([1, 2]).next, id)).toEqual([lab(id), wind(id)]);
        expect(named(replaced([1, 0, 2]).next, id)).toEqual([
          lab(id),
          SOLAR,
          wind(id),
        ]);
        expect(named(replaced([0, 1, 2, undefined]).next, id)).toEqual([
          SOLAR,
          lab(id),
          wind(id),
          ["armllt", undefined, undefined],
        ]);
      }
    });

    it("keeps every base the same object when no building moved", () => {
      for (const from of [undefined, [0, 1, 2], [0, 1, 2, undefined]]) {
        const { doc, next } = replaced(from);
        expect(next.bases[0]).toBe(doc.bases[0]);
        expect(next.bases[1]).toBe(doc.bases[1]);
      }
    });

    it("forgets every building when only terrain steps are left", () => {
      const doc = two();
      const wall = {
        kind: "raise" as const,
        shape: "wall" as const,
        points: [
          { x: 0, z: 0 },
          { x: 32, z: 0 },
        ],
        height: 16,
        before: 0,
      };
      const next = replaceBlueprint(
        doc,
        { ...doc.blueprints[0], buildings: [], terrain: [wall] },
        [],
      );
      expect(next.bases.map((b) => b.buildings)).toEqual([[], []]);
    });
  });
});

describe("a layout nothing places", () => {
  /** The document as it is left after the last base placed from a layout goes,
   *  which is what an author has while they think about where to put it back. */
  const unplaced = () => removeBase(document(), "b1");

  it("survives being saved and opened again", () => {
    const reopened = parseScenarioJson(JSON.stringify(unplaced()));
    expect(reopened?.blueprints.map((b) => b.name)).toEqual(["The keep"]);
  });

  it("goes when it is deleted on purpose", () => {
    expect(removeBlueprint(unplaced(), "bp1").blueprints).toEqual([]);
  });

  it("hands the same document back for a layout that is not there", () => {
    const before = unplaced();
    expect(removeBlueprint(before, "nope")).toBe(before);
  });

  /** Geometry going takes its placements with it, because a base with no
   *  buildings is nothing an author can see or select again. */
  it("takes every base placed from it when it is deleted", () => {
    const next = removeBlueprint(document(), "bp1");
    expect(next.blueprints).toEqual([]);
    expect(next.bases).toEqual([]);
  });

  it("goes back on the map without a second copy of the geometry", () => {
    const next = placeBlueprint(unplaced(), "b2", "bp1", {
      team: "p1",
      origin: { x: 500, z: 600 },
    });
    expect(next.blueprints).toHaveLength(1);
    expect(next.bases).toEqual([
      {
        id: "b2",
        blueprint: "bp1",
        team: "p1",
        origin: { x: 500, z: 600 },
        buildings: [],
      },
    ]);
  });

  /** A layout dropped in from outside has no trigger names and no queues, so a
   *  base placed from one carries none until an author adds them. */
  it("arrives with nothing a trigger can address and nothing queued", () => {
    const next = placeBlueprint(unplaced(), "b2", "bp1", {
      team: "p1",
      origin: { x: 0, z: 0 },
    });
    expect(buildingsOf(next, "b2")).toEqual([
      { def: "armlab", offset: { x: 0, z: 0 }, facing: 0 },
      { def: "armsolar", offset: { x: 128, z: 64 }, facing: 1 },
    ]);
  });

  it("places a layout a base is already placed from, sharing the geometry", () => {
    const next = placeBlueprint(document(), "b2", "bp1", {
      team: "p2",
      origin: { x: 40, z: 50 },
    });
    expect(next.blueprints).toHaveLength(1);
    expect(sharingLayout(next, "b1")).toEqual(["b2"]);
  });

  it("rounds the origin, because an author never means 1023.9997", () => {
    const next = placeBlueprint(unplaced(), "b2", "bp1", {
      team: "p1",
      origin: { x: 1023.9997, z: 60.5 },
    });
    expect(next.bases[0].origin).toEqual({ x: 1024, z: 61 });
  });

  it("hands the same document back when placing a layout that is not there", () => {
    const before = unplaced();
    expect(
      placeBlueprint(before, "b2", "nope", {
        team: "p1",
        origin: { x: 0, z: 0 },
      }),
    ).toBe(before);
  });
});

describe("naming a layout", () => {
  it("renames the one this base is placed from", () => {
    const next = renameBlueprint(document(), "b1", "Opening base");
    expect(next.blueprints[0].name).toBe("Opening base");
  });

  it("trims the name and refuses a blank one", () => {
    expect(
      renameBlueprint(document(), "b1", "  Keep  ").blueprints[0].name,
    ).toBe("Keep");
    const before = document();
    expect(renameBlueprint(before, "b1", "   ")).toBe(before);
    expect(renameBlueprint(before, "nope", "Keep")).toBe(before);
  });

  it("gives a shared layout's name to a copy rather than to both bases", () => {
    const doc = document();
    const two = {
      ...doc,
      bases: [...doc.bases, { ...structuredClone(base), id: "b2" }],
    };
    const next = renameBlueprint(two, "b1", "Opening base");
    expect(next.blueprints).toHaveLength(2);
    expect(next.blueprints[0].name).toBe("The keep");
    expect(next.blueprints[1].name).toBe("Opening base");
    expect(next.bases[1].blueprint).toBe("bp1");
  });

  it("renames the shared layout when the author asked for that", () => {
    const doc = document();
    const two = {
      ...doc,
      bases: [...doc.bases, { ...structuredClone(base), id: "b2" }],
    };
    const next = renameBlueprint(two, "b1", "Opening base", "shared");
    expect(next.blueprints).toHaveLength(1);
    expect(next.blueprints[0].name).toBe("Opening base");
  });

  it("names a copy something nothing else in the document is called", () => {
    expect(copyName([], "The keep")).toBe("The keep copy");
    expect(copyName(["The keep", "The keep copy"], "The keep")).toBe(
      "The keep copy 2",
    );
    expect(copyName(["The keep copy", "The keep copy 2"], "The keep")).toBe(
      "The keep copy 3",
    );
  });

  it("names a layout the editor mints rather than leaving it a UUID", () => {
    const one = addBase(newScenario("test"), "b2", "bp2", {
      team: "p0",
      origin: { x: 0, z: 0 },
      buildings: [{ def: "armsolar", offset: { x: 0, z: 0 }, facing: 0 }],
    });
    expect(one.blueprints[0].name).toBe("Blueprint 1");
    const two = addBase(one, "b3", "bp3", {
      team: "p0",
      origin: { x: 500, z: 0 },
      buildings: [{ def: "armsolar", offset: { x: 0, z: 0 }, facing: 0 }],
    });
    expect(two.blueprints[1].name).toBe("Blueprint 2");
  });
});

/**
 * Issue #1418. The array is the build order, so there is nothing to reorder but
 * the array itself, and a base's own fields are read by position and have to
 * come along.
 */
describe("a layout whose order is the build order", () => {
  it("says the order was meant, and takes it back", () => {
    const on = setBlueprintOrdered(document(), "b1", true);
    expect(on.blueprints[0].ordered).toBe(true);
    expect(setBlueprintOrdered(on, "b1", false).blueprints[0].ordered).toBe(
      undefined,
    );
  });

  it("hands the same document back when nothing changes", () => {
    const before = document();
    expect(setBlueprintOrdered(before, "b1", false)).toBe(before);
    expect(setBlueprintOrdered(before, "nope", true)).toBe(before);
  });

  it("moves a building and its mission fields together", () => {
    const doc = setQueue(document(), "b1", 1, ["armpw"], true);
    const next = moveBuilding(doc, "b1", 1, -1);
    expect(next.blueprints[0].buildings.map((b) => b.def)).toEqual([
      "armsolar",
      "armlab",
    ]);
    expect(buildingsOf(next).map((b) => b.queue)).toEqual([
      ["armpw"],
      undefined,
    ]);
  });

  it("keeps the base's list no longer than it has to be", () => {
    const doc = setQueue(document(), "b1", 0, ["armpw"], false);
    const next = moveBuilding(doc, "b1", 0, 1);
    expect(next.bases[0].buildings).toEqual([{}, { queue: ["armpw"] }]);
    expect(moveBuilding(next, "b1", 1, -1).bases[0].buildings).toEqual([
      { queue: ["armpw"] },
    ]);
  });

  it("hands the same document back at either end", () => {
    const before = document();
    expect(moveBuilding(before, "b1", 0, -1)).toBe(before);
    expect(moveBuilding(before, "b1", 1, 1)).toBe(before);
    expect(moveBuilding(before, "b1", 7, -1)).toBe(before);
    expect(moveBuilding(before, "nope", 0, 1)).toBe(before);
  });

  it("reorders a shared layout into a copy, like any other edit", () => {
    const doc = document();
    const two = {
      ...doc,
      bases: [...doc.bases, { ...structuredClone(base), id: "b2" }],
    };
    const own = moveBuilding(two, "b1", 0, 1);
    expect(own.blueprints).toHaveLength(2);
    expect(own.blueprints[0].buildings.map((b) => b.def)).toEqual([
      "armlab",
      "armsolar",
    ]);
    expect(own.blueprints[1].buildings.map((b) => b.def)).toEqual([
      "armsolar",
      "armlab",
    ]);
    const shared = moveBuilding(two, "b1", 0, 1, "shared");
    expect(shared.blueprints).toHaveLength(1);
    expect(shared.blueprints[0].buildings.map((b) => b.def)).toEqual([
      "armsolar",
      "armlab",
    ]);
    expect(setBlueprintOrdered(two, "b1", true).blueprints).toHaveLength(2);
  });
});

describe("normalising a queue", () => {
  it("drops an empty queue and the repeat that goes with it", () => {
    expect(normaliseQueue([], true)).toEqual({
      queue: undefined,
      repeat: undefined,
    });
  });

  it("drops blank entries", () => {
    expect(normaliseQueue(["armpw", "  ", ""], false)).toEqual({
      queue: ["armpw"],
      repeat: undefined,
    });
  });

  it("keeps repeat only when it is on", () => {
    expect(normaliseQueue(["armpw"], true).repeat).toBe(true);
    expect(normaliseQueue(["armpw"], false).repeat).toBeUndefined();
  });
});

describe("a building's queue", () => {
  it("writes the queue and the repeat flag onto that building alone", () => {
    const next = setQueue(document(), "b1", 0, ["armpw", "armpw"], true);
    expect(buildingsOf(next)[0].queue).toEqual(["armpw", "armpw"]);
    expect(buildingsOf(next)[0].repeat).toBe(true);
    expect(buildingsOf(next)[1].queue).toBeUndefined();
  });

  /** A queue is a mission's business, not the layout's, so a saved blueprint
   *  never carries one out with it. */
  it("leaves the layout untouched", () => {
    const before = document();
    const next = setQueue(before, "b1", 0, ["armpw"], true);
    expect(next.blueprints).toEqual(before.blueprints);
  });

  it("clears the queue and the flag together", () => {
    const with_ = setQueue(document(), "b1", 0, ["armpw"], true);
    const without = setQueue(with_, "b1", 0, [], true);
    expect(buildingsOf(without)[0].queue).toBeUndefined();
    expect(buildingsOf(without)[0].repeat).toBeUndefined();
  });

  it("hands the same document back for a building that is not there", () => {
    const before = document();
    expect(setQueue(before, "b1", 7, ["armpw"], false)).toBe(before);
  });

  it("appends the same def twice rather than folding it up", () => {
    expect(plusQueued(["armpw"], "armpw")).toEqual(["armpw", "armpw"]);
  });

  it("ignores an empty def", () => {
    const queue = ["armpw"];
    expect(plusQueued(queue, "")).toBe(queue);
  });

  it("takes one entry out by index", () => {
    expect(withoutQueued(["a", "b", "c"], 1)).toEqual(["a", "c"]);
    const queue = ["a"];
    expect(withoutQueued(queue, 3)).toBe(queue);
  });

  it("moves one entry up and down the queue", () => {
    expect(movedQueued(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    expect(movedQueued(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
  });

  it("hands the queue back at either end and for an index it does not have", () => {
    const queue = ["a", "b"];
    expect(movedQueued(queue, 0, -1)).toBe(queue);
    expect(movedQueued(queue, 1, 1)).toBe(queue);
    expect(movedQueued(queue, 5, -1)).toBe(queue);
  });
});

describe("the game's units", () => {
  it("offers only the static ones for a base", () => {
    expect(buildingUnits(units).map((u) => u.name)).toEqual([
      "armlab",
      "armsolar",
    ]);
  });

  it("keeps a unit the dataset says nothing about", () => {
    expect(buildingUnits([{ name: "mystery" }])).toHaveLength(1);
  });

  it("names the mobile defs a base already holds", () => {
    expect(
      strayDefs(units, [{ def: "armlab" }, { def: "armpw" }, { def: "armpw" }]),
    ).toEqual(["armpw"]);
  });

  it("accuses nothing while the dataset is unread", () => {
    expect(strayDefs([], [{ def: "armpw" }])).toEqual([]);
  });

  it("offers a factory its own build options", () => {
    expect(buildableBy(units, "armlab")?.map((u) => u.name)).toEqual([
      "armpw",
      "armck",
    ]);
  });

  it("says a building with no options builds nothing", () => {
    expect(buildableBy(units, "armsolar")).toEqual([]);
  });

  it("says it does not know a def the dataset has not got", () => {
    expect(buildableBy(units, "armwin")).toBeNull();
  });
});

describe("a layout edited as a layout", () => {
  it("replaces the one with the same id, wherever it is placed", () => {
    const doc = document();
    const edited: BaseBlueprint = {
      ...layout,
      name: "The keep, redrawn",
      buildings: [{ def: "armwin", offset: { x: 0, z: 0 }, facing: 0 }],
    };
    const next = replaceBlueprint(doc, edited);
    expect(next.blueprints).toEqual([edited]);
    expect(next.bases).toEqual(doc.bases);
  });

  it("changes every base placed from it, because it is one layout", () => {
    const doc = {
      ...document(),
      bases: [
        structuredClone(base),
        { ...structuredClone(base), id: "b2", origin: { x: 0, z: 0 } },
      ],
    };
    const next = replaceBlueprint(doc, {
      ...layout,
      buildings: [{ def: "armwin", offset: { x: 0, z: 0 }, facing: 0 }],
    });
    expect(buildingsOf(next, "b1").map((b) => b.def)).toEqual(["armwin"]);
    expect(buildingsOf(next, "b2").map((b) => b.def)).toEqual(["armwin"]);
  });

  it("takes the layout and its bases away when it is emptied", () => {
    // A layout with nothing in it draws nothing and can never be clicked on
    // again, so leaving the bases behind would leave the document holding
    // things an author cannot reach.
    const next = replaceBlueprint(document(), { ...layout, buildings: [] });
    expect(next.blueprints).toEqual([]);
    expect(next.bases).toEqual([]);
  });

  it("leaves a document that has never heard of the layout alone", () => {
    const doc = document();
    expect(replaceBlueprint(doc, { ...layout, id: "other" })).toBe(doc);
  });

  it("keeps a layout, and the bases placed from it, when it is emptied of buildings but still has terrain steps (issues #4790, #4829)", () => {
    const wall = {
      kind: "raise" as const,
      shape: "wall" as const,
      points: [
        { x: 0, z: 0 },
        { x: 32, z: 0 },
      ],
      height: 16,
      before: 0,
    };
    const next = replaceBlueprint(document(), {
      ...layout,
      buildings: [],
      terrain: [wall],
    });
    expect(next.blueprints).toHaveLength(1);
    expect(next.blueprints[0].terrain).toEqual([wall]);
    // A mission applies the steps with no building standing (issue #4829), so
    // the bases placed from it stay.
    expect(next.bases).toEqual(document().bases);
  });

  it("carries a layout's terrain steps into a copy of its base (issue #4790)", () => {
    const wall = {
      kind: "raise" as const,
      shape: "wall" as const,
      points: [
        { x: 0, z: 0 },
        { x: 32, z: 0 },
      ],
      height: 16,
      before: 0,
    };
    const next = addBase(newScenario("Copy"), "b9", "bp9", {
      team: "p1",
      origin: { x: 0, z: 0 },
      buildings: [{ def: "armwin", offset: { x: 0, z: 0 }, facing: 0 }],
      terrain: [wall],
    });
    expect(next.blueprints[0].terrain).toEqual([wall]);
    expect(next.blueprints[0].terrain?.[0]).not.toBe(wall);
  });
});

/**
 * The offer under the note on a base's controls (issue #1427). The arithmetic
 * is `@/blueprint/offGrid`, and what is worth testing here is that taking it up
 * is a layout edit like any other rather than a way round the rules.
 */
describe("putting a layout on the build grid", () => {
  /** Even footprints, which centre on the corner where four build squares meet.
   *  This document's origin is 1000 elmos east, which is half a square out, and
   *  2000 north, which is on the grid, so only the eastings move. */
  const footprintOf = buildingFootprints([
    { name: "armlab", footprintX: 4, footprintZ: 4 },
    { name: "armsolar", footprintX: 4, footprintZ: 4 },
  ]);

  const snapped = (doc: Scenario, how: LayoutEdit = "own") =>
    editBaseLayout(doc, "b1", how, (buildings) =>
      onBuildGrid(
        buildings,
        footprintOf,
        doc.bases.find((b) => b.id === "b1")?.origin,
      ),
    );

  it("writes the positions the buildings are drawn on into the layout", () => {
    const next = snapped(document());
    expect(next.blueprints[0].buildings.map((b) => b.offset)).toEqual([
      { x: 8, z: 0 },
      { x: 136, z: 64 },
    ]);
  });

  it("hands the document straight back when the grid already agrees", () => {
    const doc = snapped(document());
    expect(snapped(doc)).toBe(doc);
  });

  it("copies a layout two bases share rather than moving both", () => {
    const doc = {
      ...document(),
      bases: [structuredClone(base), { ...structuredClone(base), id: "b2" }],
    };
    const next = snapped(doc);
    expect(next.blueprints).toHaveLength(2);
    expect(buildingsOf(next, "b2").map((b) => b.offset)).toEqual(
      layout.buildings.map((b) => b.offset),
    );
  });
});

/**
 * Converting a base that is already placed in a mission (issues #1466, #1493).
 *
 * The swap itself is `@/blueprint/substitution` and is tested there. What is
 * worth testing here is how it reaches the document: as a layout edit like a
 * drag, so an author mirroring one base of a pair does not convert the base
 * across the map as well, and with the factory queues carried along, because a
 * queue is the mission's half of the placement and a converted factory told to
 * build the old side's units builds nothing.
 */
describe("saying a placed base in another side's buildings", () => {
  const footprintOf = buildingFootprints([
    { name: "armlab", footprintX: 4, footprintZ: 4 },
    { name: "armsolar", footprintX: 4, footprintZ: 4 },
    { name: "corlab", footprintX: 4, footprintZ: 4 },
    { name: "corsolar", footprintX: 4, footprintZ: 4 },
  ]);

  const PLAN = { armlab: "corlab", armsolar: "corsolar" };

  /** The document with base b1 said in Cortex's buildings, the way the base's
   *  own controls hand the converted layout and the plan back. */
  const converted = (
    doc: Scenario,
    how: LayoutEdit = "own",
    plan: SubstitutionPlan = PLAN,
  ) => {
    const base = doc.bases.find((one) => one.id === "b1") as ScenarioBase;
    const before = doc.blueprints.find(
      (one) => one.id === base.blueprint,
    ) as BaseBlueprint;
    const after = substituteBlueprint(before, plan, footprintOf).layout;
    return editBaseLayout(
      substituteQueues(doc, "b1", plan, how),
      "b1",
      how,
      () => after.buildings,
    );
  };

  it("swaps the buildings and remembers what they were drawn as", () => {
    const next = converted(document());
    expect(buildingsOf(next).map((b) => b.def)).toEqual(["corlab", "corsolar"]);
    expect(buildingsOf(next).map((b) => b.originalName)).toEqual([
      "armlab",
      "armsolar",
    ]);
  });

  it("copies a layout two bases share rather than converting both", () => {
    const doc = {
      ...document(),
      bases: [structuredClone(base), { ...structuredClone(base), id: "b2" }],
    };
    const next = converted(doc);
    expect(next.blueprints).toHaveLength(2);
    expect(buildingsOf(next, "b2").map((b) => b.def)).toEqual([
      "armlab",
      "armsolar",
    ]);
  });

  it("converts every base placed from the layout when that is what was asked", () => {
    const doc = {
      ...document(),
      bases: [structuredClone(base), { ...structuredClone(base), id: "b2" }],
    };
    const next = converted(doc, "shared");
    expect(next.blueprints).toHaveLength(1);
    expect(buildingsOf(next, "b2").map((b) => b.def)).toEqual([
      "corlab",
      "corsolar",
    ]);
  });

  it("leaves each building's queue on the building it was put on", () => {
    const queued = setQueue(document(), "b1", 0, ["armpw"], true);
    const next = converted(queued);
    expect(buildingsOf(next)[0].def).toBe("corlab");
    expect(buildingsOf(next)[0].queue).toEqual(["armpw"]);
    expect(buildingsOf(next)[0].repeat).toBe(true);
  });

  /** Issue #1493. A converted factory queueing the old side's units is the gap
   *  the drawer used to own up to instead of closing. */
  it("says the queue in the same units it says the buildings in", () => {
    const queued = setQueue(document(), "b1", 0, ["armck", "armck"], true);
    const next = converted(queued, "own", { ...PLAN, armck: "corck" });
    expect(buildingsOf(next)[0].def).toBe("corlab");
    expect(buildingsOf(next)[0].queue).toEqual(["corck", "corck"]);
    expect(buildingsOf(next)[0].repeat).toBe(true);
  });

  it("leaves a queued unit the plan says nothing about", () => {
    const queued = setQueue(document(), "b1", 0, ["armck", "armpw"], false);
    const next = converted(queued, "own", { ...PLAN, armck: "corck" });
    expect(buildingsOf(next)[0].queue).toEqual(["corck", "armpw"]);
  });

  it("leaves the queues of a base placed from the same layout alone", () => {
    const doc = setQueue(
      {
        ...document(),
        bases: [structuredClone(base), { ...structuredClone(base), id: "b2" }],
      },
      "b2",
      0,
      ["armck"],
      false,
    );
    const next = converted(setQueue(doc, "b1", 0, ["armck"], false), "own", {
      ...PLAN,
      armck: "corck",
    });
    expect(buildingsOf(next, "b1")[0].queue).toEqual(["corck"]);
    expect(buildingsOf(next, "b2")[0].queue).toEqual(["armck"]);
  });

  /** Converting the layout they all use converts all their factories, so it has
   *  to convert all their queues too. */
  it("says every sharing base's queue when the shared layout is the one converted", () => {
    const doc = setQueue(
      {
        ...document(),
        bases: [structuredClone(base), { ...structuredClone(base), id: "b2" }],
      },
      "b2",
      0,
      ["armck"],
      false,
    );
    const next = converted(setQueue(doc, "b1", 0, ["armck"], false), "shared", {
      ...PLAN,
      armck: "corck",
    });
    expect(buildingsOf(next, "b1")[0].queue).toEqual(["corck"]);
    expect(buildingsOf(next, "b2")[0].queue).toEqual(["corck"]);
  });

  it("is the same document back when the plan touches no queue", () => {
    const queued = setQueue(document(), "b1", 0, ["armpw"], false);
    expect(substituteQueues(queued, "b1", PLAN)).toBe(queued);
    expect(substituteQueues(queued, "b1", {})).toBe(queued);
  });
});
