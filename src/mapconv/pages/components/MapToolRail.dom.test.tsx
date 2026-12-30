// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MapToolRail } from "./MapToolRail";
import { MAP_TOOLS } from "./mapTools";

afterEach(cleanup);

it("draws the tools in named groups, in order", () => {
  render(
    <MapToolRail
      tools={MAP_TOOLS}
      toolId="select"
      onToolChange={vi.fn()}
      history={{
        canUndo: false,
        canRedo: false,
        undo: vi.fn(),
        redo: vi.fn(),
      }}
    />,
  );
  const groups = screen.getAllByRole("group").map((group) => [
    group.getAttribute("aria-label"),
    within(group)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label")),
  ]);
  expect(groups).toEqual([
    [null, ["Undo", "Redo"]],
    ["Select", ["Select"]],
    [
      "Ground",
      ["Tiles", "Patches", "Sculpt", "Paint", "Ramp", "Path", "Rooms"],
    ],
    ["Things on the ground", ["Metal", "Points", "Features", "Start boxes"]],
    ["Measure and Sun", ["Measure", "Sun"]],
  ]);
  expect(screen.queryByRole("heading")).toBeNull();
});

it("says each tool's key, and no two tools share one", () => {
  render(
    <MapToolRail
      tools={MAP_TOOLS}
      toolId="select"
      onToolChange={vi.fn()}
      history={{
        canUndo: false,
        canRedo: false,
        undo: vi.fn(),
        redo: vi.fn(),
      }}
    />,
  );
  const keys = MAP_TOOLS.map((tool) =>
    screen
      .getByRole("button", { name: tool.label })
      .getAttribute("aria-keyshortcuts"),
  );
  expect(keys.join("")).toBe("VTPSGACWMOFBRL");
  expect(new Set(keys).size).toBe(MAP_TOOLS.length);
});
