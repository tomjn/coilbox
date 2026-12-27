import { describe, expect, it } from "vitest";
import {
  addBinding,
  conflictKeys,
  fromSaved,
  type Keymap,
  keymapText,
  putBack,
  rebindKeys,
  removeBinding,
  resetKeys,
  resolveKeymap,
  toSaved,
} from "./keymap";

/** A binding's source, or undefined when it is not in the keymap at all. */
function sourceOf(keys: string, action: string, km: Keymap) {
  return km.bindings.find((b) => b.keys === keys && b.action === action)
    ?.source;
}

describe("resolveKeymap", () => {
  it("starts from the engine's own defaults", () => {
    const km = resolveKeymap({});
    expect(km.bindings.length).toBeGreaterThan(100);
    expect(sourceOf("Any+tab", "toggleoverview", km)).toBe("engine");
  });

  it("lets a game replace the lot", () => {
    const km = resolveKeymap({ gameText: "unbindall\nbind q areaattack\n" });
    expect(km.bindings).toEqual([
      { keys: "enter", action: "chat", source: "game" },
      { keys: "q", action: "areaattack", source: "game" },
    ]);
  });

  it("credits the game, not the player, for what the player's file repeats", () => {
    const km = resolveKeymap({
      gameText: "unbindall\nbind q areaattack\n",
      userText: "unbindall\nbind q areaattack\nbind w mysetting\n",
    });
    expect(sourceOf("q", "areaattack", km)).toBe("game");
    expect(sourceOf("w", "mysetting", km)).toBe("user");
  });

  it("keeps the baseline so a key can be put back", () => {
    const km = resolveKeymap({
      gameText: "unbindall\nbind q areaattack\n",
      userText: "unbindall\nbind q somethingelse\n",
    });
    expect(km.baseline.map((b) => b.action)).toContain("areaattack");
    expect(km.bindings.map((b) => b.action)).not.toContain("areaattack");
  });

  // The engine binds its defaults and then reads one uikeys.txt, the player's
  // when there is one, so a game's file has no part in these.
  it("runs the player's file on the engine's defaults, not on the game's keys", () => {
    const gameText = "unbindall\nbind g gameonly\n";
    const km = resolveKeymap({ gameText, userText: "bind a mine\n" });
    expect(sourceOf("a", "mine", km)).toBe("user");
    expect(sourceOf("Any+tab", "toggleoverview", km)).toBe("engine");
    expect(sourceOf("g", "gameonly", km)).toBeUndefined();
    expect(keymapText(km)).toContain("toggleoverview");
    // Reset still offers what the game has.
    expect(km.baseline.map((b) => b.action)).toContain("gameonly");
  });

  it("shows the engine's defaults that keydefaults adds again", () => {
    const km = resolveKeymap({ userText: "unbindall\nkeydefaults\n" });
    expect(sourceOf("Any+tab", "toggleoverview", km)).toBe("engine");
    expect(km.state.fakeMeta).toBe("space");
    expect(keymapText(km)).not.toContain("keydefaults");
  });

  it("takes off a default that keydefaults added", () => {
    const text = "unbindall\nkeydefaults\nunbind Any+tab toggleoverview\n";
    const byHand = resolveKeymap({ userText: text });
    expect(sourceOf("Any+tab", "toggleoverview", byHand)).toBeUndefined();
    const onPage = removeBinding(
      resolveKeymap({ userText: "unbindall\nkeydefaults\n" }),
      "Any+tab",
      "toggleoverview",
    );
    const again = resolveKeymap({ userText: keymapText(onPage) });
    expect(sourceOf("Any+tab", "toggleoverview", again)).toBeUndefined();
  });

  it("counts an empty file as the player's", () => {
    const gameText = "unbindall\nbind g gameonly\n";
    const km = resolveKeymap({ gameText, userText: "" });
    expect(km.bindings).toEqual(resolveKeymap({}).bindings);
    expect(sourceOf("g", "gameonly", resolveKeymap({ gameText }))).toBe("game");
  });

  it("reports a file that includes another it cannot follow", () => {
    const km = resolveKeymap({ userText: "keyload extra.txt\n" });
    expect(km.includes).toEqual(["extra.txt"]);
  });
});

describe("conflictKeys", () => {
  it("names a keyset carrying more than one action", () => {
    const km = resolveKeymap({
      gameText: "unbindall\nbind q areaattack\nbind q attack\nbind w move\n",
    });
    expect(conflictKeys(km.bindings)).toEqual(["q"]);
  });
});

describe("edits", () => {
  const base = resolveKeymap({ gameText: "unbindall\nbind q areaattack\n" });

  it("adds a binding as the player's", () => {
    const km = addBinding(base, "Ctrl+q", "areaattack");
    expect(sourceOf("Ctrl+q", "areaattack", km)).toBe("user");
  });

  it("normalises the keys it is given", () => {
    const km = addBinding(base, "c+q", "areaattack");
    expect(km.bindings.some((b) => b.keys === "Ctrl+q")).toBe(true);
  });

  it("removes a binding", () => {
    const km = removeBinding(base, "q", "areaattack");
    expect(km.bindings.some((b) => b.keys === "q")).toBe(false);
  });

  it("puts a key back to what the game said", () => {
    const edited = removeBinding(
      addBinding(base, "q", "attack"),
      "q",
      "areaattack",
    );
    expect(
      edited.bindings.some((b) => b.keys === "q" && b.action === "attack"),
    ).toBe(true);
    const reset = resetKeys(edited, "q");
    expect(reset.bindings.filter((b) => b.keys === "q")).toEqual([
      { keys: "q", action: "areaattack", source: "game" },
    ]);
  });

  it("writes a file that reads back to the same bindings", () => {
    const edited = addBinding(base, "Ctrl+q", "areaattack");
    const reread = resolveKeymap({
      gameText: "unbindall\nbind q areaattack\n",
      userText: keymapText(edited),
    });
    expect(reread.bindings.map((b) => `${b.keys} ${b.action}`)).toEqual(
      edited.bindings.map((b) => `${b.keys} ${b.action}`),
    );
  });
});

