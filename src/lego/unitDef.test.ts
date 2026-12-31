import { describe, expect, it } from "vitest";

import type { TextHome } from "@/workshop/unitText";
import { type LegoProject, newProject } from "./model";
import { type GameMovementData, scratchMovement } from "./movement";
import type { UnitBounds } from "./s3oBuild";
import {
  buildUnitDef as buildUnitDefWithHome,
  DERIVED_FIELDS,
  defValue,
  factoryYardmap,
  legoUnitDef as legoUnitDefWithHome,
  luaString,
  luaValue,
  unitWords,
} from "./unitDef";

/**
 * A definition for a game that names its units in their definitions, which is
 * the engine's own reading and nearly every game's. Everything below is about
 * some other field, so the home is defaulted here and named only in the two
 * tests that are about it.
 */
const legoUnitDef = (
  project: LegoProject,
  bounds: UnitBounds,
  home: TextHome = "def",
) => legoUnitDefWithHome(project, bounds, home, null);

const buildUnitDef = (
  project: LegoProject,
  bounds: UnitBounds,
  home: TextHome = "def",
) => buildUnitDefWithHome(project, bounds, home, null);

/** A measured model. Most of these only care about the two ground axes, so y
 *  and the middle carry stand-in values unless a test says otherwise. */
function bounds(size: {
  x: number;
  z: number;
  y?: number;
  mid?: [number, number, number];
}): UnitBounds {
  return {
    mid: size.mid ?? [0, 0, 0],
    sizeX: size.x,
    sizeY: size.y ?? 10,
    sizeZ: size.z,
  };
}

function project(name: string, unitName?: string) {
  return newProject({
    id: "p",
    rootPieceId: "root",
    name,
    unitName,
    packId: "lego",
    packVersion: "1",
    now: "2026-07-28T00:00:00Z",
  });
}

/**
 * The table behind the file (issue #2651). The workshop takes a built unit as a
 * clone by storing this on the export receipt, so the definition the engine
 * reads out of `units/` and the definition the workshop puts on its page are one
 * table rather than two that have to be kept in step.
 */
