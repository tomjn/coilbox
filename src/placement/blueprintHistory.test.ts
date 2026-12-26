/**
 * Undo in the standalone blueprint editor (issue #1442).
 *
 * The funnel is run here exactly as the editor runs it: a layout held as it
 * stands, every edit made to the document it is placed in, and the layout that
 * comes back out handed on. What that proves is that a step back is a step back
 * in the layout, not in some document beside it.
 *
 * The echo is the other half. The library saves on every change and hands the
 * saved layout back down, so every entry in the history has been through a round
 * trip by the time it is undone to. Entries are values rather than the objects
 * the editor made, and these run with an echo that copies to prove it.
 */

import { describe, expect, it } from "vitest";

import type { BaseBlueprint } from "@/blueprint/model";
import {
  addBuilding,
  editBaseLayout,
  moveBuilding,
  renameBlueprint,
  replaceBlueprint,
} from "@/lib/scenarioEditing/bases";
import {
  movePlacement,
  removePlacement,
  turnPlacement,
} from "@/lib/scenarioEditing/editing";
import {
  type EditHistory,
  emptyHistory,
  redoEdit,
  undoEdit,
} from "@/lib/scenarioEditing/history";
import { newScenario } from "@/scenario/create";
import { baseBuildings, type Scenario } from "@/scenario/model";
import { BLUEPRINT_BASE_ID } from "./blueprintDocument";
import { applyLayoutEdit } from "./blueprintHistory";
import { placementKey } from "./placements";

const GAME = "Game";

/** A layout of two buildings, which is enough to move one and still have one
 *  that should not move. */
function layout(): BaseBlueprint {
  return {
    id: "bp1",
    name: "Opening",
    buildings: [
      { def: "armsolar", offset: { x: -64, z: 0 }, facing: 0 },
      { def: "armlab", offset: { x: 32, z: 0 }, facing: 0 },
    ],
  };
}

/** The key the surface names a building by. */
const at = (index: number) => placementKey("base", BLUEPRINT_BASE_ID, index);

/** What a save and a re-render hands back: the same layout, none of the same
 *  objects. */
const echo = (blueprint: BaseBlueprint): BaseBlueprint =>
  JSON.parse(JSON.stringify(blueprint));

/**
 * The editor's funnel, as the component runs it, with the layout going out
 * through `onChange` and coming back in as a prop each time.
 */
function editor(from: BaseBlueprint) {
  let current = from;
  let history: EditHistory<BaseBlueprint> = emptyHistory;
  return {
    apply(edit: (doc: Scenario) => Scenario) {
      const applied = applyLayoutEdit(current, history, GAME, edit);
      history = applied.history;
      current = echo(applied.layout);
    },
    undo(): boolean {
      const step = undoEdit(history, current);
      if (!step) return false;
      history = step.history;
      current = echo(step.document);
      return true;
    },
    redo(): boolean {
      const step = redoEdit(history, current);
      if (!step) return false;
      history = step.history;
      current = echo(step.document);
      return true;
    },
    get layout() {
      return current;
    },
    get history() {
      return history;
    },
  };
}

describe("undo in the blueprint editor", () => {
  it("has nowhere to go on a layout just opened", () => {
    expect(editor(layout()).undo()).toBe(false);
    expect(editor(layout()).redo()).toBe(false);
  });

  /**
   * The pointer layer moves the drawn objects during a gesture and calls
   * `onMove` once, on release, so one drag reaches the funnel once. This is that
   * one call: one step back, and it puts the building where it was picked up
   * from rather than part way along.
   */
  it("takes a drag back in one press", () => {
    const editing = editor(layout());
    editing.apply((doc) => movePlacement(doc, at(1), { x: 300, z: 200 }));

    expect(editing.layout.buildings[1].offset).toEqual({ x: 332, z: 200 });
    expect(editing.history.past).toHaveLength(1);

    expect(editing.undo()).toBe(true);
    expect(editing.layout.buildings[1].offset).toEqual({ x: 32, z: 0 });
    expect(editing.layout.buildings[0].offset).toEqual({ x: -64, z: 0 });
    expect(editing.undo()).toBe(false);
  });

  it("puts a deleted building back where it was", () => {
    const editing = editor(layout());
    editing.apply((doc) => removePlacement(doc, at(0)));
    expect(editing.layout.buildings.map((b) => b.def)).toEqual(["armlab"]);

    editing.undo();
    expect(editing.layout.buildings.map((b) => b.def)).toEqual([
      "armsolar",
      "armlab",
    ]);
  });

  /** Deleting the last building empties the layout rather than deleting it, so
   *  undoing that has a layout to come back to. */
  it("comes back from a layout emptied to nothing", () => {
    const editing = editor(layout());
    editing.apply((doc) => removePlacement(doc, at(0)));
    editing.apply((doc) => removePlacement(doc, at(0)));
    expect(editing.layout.buildings).toHaveLength(0);
    expect(editing.layout.name).toBe("Opening");

    editing.undo();
    editing.undo();
    expect(editing.layout).toEqual(layout());
  });

  it("goes forward again to exactly what was undone", () => {
    const editing = editor(layout());
    editing.apply((doc) => turnPlacement(doc, at(1), 1));
    const turned = editing.layout;

    editing.undo();
    expect(editing.layout.buildings[1].facing).toBe(0);
    expect(editing.redo()).toBe(true);
    expect(editing.layout).toEqual(turned);
    expect(editing.redo()).toBe(false);
  });

  it("drops the way forward once a new edit is made", () => {
    const editing = editor(layout());
    editing.apply((doc) => removePlacement(doc, at(0)));
    editing.undo();
    editing.apply((doc) => turnPlacement(doc, at(0), 1));

    expect(editing.redo()).toBe(false);
    expect(editing.layout.buildings).toHaveLength(2);
  });

  it("records nothing for an edit that changed nothing", () => {
    const editing = editor(layout());
    editing.apply((doc) => movePlacement(doc, "base:nobody#0", { x: 5, z: 5 }));

    expect(editing.history.past).toHaveLength(0);
    expect(editing.undo()).toBe(false);
  });

  /**
   * A rename is an edit like any other, which is why it has to come through
   * here (issue #1454). Renamed outside the funnel it is not a step, so taking
   * back the drag before it hands back a layout carrying the old name.
   */
  it("keeps a rename when an edit made before it is taken back", () => {
    const editing = editor(layout());
    editing.apply((doc) => renameBlueprint(doc, BLUEPRINT_BASE_ID, "Wall"));
    editing.apply((doc) => movePlacement(doc, at(1), { x: 300, z: 0 }));

    editing.undo();
    expect(editing.layout.buildings[1].offset).toEqual({ x: 32, z: 0 });
    expect(editing.layout.name).toBe("Wall");
  });

  it("walks a run of edits back in the order they were made", () => {
    const editing = editor(layout());
    editing.apply((doc) => turnPlacement(doc, at(0), 1));
    editing.apply((doc) => movePlacement(doc, at(0), { x: 100, z: 0 }));
    editing.apply((doc) => removePlacement(doc, at(1)));

    editing.undo();
    expect(editing.layout.buildings).toHaveLength(2);
    editing.undo();
    expect(editing.layout.buildings[0].offset).toEqual({ x: -64, z: 0 });
    editing.undo();
    expect(editing.layout).toEqual(layout());
  });
});

