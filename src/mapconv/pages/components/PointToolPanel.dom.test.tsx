// @vitest-environment happy-dom
/** The Points tool's panel (issue #7240), over a real document. */
import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { OverlayFile } from "../../bindings";
import {
  emptyMapDoc,
  type MapDoc,
  type PointKind,
  type PointOverlay,
} from "../../mapDoc";
import { LONGEST_KEY } from "../../overlayEdits";
import { type FileRecord, holds } from "../../overlayRecords";
import { MirrorProvider } from "../../useMirror";
import { PointToolPanel } from "./PointToolPanel";
import { type PointToolContext, PointToolProvider } from "./pointToolContext";

const overlay = (over: Partial<PointOverlay> = {}): PointOverlay => ({
  key: "oil",
  color: "#000000",
  kinds: [],
  points: [{ x: 10, z: 20, rot: 0, value: 150 }],
  ...over,
});

const file = (key: string, own = false): OverlayFile => ({
  key,
  own,
  overlay: null,
  error: null,
});

const record = (key: string): FileRecord => ({
  ...{ project: "", outDir: "", key },
  holds: holds(file(key, true)),
});

let doc: MapDoc;
const changes = vi.fn();

function Panel({
  start,
  state,
  size,
}: {
  size: number;
  start: MapDoc;
  state: Partial<PointToolContext>;
}) {
  const [held, setHeld] = useState(start);
  const [adding, setAdding] = useState(state.adding ?? false);
  doc = held;
  const value: PointToolContext = {
    types: [],
    typesLoading: false,
    source: null,
    gameName: "",
    folder: "",
    overlay: held.overlays?.length ? 0 : null,
    selectOverlay: () => {},
    point: null,
    selectPoint: () => {},
    pickPoint: () => {},
    adding,
    setAdding,
    askedForKey: 0,
    nextValue: undefined,
    setNextValue: () => {},
    carryOver: () => {},
    files: [],
    filesError: null,
    outDir: "",
    records: [],
    replaceFile: async () => {},
    noteFile: () => {},
    writeBusy: false,
    writeError: null,
    ...state,
  };
  return (
    <MirrorProvider symmetry="none" worldWidth={size} worldHeight={size}>
      <PointToolProvider value={value}>
        <PointToolPanel
          doc={held}
          change={(next) => {
            changes(next);
            setHeld(next);
          }}
        />
      </PointToolProvider>
    </MirrorProvider>
  );
}

const show = (
  overlays: PointOverlay[],
  state: Partial<PointToolContext> = {},
  extra: Partial<MapDoc> = {},
  size = 1024,
) =>
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <Panel
        start={{ ...emptyMapDoc(), overlays, ...extra }}
        state={state}
        size={size}
      />
    </PersistentStoreProvider>,
  );

const field = (name: string) =>
  screen.getByRole<HTMLInputElement>("textbox", { name });
const type = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const enter = (name: string) =>
  fireEvent.keyDown(field(name), { key: "Enter" });
const keys = () => doc.overlays?.map((one) => one.key);

afterEach(() => {
  cleanup();
  changes.mockClear();
});

