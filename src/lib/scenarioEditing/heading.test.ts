import { describe, expect, it } from "vitest";
import { newScenario } from "@/scenario/create";
import type { Scenario, ScenarioActor } from "@/scenario/model";
import { setActorHeading, turnedAbout, turnPlacement } from "./editing";
import {
  actorHeading,
  dragAngle,
  facingOfHeading,
  headingDegrees,
  headingFromDegrees,
  headingOf,
  isQuarterTurn,
  normaliseHeading,
  quarterSteps,
  snapHeading,
  turnedBy,
  withActorHeading,
} from "./heading";

// Issue #5844: a placed feature turns to any angle.
describe("a heading", () => {
  it("is kept inside one turn", () => {
    expect(normaliseHeading(-Math.PI / 2)).toBeCloseTo((3 * Math.PI) / 2);
    expect(normaliseHeading(5 * Math.PI)).toBeCloseTo(Math.PI);
  });

  it("is read and typed in degrees", () => {
    expect(headingDegrees(Math.PI / 2)).toBe(90);
    expect(headingDegrees(headingFromDegrees(45))).toBe(45);
    expect(headingDegrees(headingFromDegrees(-90))).toBe(270);
    expect(headingDegrees(headingFromDegrees(400))).toBe(40);
    expect(headingDegrees(headingFromDegrees(12.34))).toBe(12.3);
    // A heading a hair under a whole turn reads as 0, not 360.
    expect(headingDegrees(2 * Math.PI - 1e-9)).toBe(0);
  });

  it("snaps to the nearest step", () => {
    expect(headingDegrees(snapHeading(headingFromDegrees(37), 15))).toBe(30);
    expect(headingDegrees(snapHeading(headingFromDegrees(38), 15))).toBe(45);
    expect(headingDegrees(snapHeading(headingFromDegrees(355), 15))).toBe(0);
  });

  it("agrees with the engine's facings: south is 0, east a quarter", () => {
    expect(headingOf({ x: 0, z: 1 })).toBeCloseTo(0);
    expect(headingOf({ x: 1, z: 0 })).toBeCloseTo(Math.PI / 2);
    expect(headingOf({ x: 0, z: -1 })).toBeCloseTo(Math.PI);
    expect(headingOf({ x: -1, z: 0 })).toBeCloseTo((3 * Math.PI) / 2);
  });

  it("rounds an angle to the quarter turns a unit has", () => {
    expect(quarterSteps(headingFromDegrees(40))).toBe(0);
    expect(quarterSteps(headingFromDegrees(50))).toBe(1);
    expect(quarterSteps(-headingFromDegrees(100))).toBe(-1);
  });
});

describe("turning a point by an angle", () => {
  it("turns the same way round as a quarter turn does", () => {
    const pivot = { x: 100, z: 200 };
    const pos = { x: 130, z: 250 };
    for (const steps of [1, 2, 3]) {
      const quarter = turnedAbout(pos, pivot, steps);
      const any = turnedBy(pos, pivot, (steps * Math.PI) / 2);
      expect(any.x).toBeCloseTo(quarter.x);
      expect(any.z).toBeCloseTo(quarter.z);
    }
  });

  it("leaves the pivot where it is", () => {
    expect(turnedBy({ x: 5, z: 6 }, { x: 5, z: 6 }, 1.234)).toEqual({
      x: 5,
      z: 6,
    });
  });
});

describe("the angle a drag round a pivot makes", () => {
  const pivot = { x: 0, z: 0 };

  it("is the angle swept from where the drag began", () => {
    const angle = dragAngle(pivot, { x: 0, z: 10 }, { x: 10, z: 10 }, 0, false);
    expect(angle).toBeCloseTo(Math.PI / 4);
  });

  it("is between half a turn either way", () => {
    // Three quarters of the way round is a quarter the other way.
    const angle = dragAngle(pivot, { x: 0, z: 10 }, { x: -10, z: 0 }, 0, false);
    expect(angle).toBeCloseTo(-Math.PI / 2);
  });

  it("lands the handle on a whole step with Shift", () => {
    const start = headingFromDegrees(10);
    // About 40 degrees of sweep, which would land on 50.
    const to = turnedBy({ x: 0, z: 10 }, pivot, headingFromDegrees(40));
    const angle = dragAngle(pivot, { x: 0, z: 10 }, to, start, true);
    expect(headingDegrees(start + angle)).toBe(45);
  });
});

// Issue #5845: a placed unit turns to any angle too.
describe("an actor's heading", () => {
  const unit: ScenarioActor = {
    id: "u1",
    unitDef: "armpw",
    team: "p1",
    pos: { x: 10, z: 20 },
    facing: 0,
  };
  const doc = (): Scenario => ({ ...newScenario("Heading"), actors: [unit] });

  it("rounds to the nearest of the engine's four facings", () => {
    expect(facingOfHeading(headingFromDegrees(37.5))).toBe(0);
    expect(facingOfHeading(headingFromDegrees(46))).toBe(1);
    expect(facingOfHeading(headingFromDegrees(180))).toBe(2);
    expect(facingOfHeading(headingFromDegrees(300))).toBe(3);
    expect(facingOfHeading(headingFromDegrees(350))).toBe(0);
  });

  it("knows a quarter turn reached by adding two angles", () => {
    const sum = headingFromDegrees(37.5) + headingFromDegrees(52.5);
    expect(isQuarterTurn(sum)).toBe(true);
    expect(isQuarterTurn(headingFromDegrees(89.9))).toBe(false);
  });

  it("is its facing when it has no heading of its own", () => {
    expect(actorHeading({ facing: 3 })).toBeCloseTo((3 * Math.PI) / 2);
  });

  it("keeps a heading only when it is not one of the four facings", () => {
    const turned = withActorHeading(unit, headingFromDegrees(37.5));
    expect(turned.facing).toBe(0);
    expect(turned.heading).toBeCloseTo(headingFromDegrees(37.5), 12);
    const square = withActorHeading(turned, headingFromDegrees(270));
    expect(square.facing).toBe(3);
    expect(square).not.toHaveProperty("heading");
  });

  it("turns a quarter from any angle, and four quarters come home", () => {
    let scenario = setActorHeading(doc(), "u1", headingFromDegrees(37.5));
    scenario = turnPlacement(scenario, "actor:u1");
    expect(headingDegrees(actorHeading(scenario.actors[0]))).toBe(127.5);
    expect(scenario.actors[0].facing).toBe(1);
    for (let n = 0; n < 3; n++) scenario = turnPlacement(scenario, "actor:u1");
    expect(headingDegrees(actorHeading(scenario.actors[0]))).toBe(37.5);
  });

  it("turns a unit at a facing by a quarter, as it always did", () => {
    const scenario = turnPlacement(doc(), "actor:u1");
    expect(scenario.actors[0]).toEqual({ ...unit, facing: 1 });
  });

  it("hands the document back when the heading does not change", () => {
    const scenario = doc();
    expect(setActorHeading(scenario, "u1", 0)).toBe(scenario);
  });
});
