import { describe, expect, it } from "vitest";
import type { RuntimeMarker } from "./bindings";
import { newScenario } from "./create";
import {
  gatedCount,
  gateTarget,
  paletteGate,
  requiredRuntimeVersion,
} from "./gating";
import type { Scenario, TriggerStep } from "./model";
import {
  ACTION_TYPES,
  CONDITION_TYPES,
  typeRuntimeVersion,
} from "./triggerTypes";

const marker = (
  version: number,
  conditions: string[],
  actions: string[],
): RuntimeMarker => ({ version, schemaVersion: 1, conditions, actions });

/** Coilbox's own runtime, as `missions/runtime.lua` declares it. */
const coilbox = (version = 1): RuntimeMarker =>
  marker(version, Object.keys(CONDITION_TYPES), Object.keys(ACTION_TYPES));

const step = (type: string): TriggerStep => ({ type, params: {} });

function withTrigger(conditions: string[], actions: string[]): Scenario {
  const scenario = newScenario("test");
  return {
    ...scenario,
    triggers: [
      {
        id: "trigger-1",
        name: "trigger-1",
        enabled: true,
        repeat: false,
        conditions: { op: "all", conditions: conditions.map(step) },
        actions: actions.map(step),
      },
    ],
  };
}

describe("requiredRuntimeVersion", () => {
  it("is the first runtime for a scenario with no triggers", () => {
    expect(requiredRuntimeVersion(newScenario("empty"))).toBe(1);
  });

  /**
   * Issue #2205. A version is raised for a feature an older runtime would ignore
   * and play wrong. A trigger's name is not one: it never reaches the compiled
   * mission, so there is nothing there for a runtime to ignore, and a game that
   * vendored runtime 1 plays a renamed mission exactly as it played it before.
   */
  it("is not raised by a trigger having a name of its own", () => {
    const scenario = withTrigger(["time_elapsed"], ["victory"]);
    const renamed = {
      ...scenario,
      triggers: [{ ...scenario.triggers[0], name: "The gates open" }],
    };
    expect(requiredRuntimeVersion(renamed)).toBe(
      requiredRuntimeVersion(scenario),
    );
    expect(requiredRuntimeVersion(renamed)).toBe(1);
  });

  it("is the first runtime for every type the launch set shipped", () => {
    const launched = (types: Record<string, unknown>) =>
      Object.keys(types).filter((type) => typeRuntimeVersion(type) === 1);
    const scenario = withTrigger(
      launched(CONDITION_TYPES),
      launched(ACTION_TYPES),
    );
    expect(requiredRuntimeVersion(scenario)).toBe(1);
  });

  /**
   * Issue #812. A runtime behind 3 has no `release_group`, ignores it, and goes
   * on ordering the squad the mission handed the player.
   */
  it("is raised by an action a later runtime added", () => {
    expect(requiredRuntimeVersion(withTrigger([], ["release_group"]))).toBe(3);
    expect(typeRuntimeVersion("release_group")).toBe(3);
  });

  /**
   * Issue #3551. A runtime behind 8 has neither condition, so a lesson waiting
   * for the player to select a unit or give an order would wait for ever.
   */
  it("is raised by the two conditions that read what a player did", () => {
    expect(requiredRuntimeVersion(withTrigger(["unit_selected"], []))).toBe(8);
    expect(requiredRuntimeVersion(withTrigger(["command_given"], []))).toBe(8);
  });

  /**
   * Issue #3552. A runtime behind 9 has neither pause action and no
   * `dialogue_dismissed`, so a lesson would run on without pausing or wait for
   * ever on a dismissal that cannot come.
   */
  it("is raised by pausing and by waiting on a dismissed line", () => {
    expect(requiredRuntimeVersion(withTrigger([], ["pause_game"]))).toBe(9);
    expect(requiredRuntimeVersion(withTrigger([], ["unpause_game"]))).toBe(9);
    expect(
      requiredRuntimeVersion(withTrigger(["dialogue_dismissed"], [])),
    ).toBe(9);
  });

  /**
   * A runtime behind 9 reads past `hold` and takes the line down on its timer,
   * so only a line that is actually held asks for it.
   */
  it("is raised by a dialogue line that is held, and only by one", () => {
    const saying = (params: Record<string, string | boolean>): Scenario => {
      const scenario = withTrigger([], ["dialogue"]);
      scenario.triggers[0].actions[0].params = params;
      return scenario;
    };
    expect(requiredRuntimeVersion(saying({ line: "a", hold: true }))).toBe(9);
    expect(requiredRuntimeVersion(saying({ line: "a", hold: false }))).toBe(1);
    expect(requiredRuntimeVersion(saying({ line: "a" }))).toBe(1);
  });

  it("takes the highest version any type used needs", () => {
    const since = (type: string) =>
      ({ zone_held_for: 2, map_marker: 3 })[type] ?? 1;
    expect(
      requiredRuntimeVersion(
        withTrigger(["zone_held_for"], ["victory"]),
        since,
      ),
    ).toBe(2);
    expect(
      requiredRuntimeVersion(
        withTrigger(["zone_held_for"], ["map_marker"]),
        since,
      ),
    ).toBe(3);
  });

  it("reads every trigger, not just the first", () => {
    const since = (type: string) => (type === "map_marker" ? 4 : 1);
    const one = withTrigger(["var"], ["victory"]);
    const scenario: Scenario = {
      ...one,
      triggers: [
        one.triggers[0],
        { ...one.triggers[0], id: "trigger-2", actions: [step("map_marker")] },
      ],
    };
    expect(requiredRuntimeVersion(scenario, since)).toBe(4);
  });

  it("is not raised by a type a game extension declares", () => {
    expect(requiredRuntimeVersion(withTrigger(["sf_weather"], []))).toBe(1);
  });

  /**
   * Issue #827. Runtime 2 reads past the team and moves every player's camera,
   * so a co-op mission shows one side the ambush laid for the other.
   */
  describe("a scenario aiming a camera move or a marker at a team", () => {
    const withAction = (
      type: string,
      params: Record<string, unknown>,
    ): Scenario => {
      const scenario = withTrigger([], []);
      return {
        ...scenario,
        triggers: [
          {
            ...scenario.triggers[0],
            actions: [{ type, params: params as never }],
          },
        ],
      };
    };

    it("needs the runtime that reads the team", () => {
      expect(
        requiredRuntimeVersion(
          withAction("camera_pan", { pos: { x: 1, z: 1 }, team: "player" }),
        ),
      ).toBe(3);
      expect(
        requiredRuntimeVersion(
          withAction("map_marker", { pos: { x: 1, z: 1 }, team: "player" }),
        ),
      ).toBe(3);
    });

    it("is left on the first runtime when it names none", () => {
      expect(
        requiredRuntimeVersion(
          withAction("camera_pan", { pos: { x: 1, z: 1 }, seconds: 2 }),
        ),
      ).toBe(1);
    });

    it("is not raised by another action that happens to name a team", () => {
      expect(
        requiredRuntimeVersion(
          withAction("reveal_area", { zone: "gate", team: "player" }),
        ),
      ).toBe(1);
    });
  });

  /**
   * Issue #802. Runtime 2 reads past `uncontested` and answers the presence
   * question, so a hold an enemy army is standing in settles the objective.
   */
  describe("a scenario asking for an uncontested hold", () => {
    const withHold = (params: Record<string, unknown>): Scenario => {
      const scenario = withTrigger([], []);
      return {
        ...scenario,
        triggers: [
          {
            ...scenario.triggers[0],
            conditions: {
              op: "all",
              conditions: [{ type: "zone_held_for", params: params as never }],
            },
          },
        ],
      };
    };

    const hold = { zone: "keep", team: "player", seconds: 60 };

    it("needs the runtime that reads the flag", () => {
      expect(
        requiredRuntimeVersion(withHold({ ...hold, uncontested: true })),
      ).toBe(3);
    });

    it("is left on the first runtime when it asks for presence", () => {
      expect(requiredRuntimeVersion(withHold(hold))).toBe(1);
      // Written false is the question every runtime has always answered.
      expect(
        requiredRuntimeVersion(withHold({ ...hold, uncontested: false })),
      ).toBe(1);
    });
  });

  /**
   * Issue #878. Runtime 1 ignores a base building's id, and `unit_dead` on a
   * name it has never heard of holds from the first frame, so a scenario naming
   * a building has to be refused by an older game rather than half played.
   */
  describe("a scenario that names a base building", () => {
    const withBase = (target: string): Scenario => {
      const scenario = withTrigger([], []);
      return {
        ...scenario,
        blueprints: [
          {
            id: "keep-layout",
            name: "The keep",
            buildings: [{ def: "corlab", offset: { x: 0, z: 0 }, facing: 0 }],
          },
        ],
        bases: [
          {
            id: "keep",
            blueprint: "keep-layout",
            team: "player",
            origin: { x: 500, z: 500 },
            buildings: [{ id: "keep-lab" }],
          },
        ],
        triggers: [
          {
            ...scenario.triggers[0],
            conditions: {
              op: "all",
              conditions: [{ type: "unit_dead", params: { actor: target } }],
            },
          },
        ],
      };
    };

    it("needs the runtime that records which unit it became", () => {
      expect(requiredRuntimeVersion(withBase("keep-lab"))).toBe(2);
    });

    it("is left on the first runtime when nothing names one", () => {
      expect(requiredRuntimeVersion(withBase("some-actor"))).toBe(1);
    });

    it("counts a group ordered to guard one", () => {
      const scenario = withBase("some-actor");
      expect(
        requiredRuntimeVersion({
          ...scenario,
          groups: [
            {
              id: "keepers",
              team: "player",
              units: [{ def: "armpw", count: 1 }],
              pos: { x: 600, z: 600 },
              orders: [{ kind: "guard", target: "keep-lab" }],
              dormant: false,
            },
          ],
        }),
      ).toBe(2);
    });
  });

  /**
   * Issue #2164. Runtime 5 reads past every difficulty range, so it places the
   * hard-only turrets whatever the player picked and arms the hard-only
   * triggers with them. A scenario that gates anything has to be refused by a
   * game behind 6 rather than played at the wrong difficulty.
   */
  describe("a scenario that varies by difficulty", () => {
    const base = withTrigger([], []);
    const ranged = { difficulty: { atLeast: "hard" } } as const;

    it("is left where it was when nothing names a difficulty", () => {
      expect(requiredRuntimeVersion(base)).toBe(1);
    });

    it("needs the runtime that reads a range on a trigger", () => {
      expect(
        requiredRuntimeVersion({
          ...base,
          triggers: [{ ...base.triggers[0], ...ranged }],
        }),
      ).toBe(6);
    });

    it("needs it for a range on an actor", () => {
      expect(
        requiredRuntimeVersion({
          ...base,
          actors: [
            {
              id: "turret",
              unitDef: "corllt",
              team: "player",
              pos: { x: 100, z: 100 },
              facing: 0,
              ...ranged,
            },
          ],
        }),
      ).toBe(6);
    });

    it("needs it for a range on a group", () => {
      expect(
        requiredRuntimeVersion({
          ...base,
          groups: [
            {
              id: "second-wave",
              team: "enemy",
              units: [{ def: "armpw", count: 4 }],
              pos: { x: 600, z: 600 },
              orders: [],
              dormant: true,
              ...ranged,
            },
          ],
        }),
      ).toBe(6);
    });

    it("needs it for a range on a base", () => {
      expect(
        requiredRuntimeVersion({
          ...base,
          blueprints: [
            {
              id: "outpost",
              name: "Outpost",
              buildings: [{ def: "corllt", offset: { x: 0, z: 0 }, facing: 0 }],
            },
          ],
          bases: [
            {
              id: "north-outpost",
              blueprint: "outpost",
              team: "enemy",
              origin: { x: 500, z: 500 },
              buildings: [],
              ...ranged,
            },
          ],
        }),
      ).toBe(6);
    });
  });

  /**
   * Issue #900. Runtime 10 reads past the flag, so a garrison meant to hold its
   * post sets off on its orders at the first frame.
   */
  describe("a group that starts asleep", () => {
    const group = {
      id: "post",
      team: "enemy",
      units: [{ def: "armpw", count: 2 }],
      pos: { x: 600, z: 600 },
      orders: [],
      dormant: false,
    };

    it("needs runtime 11", () => {
      expect(
        requiredRuntimeVersion({
          ...withTrigger([], []),
          groups: [{ ...group, startsAsleep: true }],
        }),
      ).toBe(11);
    });

    it("asks for nothing when no group holds at the start", () => {
      const base = withTrigger([], []);
      expect(requiredRuntimeVersion({ ...base, groups: [group] })).toBe(
        requiredRuntimeVersion(base),
      );
      // A dormant group is asleep whenever it is placed, on any runtime.
      expect(
        requiredRuntimeVersion({
          ...base,
          groups: [{ ...group, dormant: true, startsAsleep: true }],
        }),
      ).toBe(requiredRuntimeVersion(base));
    });
  });

  /**
   * Issue #5292. A runtime behind 14 has no `group_dead`, and reads past a
   * `group` or `all` on a count and answers for every unit instead.
   */
  describe("a condition about a group", () => {
    const only = (type: string, params: TriggerStep["params"]): Scenario => {
      const scenario = withTrigger([], []);
      return {
        ...scenario,
        triggers: [
          {
            ...scenario.triggers[0],
            conditions: { op: "all", conditions: [{ type, params }] },
          },
        ],
      };
    };

    it("asks for 14 when group_dead is used", () => {
      expect(requiredRuntimeVersion(withTrigger(["group_dead"], []))).toBe(14);
    });

    it("asks for 14 when a zone or count names a group", () => {
      expect(
        requiredRuntimeVersion(
          only("units_in_zone", { zone: "gate", group: "convoy" }),
        ),
      ).toBe(14);
      expect(
        requiredRuntimeVersion(only("unit_count", { group: "convoy" })),
      ).toBe(14);
    });

    it("asks for 14 when a zone wants all, but not for all set to false", () => {
      expect(
        requiredRuntimeVersion(
          only("units_in_zone", { zone: "gate", group: "convoy", all: true }),
        ),
      ).toBe(14);
      expect(
        requiredRuntimeVersion(
          only("units_in_zone", { zone: "gate", all: false }),
        ),
      ).toBe(1);
    });

    it("asks for nothing from the same conditions without the group", () => {
      expect(
        requiredRuntimeVersion(
          only("units_in_zone", { zone: "gate", team: "player" }),
        ),
      ).toBe(1);
      expect(
        requiredRuntimeVersion(only("unit_count", { team: "player" })),
      ).toBe(1);
    });
  });

  /**
   * Issue #5293. A runtime behind 15 reads past `exceptDefs` and counts the
   * units it names.
   */
  describe("a count that leaves unit types out", () => {
    const only = (type: string, params: TriggerStep["params"]): Scenario => {
      const scenario = withTrigger([], []);
      return {
        ...scenario,
        triggers: [
          {
            ...scenario.triggers[0],
            conditions: { op: "all", conditions: [{ type, params }] },
          },
        ],
      };
    };

    it("asks for 15 on either condition", () => {
      expect(
        requiredRuntimeVersion(
          only("units_in_zone", { zone: "gate", exceptDefs: ["armdrag"] }),
        ),
      ).toBe(15);
      expect(
        requiredRuntimeVersion(
          only("unit_count", { team: "player", exceptDefs: ["armdrag"] }),
        ),
      ).toBe(15);
    });

    it("asks for nothing once the list has been emptied", () => {
      expect(
        requiredRuntimeVersion(
          only("units_in_zone", { zone: "gate", exceptDefs: [] }),
        ),
      ).toBe(1);
    });
  });

  /**
   * Issue #5295. A runtime behind 16 reads past `onBecomingTrue` and fires on
   * every pass the conditions hold.
   */
  it("asks for 16 for a trigger that fires as its conditions become true", () => {
    const scenario = withTrigger([], []);
    const flagged: Scenario = {
      ...scenario,
      triggers: [
        { ...scenario.triggers[0], repeat: true, onBecomingTrue: true },
      ],
    };
    expect(requiredRuntimeVersion(flagged)).toBe(16);
    expect(
      requiredRuntimeVersion({
        ...scenario,
        triggers: [{ ...scenario.triggers[0], repeat: true }],
      }),
    ).toBe(1);
  });

  /**
   * Issue #5296. A runtime behind 20 reads past `latched` and asks what is true
   * now.
   */
  it("asks for 20 for a condition that has happened", () => {
    const scenario = withTrigger(["unit_dead"], []);
    const [trigger] = scenario.triggers;
    const marked = (latched: boolean): Scenario => ({
      ...scenario,
      triggers: [
        {
          ...trigger,
          conditions: {
            op: "all",
            conditions: [{ ...trigger.conditions.conditions[0], latched }],
          },
        },
      ],
    });
    expect(requiredRuntimeVersion(marked(true))).toBe(20);
    expect(requiredRuntimeVersion(marked(false))).toBe(1);
  });

  /**
   * Issue #5294. A runtime behind 21 ignores the saved values, so only a
   * scenario that marks a var asks for it.
   */
  it("asks for 21 for a persistent var, and only then", () => {
    const scenario = withTrigger(["unit_dead"], []);
    const declared: Scenario = { ...scenario, vars: { rescued: 0 } };
    expect(requiredRuntimeVersion(declared)).toBe(1);
    expect(
      requiredRuntimeVersion({ ...declared, persistentVars: ["rescued"] }),
    ).toBe(21);
  });

  /**
   * Issue #5845. A runtime behind 23 leaves a unit at its facing, so only a
   * scenario with a unit turned to an angle that is not a quarter asks for it.
   */
  it("asks for 23 for a unit turned to any angle, and only then", () => {
    const scenario = withTrigger(["unit_dead"], []);
    const unit = {
      id: "u1",
      unitDef: "armpw",
      team: "p1",
      pos: { x: 10, z: 20 },
      facing: 1 as const,
    };
    expect(requiredRuntimeVersion({ ...scenario, actors: [unit] })).toBe(1);
    expect(
      requiredRuntimeVersion({
        ...scenario,
        actors: [{ ...unit, facing: 0, heading: 0.6545 }],
      }),
    ).toBe(23);
  });

  /**
   * Issue #5841. A runtime behind 22 reads past the features list, so only a
   * scenario that places one asks for it.
   */
  it("asks for 22 for a placed feature, and only then", () => {
    const scenario = withTrigger(["unit_dead"], []);
    expect(requiredRuntimeVersion({ ...scenario, features: [] })).toBe(1);
    expect(
      requiredRuntimeVersion({
        ...scenario,
        features: [
          {
            id: "rock",
            featureDef: "rock1",
            pos: { x: 10, z: 20 },
            heading: 0,
          },
        ],
      }),
    ).toBe(22);
  });

  /**
   * Issue #5298. A runtime behind 17 has no `unit_attacked`, so it reports it
   * once and the condition never holds.
   */
  it("asks for 17 when unit_attacked is used", () => {
    expect(requiredRuntimeVersion(withTrigger(["unit_attacked"], []))).toBe(17);
  });

  /**
   * Issue #5252. A runtime behind 13 finds no engine team number on the neutral
   * team and drops it with everything placed for it.
   */
  describe("a neutral team", () => {
    it("asks for 13", () => {
      expect(
        requiredRuntimeVersion({
          ...withTrigger([], []),
          neutral: { color: [1, 1, 1] },
        }),
      ).toBe(13);
    });

    it("asks for nothing more without one", () => {
      expect(requiredRuntimeVersion(withTrigger([], []))).toBe(1);
    });
  });

  /**
   * Issue #903. A runtime behind 12 reports a hunt as an order it does not know,
   * and the group stands still.
   */
  describe("a group hunting a participant", () => {
    const hunter = {
      id: "hunters",
      team: "ai",
      units: [{ def: "armpw", count: 1 }],
      pos: { x: 1, z: 1 },
      dormant: false,
    };

    it("asks for 12 when a group starts on the order", () => {
      expect(
        requiredRuntimeVersion({
          ...withTrigger([], []),
          groups: [{ ...hunter, orders: [{ kind: "hunt", team: "player" }] }],
        }),
      ).toBe(12);
    });

    it("asks for 12 when a give_orders carries it", () => {
      const base = withTrigger([], []);
      expect(
        requiredRuntimeVersion({
          ...base,
          triggers: base.triggers.map((trigger) => ({
            ...trigger,
            actions: [
              {
                type: "give_orders",
                params: {
                  group: "hunters",
                  orders: [{ kind: "hunt", team: "player" }],
                },
              },
            ],
          })),
        }),
      ).toBe(12);
    });

    it("asks for nothing when a document has no hunt in it", () => {
      const base = withTrigger([], []);
      expect(
        requiredRuntimeVersion({
          ...base,
          groups: [{ ...hunter, orders: [{ kind: "attack", target: "a1" }] }],
        }),
      ).toBe(requiredRuntimeVersion(base));
    });
  });

  /**
   * Issue #4799. Runtime 9 reads past a base's terrain and its dormancy, so it
   * places a walled base with no walls and a dormant base at the start.
   */
  describe("a base with terrain changes or waiting for a trigger", () => {
    const blueprint = {
      id: "outpost",
      name: "Outpost",
      buildings: [
        { def: "corllt", offset: { x: 0, z: 0 }, facing: 0 as const },
      ],
    };
    const placed = {
      id: "north-outpost",
      blueprint: "outpost",
      team: "enemy",
      origin: { x: 500, z: 500 },
      buildings: [],
    };

    it("needs runtime 10 for a base whose blueprint changes the ground", () => {
      expect(
        requiredRuntimeVersion({
          ...withTrigger([], []),
          blueprints: [
            {
              ...blueprint,
              terrain: [
                {
                  kind: "raise",
                  shape: "wall",
                  points: [
                    { x: 0, z: 0 },
                    { x: 64, z: 0 },
                  ],
                  height: 40,
                  before: 0,
                },
              ],
            },
          ],
          bases: [placed],
        }),
      ).toBe(10);
    });

    it("needs runtime 10 for a dormant base", () => {
      expect(
        requiredRuntimeVersion({
          ...withTrigger([], []),
          blueprints: [blueprint],
          bases: [{ ...placed, dormant: true }],
        }),
      ).toBe(10);
    });

    it("asks for nothing more for a plain base", () => {
      expect(
        requiredRuntimeVersion({
          ...withTrigger([], []),
          blueprints: [blueprint],
          bases: [placed],
        }),
      ).toBe(1);
    });
  });

  /**
   * Issue #808. Runtime 2 reads `{ var = "quota" }` as no number at all and
   * compares against zero, so "kills reached the quota" holds from the first
   * frame and "add the bonus" adds nothing.
   */
  describe("a scenario reading a number out of a var", () => {
    const withValue = (value: unknown): Scenario => {
      const scenario = withTrigger([], []);
      return {
        ...scenario,
        triggers: [
          {
            ...scenario.triggers[0],
            actions: [
              {
                type: "add_var",
                params: { name: "score", value } as never,
              },
            ],
          },
        ],
      };
    };

    it("needs the runtime that reads one", () => {
      expect(requiredRuntimeVersion(withValue({ var: "bonus" }))).toBe(3);
    });

    it("is left on the first runtime when the number is written out", () => {
      expect(requiredRuntimeVersion(withValue(5))).toBe(1);
    });

    it("finds one inside a condition too", () => {
      const scenario = withTrigger([], []);
      expect(
        requiredRuntimeVersion({
          ...scenario,
          triggers: [
            {
              ...scenario.triggers[0],
              conditions: {
                op: "all",
                conditions: [
                  {
                    type: "var",
                    params: {
                      name: "kills",
                      op: "gte",
                      value: { var: "quota" },
                    } as never,
                  },
                ],
              },
            },
          ],
        }),
      ).toBe(3);
    });

    it("finds one a game extension buried in a list", () => {
      expect(
        requiredRuntimeVersion(withValue([{ var: "bonus" }] as never)),
      ).toBe(3);
    });
  });
});

