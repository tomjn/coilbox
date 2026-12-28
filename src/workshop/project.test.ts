// @vitest-environment happy-dom
/**
 * What a project has to survive: being closed (issue #1282).
 *
 * The round trip below is the whole issue in one test. It builds a project
 * holding one of each of the five things a project can hold, saves it, reads it
 * back, and checks that what comes out is what went in, sparse set and all. Two
 * routes are checked because there are two: the settings store the app saves to,
 * and the container a `.json` export travels in.
 *
 * Everything is built through the stores' own functions rather than written out
 * by hand, so a project that could not be produced by using the page cannot be
 * what the round trip proves.
 */
import { PersistentStoreProvider } from "@picoframe/frame";
import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { identify } from "../container/container";
import { MAX_CODE_LENGTH, MAX_LINK_CODE_LENGTH } from "../deeplink/parse";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "../lib/storedSetting";
import { addToBuildMenu, moveBeforeInBuildMenu } from "./buildMenus";
import { addClone, deriveClone } from "./clones";
import { createCollection, EMPTY_COLLECTIONS } from "./collections";
import { planProjectFromDecoded } from "./decodeTweakSet";
import { setUnitDisabled } from "./disabled";
import { setOverride } from "./overrides";
import {
  collectionsFromOtherProjects,
  defaultProjectName,
  EMPTY_EDITS,
  editCounts,
  editSlot,
  type GameEdits,
  gameGroupKey,
  isEmptyEdits,
  MOD_PROJECT_KIND_VERSION,
  type ModProject,
  modProjectCode,
  modProjectJson,
  parseGameEdits,
  parseModProjectJson,
  useModProjects,
} from "./project";
import { setUnitText } from "./unitText";
import {
  addLibraryWeapon,
  copyGameWeapon,
  equipWeapon,
  setLibraryField,
} from "./weaponLibrary";

let storage = memorySettingsStorage();

beforeEach(() => {
  storage = memorySettingsStorage();
  installSettingsStorage(storage);
});

const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(PersistentStoreProvider, { storage, children });

/** Balanced Annihilation's commander, cut down to the keys used here. */
const ARMCOM: Record<string, unknown> = {
  name: "armcom",
  humanName: "Commander",
  health: 3000,
};

/** What a factory in this game builds, which the menu operations replay over. */
const ARMLAB_MENU = ["armpw", "armrock", "armham"];

/** One of each of the five things a project can hold, built the way the page
 * builds them. */
function fullEdits(): GameEdits {
  let edits = EMPTY_EDITS;
  // A field the user changed, against the value the game gives.
  edits = editSlot(edits, "overrides", (o) =>
    setOverride(o, "armcom", "health", 5000, 3000),
  );
  // A unit of their own, taken of the commander as the project has it.
  edits = editSlot(edits, "clones", (c) =>
    addClone(
      c,
      deriveClone({
        key: "armcom2",
        source: "armcom",
        sourceDef: ARMCOM,
        patch: edits.overrides.armcom,
        displayName: "Super Commander",
        replacesGameUnit: false,
        home: "def",
        // What the game's post files changed, so the copy is post-processed
        // once (issue #3054).
        sourceBeforePost: {
          values: { "weapons.0.def": "ARMCOMLASER" },
          added: ["weapons.0.name"],
        },
      }).clone,
    ),
  );
  // A build menu with the new unit on it and one entry moved.
  edits = editSlot(edits, "menus", (m) =>
    addToBuildMenu(m, "armlab", "armcom2", ARMLAB_MENU),
  );
  edits = editSlot(edits, "menus", (m) =>
    moveBeforeInBuildMenu(m, "armlab", "armham", "armrock", ARMLAB_MENU),
  );
  // A unit switched off across the game.
  edits = editSlot(edits, "disabled", (d) => setUnitDisabled(d, "armpw", true));
  // A rename that lands in the language file rather than in the def.
  edits = editSlot(edits, "text", (t) =>
    setUnitText(t, "armrock", "en", "name", "Pebble", "Rocko"),
  );
  // A weapon copied into the library, changed, and equipped (issue #2640).
  edits = editSlot(edits, "weapons", (w) =>
    addLibraryWeapon(
      w,
      copyGameWeapon(
        "heavylaser",
        "armcom_armcomlaser",
        { range: 300, cratermult: 0.09 },
        "abc123",
        { values: { cratermult: 1 } },
      ),
    ),
  );
  edits = editSlot(edits, "weapons", (w) =>
    setLibraryField(w, "heavylaser", "range", 450, 300),
  );
  edits = editSlot(edits, "equipped", (e) =>
    equipWeapon(e, "armcom", "0", "heavylaser"),
  );
  return edits;
}

