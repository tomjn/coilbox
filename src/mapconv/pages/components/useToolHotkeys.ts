/**
 * A letter for each tool on the Compile page's rail (issue #7363).
 */

import { useEffect, useEffectEvent } from "react";
import type { MapTool } from "./mapTools";

/** An open drawer, popover, menu or list, and the app's sidebar while it is out. */
const OPEN = [
  ...["dialog", "alertdialog", "listbox", "menu"].map(
    (role) => `[role=${role}]`,
  ),
  "[data-slot=sidebar-popover]",
  "[data-slot=sidebar-reveal-panel]:not([inert])",
].join(", ");

/** Whether what has the focus takes letters itself: a field, or a closed list, which
 *  jumps to an entry. */
const takesLetters = (at: EventTarget | null) =>
  at instanceof HTMLElement &&
  (at.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(at.tagName) ||
    at.closest("[role=combobox]") !== null);

/** Calls `choose` for the tool whose letter is pressed. A letter is what the keyboard
 *  layout gives, as with the app's other shortcuts. */
export function useToolHotkeys(
  tools: MapTool[],
  choose: (id: string) => void,
): void {
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (event.repeat || event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const letter = event.key.toUpperCase();
    const tool = tools.find((one) => one.hotkey === letter);
    if (!tool || takesLetters(event.target) || document.querySelector(OPEN))
      return;
    event.preventDefault();
    choose(tool.id);
  });

  useEffect(() => {
    // Whether a button that went down on the map is still down. Each of the tools has
    // its own drag, and this covers them all.
    let held = false;
    const down = (event: PointerEvent) => {
      if (event.target instanceof HTMLCanvasElement) held = true;
    };
    // A move with no button down ends it too, for a release that never arrived.
    const move = (event: PointerEvent) => {
      if (event.buttons === 0) held = false;
    };
    const drop = () => {
      held = false;
    };
    const key = (event: KeyboardEvent) => {
      if (!held) press(event);
    };
    // Captured, so that a tool which stops an event does not hide it.
    const pointers = [
      ["pointerdown", down],
      ["pointerup", move],
      ["pointermove", move],
      ["pointercancel", drop],
    ] as const;
    for (const [type, on] of pointers) window.addEventListener(type, on, true);
    window.addEventListener("blur", drop);
    window.addEventListener("keydown", key);
    return () => {
      for (const [type, on] of pointers)
        window.removeEventListener(type, on, true);
      window.removeEventListener("blur", drop);
      window.removeEventListener("keydown", key);
    };
  }, []);
}
