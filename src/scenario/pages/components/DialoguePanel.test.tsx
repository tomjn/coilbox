// @vitest-environment happy-dom
/**
 * A dialogue line's words against a document that changes underneath them
 * (issue #2185).
 *
 * The same drift `panels.test.tsx` pins for the panel fields, in the box a line
 * is written in. It keeps its own copy of the words so the editor is not saving
 * to disk on every keystroke, an undo puts the document back without touching
 * the box, and the next keystroke commits the copy and takes the undo with it.
 *
 * Driven through the whole panel, because the form is mounted keyed by the
 * line's id and the words are not the id. Selecting another line remounts the
 * form and reseeds the box, so this only shows with the same line still
 * selected.
 *
 * Its commit rules are pinned alongside, because the resync must not quietly
 * change them: what was typed is written as typed rather than trimmed, since a
 * blank line beneath a portrait is a pause somebody may well have meant, and
 * nothing is written at all when the words have not changed.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useMemo, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type EditHistory,
  emptyHistory,
  recordEdit,
  undoEdit,
} from "@/lib/scenarioEditing/history";
import type { Scenario, ScenarioDialogue, ScenarioTrigger } from "../../model";
import { DialoguePanel } from "./DialoguePanel";
import { editedScenario, type ScenarioEdit } from "./edits";
import { missionProblemsIn } from "./useMissionProblems";

// The panel's delete notice has no shell here (issue #2280), the same gap
// `ScenarioBuilderPage.dom.test.tsx` fills for its own toasts. Captured rather
// than rendered, so a test can read the message and fire the action the way a
// click on the toast's own Undo button would.
const toasted = vi.hoisted(() => ({
  calls: [] as {
    message: string;
    id: string;
    action: { onClick: () => void };
  }[],
}));
vi.mock("sonner", () => ({
  toast: (
    message: string,
    opts: { id: string; action: { onClick: () => void } },
  ) => {
    toasted.calls.push({ message, id: opts.id, action: opts.action });
  },
}));

// The clip files themselves. What is under test is which of them the panel asks
// to have deleted, and when.
const media = vi.hoisted(() => ({
  remove: vi.fn(async (_scenarioId: string, _file: string) => {}),
  import: vi.fn(async (_scenarioId: string, _src: string) => "new.png"),
  pick: vi.fn(async (): Promise<string | null> => "/art/new.png"),
  campaigns: vi.fn(async (): Promise<unknown[]> => []),
}));
vi.mock("../../storage", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../storage")),
  deleteScenarioMedia: media.remove,
  importScenarioMedia: media.import,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: media.pick }));
vi.mock("../../../campaign/campaigns", () => ({
  loadedCampaigns: media.campaigns,
}));

afterEach(() => {
  cleanup();
  toasted.calls.length = 0;
  vi.clearAllMocks();
});

function line(patch: Partial<ScenarioDialogue> = {}): ScenarioDialogue {
  return { id: "opening", speaker: "Control", text: "Move out.", ...patch };
}

/** A trigger that plays the line, so a test can read whether the reference
 *  moved. */
function plays(id: string): ScenarioTrigger {
  return {
    id: "t1",
    name: "t1",
    enabled: true,
    repeat: false,
    conditions: { op: "all", conditions: [] },
    actions: [{ type: "dialogue", params: { line: id } }],
  };
}