describe("legoUnitDef", () => {
  // Splinter Faction's alldefs_post.lua reads these three on every unit and
  // the engine quits if any is missing (issue #4137).
  it("writes the fields Splinter Faction's post-processing reads", () => {
    const def = legoUnitDef(
      project("Sky Fortress", "skyfort"),
      bounds({ x: 32, z: 48 }),
    );
    expect(def.unitname).toBe("skyfort");
    expect(def.sightdistance).toBe(0);
    expect(def.customparams).toBeTypeOf("object");
  });

  // Splinter Faction prices any unit without `customparams.unitdefbuildtime`
  // or a faction at 518181518 metal (issue #4143). With the opt-out it derives
  // its build time from the unit's own cost, which must therefore be there.
  it("opts out of Splinter Faction's catch-all cost and states its own", () => {
    const def = legoUnitDef(
      project("Sky Fortress", "skyfort"),
      bounds({ x: 32, z: 48 }),
    );
    expect(def.customparams).toEqual({ unitdefbuildtime: 100, corpse: "" });
    expect(def.buildtime).toBe(100);
    expect(def.buildcostmetal).toBe(100);
    expect(def.buildcostenergy).toBe(0);
  });

  // The engine reads `maxSlope` for where a unit that cannot move may be
  // built, and its default of 0 allows no height difference at all (issue
  // #4142). 20 is a value BA, Metal Factions and Complete Annihilation all use
  // on buildings.
  // Issue #3280: health, cost, build time and mass come from the worth table.
  it("writes the worth totals in place of the stand-ins", () => {
    const totals = {
      health: 640,
      metal: 55,
      energy: 12,
      buildTime: 70,
      mass: 33,
    };
    const def = legoUnitDefWithHome(
      project("Sky Fortress", "skyfort"),
      bounds({ x: 32, z: 48 }),
      "def",
      totals,
    );
    expect(def).toMatchObject({
      maxdamage: 640,
      buildcostmetal: 55,
      buildcostenergy: 12,
      buildtime: 70,
      mass: 33,
    });
    expect(def.customparams).toEqual({ unitdefbuildtime: 70, corpse: "" });
  });

  it("leaves mass out when it is zero, so the engine uses the metal cost", () => {
    const def = legoUnitDefWithHome(
      project("Sky Fortress", "skyfort"),
      bounds({ x: 32, z: 48 }),
      "def",
      { health: 1, metal: 5, energy: 0, buildTime: 1, mass: 0 },
    );
    expect(def).not.toHaveProperty("mass");
  });

  it("keeps the stand-ins for a unit with no totals", () => {
    const def = legoUnitDef(
      project("Sky Fortress", "skyfort"),
      bounds({ x: 32, z: 48 }),
    );
    expect(def.maxdamage).toBe(1000);
    expect(def).not.toHaveProperty("mass");
  });

  it("lets a builder place the unit on sloped ground", () => {
    const p = project("Sky Fortress", "skyfort");
    const b = bounds({ x: 32, z: 48 });
    expect(legoUnitDef(p, b).maxslope).toBe(20);
    expect(buildUnitDef(p, b)).toContain("maxslope = 20,");
  });

  // Issue #3255. A class picked from the game's own movedefs, with a speed,
  // makes `UnitDef::RequireMoveDef` true. The building's maxslope goes,
  // because a mobile unit's slope comes off its move class.
  it("writes a unit that moves once a class and a speed are picked", () => {
    const p = {
      ...project("Rover", "rover"),
      movement: { moveClass: "WHEELEDTANK2", speed: 120, turnRate: 600 },
    };
    const def = legoUnitDef(p, bounds({ x: 32, z: 32 }));
    expect(def).toMatchObject({
      canmove: true,
      movementclass: "WHEELEDTANK2",
      speed: 120,
      turnrate: 600,
    });
    expect(def).not.toHaveProperty("maxslope");
    expect(buildUnitDef(p, bounds({ x: 32, z: 32 }))).toContain(
      'movementclass = "WHEELEDTANK2",',
    );
  });

  // Issue #4370. An aircraft is `canfly` with no movement class, and the
  // engine reads a class only when `canfly` is off.
  it("writes a gunship that hovers, with no movement class", () => {
    const p = {
      ...project("Hornet", "hornet"),
      movement: {
        moveClass: "",
        flies: "gunship" as const,
        speed: 150,
        turnRate: 700,
        cruiseAltitude: 90,
      },
    };
    const def = legoUnitDef(p, bounds({ x: 32, z: 32 }));
    expect(def).toMatchObject({
      canmove: true,
      canfly: true,
      hoverattack: true,
      cruisealtitude: 90,
      speed: 150,
      turnrate: 700,
    });
    expect(def).not.toHaveProperty("movementclass");
    expect(def).not.toHaveProperty("maxslope");
    expect(buildUnitDef(p, bounds({ x: 32, z: 32 }))).toContain(
      "canfly = true,",
    );
  });

  it("writes a plane that strafes, with no hoverattack", () => {
    const p = {
      ...project("Dart", "dart"),
      movement: {
        moveClass: "",
        flies: "plane" as const,
        speed: 280,
        cruiseAltitude: 120,
      },
    };
    const def = legoUnitDef(p, bounds({ x: 32, z: 32 }));
    expect(def).toMatchObject({
      canmove: true,
      canfly: true,
      cruisealtitude: 120,
      speed: 280,
    });
    expect(def).not.toHaveProperty("hoverattack");
    expect(def).not.toHaveProperty("movementclass");
  });

  it("leaves cruisealtitude out of a flier that has none", () => {
    const p = {
      ...project("Dart", "dart"),
      movement: { moveClass: "", flies: "plane" as const, speed: 280 },
    };
    expect(legoUnitDef(p, bounds({ x: 32, z: 32 }))).not.toHaveProperty(
      "cruisealtitude",
    );
  });

  // Issue #3359. The engine banks aircraft from these keys, so a script adds
  // none of it. A gunship's move type reads `bankingAllowed` and a plane's the
  // other five.
  it("writes a plane's five banking keys and not bankingAllowed", () => {
    const p = {
      ...project("Dart", "dart"),
      movement: {
        moveClass: "",
        flies: "plane" as const,
        speed: 280,
        maxBank: 0.8,
        maxPitch: 0.45,
        maxAileron: 0.015,
        maxElevator: 0.01,
        maxRudder: 0.004,
        bankingAllowed: false,
      },
    };
    const def = legoUnitDef(p, bounds({ x: 32, z: 32 }));
    expect(def).toMatchObject({
      maxBank: 0.8,
      maxPitch: 0.45,
      maxAileron: 0.015,
      maxElevator: 0.01,
      maxRudder: 0.004,
    });
    expect(def).not.toHaveProperty("bankingAllowed");
  });

  it("writes a gunship's bankingAllowed and none of the plane keys", () => {
    const p = {
      ...project("Hornet", "hornet"),
      movement: {
        moveClass: "",
        flies: "gunship" as const,
        speed: 150,
        bankingAllowed: false,
        maxBank: 0.5,
      },
    };
    const def = legoUnitDef(p, bounds({ x: 32, z: 32 }));
    expect(def.bankingAllowed).toBe(false);
    for (const key of ["maxBank", "maxPitch", "maxAileron", "maxElevator"])
      expect(def).not.toHaveProperty(key);
    expect(buildUnitDef(p, bounds({ x: 32, z: 32 }))).toContain(
      "bankingAllowed = false,",
    );
  });

  it("leaves the engine's defaults to a flier that states no banking", () => {
    const p = {
      ...project("Dart", "dart"),
      movement: { moveClass: "", flies: "plane" as const, speed: 280 },
    };
    const def = legoUnitDef(p, bounds({ x: 32, z: 32 }));
    for (const key of ["maxBank", "maxPitch", "bankingAllowed"])
      expect(def).not.toHaveProperty(key);
  });

  it("writes a hovercraft no banking keys, since the engine tilts it with the slope", () => {
    const p = {
      ...project("Skiff", "skiff"),
      movement: { moveClass: "HOVER3", speed: 120, turnRate: 500 },
    };
    const def = legoUnitDef(p, bounds({ x: 32, z: 32 }));
    expect(def.movementclass).toBe("HOVER3");
    for (const key of [
      "bankingAllowed",
      "maxBank",
      "maxPitch",
      "maxAileron",
      "maxElevator",
      "maxRudder",
    ])
      expect(def).not.toHaveProperty(key);
  });

  // Issue #3359. `upDirSmoothing` (`UnitDef.cpp:373`, default 0) is written for
  // a unit that follows the ground, only when it is above the default.
  it("writes upDirSmoothing for a hovercraft only when set above 0", () => {
    const hover = (upDirSmoothing?: number) =>
      legoUnitDef(
        {
          ...project("Skiff", "skiff"),
          movement: {
            moveClass: "HOVER3",
            speed: 120,
            ...(upDirSmoothing === undefined ? {} : { upDirSmoothing }),
          },
        },
        bounds({ x: 32, z: 32 }),
      );
    expect(hover(0.8).upDirSmoothing).toBe(0.8);
    expect(hover(0)).not.toHaveProperty("upDirSmoothing");
    expect(hover()).not.toHaveProperty("upDirSmoothing");
  });

  it("does not write upDirSmoothing for a flier", () => {
    const def = legoUnitDef(
      {
        ...project("Dart", "dart"),
        movement: {
          moveClass: "",
          flies: "plane" as const,
          speed: 280,
          upDirSmoothing: 0.5,
        },
      },
      bounds({ x: 32, z: 32 }),
    );
    expect(def).not.toHaveProperty("upDirSmoothing");
  });

  it("writes a ground unit exactly as before", () => {
    const p = {
      ...project("Rover", "rover"),
      movement: {
        moveClass: "WHEELEDTANK2",
        speed: 60,
        turnRate: 600,
        // Banking numbers on a unit that does not fly are ignored.
        maxBank: 0.3,
        bankingAllowed: false,
      },
    };
    const def = legoUnitDef(p, bounds({ x: 32, z: 32 }));
    expect(def).toMatchObject({
      canmove: true,
      movementclass: "WHEELEDTANK2",
      speed: 60,
      turnrate: 600,
    });
    const keys = Object.keys(def);
    expect(keys).not.toContain("maxBank");
    expect(keys).not.toContain("bankingAllowed");
    expect(keys).not.toContain("canfly");
  });

  it("stays static for a flier with no speed", () => {
    const p = {
      ...project("Dart", "dart"),
      movement: { moveClass: "", flies: "plane" as const },
    };
    const def = legoUnitDef(p, bounds({ x: 32, z: 32 }));
    expect(def.canmove).toBe(false);
    expect(def).not.toHaveProperty("canfly");
  });

  it("stays static while the picked class has no speed", () => {
    const p = {
      ...project("Rover", "rover"),
      movement: { moveClass: "WHEELEDTANK2" },
    };
    const def = legoUnitDef(p, bounds({ x: 32, z: 32 }));
    expect(def.canmove).toBe(false);
    expect(def).not.toHaveProperty("movementclass");
    expect(def.maxslope).toBe(20);
  });

  it("leaves turnrate out when nothing gave it one", () => {
    const p = {
      ...project("Rover", "rover"),
      movement: { moveClass: "WHEELEDTANK2", speed: 90 },
    };
    expect(legoUnitDef(p, bounds({ x: 32, z: 32 }))).not.toHaveProperty(
      "turnrate",
    );
  });

  it("writes rSpeed only when a reverse speed is set", () => {
    const b = bounds({ x: 32, z: 32 });
    const reverses = {
      ...project("Rover", "rover"),
      movement: { moveClass: "WHEELEDTANK2", speed: 90, reverseSpeed: 45 },
    };
    expect(legoUnitDef(reverses, b)).toMatchObject({ rSpeed: 45 });
    expect(buildUnitDef(reverses, b)).toContain("rSpeed = 45,");
    const forwardsOnly = {
      ...project("Rover", "rover"),
      movement: { moveClass: "WHEELEDTANK2", speed: 90 },
    };
    expect(legoUnitDef(forwardsOnly, b)).not.toHaveProperty("rSpeed");
  });

  it("writes acceleration and brakeRate only when they are set", () => {
    const b = bounds({ x: 32, z: 32 });
    const set = {
      ...project("Rover", "rover"),
      movement: {
        moveClass: "WHEELEDTANK2",
        speed: 90,
        acceleration: 0.026,
        brakeRate: 0.057,
      },
    };
    expect(legoUnitDef(set, b)).toMatchObject({
      acceleration: 0.026,
      brakeRate: 0.057,
    });
    const text = buildUnitDef(set, b);
    expect(text).toContain("acceleration = 0.026,");
    expect(text).toContain("brakeRate = 0.057,");
    const unset = {
      ...project("Rover", "rover"),
      movement: { moveClass: "WHEELEDTANK2", speed: 90 },
    };
    const def = legoUnitDef(unset, b);
    expect(def).not.toHaveProperty("acceleration");
    expect(def).not.toHaveProperty("brakeRate");
  });

  it("writes customparams as a Lua table with its keys in the file", () => {
    const text = buildUnitDef(
      project("Sky Fortress", "skyfort"),
      bounds({ x: 32, z: 48 }),
    );
    expect(text).toContain('unitname = "skyfort",');
    expect(text).toContain("sightdistance = 0,");
    expect(text).toContain(
      'customparams = { unitdefbuildtime = 100, corpse = "" },',
    );
  });

  it("keys the definition the way the engine reads one: lower case", () => {
    const def = legoUnitDef(
      project("Sky Fortress", "skyfort"),
      bounds({
        x: 32,
        z: 48,
      }),
    );
    expect(Object.keys(def)).toEqual(
      Object.keys(def).map((k) => k.toLowerCase()),
    );
    expect(def).toMatchObject({
      name: "Sky Fortress",
      objectname: "skyfort",
      script: "skyfort.lua",
      footprintx: 2,
      footprintz: 3,
      maxdamage: 1000,
      canmove: false,
    });
  });

  /**
   * Real values rather than Lua source. A workshop field editor reads a number
   * as a number and a flag as a flag, and a table of pre-quoted strings would
   * give every field a raw row and no editor at all.
   */
  it("holds values, not the Lua they will be written as", () => {
    const def = legoUnitDef(project("Sky Fortress"), bounds({ x: 32, z: 32 }));
    expect(def.canmove).toBe(false);
    expect(def.maxdamage).toBe(1000);
    expect(def.collisionvolumescales).toEqual(expect.any(String));
  });

  it("writes every field it holds into the file, and no others", () => {
    const p = project("Sky Fortress", "skyfort");
    const b = bounds({ x: 32, z: 48 });
    const written = buildUnitDef(p, b)
      .split("\n")
      .filter((line) => line.startsWith("    "))
      .map((line) => line.trim().split(" = ")[0]);
    expect(written).toEqual(Object.keys(legoUnitDef(p, b)));
  });

  /**
   * The half of #2683 that must not move. A game that reads a unit's name out
   * of its definition is every game the export has ever been pointed at, and
   * the definition it gets is the definition it got before.
   */
  it("names the unit in the definition for a game that reads one there", () => {
    const def = legoUnitDef(
      project("Sky Fortress", "skyfort"),
      bounds({ x: 32, z: 48 }),
      "def",
    );
    expect(def.name).toBe("Sky Fortress");
    expect(def.description).toBe(
      "Sky Fortress, built with coilbox's unit builder.",
    );
  });

  /**
   * Beyond All Reason builds every unit's label from
   * `Spring.I18N('units.names.' .. unitDefName)` with no fall back to the
   * definition, so a `name` written there is not a weaker answer, it is a key
   * nothing opens. It would also tell `textHome` that this game names its units
   * in their definitions, once the game's own read comes back with the file the
   * export wrote. The words go to `language/en/coilbox.json` instead.
   */
  it("leaves the name out for a game that reads it somewhere else", () => {
    const def = legoUnitDef(
      project("Sky Fortress", "skyfort"),
      bounds({ x: 32, z: 48 }),
      "language",
    );
    expect(def).not.toHaveProperty("name");
    expect(def).not.toHaveProperty("description");
    // Everything else about the unit is untouched: only the words move.
    expect(def).toMatchObject({ objectname: "skyfort", footprintx: 2 });
  });

  it("writes the same words wherever they end up", () => {
    const p = project("Sky Fortress", "skyfort");
    const def = legoUnitDef(p, bounds({ x: 32, z: 48 }), "def");
    expect(unitWords(p)).toEqual({
      name: def.name,
      description: def.description,
    });
  });

  it("writes no name line into the file for a language home", () => {
    const lua = buildUnitDef(
      project("Sky Fortress", "skyfort"),
      bounds({ x: 32, z: 48 }),
      "language",
    );
    // Anchored on the indent the file writes fields at, since `objectname` and
    // `script` both end in a word this would otherwise match.
    expect(lua).not.toContain("    name =");
    expect(lua).not.toContain("    description =");
    expect(lua).toContain('    objectname = "skyfort"');
  });
});

