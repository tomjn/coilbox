import { t } from "@lingui/core/macro";
import { applyOverrides } from "./shortcutOverrides";
import { getShortcutOverrides } from "./shortcutOverridesStore";
/**
 * The single source of truth for every keyboard shortcut in the unit
 * builder.
 *
 * `ModelViewport` and `BuilderPage` each run their own keydown handler, but
 * both dispatch by calling {@link shortcutMatches} against an entry here
 * rather than comparing `event.key` inline, and the shortcut sheet lists the
 * same entries by mapping over {@link SHORTCUTS}. A shortcut can't fire from
 * a handler without a matching row here, and a row here can't silently stop
 * matching what its handler does, because they read the same combo.
 */

export type ShortcutGroup = "Transform" | "View" | "Edit" | "Help";

/**
 * One key combination. `mod` and `shift` are tri-state: `true` requires the
 * modifier, `false` requires its absence, and leaving it out means the
 * handler this reproduces never checked it either way.
 *
 * `mod` is Cmd on macOS and Ctrl elsewhere, exactly as the handlers already
 * treat `event.metaKey || event.ctrlKey` as one and the same key.
 */
export interface KeyCombo {
  /** What `event.key` produces for the unshifted key, e.g. "g", "z", "?". */
  key: string;
  mod?: boolean;
  shift?: boolean;
}

export interface Shortcut {
  id: string;
  group: ShortcutGroup;
  description: string;
  combos: KeyCombo[];
  /**
   * Overrides the generic combo match. Only `snap-hold` needs this: it reads
   * `event.altKey`, which is true on every keydown while Alt is held, not
   * just the keydown for Alt itself, so it cannot be expressed as "the key
   * pressed was Alt".
   */
  matches?: (event: KeyboardEvent) => boolean;
}

/** Whether `event` carries the platform's "command" modifier, held or not. */
function hasMod(event: KeyboardEvent): boolean {
  return event.metaKey || event.ctrlKey;
}

function comboMatches(combo: KeyCombo, event: KeyboardEvent): boolean {
  if (combo.mod === true && !hasMod(event)) return false;
  if (combo.mod === false && hasMod(event)) return false;
  if (combo.shift === true && !event.shiftKey) return false;
  if (combo.shift === false && event.shiftKey) return false;
  return event.key.toLowerCase() === combo.key.toLowerCase();
}

/** Whether `event` fires `shortcut`, by its combos or its override. */
export function shortcutMatches(
  shortcut: Shortcut,
  event: KeyboardEvent,
): boolean {
  if (shortcut.matches) return shortcut.matches(event);
  return shortcut.combos.some((combo) => comboMatches(combo, event));
}

/** The shortcuts as the player has them, with their rebinding applied. */
export function effectiveShortcuts(): Shortcut[] {
  return applyOverrides(SHORTCUTS, getShortcutOverrides());
}

/** Look up a shortcut by id and test it in one call, for use in a handler. */
export function isShortcut(id: string, event: KeyboardEvent): boolean {
  const shortcut = effectiveShortcuts().find((s) => s.id === id);
  if (!shortcut) throw new Error(`Unknown shortcut id: ${id}`);
  return shortcutMatches(shortcut, event);
}

