/** What placing a library blueprint says in a scenario with no game picked. */
import { describe, expect, it } from "vitest";
import type { StoredBlueprint } from "@/blueprint/library";
import type { Scenario } from "../../model";
import { layoutPlacement } from "./LayoutPlacer";

const scenario = {
  setup: { gameName: "" },
  blueprints: [],
} as unknown as Scenario;
const record = {
  id: "b1",
  layout: {
    name: "Opening solars",
    game: { name: "Zero-K 1.2.3" },
    buildings: [{ def: "armsolar", offset: { x: 0, z: 0 }, facing: 0 }],
    footprints: {},
  },
} as unknown as StoredBlueprint;

const said = (installed: { name: string }[] | null, unreadable: boolean) =>
  layoutPlacement(
    scenario,
    { from: "library", id: "b1" },
    [record],
    installed,
    undefined,
    unreadable,
  )?.notes.map((note) => note.text);

describe("a library blueprint going into a scenario with no game", () => {
  it("has nothing to say when its game is installed", () => {
    expect(said([{ name: "Zero-K 1.2.3" }], false)).toEqual([]);
  });

  it("says the games could not be read when the scan failed", () => {
    const text = said(null, true)?.join(" ");
    expect(text).toContain("could not be read");
    expect(text).not.toContain("still reading");
  });
});