describe("a project survives being closed", () => {
  it("saves, reloads and comes back identical", () => {
    const edits = fullEdits();

    const first = renderHook(() => useModProjects(), { wrapper });
    let id = "";
    act(() => {
      const project = first.result.current.createProject({
        name: "Big guns",
        gameName: "Balanced Annihilation V15.9.8",
        authoredChecksum: "abc123",
      });
      id = project.id;
      first.result.current.setEdits(project.id, edits);
    });
    first.unmount();

    // A second mount over the same storage is what reopening the app does.
    const second = renderHook(() => useModProjects(), { wrapper });
    const reloaded = second.result.current.projects.find((p) => p.id === id);

    expect(reloaded).toBeDefined();
    expect(reloaded?.name).toBe("Big guns");
    expect(reloaded?.gameName).toBe("Balanced Annihilation V15.9.8");
    expect(reloaded?.authoredChecksum).toBe("abc123");
    expect(reloaded?.edits).toEqual(edits);

    // The whole point of the override set, checked on the way back out: one
    // unit, one field, and nothing the user only looked at.
    expect(Object.keys(reloaded?.edits.overrides ?? {})).toEqual(["armcom"]);
    expect(Object.keys(reloaded?.edits.overrides.armcom ?? {})).toEqual([
      "health",
    ]);
    expect(editCounts(reloaded?.edits ?? EMPTY_EDITS)).toEqual({
      fields: 2,
      added: 1,
      menuOps: 2,
      off: 1,
      weapons: 1,
      equipped: 1,
      deaths: 0,
      armorMoves: 0,
      effects: 0,
      collections: 0,
    });
  });

  it("round trips through an exported file", () => {
    const edits = fullEdits();
    const project = {
      id: "whatever",
      name: "Big guns",
      gameName: "Balanced Annihilation V15.9.8",
      authoredChecksum: "abc123",
      edits,
      createdAt: "2026-09-08T00:00:00.000Z",
      updatedAt: "2026-09-08T00:00:00.000Z",
    };

    const imported = parseModProjectJson(modProjectJson(project));

    expect(imported).toBeDefined();
    expect(imported?.name).toBe("Big guns");
    expect(imported?.gameName).toBe("Balanced Annihilation V15.9.8");
    expect(imported?.authoredChecksum).toBe("abc123");
    expect(imported?.edits).toEqual(edits);
    expect(Object.keys(imported?.edits.overrides ?? {})).toEqual(["armcom"]);
    // No read-only Lua was carried, so the field is left off rather than
    // written empty (issue #1280).
    expect(imported?.readOnlyLua).toBeUndefined();
  });

  /**
   * Issue #1280. A project carrying Lua recovered from a decoded import that
   * turned out to be a program keeps that Lua across a share, but it is not
   * one of the five stores: it survives the round trip on its own field.
   */
  it("carries read-only Lua across a share, unedited", () => {
    const project = {
      id: "whatever",
      name: "Somebody else's tweaks",
      gameName: "Balanced Annihilation V15.9.8",
      edits: EMPTY_EDITS,
      readOnlyLua: [
        {
          title: "tweakdefs3",
          lua: "do while true do end end",
          note: "Decoded as a program, not data.",
        },
      ],
      createdAt: "2026-09-08T00:00:00.000Z",
      updatedAt: "2026-09-08T00:00:00.000Z",
    };

    const imported = parseModProjectJson(modProjectJson(project));

    expect(imported?.readOnlyLua).toEqual(project.readOnlyLua);
  });

  /**
   * Issue #2633. Which changes go through the mutator route is the author's
   * decision, so it survives a share, as an optional field that leaves the
   * kind version where it was.
   */
  it("carries the changes sent to the mutator route across a share", () => {
    const project = {
      id: "whatever",
      name: "Heavier wolves",
      gameName: "MechCommander: Legacy",
      edits: EMPTY_EDITS,
      mutatorOnly: { wf_direwolf_p: ["customparams.speed", "maxDamage"] },
      createdAt: "2026-09-08T00:00:00.000Z",
      updatedAt: "2026-09-08T00:00:00.000Z",
    };

    const json = modProjectJson(project);
    expect(JSON.parse(json).kindVersion).toBe(MOD_PROJECT_KIND_VERSION);
    expect(MOD_PROJECT_KIND_VERSION).toBe(1);
    expect(parseModProjectJson(json)?.mutatorOnly).toEqual(project.mutatorOnly);

    const { mutatorOnly: _none, ...plain } = project;
    expect(parseModProjectJson(modProjectJson(plain))?.mutatorOnly).toBe(
      undefined,
    );
  });

  /**
   * Issue #3090. The recipe a randomised project was made from survives a
   * share, so whoever receives it can regenerate too, as an optional field
   * that leaves the kind version where it was.
   */
  it("carries a randomised project's recipe across a share", () => {
    const project = {
      id: "whatever",
      name: "Balanced Annihilation random 4242",
      gameName: "Balanced Annihilation V15.9.8",
      edits: EMPTY_EDITS,
      randomModRecipe: {
        seed: 4242,
        scope: { kind: "query" as const, query: "cost < 100" },
        fields: ["cost", "health"],
        tierWeights: { common: 60, uncommon: 25, rare: 12, legendary: 3 },
      },
      createdAt: "2026-09-08T00:00:00.000Z",
      updatedAt: "2026-09-08T00:00:00.000Z",
    };

    const json = modProjectJson(project);
    expect(JSON.parse(json).kindVersion).toBe(MOD_PROJECT_KIND_VERSION);
    expect(MOD_PROJECT_KIND_VERSION).toBe(1);
    expect(parseModProjectJson(json)?.randomModRecipe).toEqual(
      project.randomModRecipe,
    );

    const { randomModRecipe: _none, ...plain } = project;
    expect(parseModProjectJson(modProjectJson(plain))?.randomModRecipe).toBe(
      undefined,
    );
  });

  it("is a container anything can recognise without opening it", () => {
    const project = {
      id: "whatever",
      name: "Big guns",
      gameName: "Balanced Annihilation V15.9.8",
      edits: fullEdits(),
      createdAt: "2026-09-08T00:00:00.000Z",
      updatedAt: "2026-09-08T00:00:00.000Z",
    };
    const id = identify(modProjectJson(project));
    expect(id.kind).toBe("mod-project");
    expect(id.compatibility).toBe("ok");
    expect(id.warnings).toEqual([]);
    expect(id.game?.name).toBe("Balanced Annihilation V15.9.8");
  });

  it("shares as a code small enough to paste", () => {
    const project = {
      id: "whatever",
      name: "Big guns",
      gameName: "Balanced Annihilation V15.9.8",
      edits: fullEdits(),
      createdAt: "2026-09-08T00:00:00.000Z",
      updatedAt: "2026-09-08T00:00:00.000Z",
    };
    const result = modProjectCode(project);
    expect(result.ok).toBe(true);
    if (result.ok) expect(parseModProjectJson(result.code)).toBeTruthy();
  });

  describe("paste limit (issue #5150)", () => {
    // Hex does not compress below half its length, so the code grows with it.
    const hexNoise = (length: number) => {
      let state = 123456789;
      return Array.from({ length }, () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return ((state >>> 0) % 16).toString(16);
      }).join("");
    };
    const projectWithDescription = (hexChars: number) => ({
      id: "whatever",
      name: "Big guns",
      description: hexNoise(hexChars),
      gameName: "Balanced Annihilation V15.9.8",
      edits: fullEdits(),
      createdAt: "2026-09-08T00:00:00.000Z",
      updatedAt: "2026-09-08T00:00:00.000Z",
    });

    it("still shares as a code too long for a link", () => {
      const result = modProjectCode(projectWithDescription(100_000));
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.code.length).toBeGreaterThan(MAX_LINK_CODE_LENGTH);
        expect(result.code.length).toBeLessThanOrEqual(MAX_CODE_LENGTH);
      }
    });

    it("refuses a code over the paste limit, naming that limit", () => {
      const result = modProjectCode(projectWithDescription(400_000));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.limit).toBe(131_072);
        expect(result.length).toBeGreaterThan(131_072);
      }
    });
  });
});

