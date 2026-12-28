/**
 * Whose a key press is while one of the tools that place things is on (issue #6697). They
 * share it, so that Escape does the same in all of them.
 */

const within = (roles: readonly string[]) =>
  roles.map((role) => `[role=${role}]`).join(", ");

/** What Escape closes alone: an open drawer, a popover, a menu or a list. */
const CLOSES = within(["dialog", "alertdialog", "listbox", "menu"]);

/** What has a use of its own for the keys, open or not. */
const KEY_USERS = within([
  ...["dialog", "alertdialog", "listbox", "menu"],
  // The arrow keys move the line between the stage and the panel.
  ...["combobox", "slider", "radiogroup", "separator"],
]);

const isField = (at: HTMLElement) =>
  at.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(at.tagName);

/** Whether a key press belongs to something other than the map. */
export function keyTaken(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return isField(target) || target.closest(KEY_USERS) !== null;
}

/** Whether Escape closes what has the focus, and does nothing else. */
export const escapeCloses = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest(CLOSES) !== null;

/**
 * Gives Escape to a tool. `step` stops a drag, puts down what is in hand or drops the
 * selection, and answers whether there was any of that. If not, the page has the key and
 * leaves the tool.
 */
export function onEscape(event: KeyboardEvent, step: () => boolean): void {
  if (event.key !== "Escape" || escapeCloses(event.target)) return;
  // A key held down is one press. The page does not get the rest of it either.
  if (event.repeat) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  // A field saves when it is left, and what it is about can be dropped now.
  const field = document.activeElement;
  if (field instanceof HTMLElement && isField(field)) field.blur();
  if (!step()) return;
  event.preventDefault();
  event.stopPropagation();
}

let presses = 0;
let going: string | undefined;

/** Runs what a key does to the map. A key held down is one press, whose changes the page
 *  joins into one step for undo by `pressNow`. */
export function asPress(event: KeyboardEvent, run: () => void): void {
  if (!event.repeat) presses++;
  going = `press ${presses}`;
  try {
    run();
  } finally {
    going = undefined;
  }
}

/** Runs a change that joins the others of the same `step` in a row into one step
 *  for undo. */
export function asStep(step: string, run: () => void): void {
  going = step;
  try {
    run();
  } finally {
    going = undefined;
  }
}

/** The key press or other step that a change is part of, or undefined for a change
 *  that is a step of its own. */
export const pressNow = (): string | undefined => going;