describe("gateTarget", () => {
  const installed = marker(1, ["var"], []);
  const available = marker(2, ["var", "zone_held_for"], []);

  it("measures an adopted game against its own runtime", () => {
    expect(gateTarget("adopted", installed, available)).toEqual({
      installed,
      available,
    });
  });

  it("measures the mutator route against the runtime coilbox ships", () => {
    expect(gateTarget("mutator", installed, available)).toEqual({
      installed: available,
      available,
    });
  });

  it("measures nothing when the route is not known yet", () => {
    expect(gateTarget(null, installed, available)).toEqual({
      installed: null,
      available,
    });
  });
});

describe("paletteGate", () => {
  it("stops nothing when the target runs everything coilbox ships", () => {
    const gate = paletteGate({ installed: coilbox(), available: coilbox() });
    expect(gatedCount(gate)).toBe(0);
  });

  it("names the version that adds a type the game is behind on", () => {
    const installed = marker(
      1,
      Object.keys(CONDITION_TYPES).filter((c) => c !== "zone_held_for"),
      Object.keys(ACTION_TYPES).filter((a) => a !== "map_marker"),
    );
    const gate = paletteGate({ installed, available: coilbox(2) });
    expect(gate.conditions).toEqual({ zone_held_for: "Needs runtime 2" });
    expect(gate.actions).toEqual({ map_marker: "Needs runtime 2" });
  });

  it("does not name a version a game running ahead would go back to", () => {
    const installed = marker(
      3,
      Object.keys(CONDITION_TYPES).filter((c) => c !== "var"),
      Object.keys(ACTION_TYPES),
    );
    const gate = paletteGate({ installed, available: coilbox(2) });
    expect(gate.conditions).toEqual({ var: "Not in this game's runtime" });
    expect(gate.actions).toEqual({});
  });

  it("leaves types the game has and coilbox does not out of the gate", () => {
    const installed = marker(
      2,
      [...Object.keys(CONDITION_TYPES), "sf_weather"],
      Object.keys(ACTION_TYPES),
    );
    const gate = paletteGate({ installed, available: coilbox(1) });
    expect(gatedCount(gate)).toBe(0);
    expect(gate.conditions.sf_weather).toBeUndefined();
  });

  it("passes a type the game declares and coilbox's marker does not", () => {
    const installed = coilbox(1);
    const available = marker(1, ["var"], ["victory"]);
    const gate = paletteGate({ installed, available });
    expect(gatedCount(gate)).toBe(0);
  });

  it("stops nothing when there is no target runtime to measure", () => {
    expect(paletteGate({ installed: null, available: coilbox() })).toEqual({
      conditions: {},
      actions: {},
    });
  });

  it("greys every type when the target declares none of them", () => {
    const gate = paletteGate({
      installed: marker(1, [], []),
      available: coilbox(2),
    });
    expect(gatedCount(gate)).toBe(
      Object.keys(CONDITION_TYPES).length + Object.keys(ACTION_TYPES).length,
    );
    expect(gate.conditions.var).toBe("Needs runtime 2");
  });
});