describe("editSlot", () => {
  it("writes one store and leaves the other four alone", () => {
    const before = fullEdits();
    const after = editSlot(before, "disabled", (d) =>
      setUnitDisabled(d, "armrock", true),
    );

    expect(after.disabled).toEqual(["armpw", "armrock"]);
    // Identity, not equality: the other four are the same objects, which is
    // what makes an undo snapshot cost the change and nothing else.
    expect(after.overrides).toBe(before.overrides);
    expect(after.clones).toBe(before.clones);
    expect(after.menus).toBe(before.menus);
    expect(after.text).toBe(before.text);
  });

  it("hands back what it was given when the store changed nothing", () => {
    const before = fullEdits();
    // Switching on a unit that was never off is not a change, and `disabled.ts`
    // says so by returning the set it was handed.
    const after = editSlot(before, "disabled", (d) =>
      setUnitDisabled(d, "armrock", false),
    );
    expect(after).toBe(before);
  });

  it("calls a project with nothing in any store empty", () => {
    expect(isEmptyEdits(EMPTY_EDITS)).toBe(true);
    expect(isEmptyEdits(fullEdits())).toBe(false);
    // One mark in one store is enough, including the one that is a list.
    expect(
      isEmptyEdits(
        editSlot(EMPTY_EDITS, "disabled", (d) =>
          setUnitDisabled(d, "armpw", true),
        ),
      ),
    ).toBe(false);
  });
});

