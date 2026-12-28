// @vitest-environment happy-dom
/**
 * What the note over the scenario map says about units it cannot draw (issue
 * #7136).
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { ScenarioUnitsState } from "@/placement/useScenarioUnits";
import { UnitsNote } from "./ScenarioMapBars";

afterEach(cleanup);

const units = {
  placed: 3,
  missing: ["arm_llt", "arm_mex"],
  gameMissing: false,
  load: { unitDefs: "done", models: { state: "done" } },
} as unknown as ScenarioUnitsState;

it("says the scenario has no game yet, and blames no units for it", () => {
  render(<UnitsNote units={units} gameName="" drawing={false} />);
  expect(
    screen.getByText(
      "This scenario has no game yet, so its units are drawn as boxes.",
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/arm_llt/)).toBeNull();
});

it("names the units a chosen game does not have", () => {
  render(<UnitsNote units={units} gameName="Demo" drawing={false} />);
  expect(
    screen.getByText(
      "2 unit types not in Demo, drawn as boxes: arm_llt, arm_mex",
    ),
  ).toBeTruthy();
});