describe("luaValue", () => {
  it("writes an empty object as an empty table", () => {
    expect(luaValue({})).toBe("{}");
  });

  it("writes string and number entries, quoting a key that is not an identifier", () => {
    expect(luaValue({ a: 1, b_2: "x", "needs quoting": true, "1st": 2 })).toBe(
      '{ a = 1, b_2 = "x", ["needs quoting"] = true, ["1st"] = 2 }',
    );
  });

  it("writes a nested table", () => {
    expect(luaValue({ outer: { inner: 3 } })).toBe("{ outer = { inner = 3 } }");
  });

  // The engine reads a `weapons` table by position from 1
  // (`UnitDef::ParseWeaponsTable`), so a list must not become string keys.
  it("writes a list by position", () => {
    expect(luaValue([{ name: "a" }, { name: "b" }])).toBe(
      '{ { name = "a" }, { name = "b" } }',
    );
    expect(luaValue([])).toBe("{}");
  });
});

describe("weapons (#3274)", () => {
  const slots = [
    { def: "armpw_emg", name: "armpw_emg", maxangledif: 180, maindir: "0 0 1" },
  ];

  it("writes no weapons table for a unit with no weapon", () => {
    const def = legoUnitDef(
      project("Rover", "rover"),
      bounds({ x: 16, z: 16 }),
    );
    expect(def).not.toHaveProperty("weapons");
  });

  it("writes the slots it is given, in order", () => {
    const def = legoUnitDefWithHome(
      project("Rover", "rover"),
      bounds({ x: 16, z: 16 }),
      "def",
      null,
      slots,
    );
    expect(def.weapons).toEqual(slots);
    const lua = buildUnitDefWithHome(
      project("Rover", "rover"),
      bounds({ x: 16, z: 16 }),
      "def",
      null,
      slots,
    );
    expect(lua).toContain(
      '    weapons = { { def = "armpw_emg", name = "armpw_emg", maxangledif = 180, maindir = "0 0 1" } },',
    );
  });
});

