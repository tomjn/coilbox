// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../bindings", () => ({}));

import { newScenario } from "../../create";
import type { MapRooms } from "../../mapRooms";
import type { Scenario } from "../../model";
import { DoorBar } from "./DoorControls";
import { DoorPanel } from "./DoorPanel";
import { usableDoors } from "./doors";
import { missionProblemsIn } from "./useMissionProblems";

/** Issue #7510: the doors of a mission, by its panel and by the bar on the map. */
const rooms: MapRooms = {
  ...{ deformable: true, across: 1, down: 1, rows: ["rrrr"] },
  doors: [
    {
      ...{ id: "d1", name: "Main gate", state: "open" },
      ...{ x1: 100, z1: 100, x2: 196, z2: 100 },
    },
    { id: "d2", state: "broken", x1: 100, z1: 500, x2: 292, z2: 500 },
  ],
};
const doors = usableDoors(rooms.doors);
let now: Scenario;

function Panel({
  initial,
  known = rooms,
  ...read
}: {
  initial: Scenario["doors"];
  known?: MapRooms | null;
  reading?: boolean;
  failed?: boolean;
}) {
  const [scenario, setScenario] = useState<Scenario>({
    ...newScenario("test"),
    doors: initial,
  });
  now = scenario;
  const isKnown = !read.reading && !read.failed;
  const { blocking } = missionProblemsIn(
    ...([scenario, undefined, undefined, undefined] as const),
    isKnown ? known : undefined,
  );
  return (
    <DoorPanel
      {...{ scenario, reading: false, failed: false, ...read }}
      onChange={(edit) =>
        setScenario((doc) => (typeof edit === "function" ? edit(doc) : edit))
      }
      mapDoors={isKnown ? usableDoors(known?.doors) : []}
      issues={blocking}
      onUndo={() => {}}
    />
  );
}
const open = () =>
  fireEvent.click(screen.getByRole("button", { name: /Doors/ }));
/** The words of the list that a field opens. */
function choices(field: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: field }), {
    key: "Enter",
  });
  return screen.getAllByRole("option");
}

afterEach(cleanup);

describe("the panel of doors", () => {
  it("is not there for a map and a mission with no doors", () => {
    const { container } = render(<Panel initial={undefined} known={null} />);
    expect(container.textContent).toBe("");
  });

  it("adds a door of the map, by its name or by its place", () => {
    render(<Panel initial={undefined} />);
    open();
    const list = choices("Add a door");
    expect(list.map((one) => one.textContent)).toEqual([
      "Door 2192 wide · x 196, z 500 · Broken",
      "Main gate96 wide · x 148, z 100 · Open",
    ]);
    fireEvent.click(list[1]);
    expect(now.doors).toEqual([{ id: "Main gate", door: "d1" }]);
  });

  it("sets the state that a door starts in, which a broken one has not", () => {
    render(<Panel initial={[{ id: "gate", door: "d1" }]} />);
    open();
    const list = choices("How gate starts");
    expect(list.map((one) => one.textContent)).toEqual([
      ...["As on the map: Open", "Open", "Shut", "Barrier"],
    ]);
    fireEvent.click(list[2]);
    expect(now.doors?.[0].starts).toBe("shut");
    cleanup();

    render(<Panel initial={[{ id: "wreck", door: "d2" }]} />);
    open();
    expect(
      choices("How wreck starts").map(
        (one) => one.getAttribute("aria-disabled") === "true",
      ),
    ).toEqual([false, true, true, true]);
  });

  it("refuses a name that another door has", () => {
    render(
      <Panel
        initial={[
          { id: "gate", door: "d1" },
          { id: "wreck", door: "d2" },
        ]}
      />,
    );
    open();
    const field = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Name of gate",
    });
    fireEvent.change(field, { target: { value: "wreck" } });
    fireEvent.blur(field);
    expect(field.value).toBe("gate");
    expect(screen.getByText("A door called wreck already exists")).toBeTruthy();
  });

  it("says that the map has a door no more, and lets it be put right or removed", () => {
    const gone = [{ id: "gate", door: "3f2a", starts: "shut" as const }];
    render(<Panel initial={gone} />);
    open();
    const field = "Which door of the map gate is";
    expect(screen.getByText("this door is not on the map")).toBeTruthy();
    expect(
      screen
        .getByRole("combobox", { name: field })
        .getAttribute("aria-invalid"),
    ).toBe("true");
    fireEvent.click(choices(field)[1]);
    expect(now.doors).toEqual([{ id: "gate", door: "d1", starts: "shut" }]);
    expect(screen.queryByText("this door is not on the map")).toBeNull();
    cleanup();

    // A map without any door, compiled again.
    render(<Panel initial={gone} known={null} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Remove gate" }));
    expect(now).not.toHaveProperty("doors");
  });

  it("takes no door for a lost one while the map is read, or when it cannot be", () => {
    const some = [{ id: "gate", door: "d1" }];
    render(<Panel initial={some} reading />);
    open();
    expect(screen.queryByText("this door is not on the map")).toBeNull();
    expect(screen.getByText("Not known yet")).toBeTruthy();
    cleanup();
    render(<Panel initial={some} failed />);
    open();
    expect(screen.queryByText("this door is not on the map")).toBeNull();
    expect(
      screen.getByText("The doors of this map could not be read."),
    ).toBeTruthy();
  });
});

describe("the bar of the door that is selected on the map", () => {
  it("adds one that the mission does not use, and then has its fields", () => {
    let scenario = newScenario("test");
    const inMap = doors.filter(({ id }) => id === "d1")[0];
    const bar = () => (
      <DoorBar
        {...{ scenario, inMap }}
        onChange={(edit) => {
          scenario = typeof edit === "function" ? edit(scenario) : edit;
        }}
      />
    );
    const { rerender } = render(bar());
    expect(screen.getByText("Main gate")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use in the mission" }));
    rerender(bar());
    expect(screen.queryByRole("button", { name: "Use in the mission" })).toBe(
      null,
    );
    expect(
      screen.getByRole("textbox", { name: "Name of Main gate" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("combobox", { name: "How Main gate starts" }),
    ).toBeTruthy();
  });
});
