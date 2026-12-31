import { describe, expect, it, vi } from "vitest";
import { compileScenario, scenarioMissionValue } from "./compile";
import { newScenario } from "./create";
import { requiredRuntimeVersion } from "./gating";
import type { MapRooms } from "./mapRooms";
import { parseScenario, type Scenario } from "./model";
import { registryOptions, setStepParam } from "./pages/components/triggers";
import { describeIssue, isBlocking, validateMission } from "./validate";

vi.mock("./bindings", () => ({
  scenarioReadMission: vi.fn(),
  scenarioEvalMission: vi.fn(),
}));

/** Issue #7510: missions that open and shut the doors of an indoor map. */
const build = (over: Partial<Scenario> = {}): Scenario => ({
  ...newScenario("test"),
  ...over,
});
const trigger = (
  actions: Scenario["triggers"][number]["actions"],
  conditions: Scenario["triggers"][number]["conditions"]["conditions"] = [],
): Scenario["triggers"][number] => ({
  ...{ id: "t", name: "t", enabled: true, repeat: false },
  ...{ conditions: { op: "all", conditions }, actions },
});
const gate = { id: "gate", door: "d1", starts: "shut" as const };

describe("the doors of a scenario", () => {
  it("are kept through a save, and add nothing to one without any", () => {
    const scenario = build({ doors: [gate, { id: "field", door: "d2" }] });
    const read = parseScenario(JSON.parse(JSON.stringify(scenario)));
    expect(read?.doors).toEqual([gate, { id: "field", door: "d2" }]);
    const bare = parseScenario(JSON.parse(JSON.stringify(build())));
    expect(bare).not.toHaveProperty("doors");
    expect(compileScenario({ ...scenario, doors: [] })).toBe(
      compileScenario({ ...scenario, doors: undefined }),
    );
  });

  it("are refused without an id or a door, and lose a state that is none", () => {
    const read = (doors: unknown[]) => parseScenario({ ...build(), doors });
    expect(read([{ id: "gate" }])).toBeNull();
    expect(read([{ door: "d1" }])).toBeNull();
    expect(read([gate, gate])).toBeNull();
    expect(read([{ ...gate, starts: "ajar" }])?.doors).toEqual([
      { id: "gate", door: "d1" },
    ]);
  });

  it("are compiled with the door in the map and the state it starts in", () => {
    const lua = compileScenario(
      build({ doors: [gate, { id: "field", door: "d2" }] }),
    );
    expect(lua).toContain('{ id = "gate", door = "d1", starts = "shut" }');
    expect(lua).toContain('{ id = "field", door = "d2" }');
  });

  it("ask for runtime 26, and so does each type that names one", () => {
    expect(requiredRuntimeVersion(build({ doors: [gate] }))).toBe(26);
    const door = { door: "gate" };
    for (const type of ["open_door", "shut_door"])
      expect(
        requiredRuntimeVersion(
          build({ triggers: [trigger([{ type, params: door }])] }),
        ),
      ).toBe(26);
    expect(
      requiredRuntimeVersion(
        build({
          triggers: [trigger([], [{ type: "door_open", params: door }])],
        }),
      ),
    ).toBe(26);
  });

  it("are what a trigger picks from", () => {
    expect(registryOptions(build({ doors: [gate] }), "doorId")).toEqual([
      { value: "gate", label: "gate", description: "Shut" },
    ]);
    expect(registryOptions(build(), "doorId")).toEqual([]);
  });

  it("keep how a door shuts", () => {
    const scenario = build({
      doors: [gate],
      triggers: [trigger([{ type: "shut_door", params: { door: "gate" } }])],
    });
    const ref = { triggerId: "t", list: "actions", index: 0 } as const;
    const set = setStepParam(
      setStepParam(scenario, ref, "as", "barrier"),
      ref,
      "ifBlocked",
      "crush",
    );
    const read = parseScenario(JSON.parse(JSON.stringify(set)));
    expect(read?.triggers[0].actions[0].params).toEqual({
      ...{ door: "gate", as: "barrier", ifBlocked: "crush" },
    });
  });
});

