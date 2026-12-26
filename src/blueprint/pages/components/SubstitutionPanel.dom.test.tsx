// @vitest-environment happy-dom
/**
 * Which side the Convert panel opens on. The game's sides are read after the
 * panel is on screen, so the first render has none.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { learnEquivalence, NO_EQUIVALENTS } from "../../equivalents";
import type { BaseBlueprint } from "../../model";
import { sideUnitPrefixes } from "../../substitution";
import { SubstitutionPanel } from "./SubstitutionPanel";

const SIDES = sideUnitPrefixes([
  { name: "Armada", startUnit: "armcom" },
  { name: "Cortex", startUnit: "corcom" },
]);
const UNITS = ["armsolar", "corsolar", "armmex", "cormex"].map((name) => ({
  name,
  footprintX: 2,
  footprintZ: 2,
}));
const layoutOf = (def: string): BaseBlueprint => ({
  id: "l1",
  name: "Opening",
  buildings: [{ def, offset: { x: 0, z: 0 }, facing: 0 }],
});

type Props = Parameters<typeof SubstitutionPanel>[0];
const panel = (over: Partial<Props> = {}) => (
  <SubstitutionPanel
    layout={layoutOf("armsolar")}
    sides={SIDES}
    units={UNITS}
    onApply={() => {}}
    {...over}
  />
);

afterEach(cleanup);

describe("the side the Convert panel opens on", () => {
  it("is the other side once the game's sides have been read", () => {
    const { rerender } = render(panel({ sides: [] }));
    rerender(panel());
    expect(screen.getByText("Convert 1 of 1 building to Cortex")).toBeTruthy();
    expect(screen.getByText("corsolar")).toBeTruthy();
  });

  it("is the other side when only a pairing for something else is remembered", () => {
    const table = learnEquivalence(
      NO_EQUIVALENTS,
      "Armada",
      "armmex",
      "Cortex",
      "cormex",
    );
    const { rerender } = render(panel({ sides: [], table }));
    rerender(panel({ table }));
    expect(screen.getByText("Convert 1 of 1 building to Cortex")).toBeTruthy();
  });

  it("stays put when the layout is converted under it", () => {
    const { rerender } = render(panel({ sides: [] }));
    rerender(panel());
    fireEvent.click(screen.getByText("Convert 1 of 1 building to Cortex"));
    rerender(panel({ layout: layoutOf("corsolar") }));
    expect(screen.getByText("Nothing to convert")).toBeTruthy();
  });
});
