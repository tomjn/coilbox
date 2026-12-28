// @vitest-environment happy-dom
/**
 * Issue #3180. A rule whose result equals the game's value writes no
 * override, so `unitLedger.changes` never carries it. This page has to show
 * it anyway, with a working revert.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChangeLedger } from "../../changeLedger";
import { EMPTY_EDITS } from "../../project";
import { setRelativeEdit } from "../../relativeEdits";
import { ChangesPanel } from "./ChangesPanel";

// The real one is a Radix `Select`, which `fireEvent.change` cannot act on.
vi.mock("@/components/OptionSelect", () => ({
  OptionSelect: ({
    value,
    onValueChange,
    options,
    ariaLabel,
  }: {
    value: string;
    onValueChange: (value: string) => void;
    options: { value: string; label: string }[];
    ariaLabel?: string;
  }) => (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));

afterEach(cleanup);

const gameUnits = { armpw: { health: 20, speed: 2 } };

const draw = (ledger: ChangeLedger, onRevertField = vi.fn()) => {
  const edits = setRelativeEdit(
    EMPTY_EDITS,
    "armpw",
    "health",
    { factor: 1.01, offset: 0, rounding: { kind: "integer" } },
    20,
  );
  render(
    <MemoryRouter>
      <ChangesPanel
        projectId="p1"
        ledger={ledger}
        loading={false}
        error={null}
        gameUnits={gameUnits}
        units={gameUnits}
        clones={{}}
        overrides={edits.overrides}
        nameOf={(key) => key}
        picOf={() => undefined}
        picsPending={false}
        factionOf={() => undefined}
        weaponDefs={{}}
        library={{}}
        equipped={{}}
        relative={edits.relative}
        onRevertField={onRevertField}
      />
    </MemoryRouter>,
  );
  return onRevertField;
};

describe("a rule whose number equals the game's value", () => {
  it("shows up when the unit has no other traced change", () => {
    draw({ units: [], notes: [] });
    expect(screen.getByText("health")).toBeTruthy();
    expect(screen.getByText("Game: 20")).toBeTruthy();
    expect(screen.getByText("Project: 20")).toBeTruthy();
    expect(screen.getByText("Follows the game: +1% of 20 = 20")).toBeTruthy();
  });

  it("shows up alongside a unit's other traced changes", () => {
    draw({
      units: [
        {
          unit: "armpw",
          changes: [
            {
              description: "speed",
              fieldPath: "speed",
              files: [],
              tweakSlot: null,
              tweakMiss: null,
              uncompiledReason: null,
            },
          ],
        },
      ],
      notes: [],
    });
    expect(screen.getByText("speed")).toBeTruthy();
    expect(screen.getByText("health")).toBeTruthy();
  });

  it("reverts through the page's own path, clearing the rule too", () => {
    const onRevertField = draw({ units: [], notes: [] });
    fireEvent.click(
      screen.getByRole("button", { name: "Revert health to the game's value" }),
    );
    expect(onRevertField).toHaveBeenCalledWith("armpw", "health");
  });
});

/** Issue #6851. */
describe("searching by a number worked out from a unit's weapons", () => {
  const laser = (damage: number) => ({
    weaponType: "Cannon",
    range: 300,
    reloadTime: 1,
    damage: { default: damage },
  });
  const units = {
    armpw: {
      weapons: [{ name: "armpw_laser" }],
      weapondefs: { laser: laser(5) },
    },
    armcom: {},
  };
  const change = {
    description: "health",
    fieldPath: "health",
    files: [],
    tweakSlot: null,
    tweakMiss: null,
    uncompiledReason: null,
  };
  const show = (
    over: Partial<React.ComponentProps<typeof ChangesPanel>>,
    query: string,
  ) => {
    render(
      <MemoryRouter>
        <ChangesPanel
          projectId="p1"
          ledger={{
            units: [
              { unit: "armpw", changes: [change] },
              { unit: "armcom", changes: [change] },
            ],
            notes: [],
          }}
          loading={false}
          error={null}
          gameUnits={units}
          units={units}
          clones={{}}
          overrides={{}}
          nameOf={(key) => `Unit ${key}`}
          picOf={() => undefined}
          picsPending={false}
          factionOf={() => undefined}
          weaponDefs={{}}
          library={{}}
          equipped={{}}
          onRevertField={() => {}}
          {...over}
        />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Search changed units"), {
      target: { value: query },
    });
  };

  it("finds a changed unit by its own weapon's DPS", () => {
    show({}, "dps > 1");
    expect(screen.getByText("Unit armpw")).toBeTruthy();
    expect(screen.queryByText("Unit armcom")).toBeNull();
  });

  it("counts the project's edit to that weapon", () => {
    show(
      { overrides: { armpw: { "weapondefs.laser.damage.default": 90 } } },
      "dps > 80",
    );
    expect(screen.getByText("Unit armpw")).toBeTruthy();
  });

  it("counts a library weapon fitted to the slot", () => {
    show(
      {
        library: { big: { key: "big", source: "big", def: laser(200) } },
        equipped: { armpw: { "0": "big" } },
      },
      "dps > 100",
    );
    expect(screen.getByText("Unit armpw")).toBeTruthy();
  });
});

/** Issue #7129. */
describe("the faction filter", () => {
  const units = { armpw: {}, corak: {} };
  const page = (changed: (keyof typeof units)[]) => (
    <MemoryRouter>
      <ChangesPanel
        projectId="p1"
        ledger={{
          units: changed.map((unit) => ({
            unit,
            changes: [
              {
                description: "health",
                fieldPath: "health",
                files: [],
                tweakSlot: null,
                tweakMiss: null,
                uncompiledReason: null,
              },
            ],
          })),
          notes: [],
        }}
        loading={false}
        error={null}
        gameUnits={units}
        units={units}
        clones={{}}
        overrides={{}}
        nameOf={(key) => `Unit ${key}`}
        picOf={() => undefined}
        picsPending={false}
        factionOf={(key) => (key.startsWith("arm") ? "Arm" : "Core")}
        weaponDefs={{}}
        library={{}}
        equipped={{}}
        onRevertField={() => {}}
      />
    </MemoryRouter>
  );
  const filter = () =>
    screen.queryByLabelText<HTMLSelectElement>("Filter changes by faction");

  it("stays while it is in use, though its faction's last change is gone", () => {
    const view = render(page(["armpw", "corak"]));
    fireEvent.change(filter() as Element, { target: { value: "Arm" } });
    view.rerender(page(["corak"]));
    expect(screen.queryByText("Unit corak")).toBeNull();
    expect(filter()?.value).toBe("Arm");

    fireEvent.change(filter() as Element, { target: { value: "" } });
    expect(screen.getByText("Unit corak")).toBeTruthy();
    // One faction is nothing to choose between.
    expect(filter()).toBeNull();
  });
});
