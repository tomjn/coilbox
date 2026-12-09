import { describe, expect, it } from "vitest";
import { scenarioPlacements } from "@/lib/scenarioEditing/placements";
import { parsePlacementKey, placementKey } from "@/placement/placements";
import { newScenario } from "@/scenario/create";
import type { Scenario } from "@/scenario/model";
import { sceneContents } from "@/scenario/pages/components/contents";
import {
  countWords,
  keysInBox,
  removeSelection,
} from "@/scenario/pages/components/selection";
import {
  addFeature,
  canTurn,
  duplicatePlacement,
  movePlacement,
  removePlacement,
  renameFeature,
  setFeatureHeading,
  turnPlacement,
} from "./editing";

// Issue #5843: a feature placed in the editor is selected, moved, duplicated,
// renamed and deleted the way an actor is.
const withRock = (): Scenario =>
  addFeature(newScenario("test"), "rock", {
    featureDef: "rock1",
    pos: { x: 100.4, z: 200.6 },
    heading: 0,
  });
const key = placementKey("feature", "rock");

describe("a placed feature", () => {
  it("is keyed like an actor, with no index", () => {
    expect(key).toBe("feature:rock");
    expect(parsePlacementKey(key)).toEqual({
      kind: "feature",
      id: "rock",
      index: 0,
    });
  });

  it("is added at whole elmos and drawn after everything else", () => {
    const doc = withRock();
    expect(doc.features).toEqual([
      { id: "rock", featureDef: "rock1", pos: { x: 100, z: 201 }, heading: 0 },
    ]);
    expect(scenarioPlacements(doc)).toEqual([
      {
        key,
        kind: "feature",
        id: "rock",
        index: 0,
        def: "rock1",
        team: "",
        pos: { x: 100, z: 201 },
        facing: 0,
        heading: 0,
      },
    ]);
  });

  it("moves where it is dropped, off the build grid", () => {
    const moved = movePlacement(withRock(), key, { x: 3, z: -5 });
    expect(moved.features?.[0].pos).toEqual({ x: 103, z: 196 });
  });

  // Issue #5844: a feature turns to any angle, and a quarter turn is one.
  it("takes a quarter turn as a heading", () => {
    expect(canTurn(key)).toBe(true);
    const once = turnPlacement(withRock(), key, 1);
    expect(once.features?.[0].heading).toBeCloseTo(Math.PI / 2);
    const back = turnPlacement(once, key, -2);
    expect(back.features?.[0].heading).toBeCloseTo((3 * Math.PI) / 2);
    expect(back.features?.[0].pos).toEqual({ x: 100, z: 201 });
  });

  it("is turned to a heading inside one turn", () => {
    const doc = setFeatureHeading(withRock(), "rock", -Math.PI / 4);
    expect(doc.features?.[0].heading).toBeCloseTo((7 * Math.PI) / 4);
    expect(setFeatureHeading(doc, "rock", -Math.PI / 4)).toBe(doc);
    expect(setFeatureHeading(doc, "nobody", 1)).toBe(doc);
  });

  it("is taken off the document with its last feature", () => {
    const gone = removePlacement(withRock(), key);
    expect(gone.features).toBeUndefined();
    expect("features" in gone).toBe(false);
  });

  it("is duplicated under a fresh id, a build square away", () => {
    const made = duplicatePlacement(withRock(), key);
    expect(made).not.toBeNull();
    const copy = made?.scenario.features?.[1];
    expect(copy?.id).not.toBe("rock");
    expect(copy?.pos).toEqual({ x: 116, z: 217 });
    expect(made?.key).toBe(placementKey("feature", copy?.id ?? ""));
  });

  it("is listed under its name, and under its type until it has one", () => {
    const doc = withRock();
    expect(sceneContents(doc).map((e) => [e.kind, e.label])).toEqual([
      ["feature", "rock1"],
    ]);
    const named = renameFeature(doc, "rock", "  Big rock ");
    expect(named.features?.[0].name).toBe("Big rock");
    expect(sceneContents(named)[0].label).toBe("Big rock");
    expect(renameFeature(named, "rock", " ").features?.[0]).not.toHaveProperty(
      "name",
    );
  });

  it("is caught by a box, counted and deleted alongside a unit", () => {
    const doc: Scenario = {
      ...withRock(),
      actors: [
        {
          id: "boss",
          unitDef: "armcom",
          team: "p1",
          pos: { x: 120, z: 220 },
          facing: 0,
        },
      ],
    };
    const caught = keysInBox(scenarioPlacements(doc), [], [], {
      minX: 0,
      maxX: 300,
      minZ: 0,
      maxZ: 300,
    });
    expect(caught).toEqual([placementKey("actor", "boss"), key]);
    expect(countWords(caught)).toBe("1 actor and 1 feature");
    const left = removeSelection(doc, caught, () => "own");
    expect(left.actors).toEqual([]);
    expect(left.features).toBeUndefined();
  });
});