export const SHORTCUTS: Shortcut[] = [
  {
    id: "pivot-stop",
    group: "Transform",
    get description() {
      return t`Leave the turning point tool`;
    },
    combos: [{ key: "Escape" }],
  },
  {
    id: "texture-stop",
    group: "Transform",
    get description() {
      return t`Close the texture view`;
    },
    combos: [{ key: "Escape" }],
  },
  {
    id: "split-stop",
    group: "Transform",
    get description() {
      return t`Leave the split tool`;
    },
    combos: [{ key: "Escape" }],
  },
  {
    id: "translate",
    group: "Transform",
    get description() {
      return t`Move the selection`;
    },
    combos: [{ key: "g", shift: false }],
  },
  {
    id: "rotate",
    group: "Transform",
    get description() {
      return t`Rotate the selection`;
    },
    combos: [{ key: "r", shift: false }],
  },
  {
    id: "scale",
    group: "Transform",
    get description() {
      return t`Scale the selection`;
    },
    combos: [{ key: "s", shift: false }],
  },
  {
    id: "snap-hold",
    group: "Transform",
    get description() {
      return t`Hold while dragging to place freely, with no step or snap. A joined part is detached`;
    },
    combos: [{ key: "Alt" }],
    matches: (event) => event.altKey,
  },
  {
    id: "vertex-hold",
    group: "Transform",
    get description() {
      return t`Hold while dragging or measuring to snap to vertices`;
    },
    combos: [{ key: "v", mod: false, shift: false }],
  },
  {
    id: "symmetry",
    group: "Transform",
    get description() {
      return t`Mirror new pieces as you place them`;
    },
    combos: [{ key: "m", mod: false, shift: false }],
  },
  {
    id: "place-face",
    group: "Transform",
    get description() {
      return t`While placing a part or compound part, join by its next face`;
    },
    combos: [{ key: "n", mod: false, shift: false }],
  },
  {
    id: "place-twist",
    group: "Transform",
    get description() {
      return t`While placing a part or compound part, turn it a quarter about the face`;
    },
    combos: [{ key: "t", mod: false, shift: false }],
  },
  {
    id: "place-stop",
    group: "Transform",
    get description() {
      return t`Stop placing a part, a compound part or a connector`;
    },
    combos: [{ key: "Escape" }],
  },
  {
    id: "frame",
    group: "View",
    get description() {
      return t`Frame the selection`;
    },
    combos: [{ key: "f", mod: false, shift: false }],
  },
  {
    id: "view-front",
    group: "View",
    get description() {
      return t`Front view, with no perspective`;
    },
    combos: [{ key: "1", mod: false, shift: false }],
  },
  {
    id: "view-side",
    group: "View",
    get description() {
      return t`Side view, with no perspective`;
    },
    combos: [{ key: "2", mod: false, shift: false }],
  },
  {
    id: "view-top",
    group: "View",
    get description() {
      return t`Top view, with no perspective`;
    },
    combos: [{ key: "3", mod: false, shift: false }],
  },
  {
    id: "four-views",
    group: "View",
    get description() {
      return t`Show the top, front and side views beside the perspective view, or go back to one view`;
    },
    combos: [{ key: "4", mod: false, shift: false }],
  },
  {
    id: "draw-mode",
    group: "View",
    get description() {
      return t`Draw the unit solid, as edges, or solid with edges`;
    },
    combos: [{ key: "w", mod: false, shift: false }],
  },
  {
    id: "skeleton",
    group: "View",
    get description() {
      return t`Show or hide the skeleton`;
    },
    combos: [{ key: "k", mod: false, shift: false }],
  },
  {
    id: "snapping",
    group: "View",
    get description() {
      return t`Turn snapping on or off`;
    },
    combos: [{ key: "p", mod: false, shift: false }],
  },
  {
    id: "measure",
    group: "View",
    get description() {
      return t`Measure between two points`;
    },
    combos: [{ key: "l", mod: false, shift: false }],
  },
  {
    id: "measure-stop",
    group: "View",
    get description() {
      return t`Leave the measure tool`;
    },
    combos: [{ key: "Escape" }],
  },
  {
    id: "shortcuts",
    group: "Help",
    get description() {
      return t`Show this sheet`;
    },
    combos: [{ key: "?" }],
  },
  {
    id: "undo",
    group: "Edit",
    get description() {
      return t`Undo`;
    },
    combos: [{ key: "z", mod: true, shift: false }],
  },
  {
    id: "redo",
    group: "Edit",
    get description() {
      return t`Redo`;
    },
    combos: [
      { key: "z", mod: true, shift: true },
      { key: "y", mod: true },
    ],
  },
  {
    id: "copy",
    group: "Edit",
    get description() {
      return t`Copy the selection`;
    },
    combos: [{ key: "c", mod: true }],
  },
  {
    id: "paste",
    group: "Edit",
    get description() {
      return t`Paste`;
    },
    combos: [{ key: "v", mod: true }],
  },
  {
    id: "duplicate",
    group: "Edit",
    get description() {
      return t`Duplicate the selection`;
    },
    combos: [{ key: "d", mod: true }],
  },
  {
    id: "delete",
    group: "Edit",
    get description() {
      return t`Delete the selection`;
    },
    combos: [{ key: "Backspace" }, { key: "Delete" }],
  },
  {
    // The one entry here no handler looks up: it is a modified click, in the
    // viewport and in the piece tree, rather than a key. It is listed all the
    // same, because the sheet is where anyone looks for it and a shortcut
    // nothing prints is a shortcut nobody finds.
    id: "add-to-selection",
    group: "Edit",
    get description() {
      return t`Add a piece to the selection, or take it out`;
    },
    combos: [
      { key: "Click", shift: true },
      { key: "Click", mod: true },
    ],
  },
];

/**
 * Whether key labels should read as macOS does. No `@tauri-apps/plugin-os`
 * dependency here, so sniff the user agent, the same way `assetUrl.ts`'s
 * `isWindows` does for the same reason.
 */
export function isMac(): boolean {
  return /mac/i.test(navigator.userAgent);
}

/** How a key reads in the sheet: single characters upper-cased, named keys
 *  (Backspace, Delete, Alt) left as they are. The space bar's character is a
 *  space, so it is named. */
function keyLabel(key: string): string {
  if (key === " ") return t`Space`;
  return key.length === 1 ? key.toUpperCase() : key;
}

/** A combo as the sheet should print it, e.g. "Cmd Z" / "Ctrl Z", "G". */
export function comboLabel(combo: KeyCombo, mac: boolean): string {
  const parts: string[] = [];
  if (combo.mod) parts.push(mac ? "Cmd" : "Ctrl");
  if (combo.shift) parts.push("Shift");
  parts.push(keyLabel(combo.key));
  return parts.join(" ");
}

/**
 * A shortcut's first combo, for a button's tooltip. The sheet prints every
 * combo, a tooltip has room for one, and both read the same table so a
 * tooltip cannot go on promising a key the handler stopped listening for.
 */
export function shortcutLabel(id: string): string {
  const shortcut = effectiveShortcuts().find((s) => s.id === id);
  const combo = shortcut?.combos[0];
  if (!combo) throw new Error(`Unknown shortcut id: ${id}`);
  return comboLabel(combo, isMac());
}