describe("saving", () => {
  it("round trips through a saved keymap", () => {
    const base = resolveKeymap({ gameText: "unbindall\nbind q areaattack\n" });
    const edited = addBinding(base, "Ctrl+q", "attack");
    const saved = toSaved(edited, "Test Game");
    expect(saved.gameName).toBe("Test Game");
    const restored = fromSaved(saved, base);
    expect(restored.bindings.map((b) => `${b.keys} ${b.action}`)).toEqual(
      edited.bindings.map((b) => `${b.keys} ${b.action}`),
    );
  });
});

describe("a file that loads another", () => {
  const lines = (km: Keymap) =>
    keymapText(km)
      .split("\n")
      .map((l) => l.trim().replace(/ {2,}/g, " "));
  const count = (all: string[], line: string) =>
    all.filter((l) => l === line).length;

  it("keeps the engine's defaults before the load", () => {
    const all = lines(resolveKeymap({ userText: "keyload mine.txt\n" }));
    const load = all.indexOf("keyload mine.txt");
    expect(load).toBeGreaterThan(-1);
    expect(all.findLastIndex((l) => l.startsWith("bind "))).toBeLessThan(load);
  });

  it("does not add the game's own lines again on every save", () => {
    const gameText = "keydebug 0\nkeyload extra.txt\nbind q areaattack\n";
    let km = resolveKeymap({ gameText });
    for (let i = 0; i < 3; i++)
      km = resolveKeymap({ gameText, userText: keymapText(km) });
    expect(count(lines(km), "keydebug 0")).toBe(1);
    expect(count(lines(km), "keyload extra.txt")).toBe(1);
  });

  it("writes a binding added on the page after the load", () => {
    const km = addBinding(
      resolveKeymap({ userText: "keyload mine.txt\n" }),
      "q",
      "mine",
    );
    const all = lines(km);
    expect(all.indexOf("bind q mine")).toBeGreaterThan(
      all.indexOf("keyload mine.txt"),
    );
  });

  it("writes a default that was taken off and added again after the load", () => {
    const from = (userText: string) => {
      const km = resolveKeymap({ userText });
      return lines(
        addBinding(
          removeBinding(km, "Any+tab", "toggleoverview"),
          "Any+tab",
          "toggleoverview",
        ),
      );
    };
    for (const text of [
      "keyload mine.txt\n",
      // Taken off by the file rather than on the page.
      "unbind Any+tab toggleoverview\nkeyload mine.txt\n",
    ]) {
      const all = from(text);
      expect(all.indexOf("bind Any+tab toggleoverview")).toBeGreaterThan(
        all.indexOf("keyload mine.txt"),
      );
    }
  });

  it("writes an applied preset after the load", () => {
    const base = resolveKeymap({ userText: "bind q one\nkeyload mine.txt\n" });
    const all = lines(fromSaved(toSaved(base), base));
    expect(all.indexOf("bind q one")).toBeGreaterThan(
      all.indexOf("keyload mine.txt"),
    );
  });
});

describe("the notes in a player's file", () => {
  const userText = [
    "unbindall",
    "// camera",
    "bind a attack // for the left hand",
    "//bind b stop",
    "bind c move",
    "",
  ].join("\n");
  const km = resolveKeymap({ userText });
  /** The written lines from the first of the player's on, without padding. */
  const tail = (k: Keymap) => {
    const all = keymapText(k)
      .trim()
      .split("\n")
      .map((l) => l.replace(/ {2,}/g, " "));
    return all.slice(all.indexOf("bind enter chat") + 1);
  };

  it("moves both notes with a binding that gets another key", () => {
    expect(tail(rebindKeys(km, "a", "q"))).toEqual([
      "//bind b stop",
      "bind c move",
      "// camera",
      "bind q attack // for the left hand",
    ]);
  });

  it("drops only the note on the line of a binding that is removed", () => {
    const removed = removeBinding(km, "a", "attack");
    expect(tail(removed)).toEqual([
      "// camera",
      "//bind b stop",
      "bind c move",
    ]);
    // Adding it again brings its notes back.
    expect(tail(addBinding(removed, "a", "attack"))).toEqual([
      "//bind b stop",
      "bind c move",
      "// camera",
      "bind a attack // for the left hand",
    ]);
  });

  it("keeps a note whose line and every line after it are gone", () => {
    const none = removeBinding(removeBinding(km, "a", "attack"), "c", "move");
    expect(tail(none)).toEqual(["", "// camera", "//bind b stop"]);
  });

  it("keeps them when the game's keys are put back or a preset is applied", () => {
    const gameText = "// the game's\nunbindall\nbind c move // theirs\n";
    const game = resolveKeymap({ gameText });
    const wanted = ["// camera", "//bind b stop", "bind c move"];
    expect(tail(putBack(km, game))).toEqual(wanted);
    expect(tail(fromSaved(toSaved(game), km))).toEqual(wanted);
  });

  it("does not take over the notes of the game's file", () => {
    const gameText = "// the game's\nbind c move // theirs\n";
    expect(keymapText(resolveKeymap({ gameText }))).not.toMatch(
      /the game's|theirs/,
    );
  });
});
