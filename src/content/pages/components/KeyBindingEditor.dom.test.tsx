// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ENGINE_KEY_NAMES } from "../../engineKeybinds.generated";
import { resolveKeymap } from "../../keymap";
import { parseKeySet } from "../../uikeys";
import { KeyBindingEditor } from "./KeyBindingEditor";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Press a key in the capture field and return the keyset it is moved to. */
function press(init: KeyboardEventInit, userAgent = MAC): string {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  const onRebind = vi.fn();
  render(
    <KeyBindingEditor
      keymap={resolveKeymap({})}
      keys="f12"
      onAdd={vi.fn()}
      onRemove={vi.fn()}
      onReset={vi.fn()}
      onRebind={onRebind}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Press a key" }));
  fireEvent.keyDown(screen.getByPlaceholderText(/Press the keys/), init);
  cleanup();
  expect(onRebind).toHaveBeenCalledTimes(1);
  return onRebind.mock.calls[0]?.[0];
}

describe("pressing a key to rebind", () => {
  it.each<[string, KeyboardEventInit, string]>([
    ["Shift+2", { key: "@", code: "Digit2", shiftKey: true }, "Shift+2"],
    ["Shift+=", { key: "+", code: "Equal", shiftKey: true }, "Shift+="],
    ["Shift+`", { key: "~", code: "Backquote", shiftKey: true }, "Shift+~"],
    ["Shift+a", { key: "A", code: "KeyA", shiftKey: true }, "Shift+a"],
    ["Option+Q", { key: "œ", code: "KeyQ", altKey: true }, "Alt+q"],
    ["Option+E", { key: "Dead", code: "KeyE", altKey: true }, "Alt+e"],
    ["Option+[", { key: "“", code: "BracketLeft", altKey: true }, "Alt+["],
    [
      "Option+Space",
      { key: "\u00a0", code: "Space", altKey: true },
      "Alt+space",
    ],
    ["Option+Up", { key: "ArrowUp", code: "ArrowUp", altKey: true }, "Alt+up"],
    ["number pad 1", { key: "1", code: "Numpad1" }, "numpad1"],
    [
      "number pad 1 without Num Lock",
      { key: "End", code: "Numpad1" },
      "numpad1",
    ],
    ["number pad +", { key: "+", code: "NumpadAdd" }, "numpad+"],
    ["number pad Enter", { key: "Enter", code: "NumpadEnter" }, "numpad_enter"],
    ["Enter", { key: "Enter", code: "Enter" }, "enter"],
    ["a plain letter", { key: "a", code: "KeyQ" }, "a"],
  ])("%s", (_, init, expected) => {
    const got = press(init);
    expect(got).toBe(expected);
    expect(ENGINE_KEY_NAMES).toContain(parseKeySet(got)?.key);
  });

  describe("on other keyboards", () => {
    it("keeps the number for a UK Shift+2", () => {
      expect(press({ key: '"', code: "Digit2", shiftKey: true })).toBe(
        "Shift+2",
      );
    });

    it("knows the UK Shift+'", () => {
      expect(press({ key: "@", code: "Quote", shiftKey: true })).toBe(
        "Shift+'",
      );
    });

    // Shift gives the digit on a French keyboard, so 2 is not what the engine
    // calls the key. Its place on the keyboard is.
    it("names a key by its place when the layout is another one", () => {
      expect(press({ key: "2", code: "Digit2", shiftKey: true })).toBe(
        "Shift+sc_2",
      );
      expect(press({ key: ";", code: "Comma", shiftKey: true })).toBe(
        "Shift+sc_comma",
      );
      expect(press({ key: "Ö", code: "Semicolon", shiftKey: true })).toBe(
        "Shift+sc_;",
      );
    });

    it("takes the letter of the layout for Option", () => {
      expect(press({ key: "æ", code: "KeyQ", keyCode: 65, altKey: true })).toBe(
        "Alt+a",
      );
    });

    // Only macOS types another character with Alt alone.
    it("leaves Alt alone off macOS", () => {
      expect(press({ key: "-", code: "Slash", altKey: true }, WINDOWS)).toBe(
        "Alt+-",
      );
    });
  });
});
