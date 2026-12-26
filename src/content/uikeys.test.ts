import { describe, expect, it } from "vitest";
import {
  actionCommand,
  applyUikeys,
  emptyState,
  formatKeySet,
  normaliseKeys,
  parseKeySet,
  parseUikeys,
  serialiseUikeys,
  type UikeysState,
} from "./uikeys";

/** Run a uikeys source against a fresh state. */
function run(text: string, from: UikeysState = emptyState()): UikeysState {
  return applyUikeys(from, parseUikeys(text));
}

describe("keysets", () => {
  it("expands the engine's modifier abbreviations", () => {
    expect(normaliseKeys("c+a")).toBe("Ctrl+a");
    expect(normaliseKeys("Ctrl+a")).toBe("Ctrl+a");
    expect(normaliseKeys("*+tab")).toBe("Any+tab");
  });

  it("orders modifiers the way the engine prints them", () => {
    expect(normaliseKeys("shift+ctrl+alt+any+x")).toBe("Any+Alt+Ctrl+Shift+x");
  });

  it("keeps plus signs that are the key rather than a separator", () => {
    expect(normaliseKeys("Alt++")).toBe("Alt++");
    expect(normaliseKeys("Alt+numpad+")).toBe("Alt+numpad+");
  });

  it("keeps keycode and scancode forms verbatim", () => {
    expect(normaliseKeys("0x1b")).toBe("0x1b");
    expect(normaliseKeys("Ctrl+sc_a")).toBe("Ctrl+sc_a");
  });

  it("drops the deprecated Up modifier the way the engine does", () => {
    expect(normaliseKeys("Up+a")).toBe("a");
  });

  it("round trips a keychain", () => {
    expect(normaliseKeys("Alt+ctrl+a,Alt+ctrl+a")).toBe(
      "Alt+Ctrl+a,Alt+Ctrl+a",
    );
  });

  it("reads a comma as the key when it cannot be a separator", () => {
    expect(normaliseKeys(",")).toBe(",");
    expect(normaliseKeys("Shift+,")).toBe("Shift+,");
    expect(normaliseKeys("Any+`,Any+`")).toBe("Any+`,Any+`");
  });

  it("rejects a token with no key", () => {
    expect(parseKeySet("Ctrl+")).toBeNull();
    expect(normaliseKeys("")).toBeNull();
  });

  it("leaves characters outside ASCII as the file has them", () => {
    expect(normaliseKeys("SHIFT+\u00c3\u00b6")).toBe("Shift+\u00c3\u00b6");
  });

  it("formats what it parsed", () => {
    const ks = parseKeySet("s+f5");
    expect(ks).not.toBeNull();
    expect(formatKeySet(ks as NonNullable<typeof ks>)).toBe("Shift+f5");
  });
});

describe("bind", () => {
  it("appends bindings in file order", () => {
    const s = run("bind a firstaction\nbind b secondaction\n");
    expect(s.bindings).toEqual([
      { keys: "a", action: "firstaction" },
      { keys: "b", action: "secondaction" },
    ]);
  });

  it("keeps several actions on one keyset, as the engine does", () => {
    const s = run("bind Any+tab toggleoverview\nbind Any+tab edit_complete\n");
    expect(s.bindings.map((b) => b.action)).toEqual([
      "toggleoverview",
      "edit_complete",
    ]);
  });

  it("ignores an identical re-bind", () => {
    const s = run("bind a chat\nbind a chat\n");
    expect(s.bindings).toHaveLength(1);
  });

  it("forces Any onto a stateful command", () => {
    const s = run("bind w moveforward\n");
    expect(s.bindings[0]?.keys).toBe("Any+w");
  });

  it("keeps an action's arguments verbatim", () => {
    const s = run(
      "bind Ctrl+b select AllMap+_Builder_Idle+_ClearSelection_SelectOne+\n",
    );
    expect(s.bindings[0]?.action).toBe(
      "select AllMap+_Builder_Idle+_ClearSelection_SelectOne+",
    );
  });

  it("keeps a no-break space, which the engine does not count as space", () => {
    const s = run("bind a say voil\u00c3\u00a0\t\n");
    expect(s.bindings[0]?.action).toBe("say voil\u00c3\u00a0");
  });

  it("skips a bind whose key does not parse", () => {
    const s = run("bind Ctrl+ chat\n");
    expect(s.bindings).toHaveLength(0);
  });
});

describe("unbind", () => {
  it("matches on the action's first word only", () => {
    const before = run("bind [ buildfacing inc\n");
    expect(run("unbind [ buildfacing inc\n", before).bindings).toHaveLength(1);
    expect(run("unbind [ buildfacing\n", before).bindings).toHaveLength(0);
  });

  it("is a no-op for a binding that is not there", () => {
    const before = run("bind a chat\n");
    expect(run("unbind b chat\n", before).bindings).toHaveLength(1);
  });

  it("unbindaction removes the action from every keyset", () => {
    const before = run("bind a chat\nbind Shift+b chat\nbind c gameinfo\n");
    const after = run("unbindaction chat\n", before);
    expect(after.bindings).toEqual([{ keys: "c", action: "gameinfo" }]);
  });

  it("unbindkeyset removes every action on that keyset", () => {
    const before = run(
      "bind Any+tab toggleoverview\nbind Any+tab edit_complete\nbind c gameinfo\n",
    );
    const after = run("unbindkeyset Any+tab\n", before);
    expect(after.bindings).toEqual([{ keys: "c", action: "gameinfo" }]);
  });

  it("unbindall clears everything and leaves enter chat behind", () => {
    const before = run("bind a chat\nkeysym mykey 0x41\n");
    const after = run("unbindall\n", before);
    expect(after.bindings).toEqual([{ keys: "enter", action: "chat" }]);
    expect(after.keysyms).toEqual([]);
  });
});

