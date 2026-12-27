/**
 * The `uikeys.txt` command language, as the engine executes it.
 *
 * Spring and Recoil do not parse this file into a table, they run it: each line
 * is a command (`bind`, `unbind`, `unbindall`, ...) applied in order to a
 * binding list. Reading a file therefore means running it, and this module is
 * that interpreter, kept pure so it can be tested without an engine.
 *
 * Semantics follow `rts/Game/UI/KeyBindings.cpp` and `KeySet.cpp` at RecoilEngine
 * tag 2026.07.04. The quirks are the engine's, not ours: `unbind` matches an
 * action's first word only, `unbindall` re-binds `enter chat` as a floor, and a
 * stateful command is forced to `Any+` because it needs both press and release.
 */

import { ENGINE_DEFAULT_BINDINGS } from "./engineKeybinds.generated";

/** A parsed keyset: modifiers plus one key. */
export interface KeySet {
  any: boolean;
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
  /** Engine key name, `0x`-prefixed keycode or `sc_`-prefixed scancode. */
  key: string;
}

/** Keysets pressed in sequence, written comma-separated in the file. */
export type KeyChain = KeySet[];

/** One binding: a canonical keychain, and the action line verbatim. */
export interface Binding {
  keys: string;
  action: string;
}

/** One line of a file: its text, the command it runs, and up to two arguments. */
export interface UikeysLine {
  raw: string;
  /** Lowercased first word, or "" for a blank or comment-only line. */
  command: string;
  /** The engine tokenises to at most three: two words then the rest verbatim. */
  args: string[];
  /** From the `//` on, or "". */
  note: string;
}

/** A line the player wrote, for the notes that belong to it. */
interface NotedLine {
  /** What it set, as in `places`, its text, or "" when it is not written again. */
  what: string;
  /** The notes on lines of their own above it, with the empty lines after them. */
  above: string[];
  /** The note at its end, or "". */
  end: string;
}

/** The state a file's commands build up. */
export interface UikeysState {
  bindings: Binding[];
  /** The key that stands in for meta. `null` after `fakemeta none`. */
  fakeMeta: string | null;
  keysyms: { name: string; code: string }[];
  /** Lines executed by nothing above, kept in order for round-tripping. */
  preserved: string[];
  /** Files pulled in with `keyload` or `keyreload`, which are not followed. */
  includes: string[];
  /**
   * The lines that bring in bindings coilbox does not see, in order, each with
   * the unbinds that follow it. The engine runs them where they stand, so what
   * a file does before and after each one has to stay on its side of it.
   */
  loads: { line: string; unbinds: string[] }[];
  /**
   * Which side: how many of `loads` had run each time a line set this, by
   * `bindPlace`, `keysymPlace` or `FAKEMETA`. One that is not here goes last.
   */
  places: Record<string, number[]>;
  /** Every line that ran, in order, for its notes. */
  lines: NotedLine[];
}

const FAKEMETA = "fakemeta";
const UNBINDALL = "unbindall";

export function bindPlace(b: Binding): string {
  return `bind ${b.keys} ${b.action}`;
}

function keysymPlace(k: { name: string; code: string }): string {
  return `keysym ${k.name} ${k.code}`;
}

/** First line of a file coilbox wrote. Mirrored in `keybinds.rs`. */
export const COILBOX_HEADER = "// Written by coilbox";

/** The other notes coilbox writes, which are not the player's to keep. */
const EDITING = "// Editing it by hand is fine, coilbox reads this file back.";
const NOT_UNDERSTOOD =
  "// Lines coilbox does not understand, kept as they were.";
/** The engine's own keysave writes this one too. */
const CLEAR = "// clear the defaults";
const OWN_NOTES = new Set([COILBOX_HEADER, EDITING, NOT_UNDERSTOOD, CLEAR]);

type ModFlag = "any" | "alt" | "ctrl" | "meta" | "shift";

/** Modifier flag, long form and abbreviation, in the engine's parse order. */
const MODIFIERS: [ModFlag, string, string][] = [
  ["any", "any+", "*+"],
  ["alt", "alt+", "a+"],
  ["ctrl", "ctrl+", "c+"],
  ["meta", "meta+", "m+"],
  ["shift", "shift+", "s+"],
];

/**
 * Commands that fire on release as well as press, so the engine forces `Any+`
 * onto them: a binding that fired on Ctrl+w press but not on plain w release
 * would leave the camera moving forever.
 */
