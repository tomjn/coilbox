// @vitest-environment happy-dom
/**
 * Setting which way actors face, several at once, and placing new ones facing
 * the way last chosen (issue #5750), to any angle (issue #5845).
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type EditHistory,
  emptyHistory,
  undoEdit,
} from "@/lib/scenarioEditing/history";
import { newScenario } from "../../create";
import type { Facing, Scenario, ScenarioActor } from "../../model";
import { ActorControls } from "./ActorControls";
import { rememberActorHeading } from "./actorFacing";
import { applyEdit, editedScenario, type ScenarioEdit } from "./edits";
import { EDITOR_MODES } from "./modes";
import { TallyBar } from "./ScenarioMapSceneBars";

vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [], loading: false }),
}));

vi.mock("@/content/pages/components/UnitPicker", () => ({
  UnitPickerButton: ({
    onValueChange,
  }: {
    onValueChange: (def: string) => void;
  }) => (
    <button type="button" onClick={() => onValueChange("armpw")}>
      Pick armpw
    </button>
  ),
}));

afterEach(() => {
  cleanup();
  rememberActorHeading(0);
});

function actor(id: string, facing: Facing): ScenarioActor {
  return {
    id,
    unitDef: "armpw",
    team: "t1",
    pos: { x: 100, z: 100 },
    facing,
  };
}

function scenarioWith(actors: ScenarioActor[]): Scenario {
  return { ...newScenario("Facing"), actors };
}

const THREE = ["actor:a1", "actor:a2", "actor:a3"];

/** The tally bar over a document with a history, the way the editor runs it:
 *  one call to `onChange` is one step back. */
function TallyHarness({ initial }: { initial: Scenario }) {
  const [doc, setDoc] = useState(initial);
  const [history, setHistory] = useState<EditHistory<Scenario>>(emptyHistory);
  const onChange = (edit: ScenarioEdit) => {
    const step = applyEdit(doc, history, edit);
    setHistory(step.history);
    setDoc(step.document);
  };
  return (
    <>
      <TallyBar
        scenario={doc}
        selection={THREE}
        onChange={onChange}
        onClear={() => {}}
      />
      <output data-testid="facings">
        {doc.actors.map((a) => a.facing).join(",")}
      </output>
      <button
        type="button"
        onClick={() => {
          const back = undoEdit(history, doc);
          if (!back) return;
          setHistory(back.history);
          setDoc(back.document);
        }}
      >
        Undo
      </button>
    </>
  );
}

function pickFacing(field: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name: field }));
  fireEvent.click(screen.getByRole("option", { name: option }));
}

describe("the facing of several actors", () => {
  const mixed = scenarioWith([actor("a1", 0), actor("a2", 1), actor("a3", 3)]);

  it("shows mixed when the selected actors face different ways", () => {
    render(<TallyHarness initial={mixed} />);
    expect(
      screen.getByRole("combobox", { name: "Facing of the selected actors" })
        .textContent,
    ).toContain("Mixed facings");
  });

  it("shows the one facing they share", () => {
    render(
      <TallyHarness
        initial={scenarioWith([actor("a1", 1), actor("a2", 1), actor("a3", 1)])}
      />,
    );
    expect(
      screen.getByRole("combobox", { name: "Facing of the selected actors" })
        .textContent,
    ).toContain("Faces east");
  });

  it("sets all three in one step, and one undo puts all three back", () => {
    render(<TallyHarness initial={mixed} />);
    pickFacing("Facing of the selected actors", "Faces north");
    expect(screen.getByTestId("facings").textContent).toBe("2,2,2");

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByTestId("facings").textContent).toBe("0,1,3");
  });
});

const actorsMode =
  EDITOR_MODES.find((mode) => mode.id === "actors") ??
  (() => {
    throw new Error("no actors mode");
  })();

/** Mounts the actors mode and hands back its click on the map. */
function ModeHarness({
  scenario,
  seen,
  onChange,
}: {
  scenario: Scenario;
  seen: { place: ((pos: { x: number; z: number }) => void) | null };
  onChange: (edit: ScenarioEdit) => void;
}) {
  const behaviour = actorsMode.use({
    scenario,
    onChange,
    selected: null,
    selectedNow: () => null,
    onSelect: () => {},
    placements: [],
    paths: [],
    onSelectMany: () => {},
    layoutEdit: () => "own",
    layout: null,
    onLayout: () => {},
  });
  seen.place = behaviour.place ?? null;
  return <>{behaviour.controls}</>;
}

describe("placing an actor", () => {
  function placeOne(): ScenarioActor | undefined {
    const scenario = scenarioWith([]);
    const seen: {
      place: ((pos: { x: number; z: number }) => void) | null;
    } = { place: null };
    let doc = scenario;
    render(
      <ModeHarness
        scenario={scenario}
        seen={seen}
        onChange={(edit) => {
          doc = editedScenario(doc, edit);
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pick armpw" }));
    seen.place?.({ x: 500, z: 500 });
    return doc.actors[0];
  }

  it("faces south when nothing has been chosen yet", () => {
    expect(placeOne()?.facing).toBe(0);
  });

  /** Type a heading into one actor's details, the way an author does. */
  function setHeading(degrees: string) {
    const doc = scenarioWith([actor("a1", 0)]);
    render(
      <ActorControls
        actor={doc.actors[0]}
        participants={doc.setup.participants}
        issues={[]}
        onEdit={() => {}}
        onHeading={() => {}}
        onState={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    const field = screen.getByRole("spinbutton", {
      name: "Heading in degrees",
    });
    fireEvent.change(field, { target: { value: degrees } });
    fireEvent.blur(field);
    cleanup();
  }

  it("faces north after an actor is set to face north", () => {
    setHeading("180");
    const placed = placeOne();
    expect(placed?.facing).toBe(2);
    expect(placed?.heading).toBeUndefined();
  });

  it("faces the same angle after an actor is turned to one", () => {
    setHeading("37.5");
    const placed = placeOne();
    expect(placed?.facing).toBe(0);
    expect(placed?.heading).toBeCloseTo((37.5 * Math.PI) / 180, 12);
  });

  it("faces the way the several were last set", () => {
    render(<TallyHarness initial={scenarioWith([actor("a1", 0)])} />);
    pickFacing("Facing of the selected actors", "Faces west");
    cleanup();
    expect(placeOne()?.facing).toBe(3);
  });
});
