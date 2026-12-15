/**
 * The name of the map open on the Compile page, for its breadcrumb. The page
 * holds the map info fields in local state and saves them only once typing
 * settles, so it publishes the name here as it changes and the crumb follows
 * each keystroke.
 */
let title = "";
const listeners = new Set<() => void>();

/** The map's name, or an empty string before the page has named it. */
export function compileTitle(): string {
  return title;
}

export function setCompileTitle(next: string) {
  if (next === title) return;
  title = next;
  for (const l of listeners) l();
}

/** Call `onChange` whenever the name changes. Returns the unsubscribe. */
export function subscribeCompileTitle(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}
