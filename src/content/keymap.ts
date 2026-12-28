/**
 * The three layers of a keymap, resolved into one list with provenance.
 *
 * The engine binds its hardcoded defaults, then runs the first `uikeys.txt` it
 * finds. That is the player's file when there is one, and the game's archive
 * copy otherwise, never both, because the VFS reads raw before archives. So the
 * first file coilbox writes has to carry the game's bindings as well as the
 * player's, and this module is where the two are told apart.
 *
 * Provenance is a comparison, not an order. A user file almost always starts
 * with `unbindall`, so crediting whichever layer ran the `bind` would mark the
 * whole keymap as the player's work.
 */
import {
  applyUikeys,
  type Binding,
  bindDefaults,
  bindPlace,
  emptyState,
  normaliseKeys,
  parseUikeys,
  serialiseUikeys,
  type UikeysState,
} from "./uikeys";

export type BindingSource = "engine" | "game" | "user";

export interface ResolvedBinding extends Binding {
  source: BindingSource;
}

export interface Keymap {
  /** The effective bindings, in the order the engine holds them. */
  bindings: ResolvedBinding[];
  /** Engine plus game, for resetting a key and for working out provenance. */
  baseline: ResolvedBinding[];
  /** Everything else the file carries: fakemeta, keysyms, preserved lines. */
  state: UikeysState;
  /** Files the user's file pulled in, which are not followed. */
  includes: string[];
}

function key(b: Binding): string {
  return `${b.keys} ${b.action}`;
}

/** Engine defaults as the engine applies them, `fakemeta space` included. */
function engineState(): UikeysState {
  const state = emptyState();
  bindDefaults(state);
  return state;
}

/**
 * Whose binding it is. An engine default the game takes off is not in the
 * baseline, and a player whose file does not clear the defaults still has it.
 */
function sourceIn(baseline: ResolvedBinding[]): (b: Binding) => BindingSource {
  const known = new Map(
    engineState().bindings.map((b) => [key(b), "engine" as BindingSource]),
  );
  for (const b of baseline) known.set(key(b), b.source);
  return (b) => known.get(key(b)) ?? "user";
}

/** `userText` is absent when the player has no file. An empty file is one. */
export function resolveKeymap(input: {
  gameText?: string;
  userText?: string;
}): Keymap {
  const engine = engineState();
  const engineKeys = new Set(engine.bindings.map(key));

  // The notes in the game's file are not the player's, so they stay there.
  const base = input.gameText
    ? { ...applyUikeys(engine, parseUikeys(input.gameText)), lines: [] }
    : engine;
  const baseline: ResolvedBinding[] = base.bindings.map((b) => ({
    ...b,
    source: engineKeys.has(key(b)) ? "engine" : "game",
  }));

  // The engine does not read the game's file when the player has one, so the
  // player's runs on the defaults alone.
  const state =
    input.userText === undefined
      ? base
      : applyUikeys(engine, parseUikeys(input.userText));
  const source = sourceIn(baseline);
  const bindings: ResolvedBinding[] = state.bindings.map((b) => ({
    ...b,
    source: source(b),
  }));

  return { bindings, baseline, state, includes: state.includes };
}

/** Keysets carrying more than one action, in the order they first appear. */
export function conflictKeys(bindings: ResolvedBinding[]): string[] {
  const counts = new Map<string, number>();
  for (const b of bindings) counts.set(b.keys, (counts.get(b.keys) ?? 0) + 1);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of bindings) {
    if ((counts.get(b.keys) ?? 0) > 1 && !seen.has(b.keys)) {
      seen.add(b.keys);
      out.push(b.keys);
    }
  }
  return out;
}

/** Every action on one keyset, in the order the engine tries them. */
export function bindingsFor(keymap: Keymap, keys: string): ResolvedBinding[] {
  return keymap.bindings.filter((b) => b.keys === keys);
}

/**
 * Rebuild a keymap around a new effective binding list.
 *
 * A binding that was not there before has no place in the file, so it is
 * written last, where no loaded file can undo it.
 */