function scenario(
  dialogue: ScenarioDialogue[],
  triggers: ScenarioTrigger[] = [],
): Scenario {
  return {
    schemaVersion: 2,
    id: "s1",
    name: "Test",
    description: "",
    runtimeVersion: 1,
    setup: {
      participants: [],
      gameName: "Game",
      mapName: "Map",
      startPosType: 0,
      modOptionValues: {},
    },
    teams: {},
    zones: [],
    actors: [],
    groups: [],
    blueprints: [],
    bases: [],
    restrictions: {},
    vars: {},
    triggers,
    objectives: [],
    dialogue,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

/** The editor in miniature: one scenario, the real undo stack, and an Undo
 *  button standing in for the shortcut. */
function PanelHarness({
  dialogue,
  triggers,
}: {
  dialogue: ScenarioDialogue[];
  triggers: ScenarioTrigger[];
}) {
  const [document, setDocument] = useState(() => scenario(dialogue, triggers));
  const [history, setHistory] = useState<EditHistory<Scenario>>(emptyHistory);
  // Read at the moment a step is taken rather than at the last render, the
  // same reason ScenarioEditPage keeps its own copies: a delete's notice binds
  // `onUndo` at the click that fires it, and firing the notice's action later
  // must see the document that delete produced, not whatever this closure held
  // when the button was drawn.
  const documentRef = useRef(document);
  documentRef.current = document;
  const historyRef = useRef(history);
  historyRef.current = history;

  // Shared by the harness's own Undo button and by `onUndo`, so a test that
  // fires a toast's action is exercising the exact function Cmd+Z and the map
  // toolbar call, not a lookalike (issue #2280, issue #2306).
  const stepBack = () => {
    const step = undoEdit(historyRef.current, documentRef.current);
    if (!step) return;
    setHistory(step.history);
    setDocument(step.document);
  };

  // Applied to the document as it stands and at once, as ScenarioEditPage does.
  const apply = (edit: ScenarioEdit) => {
    const before = documentRef.current;
    const next = editedScenario(before, edit);
    historyRef.current = recordEdit(historyRef.current, before, next);
    documentRef.current = next;
    setHistory(historyRef.current);
    setDocument(next);
  };

  return (
    <>
      <DialoguePanel
        scenario={document}
        onChange={apply}
        onUndo={stepBack}
        issues={[]}
      />
      <button type="button" onClick={stepBack}>
        Undo
      </button>
      <output>{JSON.stringify(document)}</output>
    </>
  );
}

/** The panel starts shut, the way it does on the edit page. */
function openPanel(
  dialogue: ScenarioDialogue[],
  triggers: ScenarioTrigger[] = [],
) {
  render(<PanelHarness dialogue={dialogue} triggers={triggers} />);
  fireEvent.click(screen.getByRole("button", { name: /^Dialogue/ }));
}

function asTextarea(field: HTMLElement): HTMLTextAreaElement {
  return field as HTMLTextAreaElement;
}

/** The document the harness puts on screen, so a test reads what was written
 *  rather than what the panel is showing. */
const storedDoc = (): Scenario =>
  JSON.parse(screen.getByRole("status").textContent ?? "{}");

/** The lines it holds, which is what most of these tests are about. */
const stored = (): ScenarioDialogue[] => storedDoc().dialogue;

function commit(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
}

const undo = () =>
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));

const textBox = () => screen.getByLabelText("What is said");

/**
 * What a line's id is, seen from the panel (issue #2248).
 *
 * The id is what a trigger's `dialogue` action plays and what the compiled
 * mission is addressed by. So nothing here changes it. The author edits the
 * speaker and the words, which is what the list and the trigger picker show.
 *
 * It used to be editable, and editing it rewrote every trigger that played the
 * line. That is the arrangement issue #2205 took away from triggers.
 */
describe("a dialogue line's id", () => {
  it("cannot be edited", () => {
    openPanel([line()]);

    expect(screen.queryByLabelText("Dialogue line name")).toBeNull();
  });

  it("is shown, so a mission problem naming one can be matched to it", () => {
    openPanel([line()]);

    expect(screen.getByText("opening")).toBeTruthy();
  });

  /** The point of issue #2248. Nothing the panel does moves the string a
   *  trigger is holding. */
  it("leaves the trigger that plays it pointing at it", () => {
    openPanel([line()], [plays("opening")]);

    commit(screen.getByLabelText("Speaker"), "HQ");

    expect(stored()[0].id).toBe("opening");
    expect(stored()[0].speaker).toBe("HQ");
    expect(storedDoc().triggers[0].actions[0].params.line).toBe("opening");
  });
});

describe("a dialogue line's words when the document moves under them", () => {
  it("shows the words an undo put back", () => {
    openPanel([line()]);

    commit(textBox(), "Hold position.");
    undo();

    expect(asTextarea(textBox()).value).toBe("Move out.");
  });

  it("does not write the undone words back on the next keystroke", () => {
    openPanel([line()]);

    commit(textBox(), "Hold position.");
    undo();
    commit(textBox(), `${asTextarea(textBox()).value}!`);

    expect(stored()[0].text).toBe("Move out.!");
  });
});

describe("a dialogue line's words commit rules", () => {
  it("writes what was typed rather than a trimmed version of it", () => {
    openPanel([line()]);

    commit(textBox(), "  Hold position.  ");

    expect(stored()[0].text).toBe("  Hold position.  ");
  });

  it("writes an emptied box, because a line with no words is allowed", () => {
    openPanel([line()]);

    commit(textBox(), "");

    expect(stored()[0].text).toBe("");
  });

  it("leaves the document alone when the words have not changed", () => {
    openPanel([line()]);

    commit(textBox(), "Move out.");
    undo();

    // Nothing was recorded, so there is nowhere to step back to and the line
    // still reads as it did.
    expect(stored()[0].text).toBe("Move out.");
  });
});