describe("the key field", () => {
  const form = `Use small letters, digits and _, start with a letter, and use at most ${LONGEST_KEY} characters.`;

  it.each([
    ["Oil", form],
    ["a".repeat(LONGEST_KEY + 1), form],
    ["con", "Windows does not allow this name for a file."],
    ["gas", "Another overlay has this key."],
  ])("says why %s is refused", (key, why) => {
    show([overlay(), overlay({ key: "gas" })]);
    type("Key", key);
    expect(screen.getByText(why)).toBeTruthy();
    enter("Key");
    // Enter keeps the text, and leaving puts the old key back.
    expect(field("Key").value).toBe(key);
    fireEvent.blur(field("Key"));
    expect(field("Key").value).toBe("oil");
    expect(changes).not.toHaveBeenCalled();
  });

  it("renames on leaving the field", () => {
    show([overlay()]);
    type("Key", "tar");
    fireEvent.blur(field("Key"));
    expect(keys()).toEqual(["tar"]);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it("takes back a key whose file coilbox wrote for this project", () => {
    show([overlay()], { files: [file("tar", true)], records: [record("tar")] });
    type("Key", "tar");
    enter("Key");
    expect(keys()).toEqual(["tar"]);
  });

  it("says that the folder is being read while there is no answer", () => {
    show([overlay()], { files: null });
    expect(screen.getByText("Reading the map's folder…")).toBeTruthy();
  });

  it("refuses a new key while the folder is not read", () => {
    show([overlay()], { files: null, filesError: "no folder" });
    expect(screen.getByText("no folder")).toBeTruthy();
    type("Key", "tar");
    fireEvent.blur(field("Key"));
    expect(field("Key").value).toBe("oil");
    expect(changes).not.toHaveBeenCalled();
  });
});

describe("a new overlay", () => {
  const add = () =>
    screen.getByRole<HTMLButtonElement>("button", { name: "Add" });

  it("is made by Add or Enter, and not by leaving the field", () => {
    show([], { adding: true });
    expect(document.activeElement).toBe(field("Key"));
    expect(add().disabled).toBe(true);
    type("Key", "oil");
    fireEvent.blur(field("Key"));
    expect(changes).not.toHaveBeenCalled();
    enter("Key");
    expect(doc.overlays).toEqual([
      { key: "oil", color: "#38bdf8", kinds: [], points: [] },
    ]);
  });
});

describe("the kinds", () => {
  const painted = "Painted into the map's texture. Shows in every game.";
  const kinds = (kind: Partial<PointKind>) =>
    show(
      [overlay({ kinds: [{ id: "a", ...kind }] })],
      {},
      { markPictures: { stain: "marks/stain.png" } },
    );

  it("says both what the game places and what is painted", () => {
    kinds({ feature: "derrick", picture: "stain" });
    expect(screen.getByText("Placed by the game")).toBeTruthy();
    expect(screen.getByText(painted)).toBeTruthy();
  });

  it("says nothing of a picture while a kind has none", () => {
    kinds({ feature: "derrick" });
    expect(
      screen.getByRole("combobox", { name: "Mark on the ground" }),
    ).toBeTruthy();
    expect(screen.queryByText(painted)).toBeNull();
  });

  it("are a group each, with their own From", () => {
    show([
      overlay({
        kinds: [0, 50, 100].map((from) => ({ id: `from-${from}`, from })),
      }),
    ]);
    const froms = ["Kind 1", "Kind 2", "Kind 3"].map((name) => {
      const group = within(screen.getByRole("group", { name }));
      return group.getByLabelText<HTMLInputElement>("From").value;
    });
    expect(froms).toEqual(["0", "50", "100"]);
  });
});

describe("the selected overlay", () => {
  it("changes its colour once, however many the picker passes over", () => {
    show([overlay()]);
    const colour = screen.getByLabelText<HTMLInputElement>("Colour");
    fireEvent.input(colour, { target: { value: "#111111" } });
    fireEvent.input(colour, { target: { value: "#222222" } });
    expect(colour.value).toBe("#222222");
    expect(changes).not.toHaveBeenCalled();
    fireEvent.change(colour, { target: { value: "#333333" } });
    expect(changes).toHaveBeenCalledTimes(1);
    expect(doc.overlays?.[0].color).toBe("#333333");
  });

  it("says when an author's file is in the way", () => {
    show([overlay()], { files: [file("oil")] });
    expect(
      screen.getByText(
        "oil.lua in this map was not written by coilbox. Changes made here do not reach the game while that file is there.",
      ),
    ).toBeTruthy();
  });

  it("says nothing of coilbox's own file", () => {
    show([overlay()], { files: [file("oil", true)], records: [record("oil")] });
    expect(screen.queryByText(/do not reach the game/)).toBeNull();
  });

  it("offers the points of a file that is not this project's, or to replace it", async () => {
    const points = [{ x: 5, z: 6 }];
    const theirs = { ...file("oil", true), overlay: { points } };
    const noteFile = vi.fn();
    const replaceFile = vi.fn(async () => {});
    show([overlay()], { files: [theirs], noteFile, replaceFile });
    expect(
      screen.getByText(
        "oil.lua in this map is not from this project. Changes made here do not reach the game while that file is there.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Replace the file" }));
    expect(
      screen.getByText("The points in the file will be lost."),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    });
    expect(replaceFile).toHaveBeenCalledWith(overlay(), theirs);
    fireEvent.click(screen.getByRole("button", { name: "Use its points" }));
    expect(doc.overlays).toMatchObject([
      { key: "oil", points: [{ x: 5, z: 6, rot: 0 }] },
    ]);
    expect(noteFile).toHaveBeenCalledWith(theirs, doc.overlays?.[0].fileId);
  });

  it("lists the value of a point, under its name, only when there is one", () => {
    show([
      overlay({
        valueName: "Barrels",
        points: [
          { x: 1, z: 2, rot: 0, value: 150 },
          { x: 3, z: 4, rot: 0 },
        ],
      }),
    ]);
    expect(screen.getByText("1. X 1, Z 2, Barrels 150")).toBeTruthy();
    expect(screen.getByText("2. X 3, Z 4")).toBeTruthy();
  });

  it("has X and Z off while the map's size is not known", () => {
    show([overlay()], { point: 0 }, {}, 0);
    expect([field("X").disabled, field("Z").disabled]).toEqual([true, true]);
    expect(field("Angle").disabled).toBe(false);
  });

  it("clears the value of a point whose field is emptied", () => {
    show([overlay()], { point: 0 });
    type("Value", "");
    enter("Value");
    expect(doc.overlays?.[0].points[0]).toEqual({ x: 10, z: 20, rot: 0 });
  });
});
