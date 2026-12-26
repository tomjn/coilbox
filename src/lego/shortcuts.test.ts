import { describe, expect, it } from "vitest";
import { comboLabel, isShortcut, SHORTCUTS } from "./shortcuts";

/** A `KeyboardEvent` needs a live document to construct in a node
 *  environment, so build the plain object shape the matchers read instead. */
function key(
  key: string,
  modifiers: Partial<
    Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
  > = {},
): KeyboardEvent {
  return {
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...modifiers,
  } as KeyboardEvent;
}

describe("SHORTCUTS", () => {
  it("has a unique id per entry, since handlers look shortcuts up by id", () => {
    const ids = SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("isShortcut", () => {
  it("matches G/R/S to the transform modes, unshifted only", () => {
    expect(isShortcut("translate", key("g"))).toBe(true);
    expect(isShortcut("rotate", key("r"))).toBe(true);
    expect(isShortcut("scale", key("s"))).toBe(true);
    expect(isShortcut("translate", key("G", { shiftKey: true }))).toBe(false);
  });

  it("holds Alt for snap-hold regardless of which key that keydown was for", () => {
    expect(isShortcut("snap-hold", key("g", { altKey: true }))).toBe(true);
    expect(isShortcut("snap-hold", key("Alt", { altKey: true }))).toBe(true);
    expect(isShortcut("snap-hold", key("g"))).toBe(false);
  });

  it("toggles symmetry on M, clear of Cmd M and Shift M", () => {
    expect(isShortcut("symmetry", key("m"))).toBe(true);
    expect(isShortcut("symmetry", key("m", { metaKey: true }))).toBe(false);
    expect(isShortcut("symmetry", key("M", { shiftKey: true }))).toBe(false);
  });

  it("picks the next face on N, twists on T and stops on Escape while placing", () => {
    expect(isShortcut("place-face", key("n"))).toBe(true);
    expect(isShortcut("place-face", key("n", { metaKey: true }))).toBe(false);
    expect(isShortcut("place-twist", key("t"))).toBe(true);
    expect(isShortcut("place-twist", key("T", { shiftKey: true }))).toBe(false);
    expect(isShortcut("place-stop", key("Escape"))).toBe(true);
    expect(isShortcut("place-stop", key("n"))).toBe(false);
  });

  it("frames on F, but not with Cmd or Ctrl held", () => {
    expect(isShortcut("frame", key("f"))).toBe(true);
    expect(isShortcut("frame", key("f", { metaKey: true }))).toBe(false);
    expect(isShortcut("frame", key("f", { ctrlKey: true }))).toBe(false);
  });

  it("shows the front, side and top views on 1, 2 and 3, clear of Cmd", () => {
    expect(isShortcut("view-front", key("1"))).toBe(true);
    expect(isShortcut("view-side", key("2"))).toBe(true);
    expect(isShortcut("view-top", key("3"))).toBe(true);
    expect(isShortcut("view-top", key("3", { metaKey: true }))).toBe(false);
    expect(isShortcut("view-front", key("2"))).toBe(false);
  });

  it("cycles the draw mode on W, clear of Cmd W", () => {
    expect(isShortcut("draw-mode", key("w"))).toBe(true);
    expect(isShortcut("draw-mode", key("w", { metaKey: true }))).toBe(false);
    expect(isShortcut("draw-mode", key("W", { shiftKey: true }))).toBe(false);
  });

  it("matches K to the skeleton toggle, unmodified only", () => {
    expect(isShortcut("skeleton", key("k"))).toBe(true);
    expect(isShortcut("skeleton", key("k", { metaKey: true }))).toBe(false);
    expect(isShortcut("skeleton", key("K", { shiftKey: true }))).toBe(false);
  });

  it("turns snapping on and off with P, unmodified only", () => {
    expect(isShortcut("snapping", key("p"))).toBe(true);
    expect(isShortcut("snapping", key("p", { metaKey: true }))).toBe(false);
    expect(isShortcut("snapping", key("P", { shiftKey: true }))).toBe(false);
  });

  it("gives no key to more than one unmodified shortcut", () => {
    const plain = SHORTCUTS.filter(
      (s) => !s.matches && s.combos[0].mod !== true,
    ).filter((s) => s.id !== "add-to-selection");
    for (const shortcut of plain) {
      const clashes = plain.filter(
        (other) =>
          other !== shortcut &&
          other.combos.some((o) =>
            shortcut.combos.some(
              (c) => c.key.toLowerCase() === o.key.toLowerCase(),
            ),
          ),
      );
      // Escape is shared on purpose by what it stops, one at a time.
      if (shortcut.combos[0].key === "Escape") continue;
      expect(clashes.map((s) => s.id)).toEqual([]);
    }
  });

  it("measures on L, clear of Cmd L, and leaves on Escape", () => {
    expect(isShortcut("measure", key("l"))).toBe(true);
    expect(isShortcut("measure", key("l", { metaKey: true }))).toBe(false);
    expect(isShortcut("measure", key("L", { shiftKey: true }))).toBe(false);
    expect(isShortcut("measure-stop", key("Escape"))).toBe(true);
    expect(isShortcut("measure-stop", key("l"))).toBe(false);
  });

  it("opens the sheet on the resulting '?' character", () => {
    expect(isShortcut("shortcuts", key("?"))).toBe(true);
    expect(isShortcut("shortcuts", key("/"))).toBe(false);
  });

  it("tells undo from redo by Shift, and takes Cmd or Ctrl for either", () => {
    expect(isShortcut("undo", key("z", { metaKey: true }))).toBe(true);
    expect(isShortcut("undo", key("z", { ctrlKey: true }))).toBe(true);
    expect(
      isShortcut("undo", key("z", { metaKey: true, shiftKey: true })),
    ).toBe(false);
    expect(
      isShortcut("redo", key("z", { metaKey: true, shiftKey: true })),
    ).toBe(true);
    expect(isShortcut("redo", key("y", { metaKey: true }))).toBe(true);
    expect(isShortcut("undo", key("z"))).toBe(false);
  });

  it("copies, pastes and duplicates on Cmd/Ctrl C/V/D", () => {
    expect(isShortcut("copy", key("c", { metaKey: true }))).toBe(true);
    expect(isShortcut("paste", key("v", { ctrlKey: true }))).toBe(true);
    expect(isShortcut("duplicate", key("d", { metaKey: true }))).toBe(true);
    expect(isShortcut("copy", key("c"))).toBe(false);
  });

  it("deletes on Backspace or Delete, with no modifier required", () => {
    expect(isShortcut("delete", key("Backspace"))).toBe(true);
    expect(isShortcut("delete", key("Delete"))).toBe(true);
    expect(isShortcut("delete", key("d"))).toBe(false);
  });

  it("throws for an id no shortcut carries, to catch a typo in a handler", () => {
    expect(() => isShortcut("not-a-real-shortcut", key("g"))).toThrow();
  });
});

describe("comboLabel", () => {
  it("names the mod key per platform", () => {
    const undo = SHORTCUTS.find((s) => s.id === "undo");
    if (!undo) throw new Error("undo shortcut missing");
    expect(comboLabel(undo.combos[0], true)).toBe("Cmd Z");
    expect(comboLabel(undo.combos[0], false)).toBe("Ctrl Z");
  });

  it("leaves a bare key as its upper-cased self", () => {
    const translate = SHORTCUTS.find((s) => s.id === "translate");
    if (!translate) throw new Error("translate shortcut missing");
    expect(comboLabel(translate.combos[0], true)).toBe("G");
  });

  it("prints the modified click that adds to the selection", () => {
    const add = SHORTCUTS.find((s) => s.id === "add-to-selection");
    if (!add) throw new Error("add-to-selection shortcut missing");
    expect(add.combos.map((combo) => comboLabel(combo, true))).toEqual([
      "Shift Click",
      "Cmd Click",
    ]);
  });

  it("names the space bar (#6829)", () => {
    expect(comboLabel({ key: " ", mod: false }, true)).toBe("Space");
    expect(comboLabel({ key: " ", mod: true }, true)).toBe("Cmd Space");
  });

  it("leaves a named key as it is", () => {
    const del = SHORTCUTS.find((s) => s.id === "delete");
    if (!del) throw new Error("delete shortcut missing");
    expect(comboLabel(del.combos[0], true)).toBe("Backspace");
  });
});