/**
 * Deleting a dialogue line from the panel has no confirm dialog and no undo
 * button of its own nearby (issue #2280, issue #2306). The notice this fires
 * names the line, and its own action is the page's real undo, so the line
 * comes back whether an author clicks that action or presses Cmd+Z instead.
 *
 * A line's clip is a separate story: deleting the line also drops its stored
 * portrait or voice clip off disk, and that removal has no undo (it is a real
 * `fs::remove_file` in `scenario_media_delete`). So a line with a clip gets a
 * notice that says the clip may not come back, rather than the plain "Deleted
 * X" every other panel's notice uses. A line with no clip gets the plain
 * wording, because there is nothing there to overpromise about.
 */
describe("deleting a dialogue line's notice", () => {
  const del = () =>
    fireEvent.click(screen.getByRole("button", { name: /^Delete$/ }));

  it("names the line in the notice when it carries no clip", () => {
    openPanel([line()]);

    del();

    expect(toasted.calls).toHaveLength(1);
    expect(toasted.calls[0].message).toBe(
      'Deleted dialogue line "Control: Move out.".',
    );
  });

  it("warns that the clip may not come back when the line carries one", () => {
    openPanel([line({ portrait: "control.png" })]);

    del();

    expect(toasted.calls).toHaveLength(1);
    expect(toasted.calls[0].message).toBe(
      'Deleted dialogue line "Control: Move out.". Undo brings back the line; its clip may already be gone.',
    );
  });

  it("is undoable through Cmd+Z alone, with no toast involved", () => {
    openPanel([line(), line({ id: "closing", speaker: "HQ", text: "Out." })]);

    del();
    undo();

    expect(stored().map((d) => d.id)).toEqual(["opening", "closing"]);
  });

  it("restores the line when the notice's own action is used", () => {
    openPanel([line()]);

    del();
    act(() => toasted.calls[0].action.onClick());

    expect(stored().map((d) => d.id)).toEqual(["opening"]);
  });

  it("uses one fixed notice id so several deletes in a row replace it rather than stacking", () => {
    openPanel([
      line({ id: "opening" }),
      line({ id: "closing", speaker: "HQ", text: "Out." }),
    ]);

    del();
    del();

    expect(toasted.calls).toHaveLength(2);
    expect(toasted.calls[0].id).toBe(toasted.calls[1].id);
    expect(toasted.calls[0].message).not.toBe(toasted.calls[1].message);
  });
});

/** Duplicating a line from the panel (issue #2278). The copy logic itself is
 *  pinned in `registries.test.ts`. This is what only the panel can get wrong:
 *  selection and undo. */
describe("duplicating a dialogue line", () => {
  const duplicate = () =>
    fireEvent.click(screen.getByRole("button", { name: /Duplicate/ }));

  it("adds the copy right after the original and selects it, ready to edit", () => {
    openPanel([line(), line({ id: "closing", speaker: "HQ", text: "Out." })]);

    duplicate();

    expect(stored().map((d) => d.id)).toEqual(["opening", "line-1", "closing"]);
    expect(asTextarea(textBox()).value).toBe("Move out.");
    expect((screen.getByLabelText("Speaker") as HTMLInputElement).value).toBe(
      "Control",
    );
  });

  it("is one undo step", () => {
    openPanel([line()]);

    duplicate();
    undo();

    expect(stored().map((d) => d.id)).toEqual(["opening"]);
  });
});