describe("what is wrong with the doors of a mission", () => {
  /** Two rooms with a wall between them from 512 to 576, a door through it at 256 to 384, and a
   *  drop in the last column. */
  const rooms: MapRooms = {
    ...{ deformable: true, across: 16, down: 16 },
    rows: Array.from({ length: 16 }, (_, j) =>
      Array.from({ length: 16 }, (_, i) => {
        if (i === 15) return "dddd";
        return i === 8 && j !== 4 && j !== 5 ? "ssss" : "rrrr";
      }).join(""),
    ),
    doors: [
      {
        ...{ id: "d1", name: "Main gate", state: "open" },
        ...{ x1: 544, z1: 256, x2: 544, z2: 384 },
      },
      {
        ...{ id: "d2", state: "broken" },
        ...{ x1: 100, z1: 900, x2: 200, z2: 900 },
      },
    ],
  };
  const units = [
    { name: "armcom", mobile: true, footprintX: 2, footprintZ: 2 },
    { name: "store", mobile: false, footprintX: 4, footprintZ: 2 },
  ];
  const issuesOf = (over: Partial<Scenario>, map?: MapRooms | null) =>
    validateMission(
      scenarioMissionValue(build(over)),
      undefined,
      units,
      undefined,
      map,
    );
  const said = (over: Partial<Scenario>, map?: MapRooms | null) =>
    issuesOf(over, map)
      .filter(({ path }) => !path.startsWith("teams"))
      .map((issue) => describeIssue(issue));

  it("is a trigger that names one the mission does not have", () => {
    const triggers = [
      trigger([{ type: "open_door", params: { door: "gone" } }]),
    ];
    expect(said({ doors: [gate], triggers })).toEqual([
      'Trigger "t", action 1, door: no door called "gone"',
    ]);
  });

  it("is a door that the map does not have, once the map has been read", () => {
    const doors = [gate, { id: "other", door: "d9" }];
    expect(said({ doors })).toEqual([]);
    expect(said({ doors }, rooms)).toEqual([
      'Door "other", door: this door is not on the map',
    ]);
    expect(said({ doors }, null)).toHaveLength(2);
    expect(said({}, null)).toEqual([]);
  });

  it("is one that the mission moves and that cannot move", () => {
    const watched = { id: "gate", door: "d1" };
    const moved = {
      doors: [watched],
      triggers: [trigger([{ type: "shut_door", params: { door: "gate" } }])],
    };
    const fixed = { ...rooms, deformable: false };
    expect(said({ doors: [watched] }, fixed)).toEqual([]);
    expect(said(moved, rooms)).toEqual([]);
    expect(said(moved, fixed)).toEqual([
      'Door "gate": the ground of this map cannot change, so its doors do not move',
    ]);
    expect(said({ doors: [gate] }, fixed)).toHaveLength(1);
    const broken = [{ id: "wreck", door: "d2", starts: "open" as const }];
    expect(said({ doors: broken }, rooms)).toEqual([
      'Door "wreck": this door is broken on the map, so it does not move',
    ]);
  });

  it("is one with no leaves, which is an open way for good", () => {
    const gap = {
      ...rooms,
      doors: rooms.doors.map((door) => ({ ...door, moves: false })),
    };
    expect(said({ doors: [gate] }, gap)).toEqual([
      'Door "gate": this door has no leaves on the map, so it does not move',
    ]);
    expect(said({ doors: [{ id: "gate", door: "d1" }] }, gap)).toEqual([]);
  });

  describe("with a building", () => {
    const actor = (unitDef: string, x: number, z: number, facing = 0) => ({
      ...{ id: "a", unitDef, team: "p", pos: { x, z } },
      facing: facing as 0 | 1,
    });
    const about = (one: ReturnType<typeof actor>) =>
      issuesOf({ actors: [one] }, rooms).filter(({ path }) =>
        path.endsWith(".pos"),
      );
    const [wall, doorway] = [
      "this building stands in a wall or over a drop",
      'this building stands in the doorway of "Main gate", so that door cannot shut',
    ];

    it.each([
      ["in the middle of a wall", 544, 640, 0, wall],
      ["with its side in a wall", 488, 640, 0, wall],
      ["beside it", 480, 640, 0, null],
      ["beside it, but turned the narrow way", 496, 640, 1, null],
      ["over the drop", 960, 640, 0, wall],
      ["in the doorway", 544, 320, 0, doorway],
      ["in front of the doorway", 488, 320, 0, doorway],
      ["32 from its line", 480, 320, 0, null],
    ])("%s", (_, x, z, facing, message) => {
      const issues = about(actor("store", x, z, facing));
      expect(issues.map((issue) => issue.message)).toEqual(
        message === null ? [] : [message],
      );
      // The mission still plays.
      expect(issues.some(isBlocking)).toBe(false);
    });

    it("and not with a unit that walks, or with one of an unknown type", () => {
      expect(about(actor("armcom", 544, 320))).toEqual([]);
      expect(about(actor("nothing", 544, 320))).toEqual([]);
    });

    it("of a base", () => {
      const mission = {
        teams: { p: { team: 0 } },
        prefabs: [
          {
            ...{ id: "base", team: "p", origin: { x: 500, z: 300 } },
            buildings: [
              { def: "store", offset: { x: 44, z: 20 }, facing: 0 },
              { def: "store", offset: { x: -300, z: 20 }, facing: 0 },
            ],
          },
        ],
      };
      const issues = validateMission(
        ...([mission, undefined, units, undefined, rooms] as const),
      );
      expect(issues.map(({ path }) => path)).toEqual([
        'prefabs["base"].buildings[0].offset',
      ]);
      expect(issues[0].message).toBe(doorway);
    });
  });
});