/**
 * Issue #6771. A mission's bases keep ids and queues by position, so whoever
 * owns the layout has to be told where each building was before the edit.
 */
describe("where each building was before an edit", () => {
  const twins = (): BaseBlueprint => ({
    id: "bp1",
    name: "Twins",
    buildings: [
      { def: "armsolar", offset: { x: 0, z: 0 }, facing: 0 },
      { def: "armsolar", offset: { x: 0, z: 0 }, facing: 0 },
      { def: "armlab", offset: { x: 128, z: 0 }, facing: 0 },
    ],
  });
  const edited = (edit: (doc: Scenario) => Scenario) =>
    applyLayoutEdit(twins(), emptyHistory, GAME, edit);

  it("tells two identical buildings apart", () => {
    expect(edited((doc) => removePlacement(doc, at(0))).from).toEqual([1, 2]);
    expect(edited((doc) => removePlacement(doc, at(1))).from).toEqual([0, 2]);
  });

  it("follows a move in the build order and a new building", () => {
    expect(
      edited((doc) => moveBuilding(doc, BLUEPRINT_BASE_ID, 2, -1)).from,
    ).toEqual([0, 2, 1]);
    expect(
      edited((doc) =>
        addBuilding(doc, BLUEPRINT_BASE_ID, {
          def: "armwin",
          offset: { x: 64, z: 64 },
          facing: 0,
        }),
      ).from,
    ).toEqual([0, 1, 2, undefined]);
  });

  it("stays put for a turn, a drag and a conversion", () => {
    expect(edited((doc) => turnPlacement(doc, at(0), 1)).from).toEqual([
      0, 1, 2,
    ]);
    expect(
      edited((doc) => movePlacement(doc, at(0), { x: 16, z: 0 })).from,
    ).toEqual([0, 1, 2]);
    expect(
      edited((doc) =>
        editBaseLayout(doc, BLUEPRINT_BASE_ID, "own", (buildings) =>
          buildings.map((b) => ({ ...b, def: `cor${b.def}` })),
        ),
      ).from,
    ).toEqual([0, 1, 2]);
  });

  it("is empty once the last building goes", () => {
    const one = { ...twins(), buildings: twins().buildings.slice(0, 1) };
    const applied = applyLayoutEdit(one, emptyHistory, GAME, (doc) =>
      removePlacement(doc, at(0)),
    );
    expect(applied.layout.buildings).toEqual([]);
    expect(applied.from).toEqual([]);
  });

  it("leaves no trace in the layout or the history", () => {
    const applied = edited((doc) => removePlacement(doc, at(0)));
    expect(applied.layout).toEqual({
      ...twins(),
      buildings: twins().buildings.slice(1),
    });
    expect(applied.history.past).toEqual([twins()]);
  });

  it("keeps each base's queue on its factory, whatever the edit", () => {
    const base = (id: string) => ({
      id,
      blueprint: "bp1",
      team: "p1",
      origin: { x: 0, z: 0 },
      buildings: [{}, { id: `${id}-solar` }, { id: `${id}-lab`, queue: [id] }],
    });
    const doc: Scenario = {
      ...newScenario("test"),
      blueprints: [twins()],
      bases: [base("b1"), base("b2")],
    };
    const edits: ((doc: Scenario) => Scenario)[] = [
      (d) => removePlacement(d, at(0)),
      (d) => moveBuilding(d, BLUEPRINT_BASE_ID, 2, -1),
      (d) => moveBuilding(d, BLUEPRINT_BASE_ID, 0, 1),
    ];
    for (const edit of edits) {
      const { layout, from } = edited(edit);
      const next = replaceBlueprint(doc, layout, from);
      for (const placed of next.bases) {
        const lab = baseBuildings(next.blueprints, placed).find(
          (b) => b.def === "armlab",
        );
        expect(lab?.id).toBe(`${placed.id}-lab`);
        expect(lab?.queue).toEqual([placed.id]);
      }
    }
  });
});