describe("luaString", () => {
  it("escapes the two characters that would end the literal", () => {
    expect(luaString('a "quote" and a \\ backslash')).toBe(
      '"a \\"quote\\" and a \\\\ backslash"',
    );
  });

  it("escapes the whitespace that cannot appear raw in a short string", () => {
    expect(luaString("one\ntwo\r\nthree\tfour")).toBe(
      '"one\\ntwo\\r\\nthree\\tfour"',
    );
  });

  it("pads a control-character escape to three digits", () => {
    // "\05" would read back as byte 5, losing the digit that followed.
    expect(luaString("\x005")).toBe('"\\0005"');
    expect(luaString("\x07\x1b\x7f")).toBe('"\\007\\027\\127"');
  });

  it("leaves non-ASCII alone, so the UTF-8 bytes survive", () => {
    expect(luaString("café ← 战地")).toBe('"café ← 战地"');
  });

  it("does not let a hostile project name break out of the literal", () => {
    const hostile = '", os.execute("rm -rf /"), "';
    const lua = buildUnitDef(
      project(hostile, "hostile"),
      bounds({ x: 32, z: 32 }),
    );

    expect(lua).toContain(`name = "\\", os.execute(\\"rm -rf /\\"), \\""`);
    expect(lua).not.toContain('os.execute("rm');
  });

  it("keeps a newline or control character in a project name out of the source lines", () => {
    const lua = buildUnitDef(
      project("up\nreturn 1 --", "newline"),
      bounds({ x: 32, z: 32 }),
    );

    expect(lua).toContain('name = "up\\nreturn 1 --"');
    const escaped = lua
      .split("\n")
      .some((l) => l.trim().startsWith("return 1"));
    expect(escaped).toBe(false);
  });
});