describe("other commands", () => {
  it("records fakemeta and none", () => {
    expect(run("fakemeta space\n").fakeMeta).toBe("space");
    expect(run("fakemeta none\n").fakeMeta).toBeNull();
  });

  it("records keysyms", () => {
    expect(run("keysym mykey 0x41\n").keysyms).toEqual([
      { name: "mykey", code: "0x41" },
    ]);
  });

  it("records an include without following it", () => {
    const s = run("keyload other.txt\nbind a chat\n");
    expect(s.includes).toEqual(["other.txt"]);
    expect(s.bindings).toHaveLength(1);
  });

  it("preserves a line it does not execute", () => {
    expect(run("keydebug 1\n").preserved).toEqual(["keydebug 1"]);
  });

  it("ignores comments and blank lines", () => {
    const s = run("// a comment\n\nbind a chat // trailing\n");
    expect(s.bindings).toEqual([{ keys: "a", action: "chat" }]);
    expect(s.preserved).toEqual([]);
  });
});

describe("actionCommand", () => {
  it("takes the lowercased first word", () => {
    expect(actionCommand("BuildFacing inc")).toBe("buildfacing");
    expect(actionCommand("  chat  ")).toBe("chat");
  });
});

/** The commands of a file in order, without comments and padding. */
function order(text: string): string[] {
  return parseUikeys(text)
    .filter((l) => l.command)
    .map((l) => [l.command, ...l.args].join(" "));
}

describe("serialise", () => {
  it("writes a file that reads back to the same state", () => {
    const before = run(
      "fakemeta space\nkeysym mykey 0x41\nbind Any+tab toggleoverview\nbind Ctrl+b select AllMap+_Builder_Idle+_ClearSelection_SelectOne+\nkeydebug 1\n",
    );
    const after = run(serialiseUikeys(before));
    expect(after.bindings).toEqual(before.bindings);
    expect(after.fakeMeta).toBe(before.fakeMeta);
    expect(after.keysyms).toEqual(before.keysyms);
    expect(after.preserved).toEqual(before.preserved);
  });

  it("clears the engine defaults before its own bindings", () => {
    const text = serialiseUikeys(run("bind a chat\n"));
    const lines = text.split("\n").map((l) => l.trim());
    expect(lines).toContain("unbindall          // clear the defaults");
    expect(lines).toContain("unbind enter chat  // clear the defaults");
  });

  it("keeps the unbinds that follow a loaded file, and the bindings on their side of it", () => {
    const text = serialiseUikeys(
      run("bind e early\nkeyload x.txt\nunbind q foo\nbind w bar\n"),
    );
    expect(order(text)).toEqual([
      "unbindall",
      "unbind enter chat",
      "fakemeta none",
      "bind e early",
      "keyload x.txt",
      "unbind q foo",
      "bind w bar",
    ]);
  });

  it("drops what a keyreload cleared", () => {
    const s = run("bind a one\nkeysym k 0x1\nkeyreload x.txt\nbind b two\n");
    expect(s.bindings).toEqual([{ keys: "b", action: "two" }]);
    expect(s.keysyms).toEqual([]);
    expect(order(serialiseUikeys(s)).slice(-2)).toEqual([
      "keyreload x.txt",
      "bind b two",
    ]);
  });

  // The loaded file may have removed it, or may not have. Only both lines give
  // the same keys, in the same order, either way.
  it("writes a binding on both sides of a loaded file when the file has it twice", () => {
    const text = serialiseUikeys(
      run("bind a one\nbind a two\nkeyload x.txt\nbind a one\n"),
    );
    expect(order(text).slice(-4)).toEqual([
      "bind a one",
      "bind a two",
      "keyload x.txt",
      "bind a one",
    ]);
    expect(serialiseUikeys(run(text))).toBe(text);
  });

  it("writes a binding only after the load when it was unbound in between", () => {
    const text = serialiseUikeys(
      run("bind a one\nkeyload x.txt\nunbind a one\nbind a one\n"),
    );
    expect(order(text).slice(-3)).toEqual([
      "keyload x.txt",
      "unbind a one",
      "bind a one",
    ]);
  });

  it("forgets a loaded file that an unbindall cleared", () => {
    const s = run("keyload x.txt\nunbindall\nbind a one\n");
    expect(s.includes).toEqual([]);
    expect(serialiseUikeys(s)).not.toContain("keyload");
  });

  it("keeps keydefaults before the bindings that followed it", () => {
    const s = run("fakemeta none\nkeydefaults\nbind a one\n");
    expect(s.includes).toEqual([]);
    expect(s.fakeMeta).toBe("space");
    expect(order(serialiseUikeys(s)).slice(-3)).toEqual([
      "keydefaults",
      "fakemeta space",
      "bind a one",
    ]);
  });

  it("keeps a fakemeta that was turned off", () => {
    expect(serialiseUikeys(run("fakemeta none\n"))).toMatch(
      /^fakemeta {2}none$/m,
    );
  });

  it("marks the file as coilbox's", () => {
    expect(
      serialiseUikeys(emptyState()).startsWith("// Written by coilbox"),
    ).toBe(true);
  });
});