function withBindings(keymap: Keymap, bindings: ResolvedBinding[]): Keymap {
  const places = { ...keymap.state.places };
  const had = new Set(keymap.state.bindings.map(bindPlace));
  const has = new Set(bindings.map(bindPlace));
  for (const what of Object.keys(places))
    if (what.startsWith("bind ") && !(had.has(what) && has.has(what)))
      delete places[what];
  return {
    ...keymap,
    bindings,
    state: {
      ...keymap.state,
      bindings: bindings.map(({ keys, action }) => ({ keys, action })),
      places,
    },
  };
}

export function addBinding(
  keymap: Keymap,
  keys: string,
  action: string,
): Keymap {
  const norm = normaliseKeys(keys);
  if (!norm || !action.trim()) return keymap;
  if (keymap.bindings.some((b) => b.keys === norm && b.action === action)) {
    return keymap;
  }
  const source = sourceIn(keymap.baseline)({ keys: norm, action });
  return withBindings(keymap, [
    ...keymap.bindings,
    { keys: norm, action, source },
  ]);
}

export function removeBinding(
  keymap: Keymap,
  keys: string,
  action: string,
): Keymap {
  const norm = normaliseKeys(keys) ?? keys;
  return withBindings(
    keymap,
    keymap.bindings.filter((b) => !(b.keys === norm && b.action === action)),
  );
}

/** Put one keyset back to what the engine and game said, dropping the edits. */
export function resetKeys(keymap: Keymap, keys: string): Keymap {
  const norm = normaliseKeys(keys) ?? keys;
  const kept = keymap.bindings.filter((b) => b.keys !== norm);
  const restored = keymap.baseline.filter((b) => b.keys === norm);
  return withBindings(keymap, [...kept, ...restored]);
}

/** Move every action on one keyset to another, with the player's notes on it. */
export function rebindKeys(keymap: Keymap, from: string, to: string): Keymap {
  const keys = normaliseKeys(to);
  if (!keys) return keymap;
  let next = keymap;
  const moved = new Map<string, string>();
  for (const { action } of bindingsFor(keymap, from)) {
    next = addBinding(removeBinding(next, from, action), keys, action);
    moved.set(bindPlace({ keys: from, action }), bindPlace({ keys, action }));
  }
  const lines = next.state.lines.map((l) => ({
    ...l,
    what: moved.get(l.what) ?? l.what,
  }));
  return { ...next, state: { ...next.state, lines } };
}

/** `original` in place of every binding, with the player's notes kept. */
export function putBack(keymap: Keymap, original: Keymap): Keymap {
  return {
    ...original,
    state: { ...original.state, lines: keymap.state.lines },
  };
}

/** The file text this keymap would be written as. */
export function keymapText(keymap: Keymap): string {
  return serialiseUikeys(keymap.state);
}

/** A keymap as it is stored and shared: no provenance, since that is derived. */
export interface SavedKeymap {
  bindings: Binding[];
  fakeMeta: string | null;
  keysyms: { name: string; code: string }[];
  /** The game it was built against, for a warning when it is applied elsewhere. */
  gameName?: string;
}

export function toSaved(keymap: Keymap, gameName?: string): SavedKeymap {
  return {
    bindings: keymap.bindings.map(({ keys, action }) => ({ keys, action })),
    fakeMeta: keymap.state.fakeMeta,
    keysyms: keymap.state.keysyms,
    ...(gameName ? { gameName } : {}),
  };
}

/** Apply a saved keymap over the current target's baseline. */
export function fromSaved(saved: SavedKeymap, keymap: Keymap): Keymap {
  const source = sourceIn(keymap.baseline);
  const bindings: ResolvedBinding[] = saved.bindings.map((b) => ({
    ...b,
    source: source(b),
  }));
  return {
    ...keymap,
    bindings,
    state: {
      ...keymap.state,
      bindings: saved.bindings.map(({ keys, action }) => ({ keys, action })),
      fakeMeta: saved.fakeMeta,
      keysyms: saved.keysyms,
      // All of it goes after any loaded file, so that it takes effect.
      places: {},
    },
  };
}