describe("reading an untrusted file", () => {
  it("refuses anything that is not a tweak project container", () => {
    expect(parseModProjectJson("")).toBeNull();
    expect(parseModProjectJson("not json")).toBeNull();
    expect(parseModProjectJson(JSON.stringify({ name: "x" }))).toBeNull();
    expect(
      parseModProjectJson(
        JSON.stringify({
          format: "coilbox",
          container: 1,
          kind: "preset",
          kindVersion: 1,
          payload: { name: "x", gameName: "y", edits: {} },
        }),
      ),
    ).toBeNull();
  });

  it("refuses a payload from a newer coilbox", () => {
    expect(
      parseModProjectJson(
        JSON.stringify({
          format: "coilbox",
          container: 1,
          kind: "mod-project",
          kindVersion: 99,
          payload: { name: "x", gameName: "y", edits: {} },
        }),
      ),
    ).toBeNull();
  });

  it("drops junk inside the stores rather than adopting it", () => {
    const edits = parseGameEdits({
      // An empty patch is the non-sparse shape the whole design refuses, so it
      // is dropped rather than loaded back in.
      overrides: { armcom: { health: 5000 }, armpw: {}, armham: "nonsense" },
      clones: { good: { source: "armcom", def: {} }, bad: { source: 7 } },
      menus: {
        armlab: [
          { op: "add", unit: "armpw" },
          { op: "explode", unit: "armpw" },
          { op: "move", unit: "armpw", before: 3 },
        ],
        empty: [],
      },
      text: { armrock: { name: "Pebble", description: 7 }, blank: {} },
      disabled: ["ARMPW", "armpw", 7, " armrock "],
    });

    expect(edits.overrides).toEqual({ armcom: { health: 5000 } });
    expect(Object.keys(edits.clones)).toEqual(["good"]);
    expect(edits.clones.good.replacesGameUnit).toBe(false);
    expect(edits.menus).toEqual({ armlab: [{ op: "add", unit: "armpw" }] });
    // Lifted into English, which is the only language a store written in that
    // shape could hold: it predates #2672 and the worker read `language/en`
    // and nothing else.
    expect(edits.text).toEqual({ armrock: { en: { name: "Pebble" } } });
    // Lowercased, de-duplicated and sorted, which is what `disabled.ts` keeps.
    expect(edits.disabled).toEqual(["armpw", "armrock"]);
  });

  /** A read-only block missing a required string field is dropped, not
   *  patched with a blank: a block with no `lua` is not a block. */
  it("drops a read-only Lua block that is missing a field", () => {
    const imported = parseModProjectJson(
      JSON.stringify({
        format: "coilbox",
        container: 1,
        kind: "mod-project",
        kindVersion: 1,
        payload: {
          name: "x",
          gameName: "y",
          edits: {},
          readOnlyLua: [
            { title: "good", lua: "do end", note: "a program" },
            { title: "missing lua", note: "a program" },
            { title: "missing note", lua: "do end" },
            "not even an object",
          ],
        },
      }),
    );
    expect(imported?.readOnlyLua).toEqual([
      { title: "good", lua: "do end", note: "a program" },
    ]);
  });

  /**
   * Issue #2672. The text store gained a language dimension, and projects saved
   * before it hold the fields straight under the unit. Those are English edits,
   * because `language/en/units.json` was the only file the worker read.
   */
  it("reads a text store written before it had languages", () => {
    const edits = parseGameEdits({
      text: {
        armrock: { name: "Pebble", description: "Throws rocks" },
        armaak: { de: { name: "Erzengel" } },
        // Both shapes on one unit, which only a hand-edited file produces. The
        // language object wins, since it is the newer of the two.
        armcom: { name: "Boss", en: { name: "Overlord" } },
      },
    });

    expect(edits.text).toEqual({
      armrock: { en: { name: "Pebble", description: "Throws rocks" } },
      armaak: { de: { name: "Erzengel" } },
      armcom: { en: { name: "Overlord" } },
    });
  });

  /**
   * A unit built in the lego builder is a file in the game folder, read off the
   * folder each time (issue #2651). It is not an edit, so it has no `source`
   * and it does not belong in a project. Loading one drops it rather than
   * pinning a stale copy of a definition the game already owns.
   */
  it("refuses a unit that came from the lego builder rather than a copy", () => {
    const edits = parseGameEdits({
      clones: {
        skyfort: {
          key: "skyfort",
          origin: {
            kind: "lego",
            projectId: "p1",
            projectName: "Sky Fortress",
          },
          replacesGameUnit: false,
          def: { name: "Sky Fortress" },
        },
        armcom2: { source: "armcom", def: { name: "armcom2" } },
      },
    });
    expect(Object.keys(edits.clones)).toEqual(["armcom2"]);
  });

  /** Issue #6786. A unit read out of a decoded tweak set is new to the project
   *  rather than copied from a unit, so it has neither a source nor an origin. */
  it.each([
    ["file", (p: ModProject) => modProjectJson(p)],
    [
      "code",
      (p: ModProject) => {
        const made = modProjectCode(p);
        if (!made.ok) throw new Error("too long");
        return made.code;
      },
    ],
  ])("keeps a unit from a decoded tweak set through a share %s", (_, share) => {
    const plan = planProjectFromDecoded({
      tweakdefs: [],
      tweakunits: [
        {
          key: "tweakunits",
          kind: "tweakunits",
          slot: 0,
          lua: "{ supertank = { health = 9000 } }",
          manifest: null,
          form: "table",
          table: { supertank: { health: 9000 } },
          error: null,
        },
      ],
      unrecognised: [],
    });
    const clones = Object.fromEntries(plan.clones.map((c) => [c.key, c]));
    const project: ModProject = {
      id: "p1",
      name: "Decoded",
      gameName: "Balanced Annihilation V15.9.8",
      edits: { overrides: {}, clones, menus: {}, text: {}, disabled: [] },
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    expect(parseModProjectJson(share(project))?.edits.clones).toEqual(clones);
  });

  it("drops a copy whose source is there and is not a name", () => {
    const edits = parseGameEdits({ clones: { bad: { source: 7, def: {} } } });
    expect(edits.clones).toEqual({});
  });
});

describe("naming and copying", () => {
  it("names a project after its game, and numbers a second one", () => {
    const existing = [
      { name: "Balanced Annihilation V15.9.8 tweaks" },
      { name: "Balanced Annihilation V15.9.8 tweaks 2" },
    ];
    expect(defaultProjectName("Balanced Annihilation V15.9.8", [])).toBe(
      "Balanced Annihilation V15.9.8 tweaks",
    );
    expect(defaultProjectName("Balanced Annihilation V15.9.8", existing)).toBe(
      "Balanced Annihilation V15.9.8 tweaks 3",
    );
  });

  it("duplicates a project without sharing its identity or its edits", () => {
    const { result } = renderHook(() => useModProjects(), { wrapper });
    let id = "";
    act(() => {
      const project = result.current.createProject({
        name: "Big guns",
        gameName: "Balanced Annihilation V15.9.8",
        authoredChecksum: "abc123",
        edits: fullEdits(),
      });
      id = project.id;
    });

    let copyId = "";
    act(() => {
      copyId = result.current.duplicateProject(id)?.id ?? "";
    });

    const copy = result.current.projects.find((p) => p.id === copyId);
    const original = result.current.projects.find((p) => p.id === id);
    expect(copyId).not.toBe(id);
    expect(copy?.name).toBe("Big guns copy");
    expect(copy?.edits).toEqual(original?.edits);
    // The copy was written against the same game, so it keeps saying so, and
    // copying edits does not count as changing them.
    expect(copy?.authoredChecksum).toBe("abc123");
    expect(copy?.updatedAt).toBe(original?.updatedAt);

    // Editing one does not reach the other.
    act(() => {
      result.current.setEdits(copyId, EMPTY_EDITS);
    });
    expect(result.current.projects.find((p) => p.id === id)?.edits).not.toEqual(
      EMPTY_EDITS,
    );
  });

  it("renames and describes without touching anything else", () => {
    const { result } = renderHook(() => useModProjects(), { wrapper });
    let id = "";
    act(() => {
      id = result.current.createProject({
        name: "Big guns",
        description: "  Everything shoots further.  ",
        gameName: "Balanced Annihilation V15.9.8",
        edits: fullEdits(),
      }).id;
    });
    expect(result.current.projects.find((p) => p.id === id)?.description).toBe(
      "Everything shoots further.",
    );

    act(() => {
      result.current.updateProjectDetails(id, {
        name: "  Bigger guns  ",
        description: "  Even further.  ",
      });
    });
    const renamed = result.current.projects.find((p) => p.id === id);
    expect(renamed?.name).toBe("Bigger guns");
    expect(renamed?.description).toBe("Even further.");
    expect(renamed?.edits).toEqual(fullEdits());

    // An empty name is not a name, so the whole save is refused rather than
    // stored. An empty description is one somebody deleted, so it goes.
    act(() => {
      result.current.updateProjectDetails(id, { name: "   " });
    });
    expect(result.current.projects.find((p) => p.id === id)?.name).toBe(
      "Bigger guns",
    );
    act(() => {
      result.current.updateProjectDetails(id, {
        name: "Bigger guns",
        description: "  ",
      });
    });
    expect(result.current.projects.find((p) => p.id === id)).not.toHaveProperty(
      "description",
    );
  });

  it("keeps two games' projects apart", () => {
    const { result } = renderHook(() => useModProjects(), { wrapper });
    act(() => {
      result.current.createProject({
        name: "BA tweaks",
        gameName: "Balanced Annihilation V15.9.8",
        edits: editSlot(EMPTY_EDITS, "overrides", (o) =>
          setOverride(o, "armcom", "health", 5000, 3000),
        ),
      });
      result.current.createProject({
        name: "BAR tweaks",
        gameName: "Beyond All Reason test-30922-8064a43",
      });
    });

    const ba = result.current.projects.find((p) => p.name === "BA tweaks");
    const bar = result.current.projects.find((p) => p.name === "BAR tweaks");
    expect(ba?.edits.overrides.armcom).toEqual({ health: 5000 });
    expect(bar?.edits.overrides).toEqual({});
  });
});

describe("gameGroupKey", () => {
  it("prefers the game's stable shortname over its exact archive name", () => {
    expect(
      gameGroupKey({
        gameName: "Balanced Annihilation V15.9.8",
        game: { shortname: "BA" },
      }),
    ).toBe("BA");
  });

  it("falls back to the exact archive name when no shortname is known", () => {
    expect(gameGroupKey({ gameName: "Balanced Annihilation V15.9.8" })).toBe(
      "Balanced Annihilation V15.9.8",
    );
  });
});

describe("collectionsFromOtherProjects", () => {
  it("offers a collection from another project for the same game, and skips the current one", () => {
    const { result } = renderHook(() => useModProjects(), { wrapper });
    const { collections } = createCollection(EMPTY_COLLECTIONS, "Tier two");
    let current = "";
    act(() => {
      current = result.current.createProject({
        name: "Current",
        gameName: "Balanced Annihilation V15.9.8",
        game: { shortname: "BA" },
      }).id;
      result.current.createProject({
        name: "Other",
        gameName: "Balanced Annihilation V15.9.8",
        game: { shortname: "BA" },
        edits: { ...EMPTY_EDITS, collections },
      });
      // A different game entirely, so its collections must not show up.
      result.current.createProject({
        name: "Unrelated",
        gameName: "Some Other Game",
        edits: { ...EMPTY_EDITS, collections },
      });
    });

    const offered = collectionsFromOtherProjects(result.current.projects, {
      id: current,
      gameName: "Balanced Annihilation V15.9.8",
      game: { shortname: "BA" },
    });
    expect(offered).toHaveLength(1);
    expect(offered[0]?.project.name).toBe("Other");
    expect(offered[0]?.collections.map((c) => c.name)).toEqual(["Tier two"]);
  });

  it("skips a project with no collections to offer", () => {
    const { result } = renderHook(() => useModProjects(), { wrapper });
    act(() => {
      result.current.createProject({
        name: "Empty",
        gameName: "Balanced Annihilation V15.9.8",
      });
    });
    const offered = collectionsFromOtherProjects(result.current.projects, {
      gameName: "Balanced Annihilation V15.9.8",
    });
    expect(offered).toHaveLength(0);
  });
});

describe("recordPackagedVersion", () => {
  it("records the version a package was written with, overwriting the last one", () => {
    const { result } = renderHook(() => useModProjects(), { wrapper });
    let id = "";
    act(() => {
      id = result.current.createProject({
        name: "Big guns",
        gameName: "Balanced Annihilation V15.9.8",
      }).id;
    });
    expect(
      result.current.projects.find((p) => p.id === id)?.distributionVersion,
    ).toBeUndefined();

    act(() => {
      result.current.recordPackagedVersion(id, 1);
    });
    const first = result.current.projects.find((p) => p.id === id);
    expect(first?.distributionVersion).toBe(1);
    const updatedAtAfterFirst = first?.updatedAt;

    act(() => {
      result.current.recordPackagedVersion(id, 2);
    });
    const second = result.current.projects.find((p) => p.id === id);
    expect(second?.distributionVersion).toBe(2);
    // Packaging is not an edit to the project, so it must not touch this.
    expect(second?.updatedAt).toBe(updatedAtAfterFirst);
  });

  it("is left out of what an export carries and what an import can set", () => {
    const project = {
      id: "whatever",
      name: "Big guns",
      gameName: "Balanced Annihilation V15.9.8",
      distributionVersion: 4,
      edits: EMPTY_EDITS,
      createdAt: "2026-09-08T00:00:00.000Z",
      updatedAt: "2026-09-08T00:00:00.000Z",
    };
    const imported = parseModProjectJson(modProjectJson(project));
    expect(imported).toBeDefined();
    expect(imported).not.toHaveProperty("distributionVersion");
  });
});

describe("routeThroughMutator", () => {
  it("marks one change for the mutator route and takes the mark back off", () => {
    const { result } = renderHook(() => useModProjects(), { wrapper });
    let id = "";
    act(() => {
      id = result.current.createProject({ name: "p", gameName: "g" }).id;
    });
    const updatedAt = result.current.projects[0]?.updatedAt;

    act(() => {
      result.current.routeThroughMutator(id, "brv", "trackwidth", true);
    });
    const marked = result.current.projects.find((p) => p.id === id);
    expect(marked?.mutatorOnly).toEqual({ brv: ["trackwidth"] });
    // Where a change goes is not an edit to what the project changes.
    expect(marked?.updatedAt).toBe(updatedAt);

    act(() => {
      result.current.routeThroughMutator(id, "brv", "trackwidth", false);
    });
    expect(result.current.projects.find((p) => p.id === id)).not.toHaveProperty(
      "mutatorOnly",
    );
  });
});

describe("regenerateRandomMod", () => {
  it("replaces the overrides, records the recipe, and reports one undo step", () => {
    const { result } = renderHook(() => useModProjects(), { wrapper });
    let id = "";
    const firstOverrides = { armcom: { health: 4000 } };
    act(() => {
      id = result.current.createProject({
        name: "Balanced Annihilation random 4242",
        gameName: "Balanced Annihilation V15.9.8",
        edits: editSlot(EMPTY_EDITS, "overrides", () => firstOverrides),
        randomModRecipe: {
          seed: 4242,
          scope: { kind: "all" },
          fields: ["health"],
          tierWeights: { common: 60, uncommon: 25, rare: 12, legendary: 3 },
        },
      }).id;
    });

    const nextOverrides = { armcom: { health: 3500 } };
    const nextRecipe = {
      seed: 7,
      scope: { kind: "all" as const },
      fields: ["health"],
      tierWeights: { common: 60, uncommon: 25, rare: 12, legendary: 3 },
    };
    let changed: { before: GameEdits; after: GameEdits } | null | undefined;
    act(() => {
      changed = result.current.regenerateRandomMod(
        id,
        nextOverrides,
        nextRecipe,
      );
    });

    expect(changed?.before.overrides).toEqual(firstOverrides);
    expect(changed?.after.overrides).toEqual(nextOverrides);
    const project = result.current.projects.find((p) => p.id === id);
    expect(project?.edits.overrides).toEqual(nextOverrides);
    expect(project?.randomModRecipe).toEqual(nextRecipe);
  });

  it("does nothing when the project no longer exists", () => {
    const { result } = renderHook(() => useModProjects(), { wrapper });
    let changed: { before: GameEdits; after: GameEdits } | null | undefined;
    act(() => {
      changed = result.current.regenerateRandomMod(
        "gone",
        { armcom: { health: 3500 } },
        {
          seed: 7,
          scope: { kind: "all" },
          fields: ["health"],
          tierWeights: {},
        },
      );
    });
    expect(changed).toBeNull();
    expect(result.current.projects).toEqual([]);
  });
});

describe("settleInPlaceAction across two projects for the same game", () => {
  const GAME = "SpringMCLegacy dev";
  const BEFORE = "c0ffee00";
  const WRITTEN = "c0ffee01";

  it("gives the fields back to the project that wrote them, not the one that undid them", () => {
    const { result } = renderHook(() => useModProjects(), { wrapper });
    let a = "";
    let b = "";
    act(() => {
      a = result.current.createProject({
        name: "Project A",
        gameName: GAME,
        authoredChecksum: BEFORE,
        edits: editSlot(EMPTY_EDITS, "overrides", (o) =>
          setOverride(o, "brv", "trackwidth", 44, 40),
        ),
      }).id;
      b = result.current.createProject({
        name: "Project B",
        gameName: GAME,
        authoredChecksum: BEFORE,
      }).id;
    });

    // Project A writes its change into the game's own files.
    act(() => {
      result.current.settleInPlaceAction(
        a,
        {
          kind: "write",
          carried: [{ unit: "brv", field: "trackwidth", undoable: true }],
          copies: [],
          changed: true,
        },
        BEFORE,
      );
    });
    expect(
      result.current.projects.find((p) => p.id === a)?.writtenInPlace,
    ).toEqual({ brv: { trackwidth: 44 } });

    // Project B, opened afterwards for the same game, undoes the write.
    act(() => {
      result.current.settleInPlaceAction(
        b,
        { kind: "undo", changed: true },
        WRITTEN,
      );
    });

    const projectA = result.current.projects.find((p) => p.id === a);
    const projectB = result.current.projects.find((p) => p.id === b);
    // The field goes back to the project that wrote it...
    expect(projectA?.edits.overrides).toEqual({ brv: { trackwidth: 44 } });
    expect(projectA?.writtenInPlace).toBeUndefined();
    // ...not to the project that pressed undo.
    expect(projectB?.edits.overrides).toEqual({});
  });
});