describe("buildUnitDef", () => {
  it("keys the table by the unit name and points objectname and script at it", () => {
    const lua = buildUnitDef(
      project("Cake Bot", "cakebot"),
      bounds({ x: 32, z: 32 }),
    );

    expect(lua).toContain('["cakebot"] = {');
    expect(lua).toContain('objectname = "cakebot"');
    expect(lua).toContain('script = "cakebot.lua"');
  });

  it("carries the project's display name into name and description", () => {
    const lua = buildUnitDef(
      project("Cake Bot", "cakebot"),
      bounds({ x: 32, z: 32 }),
    );

    expect(lua).toContain('name = "Cake Bot"');
    expect(lua).toContain("description =");
    expect(lua).toContain("Cake Bot, built with coilbox's unit builder.");
  });

  it("escapes a quote in the name so the generated file still parses", () => {
    const lua = buildUnitDef(
      project('6" Walker', "walker"),
      bounds({ x: 32, z: 32 }),
    );

    expect(lua).toContain('name = "6\\" Walker"');
  });

  it("does not claim it can move, since no movement class is known here", () => {
    const lua = buildUnitDef(
      project("Cake Bot", "cakebot"),
      bounds({ x: 32, z: 32 }),
    );

    expect(lua).toContain("canmove = false");
  });

  it("writes a maxdamage value", () => {
    const lua = buildUnitDef(
      project("Cake Bot", "cakebot"),
      bounds({ x: 32, z: 32 }),
    );

    expect(lua).toMatch(/maxdamage = \d+/);
  });

  it("scales each footprint axis with the model's own extent on that axis", () => {
    const small = buildUnitDef(
      project("Small", "small"),
      bounds({ x: 8, z: 8 }),
    );
    const large = buildUnitDef(
      project("Large", "large"),
      bounds({ x: 80, z: 80 }),
    );

    const footprintOf = (lua: string) =>
      Number(/footprintx = (\d+)/.exec(lua)?.[1]);

    expect(footprintOf(small)).toBeGreaterThanOrEqual(1);
    expect(footprintOf(large)).toBeGreaterThan(footprintOf(small));
  });

  it("writes a different footprint per axis for a unit longer than it is wide", () => {
    // 40.25 by 87.63, the probe from #679: a square footprint derived from a
    // radius would claim 112 by 112. Measuring each axis gives 48 by 96.
    const lua = buildUnitDef(
      project("Probe", "probe"),
      bounds({ x: 40.25, z: 87.63 }),
    );

    expect(lua).toContain("footprintx = 3");
    expect(lua).toContain("footprintz = 6");
  });

  it("rounds a size up to the next step rather than to the nearest one", () => {
    // 17 elmos is just past one 16-elmo step: rounding to nearest would give
    // 1 and leave part of the unit outside its own footprint.
    const lua = buildUnitDef(project("Wide", "wide"), bounds({ x: 17, z: 8 }));

    expect(lua).toContain("footprintx = 2");
    expect(lua).toContain("footprintz = 1");
  });

  it("does not round a size on a step boundary up to the next step", () => {
    // Exactly two steps. Ceiling a value already on the boundary should not
    // push it to 3.
    const lua = buildUnitDef(
      project("Boundary", "boundary"),
      bounds({ x: 32, z: 32 }),
    );

    expect(lua).toContain("footprintx = 2");
    expect(lua).toContain("footprintz = 2");
  });

  it("never writes a footprint below 1, even for a size of 0", () => {
    const lua = buildUnitDef(project("Tiny", "tiny"), bounds({ x: 0, z: 0 }));

    expect(lua).toContain("footprintx = 1");
    expect(lua).toContain("footprintz = 1");
  });

  it("writes a collision volume off the bounding box when the unit has none", () => {
    const lua = buildUnitDef(
      project("Probe", "probe"),
      bounds({ x: 40, y: 12, z: 88 }),
    );

    expect(lua).toContain('collisionvolumetype = "box"');
    expect(lua).toContain('collisionvolumescales = "40 12 88"');
    // The engine measures offsets from the model's middle, and the derived box
    // is centred on exactly that.
    expect(lua).toContain('collisionvolumeoffsets = "0 0 0"');
  });

  /** The engine adds these offsets to the unit's midPos, which is the aim
   *  point, so a unit aimed at somewhere other than the middle of its box
   *  needs offsets that put the box back where the geometry is. */
  it("offsets the derived volume back onto the box when the aim point has moved", () => {
    const doc: LegoProject = {
      ...project("Probe", "probe"),
      mid: [0, 6, 0],
    };

    const lua = buildUnitDef(
      doc,
      bounds({ x: 10, y: 40, z: 10, mid: [0, 20, 0] }),
    );

    expect(lua).toContain('collisionvolumeoffsets = "0 14 0"');
  });

  it("writes the unit's own volume rather than the derived one", () => {
    const doc: LegoProject = {
      ...project("Probe", "probe"),
      collisionVolume: {
        type: "cyly",
        scales: [20, 30, 20],
        offsets: [0, -4, 2],
      },
    };

    const lua = buildUnitDef(doc, bounds({ x: 40, y: 12, z: 88 }));

    expect(lua).toContain('collisionvolumetype = "cyly"');
    expect(lua).toContain('collisionvolumescales = "20 30 20"');
    expect(lua).toContain('collisionvolumeoffsets = "0 -4 2"');
  });

  it("rounds a measured volume rather than writing its full float", () => {
    const lua = buildUnitDef(
      project("Probe", "probe"),
      bounds({ x: 40.123456, y: 12, z: 88 }),
    );

    expect(lua).toContain('collisionvolumescales = "40.123 12 88"');
  });

  it("writes zeros for a unit with no geometry, deferring to the engine", () => {
    const lua = buildUnitDef(
      project("Empty", "empty"),
      bounds({ x: 0, y: 0, z: 0 }),
    );

    // The engine reads an all-zero volume as none at all and puts its own
    // sphere round the model, which is the same deferral the s3o header makes.
    expect(lua).toContain('collisionvolumescales = "0 0 0"');
  });

  it("asks for piece collision only when the unit wants it", () => {
    const off = buildUnitDef(
      project("Probe", "probe"),
      bounds({ x: 40, z: 8 }),
    );
    const on = buildUnitDef(
      { ...project("Probe", "probe"), pieceCollision: true },
      bounds({ x: 40, z: 8 }),
    );

    expect(off).not.toContain("usepiececollisionvolumes");
    expect(on).toContain("usepiececollisionvolumes = true");
  });

  it("asks for piece selection only when the unit wants it", () => {
    const off = buildUnitDef(
      project("Probe", "probe"),
      bounds({ x: 40, z: 8 }),
    );
    const on = buildUnitDef(
      { ...project("Probe", "probe"), pieceSelection: true },
      bounds({ x: 40, z: 8 }),
    );

    expect(off).not.toContain("usepieceselectionvolumes");
    expect(on).toContain("usepieceselectionvolumes = true");
  });

  it("keeps the two piece switches independent of each other", () => {
    // The engine reads them in two different functions, and shot at piece by
    // piece while clicked as one box is a unit somebody meant to build.
    const shot = buildUnitDef(
      { ...project("Probe", "probe"), pieceCollision: true },
      bounds({ x: 40, z: 8 }),
    );
    const clicked = buildUnitDef(
      { ...project("Probe", "probe"), pieceSelection: true },
      bounds({ x: 40, z: 8 }),
    );

    expect(shot).not.toContain("usepieceselectionvolumes");
    expect(clicked).not.toContain("usepiececollisionvolumes");
  });

  it("still writes the unit's own volume when pieces do the hitting", () => {
    // It is still the selection shape and still the sphere an explosion
    // measures, so dropping it would break both.
    const lua = buildUnitDef(
      { ...project("Probe", "probe"), pieceCollision: true },
      bounds({ x: 40, y: 12, z: 88 }),
    );

    expect(lua).toContain('collisionvolumescales = "40 12 88"');
  });

  it("gives the same output for the same project, every time", () => {
    const doc = project("Cake Bot", "cakebot");

    expect(buildUnitDef(doc, bounds({ x: 32, z: 32 }))).toBe(
      buildUnitDef(doc, bounds({ x: 32, z: 32 })),
    );
  });

  it("ends with exactly one newline", () => {
    const lua = buildUnitDef(
      project("Cake Bot", "cakebot"),
      bounds({ x: 32, z: 32 }),
    );

    expect(lua.endsWith("\n")).toBe(true);
    expect(lua.endsWith("\n\n")).toBe(false);
  });

  /**
   * `UnitDef::IsBuilderUnit` is `builder && buildSpeed > 0 && buildDistance >
   * 0`, and `builder` is `&=`'d against it immediately after being read. So a
   * definition claiming `builder` without a work rate clears its own claim and
   * the unit is not a builder, with nothing said anywhere.
   */
  describe("builder keys", () => {
    /** A build arm is what says the unit builds. There is no separate switch,
     *  because the roles already carry the answer. */
    function withArm(role = "buildarm.arm"): LegoProject {
      const base = project("Con Bot", "conbot");
      return {
        ...base,
        pieces: [
          ...base.pieces,
          {
            id: "arm",
            name: "arm",
            parentId: base.rootPieceId,
            partId: null,
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            role,
          },
        ],
      };
    }

    it("writes nothing for a unit with no build arm on it", () => {
      const lua = buildUnitDef(project("Cake Bot"), bounds({ x: 32, z: 32 }));

      // The key, not the word: the file's own header says "unit builder".
      expect(lua).not.toContain("builder = ");
      expect(lua).not.toContain("workertime");
    });

    it("writes all three together, since one without the others is discarded", () => {
      const lua = buildUnitDef(withArm(), bounds({ x: 32, z: 32 }));

      expect(lua).toContain("builder = true");
      expect(lua).toContain("workertime = 100");
      expect(lua).toContain("builddistance = 128");
      expect(lua).toContain("canassist = true");
    });

    /** Any of the build roles, not just the arm: a unit can be nano points and
     *  a nozzle with no arm modelled between them. */
    it("counts a nano point or a nozzle as a build arm", () => {
      for (const role of [
        "buildarm.nano",
        "buildarm.nozzle",
        "buildarm.base",
      ]) {
        expect(buildUnitDef(withArm(role), bounds({ x: 8, z: 8 }))).toContain(
          "builder = true",
        );
      }
    });

    it("takes the numbers the unit carries over the defaults", () => {
      const lua = buildUnitDef(
        {
          ...withArm(),
          builder: { workerTime: 350, buildDistance: 420, canAssist: false },
        },
        bounds({ x: 32, z: 32 }),
      );

      expect(lua).toContain("workertime = 350");
      expect(lua).toContain("builddistance = 420");
      expect(lua).toContain("canassist = false");
    });

    /** A partial block is what a unit gets after one slider is touched, so the
     *  rest still has to come from the defaults rather than from nothing. */
    it("fills the rest from the defaults when only one is set", () => {
      const lua = buildUnitDef(
        { ...withArm(), builder: { workerTime: 250 } },
        bounds({ x: 32, z: 32 }),
      );

      expect(lua).toContain("workertime = 250");
      expect(lua).toContain("builddistance = 128");
    });

    describe("factory (#4254)", () => {
      const factory = (over: Partial<LegoProject> = {}) => ({
        ...withArm(),
        builder: { factory: true },
        ...over,
      });

      it("writes a yardMap sized to the footprint", () => {
        const def = legoUnitDef(factory(), bounds({ x: 96, z: 64 }));
        const x = def.footprintx as number;
        const z = def.footprintz as number;
        expect((def.yardMap as string).length).toBe(x * z);
      });

      it("writes nothing unless the choice is made", () => {
        const def = legoUnitDef(
          { ...withArm(), builder: {} },
          bounds({ x: 96, z: 64 }),
        );
        expect(def).not.toHaveProperty("yardMap");
      });

      it("writes nothing for a unit that moves", () => {
        const def = legoUnitDef(
          factory({ movement: { moveClass: "KBOT2", speed: 40 } }),
          bounds({ x: 96, z: 64 }),
        );
        expect(def).not.toHaveProperty("yardMap");
      });

      it("writes it in Lua beside the other builder keys", () => {
        const lua = buildUnitDef(factory(), bounds({ x: 32, z: 32 }));
        expect(lua).toMatch(/yardMap = "[oc]+"/);
      });
    });
  });
});

