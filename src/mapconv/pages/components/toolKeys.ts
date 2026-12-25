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
  // A field saves when it is left, and what it is about can be dropped now.
  const field = document.activeElement;
  if (field instanceof HTMLElement && isField(field)) field.blur();
  if (!step()) return;
  event.preventDefault();
  event.stopPropagation();
}