const STATEFUL = new Set([
  "drawinmap",
  "moveforward",
  "moveback",
  "moveright",
  "moveleft",
  "moveup",
  "movedown",
  "moveslow",
  "movefast",
  "movetilt",
  "movereset",
  "moverotate",
]);

/**
 * Trim and lowercase the way the engine does, which knows only ASCII. The full
 * Unicode versions also change characters that came from a file that is not
 * UTF-8, and saving would then write other bytes than the player had.
 */
function trimAscii(s: string): string {
  return s.replace(/^[ \t]+|[ \t]+$/g, "");
}

function lowerAscii(s: string): string {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

export function parseKeySet(token: string): KeySet | null {
  let s = lowerAscii(trimAscii(token));
  const ks: KeySet = {
    any: false,
    alt: false,
    ctrl: false,
    meta: false,
    shift: false,
    key: "",
  };
  for (;;) {
    // The engine still parses Up+ and then ignores it, so we drop it too.
    if (s.startsWith("up+")) {
      s = s.slice(3);
      continue;
    }
    if (s.startsWith("u+")) {
      s = s.slice(2);
      continue;
    }
    const hit = MODIFIERS.find(
      ([, long, abbr]) => s.startsWith(long) || s.startsWith(abbr),
    );
    if (!hit) break;
    const [flag, long, abbr] = hit;
    ks[flag] = true;
    s = s.slice(s.startsWith(long) ? long.length : abbr.length);
  }
  if (!s) return null;
  ks.key = s;
  return ks;
}

export function formatKeySet(ks: KeySet): string {
  return (
    (ks.any ? "Any+" : "") +
    (ks.alt ? "Alt+" : "") +
    (ks.ctrl ? "Ctrl+" : "") +
    (ks.meta ? "Meta+" : "") +
    (ks.shift ? "Shift+" : "") +
    ks.key
  );
}

function parseParts(parts: string[]): KeyChain | null {
  const chain: KeyChain = [];
  for (const part of parts) {
    const ks = parseKeySet(part);
    if (!ks) return null;
    chain.push(ks);
  }
  return chain.length > 0 ? chain : null;
}

/**
 * Split a keychain where a comma is both the separator and a bindable key.
 *
 * A comma is the key when what stands to its left cannot be a keyset on its
 * own: nothing at all (`,` is prevmenu by default) or modifiers with no key yet
 * (`Shift+,`). The engine reaches the same answer by reparsing and swapping a
 * comma for its keycode, which is the same rule written backwards.
 */
function splitChain(raw: string): string[] {
  const parts: string[] = [];
  let cur = "";
  for (const ch of raw) {
    if (ch !== ",") {
      cur += ch;
      continue;
    }
    if (cur === "" || cur.endsWith("+")) {
      cur += ch;
      continue;
    }
    parts.push(cur);
    cur = "";
  }
  parts.push(cur);
  return parts;
}

export function parseKeyChain(raw: string): KeyChain | null {
  return parseParts(raw.split(",")) ?? parseParts(splitChain(raw));
}

/** A keychain in its canonical printed form, or `null` when it does not parse. */
export function normaliseKeys(raw: string): string | null {
  const chain = parseKeyChain(raw);
  return chain ? chain.map(formatKeySet).join(",") : null;
}

/** The word `unbind` and `unbindaction` match on: lowercased, arguments dropped. */
export function actionCommand(action: string): string {
  return action.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
}

export function emptyState(): UikeysState {
  return {
    bindings: [],
    fakeMeta: null,
    keysyms: [],
    preserved: [],
    includes: [],
    loads: [],
    places: {},
    lines: [],
  };
}

/** Note that a line for `what` ran after the loads so far. */
function markPlace(state: UikeysState, what: string, again: boolean): void {
  const before = again ? (state.places[what] ?? []) : [];
  const here = state.loads.length;
  state.places[what] = before.includes(here) ? before : [...before, here];
}

/** What `unbindall` and `keyreload` do to everything before them. */
function clearAll(state: UikeysState, bindings: Binding[]): void {
  state.bindings = bindings;
  state.keysyms = [];
  state.loads = [];
  state.includes = [];
  state.places = { [FAKEMETA]: [0] };
  for (const b of bindings) state.places[bindPlace(b)] = [0];
}

export function parseUikeys(text: string): UikeysLine[] {
  return text.split(/\r?\n/).map((raw) => {
    const slashes = raw.indexOf("//");
    const at = slashes < 0 ? raw.length : slashes;
    const clean = trimAscii(raw.slice(0, at));
    const note = trimAscii(raw.slice(at));
    if (!clean) return { raw, command: "", args: [], note };
    // The engine tokenises to at most three parts, the last being the remainder
    // of the line with its spacing, so `bind a say hello world` keeps its words.
    const m = /^([^ \t]+)(?:[ \t]+([^ \t]+)(?:[ \t]+(.*))?)?$/.exec(clean);
    if (!m) return { raw, command: "", args: [], note };
    const args = [m[2], m[3]].filter((a): a is string => a !== undefined);
    return { raw: clean, command: (m[1] ?? "").toLowerCase(), args, note };
  });
}

/**
 * Add a binding unless that exact keyset and action pair is already there.
 * Returns its `bindPlace`, or "" when the engine would not take it.
 */
function bindOne(state: UikeysState, keysRaw: string, action: string): string {
  if (!action.trim()) return "";
  const chain = parseKeyChain(keysRaw);
  if (!chain) return "";
  const last = chain[chain.length - 1];
  if (last && STATEFUL.has(actionCommand(action))) last.any = true;
  const keys = chain.map(formatKeySet).join(",");
  const dup = state.bindings.some(
    (b) => b.keys === keys && b.action === action,
  );
  if (!dup) state.bindings.push({ keys, action });
  // A binding made again after a load keeps its first place too: the loaded
  // file may have removed it, and may not have.
  const what = bindPlace({ keys, action });
  markPlace(state, what, dup);
  return what;
}

/** Bind what the engine binds before it reads a file, and at `keydefaults`. */
export function bindDefaults(state: UikeysState): void {
  state.fakeMeta = "space";
  markPlace(state, FAKEMETA, false);
  for (const b of ENGINE_DEFAULT_BINDINGS) bindOne(state, b.keys, b.action);
}

export function applyUikeys(
  state: UikeysState,
  lines: UikeysLine[],
): UikeysState {
  const next: UikeysState = {
    bindings: state.bindings.map((b) => ({ ...b })),
    fakeMeta: state.fakeMeta,
    keysyms: state.keysyms.map((k) => ({ ...k })),
    preserved: [...state.preserved],
    includes: [...state.includes],
    loads: state.loads.map((l) => ({ line: l.line, unbinds: [...l.unbinds] })),
    places: { ...state.places },
    lines: [...state.lines],
  };
  for (const what of [
    FAKEMETA,
    ...next.keysyms.map(keysymPlace),
    ...next.bindings.map(bindPlace),
  ])
    next.places[what] ??= [next.loads.length];

  let above: string[] = [];
  for (const line of lines) {
    const [a0, a1] = line.args;
    const note = OWN_NOTES.has(line.note) ? "" : line.note;
    if (line.command === "") {
      // An empty line is kept only below a note, where the player put it.
      if (note || (above.length > 0 && !line.note)) above.push(note);
      continue;
    }
    let what = "";
    if (["unbind", "unbindaction", "unbindkeyset"].includes(line.command)) {
      const load = next.loads.at(-1);
      load?.unbinds.push(line.raw);
      if (load) what = line.raw;
    }
    switch (line.command) {
      case "bind":
        if (a0 !== undefined && a1 !== undefined) what = bindOne(next, a0, a1);
        break;
      case "unbind": {
        if (a0 === undefined || a1 === undefined) break;
        const keys = normaliseKeys(a0);
        if (!keys) break;
        next.bindings = next.bindings.filter(
          (b) => !(b.keys === keys && actionCommand(b.action) === a1),
        );
        break;
      }
      case "unbindaction":
        if (a0 === undefined) break;
        next.bindings = next.bindings.filter(
          (b) => actionCommand(b.action) !== a0,
        );
        break;
      case "unbindkeyset": {
        if (a0 === undefined) break;
        const keys = normaliseKeys(a0);
        if (!keys) break;
        next.bindings = next.bindings.filter((b) => b.keys !== keys);
        break;
      }
      case "unbindall":
        // The engine clears both binding maps and the user key symbols, then
        // binds enter to chat so a player is never locked out of the console.
        clearAll(next, [{ keys: "enter", action: "chat" }]);
        what = UNBINDALL;
        break;
      case "fakemeta":
        if (a0 === undefined) break;
        next.fakeMeta = a0 === "none" ? null : a0;
        markPlace(next, FAKEMETA, false);
        what = FAKEMETA;
        break;
      case "keysym": {
        if (a0 === undefined || a1 === undefined) break;
        const dup = next.keysyms.some((k) => k.name === a0 && k.code === a1);
        if (!dup) next.keysyms.push({ name: a0, code: a1 });
        what = keysymPlace({ name: a0, code: a1 });
        markPlace(next, what, dup);
        break;
      }
      case "keyload":
      case "keyreload":
        if (line.command === "keyreload") clearAll(next, []);
        next.includes.push(a0 ?? "uikeys.txt");
        next.loads.push({ line: line.raw, unbinds: [] });
        what = line.raw;
        break;
      case "keydefaults":
        bindDefaults(next);
        break;
      default:
        next.preserved.push(line.raw);
        what = line.raw;
        break;
    }
    next.lines.push({ what, above, end: note });
    above = [];
  }
  if (above.length > 0) next.lines.push({ what: "", above, end: "" });

  return next;
}

/**
 * Sort the notes by the written line each belongs to, and `rest` for the end.
 *
 * A note on its own line goes to the next line that is still written when its
 * own is not, so that no edit loses one. The note at the end of a binding goes
 * with the binding, and that of any other line stays as a note of its own.
 */
function placeNotes(lines: NotedLine[], written: Set<string>) {
  const above = new Map<string, string[]>();
  const ends = new Map<string, string[]>();
  let rest: string[] = [];
  for (const line of lines) {
    rest.push(...line.above);
    if (written.has(line.what)) {
      above.set(line.what, [...(above.get(line.what) ?? []), ...rest]);
      rest = [];
      const end = ends.get(line.what) ?? [];
      if (line.end && !end.includes(line.end))
        ends.set(line.what, [...end, line.end]);
    } else if (line.end && !line.what.startsWith("bind ")) {
      rest.push(line.end);
    }
  }
  while (rest.at(-1) === "") rest.pop();
  return { above, ends, rest };
}

export function serialiseUikeys(state: UikeysState): string {
  const notes = placeNotes(
    state.lines,
    new Set([
      UNBINDALL,
      FAKEMETA,
      ...state.keysyms.map(keysymPlace),
      ...state.bindings.map(bindPlace),
      ...state.loads.flatMap((l) => [l.line, ...l.unbinds]),
      ...state.preserved,
    ]),
  );
  const out: string[] = [COILBOX_HEADER, EDITING, ""];
  /** Write the line for `what` with its notes, those above it only once. */
  const push = (what: string, line: string, end = "") => {
    out.push(...(notes.above.get(what) ?? []));
    notes.above.delete(what);
    const note = notes.ends.get(what)?.join(" ") ?? end;
    out.push(note ? `${line}  ${note}` : line);
  };
  // The same two lines the engine writes from its own keysave, and for the same
  // reason: without them the hardcoded defaults stay bound underneath.
  push(UNBINDALL, "unbindall        ", CLEAR);
  out.push(`unbind enter chat  ${CLEAR}`, "");
  const last = state.loads.length;
  for (let place = 0; place <= last; place++) {
    const here = (what: string) =>
      (state.places[what] ?? [last]).includes(place);
    const load = state.loads[place - 1];
    if (load) {
      out.push("");
      for (const line of [load.line, ...load.unbinds]) push(line, line);
    }
    const before = out.length;
    for (const k of state.keysyms)
      if (here(keysymPlace(k)))
        push(keysymPlace(k), `keysym  ${k.name}  ${k.code}`);
    // The engine's default is space, so none has to be said.
    if (here(FAKEMETA)) push(FAKEMETA, `fakemeta  ${state.fakeMeta ?? "none"}`);
    if (out.length > before) out.push("");
    for (const b of state.bindings)
      if (here(bindPlace(b)))
        push(bindPlace(b), `bind ${b.keys.padStart(18)}  ${b.action}`);
  }
  if (state.preserved.length > 0) {
    out.push("", NOT_UNDERSTOOD);
    for (const line of state.preserved) push(line, line);
  }
  if (notes.rest.length > 0) out.push("", ...notes.rest);
  return `${out.join("\n")}\n`;
}