/**
 * The list a re-export updates (issue #3245). Every field the builder writes is
 * either one the build decides, and so on the list, or one written on the
 * first export only and named here, so a new field cannot slip in unclassified.
 */
describe("factoryYardmap", () => {
  it("walls the outer columns and opens the rest, as Balanced Annihilation's labs do", () => {
    expect(factoryYardmap(6, 6)).toBe("occcco".repeat(6));
    expect(factoryYardmap(8, 7)).toBe("occcccco".repeat(7));
  });

  it("is one letter per footprint step", () => {
    for (const [x, z] of [
      [1, 1],
      [2, 5],
      [3, 3],
      [12, 12],
    ])
      expect(factoryYardmap(x, z)).toHaveLength(x * z);
  });

  it("is all open when there is no room for walls", () => {
    expect(factoryYardmap(2, 3)).toBe("cccccc");
    expect(factoryYardmap(3, 1)).toBe("oco");
  });
});

describe("DERIVED_FIELDS", () => {
  const everything: LegoProject = {
    ...project("Con Bot", "conbot"),
    pieceCollision: true,
    pieceSelection: true,
    movement: {
      moveClass: "TANK2",
      speed: 60,
      turnRate: 500,
      reverseSpeed: 20,
      acceleration: 0.2,
      brakeRate: 0.4,
    },
  };
  everything.pieces = [
    ...everything.pieces,
    {
      id: "arm",
      name: "arm",
      parentId: everything.rootPieceId,
      partId: null,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      role: "buildarm.arm",
    },
  ];
  const totals = {
    health: 640,
    metal: 55,
    energy: 12,
    buildTime: 70,
    mass: 33,
  };
  const b = bounds({ x: 32, z: 48 });
  const slots = [{ name: "gun", maxangledif: 90, maindir: "0 0 1" }];
  const mobile = legoUnitDefWithHome(
    {
      ...everything,
      movement: { ...everything.movement, upDirSmoothing: 0.5 } as never,
    },
    b,
    "def",
    totals,
    slots,
  );
  const still = legoUnitDefWithHome(
    { ...everything, movement: undefined },
    b,
    "def",
    totals,
    slots,
    "coilbox_n.png",
  );

  const factory = legoUnitDefWithHome(
    {
      ...everything,
      movement: undefined,
      builder: { factory: true },
    },
    b,
    "def",
    totals,
    slots,
  );

  const gunship = legoUnitDefWithHome(
    {
      ...everything,
      movement: {
        moveClass: "",
        flies: "gunship",
        speed: 150,
        cruiseAltitude: 90,
        bankingAllowed: true,
      },
    },
    b,
    "def",
    totals,
    slots,
  );

  const plane = legoUnitDefWithHome(
    {
      ...everything,
      movement: {
        moveClass: "",
        flies: "plane",
        speed: 280,
        maxBank: 0.8,
        maxPitch: 0.45,
        maxAileron: 0.015,
        maxElevator: 0.01,
        maxRudder: 0.004,
      },
    },
    b,
    "def",
    totals,
    slots,
  );

  it("names every field the builder writes, or says why it is not there", () => {
    const written = new Set([
      ...Object.keys(plane),
      ...Object.keys(mobile),
      ...Object.keys(still),
      ...Object.keys(gunship),
      ...Object.keys(factory),
    ]);
    // `customparams` is a table the game reads whole, so only the keys inside
    // it that the build decides are on the list.
    const firstExportOnly = [...written].filter(
      (key) => !DERIVED_FIELDS.includes(key),
    );
    expect(firstExportOnly.sort()).toEqual(["customparams", "sightdistance"]);
    for (const key of Object.keys(mobile.customparams as object))
      expect(DERIVED_FIELDS).toContain(`customparams.${key}`);
  });

  it("names the wreck the export writes beside the unit (#3310)", () => {
    expect(mobile.corpse).toBe("conbot_dead");
    expect(DERIVED_FIELDS).toContain("corpse");
  });

  // Splinter Faction's death gadget drops `customparams.corpse` on a ship or a
  // heat kill, on top of the engine's `corpse` wreck. An empty name is one it
  // cannot create, so a built unit leaves one wreck (#4283).
  it("leaves Splinter Faction's death gadget no wreck of its own to drop", () => {
    expect(mobile.customparams).toMatchObject({ corpse: "" });
    expect(still.customparams).toMatchObject({ corpse: "" });
    expect(DERIVED_FIELDS).toContain("customparams.corpse");
  });

  it("names a normal map only when there is one (#7491)", () => {
    expect(defValue(still, "customparams.normaltex")).toBe(
      "unittextures/coilbox_n.png",
    );
    expect(mobile.customparams).not.toHaveProperty("normaltex");
  });

  it("lists only fields the builder can write", () => {
    for (const path of DERIVED_FIELDS)
      expect(
        defValue(mobile, path) ??
          defValue(still, path) ??
          defValue(gunship, path) ??
          defValue(plane, path) ??
          defValue(factory, path),
        path,
      ).toBeDefined();
  });
});