/** A promise the test settles when it wants to. */
function held<T>() {
  let settle: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

/** Let everything already asked for finish. */
const settled = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

/**
 * A copied line names the same clip files as the line it was copied from (issue
 * #6717), so a clip goes only when the last line that names it does.
 */
describe("a clip two lines share", () => {
  const shared = () => [
    line({ portrait: "face.png", audio: "voice.ogg" }),
    line({ id: "copy", portrait: "face.png", audio: "voice.ogg" }),
  ];
  const press = (name: RegExp) =>
    fireEvent.click(screen.getByRole("button", { name }));

  it("stays when one of the lines is deleted", async () => {
    openPanel(shared());

    press(/^Delete$/);
    await settled();

    expect(stored().map((d) => d.id)).toEqual(["copy"]);
    expect(media.remove).not.toHaveBeenCalled();
    // Nothing was lost, so the notice does not say a clip may be.
    expect(toasted.calls[0].message).toBe(
      'Deleted dialogue line "Control: Move out.".',
    );
  });

  it("goes when the last line that names it is deleted", async () => {
    openPanel(shared());

    press(/^Delete$/);
    press(/^Delete$/);
    await settled();

    expect(media.remove.mock.calls).toEqual([
      ["s1", "face.png"],
      ["s1", "voice.ogg"],
    ]);
  });

  it("stays when it is removed from one of the lines", async () => {
    openPanel(shared());

    press(/^Remove the portrait/);
    await settled();

    expect(stored()[0].portrait).toBeUndefined();
    expect(stored()[1].portrait).toBe("face.png");
    expect(media.remove).not.toHaveBeenCalled();
  });

  // A line that has a portrait offers no import, so a replacement is an import
  // that lands on a line an undo has given its portrait back.
  it("stays when it is replaced on one of the lines", async () => {
    const picked = held<string | null>();
    media.pick.mockReturnValueOnce(picked.promise);
    openPanel(shared());

    press(/^Remove the portrait/);
    press(/^Import an image/);
    undo();
    expect(stored()[0].portrait).toBe("face.png");
    picked.settle("/art/new.png");
    await vi.waitFor(() => expect(stored()[0].portrait).toBe("new.png"));
    await settled();

    expect(stored()[1].portrait).toBe("face.png");
    expect(media.remove).not.toHaveBeenCalled();
  });
});

/** The deletion waits for the campaign list and an import waits for the file
 *  dialog, and the author can carry on editing during both. */
describe("a clip the author goes on editing around", () => {
  it("stays when the delete is undone before the file goes", async () => {
    const campaigns = held<unknown[]>();
    media.campaigns.mockReturnValueOnce(campaigns.promise);
    openPanel([line({ portrait: "face.png" })]);

    fireEvent.click(screen.getByRole("button", { name: /^Delete$/ }));
    undo();
    campaigns.settle([]);
    await settled();

    expect(stored()[0].portrait).toBe("face.png");
    expect(media.remove).not.toHaveBeenCalled();
  });

  it("goes when it was replaced and nothing else names it", async () => {
    const campaigns = held<unknown[]>();
    media.campaigns.mockReturnValueOnce(campaigns.promise);
    const picked = held<string | null>();
    media.pick.mockReturnValueOnce(picked.promise);
    openPanel([line({ portrait: "face.png" })]);

    fireEvent.click(
      screen.getByRole("button", { name: "Remove the portrait" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Import an image" }));
    undo();
    campaigns.settle([]);
    await settled();
    expect(media.remove).not.toHaveBeenCalled();

    picked.settle("/art/new.png");
    await vi.waitFor(() =>
      expect(media.remove).toHaveBeenCalledWith("s1", "face.png"),
    );

    expect(stored()[0].portrait).toBe("new.png");
  });

  it("keeps an edit made while the file was being picked", async () => {
    const picked = held<string | null>();
    media.pick.mockReturnValueOnce(picked.promise);
    openPanel([line()]);

    fireEvent.click(screen.getByRole("button", { name: "Import an image" }));
    commit(textBox(), "Hold position.");
    picked.settle("/art/new.png");
    await vi.waitFor(() => expect(stored()[0].portrait).toBe("new.png"));

    expect(stored()[0].text).toBe("Hold position.");
  });

  it("writes nothing when the author has left the editor", async () => {
    const picked = held<string | null>();
    media.pick.mockReturnValueOnce(picked.promise);
    const onChange = vi.fn();
    const { unmount } = render(
      <DialoguePanel
        scenario={scenario([line()])}
        onChange={onChange}
        onUndo={() => {}}
        issues={[]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Dialogue/ }));
    fireEvent.click(screen.getByRole("button", { name: "Import an image" }));

    unmount();
    picked.settle("/art/new.png");
    await settled();

    expect(onChange).not.toHaveBeenCalled();
  });
});

/** The panel under the real validator, with one empty-text item. */
function ProblemHarness() {
  const [document, setDocument] = useState<Scenario>(() =>
    scenario([line({ text: "" })]),
  );
  const issues = useMemo(() => {
    const found = missionProblemsIn(document);
    return [...found.blocking, ...found.warnings];
  }, [document]);

  return (
    <DialoguePanel
      scenario={document}
      onChange={setDocument}
      onUndo={() => {}}
      issues={issues}
    />
  );
}

/**
 * A dialogue line with no text, which `checkText` in validate.ts reports
 * (issue #2339, extending #2287's pattern to a field the dialogue panel
 * already has). The issues here come from the real validator
 * (`missionProblemsIn`), not a hand-built one, so this is pinned against what
 * the drawer would say too.
 */
describe("a dialogue line's text the validator has flagged", () => {
  it("shows the warning next to the text field without marking it invalid", () => {
    render(<ProblemHarness />);
    fireEvent.click(screen.getByRole("button", { name: /^Dialogue/ }));

    const field = textBox();
    const message = screen.getByText(
      "no text, so the radio panel opens on an empty message",
    );

    expect(field.getAttribute("aria-describedby")).toBe(message.id);
    // checkText only ever reports a warning: the mission still plays with an
    // empty line, so this must not claim the text was refused.
    expect(field.getAttribute("aria-invalid")).toBeNull();
  });
});