/**
 * Cakebot, tested in Metal Factions with legs, a walk cycle and no game of its
 * own, came out as a building with only a Repeat toggle (issue #4472).
 */
describe("a walker tested with no movement of its own", () => {
  const METAL_FACTIONS: GameMovementData = {
    moveDefs: [
      { name: "kbot2", footprintx: 2 },
      { name: "tank3", footprintx: 3 },
    ],
    units: {
      aven_runner: { canmove: true, movementclass: "kbot2", speed: 60 },
    },
  };
  const base = project("Cakebot", "cakebot_test");
  const cakebot: LegoProject = {
    ...base,
    pieces: [
      ...base.pieces,
      ...["leg.l1.thigh", "leg.l1.foot", "leg.r1.thigh", "leg.r1.foot"].map(
        (role, i) => ({
          ...base.pieces[0],
          id: `leg${i}`,
          name: `leg${i}`,
          parentId: base.rootPieceId,
          role,
        }),
      ),
    ],
    animations: [{ presetId: "walk.biped", params: {} }],
  };

  it("is written as a walker on the test game's class", () => {
    const def = legoUnitDef(
      {
        ...cakebot,
        movement: scratchMovement(cakebot, METAL_FACTIONS, "Metal Factions", 2),
      },
      bounds({ x: 32, z: 32 }),
    );
    expect(def.canmove).toBe(true);
    expect(def.movementclass).toBe("kbot2");
    expect(def.speed).toBe(60);
    expect(def).not.toHaveProperty("maxslope");
  });

  it("has no on and off of its own", () => {
    const def = legoUnitDef(
      {
        ...cakebot,
        movement: scratchMovement(cakebot, METAL_FACTIONS, "Metal Factions", 2),
      },
      bounds({ x: 32, z: 32 }),
    );
    expect(def).not.toHaveProperty("onoffable");
    expect(def).not.toHaveProperty("activatewhenbuilt");
    expect(def).not.toHaveProperty("activateWhenBuilt");
  });
});
