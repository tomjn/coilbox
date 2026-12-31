/**
 * The launch capability table: the condition and action types the coilbox
 * mission runtime implements at runtime version 1, and the parameters each one
 * takes.
 *
 * This is a *table*, not a set of hand-written interfaces, because trigger types
 * are open-ended by design. A game may ship `missions/extensions.lua` declaring
 * its own condition and action types, which coilbox has never heard of and must
 * still store faithfully (see the design spec's "Game extensions"). So the
 * parser validates a known type against its entry here and passes an unknown
 * type through untouched, and the editor builds its palette from this table
 * intersected with what the installed runtime declares.
 *
 * The `kind` of each parameter also says which parameters are cross-references.
 * Every `*Id` kind (and `varName`) holds a string id that the compile-time
 * validator resolves against the matching scenario registry. This file is the
 * single place that knowledge lives.
 */

import { i18n, type MessageDescriptor } from "@lingui/core";
import { msg, t } from "@lingui/core/macro";

/**
 * What a trigger parameter holds. The id kinds are string cross-references:
 * `zoneId` → `Scenario.zones`, `actorId` → `actors`, `groupId` → `groups`,
 * `baseId` → `bases`, `featureId` → `features`, `doorId` → `doors`,
 * `triggerId` → `triggers`, `objectiveId` → `objectives`, `dialogueId` →
 * `dialogue`, `teamId` → a `setup.participants` id (and `Scenario.teams` key),
 * `varName` → a `Scenario.vars` key.
 *
 * `amount` is a number the author may name a var for instead: it holds either
 * the number or `{ var: name }`, and the runtime reads the var out of the same
 * table `varName` names one in (issue #808).
 *
 * A list rather than a bare union, because a game's `missions/extensions.lua`
 * names a kind as a string and `extensions.ts` has to check that it is one.
 */
export const PARAM_KINDS = [
  "string",
  "number",
  "amount",
  "boolean",
  "strings",
  "point",
  "orders",
  "enum",
  "zoneId",
  "actorId",
  "groupId",
  "baseId",
  "featureId",
  "doorId",
  "triggerId",
  "objectiveId",
  "dialogueId",
  "teamId",
  "varName",
] as const;

export type ParamKind = (typeof PARAM_KINDS)[number];

export interface ParamSpec {
  kind: ParamKind;
  /** Absent from the stored params is fine, and the runtime applies its default. */
  optional?: boolean;
  /** The allowed strings, for `kind: "enum"`. */
  values?: readonly string[];
  /**
   * What the editor calls this parameter, in place of its schema key. Absent
   * falls back to the key itself, which is today's behaviour and what a game's
   * own `missions/extensions.lua` gets until it declares one (issue #2274).
   */
  label?: string;
  /**
   * The number the runtime substitutes when this optional number is left out,
   * shown in the placeholder as "default 1" rather than the bare word
   * "default". Only set where the runtime actually puts a fixed number back
   * in: `min` and `max` mean unbounded when left out, which is not this.
   * For `kind: "enum"` it is the one of `values` that the runtime takes.
   */
  default?: number | string;
}

/**
 * A table of strings that is translated when it is read rather than when the
 * module loads, so it follows the Language picker. The values are the English
 * source in tests and dev, like `lazyText`, and stay `Record<string, string>`
 * for every caller that already reads one.
 */
function resolvedOnRead(
  messages: Record<string, MessageDescriptor>,
): Record<string, string> {
  const table: Record<string, string> = {};
  for (const [key, descriptor] of Object.entries(messages)) {
    Object.defineProperty(table, key, {
      enumerable: true,
      get: () => i18n._(descriptor),
    });
  }
  return table;
}

/** The parameters one condition or action type takes, keyed by parameter name. */
export type TypeSpec = Record<string, ParamSpec>;

/**
 * A parameter that holds a unit type, which is picked from the game's units
 * rather than typed. The table calls these plain strings because the runtime
 * does, so the name is what says a unit belongs in them.
 *
 * Here rather than beside the picker that reads it, because the validator asks
 * the same question of the compiled file (issue #908) and two answers to it
 * would drift.
 */
export function isUnitDefParam(name: string): boolean {
  return ["unitDef", "unitDefs", "exceptDefs", "attackerDefs"].includes(name);
}

/** Comparisons a `var` condition can make. */
export const VAR_OPS = ["eq", "ne", "lt", "lte", "gt", "gte"] as const;

/**
 * The orders a `command_given` condition can name. Each is the engine's own
 * name for the command, lower case, which the runtime looks up in the engine's
 * `CMD` table. `build` is the exception: a build order has no one command id,
 * so the runtime reads it as "any build order".
 */
export const GIVEN_COMMANDS = [
  "move",
  "attack",
  "fight",
  "patrol",
  "guard",
  "stop",
  "wait",
  "repair",
  "reclaim",
  "resurrect",
  "capture",
  "load_units",
  "unload_units",
  "build",
] as const;

/** What a door shuts with: its leaves, or a barrier that units see through. */
export const DOOR_SHUTS = ["leaf", "barrier"] as const;

/** What a door does when something stands in its way as it shuts. */
export const DOOR_BLOCKED = ["wait", "crush"] as const;

/** Conditions the runtime implements at runtime version 1. */
export const CONDITION_TYPES: Record<string, TypeSpec> = {
  units_in_zone: {
    zone: { kind: "zoneId" },
    team: { kind: "teamId", optional: true },
    /** Count only this group's living units, whoever owns them now (issue #5292). */
    group: { kind: "groupId", optional: true },
    /** With a group: hold only while every living unit of it is in the zone. */
    all: {
      kind: "boolean",
      optional: true,
      get label() {
        return t`every unit of the group`;
      },
    },
    unitDefs: {
      kind: "strings",
      optional: true,
      get label() {
        return t`unit types`;
      },
    },
    /** Types never counted, even ones `unitDefs` names (issue #5293). */
    exceptDefs: {
      kind: "strings",
      optional: true,
      get label() {
        return t`except unit types`;
      },
    },
    min: {
      kind: "number",
      optional: true,
      get label() {
        return t`at least`;
      },
    },
    max: {
      kind: "number",
      optional: true,
      get label() {
        return t`at most`;
      },
    },
  },
  unit_count: {
    /** Required unless a group is given, which `REQUIRES_ONE_OF` says. */
    team: { kind: "teamId", optional: true },
    /** Count only this group's living units, whoever owns them now (issue #5292). */
    group: { kind: "groupId", optional: true },
    unitDefs: {
      kind: "strings",
      optional: true,
      get label() {
        return t`unit types`;
      },
    },
    /** Types never counted, even ones `unitDefs` names (issue #5293). */
    exceptDefs: {
      kind: "strings",
      optional: true,
      get label() {
        return t`except unit types`;
      },
    },
    min: {
      kind: "number",
      optional: true,
      get label() {
        return t`at least`;
      },
    },
    max: {
      kind: "number",
      optional: true,
      get label() {
        return t`at most`;
      },
    },
  },
  unit_dead: {
    actor: { kind: "actorId" },
  },
  /**
   * A placed feature reclaimed, destroyed any other way, or gone for any
   * reason, a resurrection and a feature never placed included (issue #5846).
   */
  feature_reclaimed: {
    feature: {
      kind: "featureId",
      get label() {
        return t`placed feature`;
      },
    },
  },
  feature_destroyed: {
    feature: {
      kind: "featureId",
      get label() {
        return t`placed feature`;
      },
    },
  },
  feature_gone: {
    feature: {
      kind: "featureId",
      get label() {
        return t`placed feature`;
      },
    },
  },
  /**
   * Holds while units can pass a door of the map, so for a broken one too. A
   * door on its way is still what it was until they can (issue #7510).
   */
  door_open: { door: { kind: "doorId" } },
  /**
   * Holds once every unit in a group has died. False until the group has been on
   * the map, so a wave waiting for its spawn is not dead (issue #5292).
   */
  group_dead: {
    group: { kind: "groupId" },
  },
  unit_health_below: {
    actor: { kind: "actorId" },
    /** Fraction of maximum health, 0 to 1. */
    fraction: {
      kind: "number",
      get label() {
        return t`health fraction`;
      },
    },
  },
  /**
   * Holds once the actor, or any unit of the group, has taken damage from
   * another unit since the trigger was armed, or since it last fired (issue
   * #5298). Damage with no attacker, such as a fall, does not count.
   */
  unit_attacked: {
    /** One of the two is required, which `REQUIRES_ONE_OF` says. */
    actor: {
      kind: "actorId",
      optional: true,
      get label() {
        return t`placed unit`;
      },
    },
    /** Takes the place of the actor. */
    group: { kind: "groupId", optional: true },
    /** Whose hits count. Absent means anybody's. */
    attackerTeam: {
      kind: "teamId",
      optional: true,
      get label() {
        return t`attacking team`;
      },
    },
    attackerDefs: {
      kind: "strings",
      optional: true,
      get label() {
        return t`attacking unit types`;
      },
    },
  },
  unit_built: {
    team: { kind: "teamId" },
    unitDef: {
      kind: "string",
      get label() {
        return t`unit type`;
      },
    },
    // Matches the runtime's own fallback in coilbox_unit_conditions.lua.
    count: { kind: "number", optional: true, default: 1 },
  },
  unit_captured: {
    actor: { kind: "actorId" },
    /** The capturing team. Absent means any. */
    team: {
      kind: "teamId",
      optional: true,
      get label() {
        return t`capturing team`;
      },
    },
  },
  /**
   * Holds while a player has a unit selected. With no unit type and no placed
   * unit it is any unit at all, and with both it is that placed unit.
   *
   * A selection lives on the player's own client, so the runtime carries it to
   * the synced half in a message the server relays (issue #3551).
   */
  unit_selected: {
    /** Whose selection. Absent means any player's. */
    team: { kind: "teamId", optional: true },
    unitDef: {
      kind: "string",
      optional: true,
      get label() {
        return t`unit type`;
      },
    },
    actor: {
      kind: "actorId",
      optional: true,
      get label() {
        return t`placed unit`;
      },
    },
  },
  /**
   * Holds once a player has given an order since the trigger was armed, or
   * since it last fired. With no command it is any order. A unit type asks for
   * an order to build that type, whatever the command says.
   */
  command_given: {
    /** Whose order. Absent means any player's. */
    team: { kind: "teamId", optional: true },
    command: { kind: "enum", values: GIVEN_COMMANDS, optional: true },
    unitDef: {
      kind: "string",
      optional: true,
      get label() {
        return t`unit to build`;
      },
    },
  },
  /**
   * Holds once a player has clicked away a line the mission held on screen,
   * since the trigger was armed or since it last fired. It is how a lesson
   * carries on after the player has read an instruction (issue #3552).
   */
  dialogue_dismissed: {
    line: {
      kind: "dialogueId",
      get label() {
        return t`dialogue line`;
      },
    },
  },
  time_elapsed: {
    seconds: { kind: "number" },
  },
  var: {
    name: {
      kind: "varName",
      get label() {
        return t`variable`;
      },
    },
    op: {
      kind: "enum",
      values: VAR_OPS,
      get label() {
        return t`comparison`;
      },
    },
    /** A number, or another var to compare against: "kills reached the quota"
     *  when the quota is itself a var (issue #808). */
    value: { kind: "amount" },
  },
  zone_held_for: {
    zone: { kind: "zoneId" },
    team: { kind: "teamId" },
    seconds: { kind: "number" },
    /**
     * Break the hold while anyone the team is not allied with is standing in
     * the zone, so "hold the keep" is not satisfied by a scout parked in a
     * keep an enemy army is also sitting in (issue #802). Gaia is not anyone.
     */
    uncontested: {
      kind: "boolean",
      optional: true,
      get label() {
        return t`uncontested only`;
      },
    },
  },
};

/** Actions the runtime implements at runtime version 1. */
export const ACTION_TYPES: Record<string, TypeSpec> = {
  spawn_group: { group: { kind: "groupId" } },
  wake_group: { group: { kind: "groupId" } },
  give_orders: {
    group: { kind: "groupId" },
    orders: { kind: "orders" },
  },
  gift_units: {
    group: { kind: "groupId" },
    team: { kind: "teamId" },
  },
  /** Stop ordering a group. The units stay on the map and stay whoever's they
   *  are: this is the mission letting go, not a transfer (issue #812). */
  release_group: { group: { kind: "groupId" } },
  set_var: {
    name: {
      kind: "varName",
      get label() {
        return t`variable`;
      },
    },
    value: { kind: "amount" },
  },
  /** Move a var by a number, or by what another var holds: "add the bonus to
   *  the score" (issue #808). */
  add_var: {
    name: {
      kind: "varName",
      get label() {
        return t`variable`;
      },
    },
    value: {
      kind: "amount",
      get label() {
        return t`amount`;
      },
    },
  },
  enable_trigger: { trigger: { kind: "triggerId" } },
  disable_trigger: { trigger: { kind: "triggerId" } },
  complete_objective: { objective: { kind: "objectiveId" } },
  fail_objective: { objective: { kind: "objectiveId" } },
  /**
   * `hold` keeps the line on the panel until the player clicks it away, where
   * a line otherwise leaves when its reading time is up (issue #3552).
   */
  dialogue: {
    line: { kind: "dialogueId" },
    hold: {
      kind: "boolean",
      optional: true,
      get label() {
        return t`wait for the player`;
      },
    },
  },
  /** A sound file beside the compiled mission, by name. */
  play_sound: { sound: { kind: "string" } },
  reveal_area: {
    zone: { kind: "zoneId" },
    team: { kind: "teamId", optional: true },
    seconds: { kind: "number", optional: true },
  },
  unlock_unit: {
    unitDef: {
      kind: "string",
      get label() {
        return t`unit type`;
      },
    },
    team: { kind: "teamId", optional: true },
  },
  /** Whose camera moves, and whose map gets the label. Absent means everyone,
   *  which is what a single player scenario wants (issue #827). */
  camera_pan: {
    pos: {
      kind: "point",
      get label() {
        return t`position`;
      },
    },
    // Matches M.DEFAULT_PAN_SECONDS in coilbox_view.lua.
    seconds: { kind: "number", optional: true, default: 1 },
    team: { kind: "teamId", optional: true },
  },
  map_marker: {
    pos: {
      kind: "point",
      get label() {
        return t`position`;
      },
    },
    text: { kind: "string", optional: true },
    team: { kind: "teamId", optional: true },
  },
  /** Ends the mission. Absent team means the human player's team. */
  victory: { team: { kind: "teamId", optional: true } },
  defeat: { team: { kind: "teamId", optional: true } },
  /**
   * Call a function the game already has, by name.
   *
   * A name and not a body. A mission is data the runtime reads out of an
   * archive, so a function written into a scenario would be source code
   * arriving from wherever the scenario came from and running in synced Lua.
   * Naming one the game shipped keeps what runs the game's, which is the same
   * line `missions/extensions.lua` draws.
   *
   * Dotted, because what a game has to offer lives on `GG` rather than loose in
   * a global: `GG.MyGame.StartTheStorm`.
   */
  call_lua: {
    func: {
      kind: "string",
      get label() {
        return t`function name`;
      },
    },
  },
  /**
   * Tell one of the mission's units to build something.
   *
   * `pos` is where it goes, for a construction unit. A factory has nowhere to
   * put a building, so leaving the position out queues the unit in the factory
   * instead, which is the same order with the same shape.
   */
  build_unit: {
    builder: {
      kind: "actorId",
      get label() {
        return t`builder`;
      },
    },
    unitDef: {
      kind: "string",
      get label() {
        return t`unit type`;
      },
    },
    pos: {
      kind: "point",
      optional: true,
      get label() {
        return t`where to build it`;
      },
    },
    facing: { kind: "number", optional: true, default: 0 },
    // Matches M.DEFAULT_BUILD_COUNT in coilbox_groups.lua.
    count: {
      kind: "number",
      optional: true,
      default: 1,
      get label() {
        return t`how many`;
      },
    },
  },
  /**
   * Move a team's bank once: a gift when the number is positive, a drain when
   * it is negative.
   *
   * Both halves are optional, so "take 1000 energy" is one field rather than a
   * zero the author has to write beside it.
   */
  give_resources: {
    team: { kind: "teamId" },
    metal: { kind: "amount", optional: true },
    energy: { kind: "amount", optional: true },
  },
  /**
   * What a team is paid from now on, per second, replacing whatever it was
   * being paid. Negative is a continuous drain, which is how a mission bleeds a
   * team rather than emptying it in one go.
   */
  set_income: {
    team: { kind: "teamId" },
    metal: {
      kind: "amount",
      optional: true,
      get label() {
        return t`metal per second`;
      },
    },
    energy: {
      kind: "amount",
      optional: true,
      get label() {
        return t`energy per second`;
      },
    },
  },
  /** Move how much a team can hold, which is the ceiling a gift is clamped to. */
  give_storage: {
    team: { kind: "teamId" },
    metal: {
      kind: "amount",
      optional: true,
      get label() {
        return t`metal storage`;
      },
    },
    energy: {
      kind: "amount",
      optional: true,
      get label() {
        return t`energy storage`;
      },
    },
  },
  /**
   * Stop the game clock, and start it again. Single player only: the runtime
   * ignores both in a game with more than one player, because a pause stops
   * the game for everybody in it (issue #3552).
   */
  pause_game: {},
  unpause_game: {},
  /**
   * Place a base the scenario marks as appearing from a trigger: its terrain
   * changes first, then its buildings on the ground they leave (issue #4799).
   * Once only, because a raise step measured from the ground it finds would
   * raise the walls twice.
   */
  spawn_base: { base: { kind: "baseId" } },
  /** Open a door of the map, and shut one (issue #7510). */
  open_door: { door: { kind: "doorId" } },
  shut_door: {
    door: { kind: "doorId" },
    /** Absent means its leaves. */
    as: {
      kind: "enum",
      values: DOOR_SHUTS,
      optional: true,
      default: "leaf",
      get label() {
        return t`shut with`;
      },
    },
    /** Absent means it waits, for as long as it takes. */
    ifBlocked: {
      kind: "enum",
      values: DOOR_BLOCKED,
      optional: true,
      default: "wait",
      get label() {
        return t`if something is in the way`;
      },
    },
  },
};

/**
 * One line under each condition or action's label in the add-step dropdown, in
 * the editor's own voice (issue #2286). Before this, a type with nothing here
 * fell back to its parameter names joined with commas, which read as the
 * explanation of what the type does when it was only ever the schema.
 *
 * A game's own type carries its author's description instead
 * (`ExtensionType.description`), and one that ships none says so rather than
 * reaching for this table: a game's type is not coilbox's to describe.
 *
 * One map for both tables, same as `TYPE_RUNTIME_VERSION`, because a condition
 * and an action never share a name.
 */
const TYPE_DESCRIPTION_MESSAGES: Record<string, MessageDescriptor> = {
  units_in_zone: msg`Watches how many units are standing in a zone against the count you set.`,
  unit_count: msg`Counts a team's units anywhere on the map, not just inside a zone.`,
  unit_dead: msg`Becomes true the moment a named actor is destroyed.`,
  group_dead: msg`Holds once every unit in a group has died. A group that has not been placed yet is not dead.`,
  unit_health_below: msg`Trips once an actor's health drops below the fraction you set.`,
  unit_attacked: msg`Holds once an actor, or a unit of a group, has taken damage from another unit since this trigger was armed.`,
  unit_built: msg`Holds once a team has finished building enough of a unit type.`,
  feature_reclaimed: msg`Holds once a placed feature has been reclaimed.`,
  feature_destroyed: msg`Holds once a placed feature has been destroyed by anything other than a reclaim.`,
  feature_gone: msg`Holds once a placed feature has gone from the map, whether reclaimed, destroyed or raised as a unit.`,
  door_open: msg`Holds while units can pass a door. A broken door counts as open.`,
  unit_captured: msg`True once an actor changes hands, whether captured or gifted away.`,
  unit_selected: msg`Holds while a player has a unit selected: any unit, one of a type, or one you placed.`,
  command_given: msg`Holds once a player has given an order after this trigger was armed: any order, one command, or building a unit type.`,
  dialogue_dismissed: msg`Holds once a player has clicked away a dialogue line that was set to wait for them.`,
  time_elapsed: msg`True once a set number of seconds has passed since the mission began.`,
  var: msg`Compares a variable to a number, or to another variable.`,
  zone_held_for: msg`Holds once a team has kept a zone for the time you set, optionally only while uncontested.`,
  spawn_group: msg`Places a group's units on the map, holding position until wake group or give orders sets them moving.`,
  wake_group: msg`Places a group on the map if it isn't there yet, and sends it off on its orders.`,
  give_orders: msg`Replaces a group's orders and puts it in motion on the new ones.`,
  gift_units: msg`Hands a group's units to another team, though the mission keeps ordering them.`,
  release_group: msg`Lets go of a group: its units stay put and keep their owner, and the mission stops ordering them.`,
  set_var: msg`Sets a variable to a number, or to what another variable holds.`,
  add_var: msg`Adds a number, or another variable's value, to a variable.`,
  enable_trigger: msg`Arms a trigger so its conditions are checked again.`,
  disable_trigger: msg`Disarms a trigger until something enables it again.`,
  complete_objective: msg`Marks an objective as done.`,
  fail_objective: msg`Marks an objective as failed.`,
  dialogue: msg`Plays one of the mission's dialogue lines, and can keep it on screen until the player clicks it away.`,
  play_sound: msg`Plays a named sound file.`,
  reveal_area: msg`Lifts the fog over a zone for a team, for a set time or the rest of the mission.`,
  unlock_unit: msg`Frees a team to build a unit type the mission had restricted.`,
  camera_pan: msg`Moves a team's camera to a point on the map.`,
  map_marker: msg`Drops a point on a team's map, labelled if you give it text.`,
  victory: msg`Ends the mission with a team's side winning.`,
  defeat: msg`Ends the mission with a team's side losing, and everyone else winning.`,
  call_lua: msg`Calls a function the game already has, by name.`,
  build_unit: msg`Tells one of the mission's units to build something, at a point or into a factory queue.`,
  give_resources: msg`Moves a team's metal or energy once, up for a gift and down for a drain.`,
  set_income: msg`Sets what a team is paid per second from now on. A negative number bleeds it instead.`,
  give_storage: msg`Moves how much metal or energy a team can hold.`,
  pause_game: msg`Pauses the game, in single player only. Unpause from a trigger the player wakes, such as one waiting on a dismissed dialogue line.`,
  unpause_game: msg`Starts a paused game again, in single player only.`,
  spawn_base: msg`Places a base that appears from a trigger: its terrain changes, then its buildings.`,
  open_door: msg`Opens a door of the map.`,
  shut_door: msg`Shuts a door of the map. It waits for a unit in the doorway, or destroys it if you pick crush.`,
};

export const TYPE_DESCRIPTIONS: Record<string, string> = resolvedOnRead(
  TYPE_DESCRIPTION_MESSAGES,
);

/**
 * The band a condition or action sits under in the add-step dropdown (issue
 * #2273). Before this, both lists were one flat run of options, so choosing
 * what a trigger does meant reading every entry rather than the handful in the
 * band an author already knows they want.
 *
 * A condition and an action never share a name (`TYPE_DESCRIPTIONS`'s own
 * rule), so one map serves both tables. `ACTION_GROUP_ORDER` and
 * `CONDITION_GROUP_ORDER` say what order the bands are offered in. A game's own
 * type is never in this table, so `AddStep` falls back to `GAME_TYPE_GROUP`
 * rather than dropping it.
 */
/** The band a game's own condition or action types fall under, since a
 *  declaration says nothing about which of coilbox's bands it belongs in.
 *  Always offered last, after every built-in band. */
export const GAME_TYPE_GROUP = "Game types";

/**
 * What a band is called on screen. The band names in `TYPE_GROUPS` and the
 * group orders stay English because they are keys for grouping and sorting, so
 * a caller that shows one passes it through here.
 */
export function groupLabel(group: string): string {
  const labels: Record<string, MessageDescriptor> = {
    Units: msg`Units`,
    Player: msg`Player`,
    Variables: msg`Variables`,
    Time: msg`Time`,
    Economy: msg`Economy`,
    "Trigger flow": msg`Trigger flow`,
    Objectives: msg`Objectives`,
    Presentation: msg`Presentation`,
    Ending: msg`Ending`,
    "Game code": msg`Game code`,
    [GAME_TYPE_GROUP]: msg`Game types`,
  };
  const descriptor = labels[group];
  return descriptor ? i18n._(descriptor) : group;
}

export const TYPE_GROUPS: Record<string, string> = {
  // Conditions.
  units_in_zone: "Units",
  unit_count: "Units",
  unit_dead: "Units",
  group_dead: "Units",
  unit_health_below: "Units",
  unit_attacked: "Units",
  unit_built: "Units",
  unit_captured: "Units",
  feature_reclaimed: "Units",
  feature_destroyed: "Units",
  feature_gone: "Units",
  door_open: "Units",
  unit_selected: "Player",
  command_given: "Player",
  dialogue_dismissed: "Player",
  var: "Variables",
  time_elapsed: "Time",
  zone_held_for: "Time",
  // Actions.
  spawn_group: "Units",
  wake_group: "Units",
  give_orders: "Units",
  gift_units: "Units",
  release_group: "Units",
  spawn_base: "Units",
  open_door: "Units",
  shut_door: "Units",
  unlock_unit: "Units",
  build_unit: "Units",
  give_resources: "Economy",
  set_income: "Economy",
  give_storage: "Economy",
  call_lua: "Game code",
  set_var: "Variables",
  add_var: "Variables",
  enable_trigger: "Trigger flow",
  disable_trigger: "Trigger flow",
  complete_objective: "Objectives",
  fail_objective: "Objectives",
  dialogue: "Presentation",
  play_sound: "Presentation",
  reveal_area: "Presentation",
  camera_pan: "Presentation",
  map_marker: "Presentation",
  pause_game: "Presentation",
  unpause_game: "Presentation",
  victory: "Ending",
  defeat: "Ending",
};

/** The bands `AddStep` offers for the conditions list, in the order shown. */
export const CONDITION_GROUP_ORDER = [
  "Units",
  "Player",
  "Variables",
  "Time",
] as const;

/** The bands `AddStep` offers for the actions list, in the order shown. */
export const ACTION_GROUP_ORDER = [
  "Units",
  "Economy",
  "Variables",
  "Trigger flow",
  "Objectives",
  "Presentation",
  "Ending",
  // Last of coilbox's own bands, and read as the pair to `GAME_TYPE_GROUP`
  // right after it: this reaches the game's Lua, and that is the game's own
  // types. Both are about what the game brought rather than what coilbox has.
  "Game code",
] as const;

/**
 * The runtime version that added a condition or action, for the types that did
 * not ship in version 1.
 *
 * A type a later runtime adds goes here in the same change that adds it to its
 * table and bumps `missions/runtime.lua`, and that is what raises the
 * `runtimeVersion` of every scenario using it. Nothing is ever removed: a type
 * that has shipped keeps the version it shipped in.
 *
 * One map for both tables, because a condition and an action never share a name.
 */
export const TYPE_RUNTIME_VERSION: Record<string, number> = {
  /** Issue #812. A runtime behind 3 ignores it and goes on ordering a squad the
   *  mission handed the player. */
  release_group: 3,
  /** Five actions and one format feature, all landing in 7. A runtime behind
   *  it has no implementation for any of them, so each is a trigger that
   *  reports itself once and does nothing. */
  call_lua: 7,
  build_unit: 7,
  give_resources: 7,
  set_income: 7,
  give_storage: 7,
  /** Issue #3551. A runtime behind 8 has no implementation for either, so a
   *  lesson waiting on one waits for ever. */
  unit_selected: 8,
  command_given: 8,
  /** Issue #3552. A runtime behind 9 has no implementation for any of them,
   *  so a lesson would run on without pausing, or wait for ever on a dismissal
   *  that cannot come. */
  pause_game: 9,
  unpause_game: 9,
  dialogue_dismissed: 9,
  /** Issue #4799. A runtime behind 10 has no implementation, and has already
   *  placed the base at the start, without its terrain changes. */
  spawn_base: 10,
  /** Issue #5292. A runtime behind 14 has no implementation, so the condition
   *  reports itself once and never holds. */
  group_dead: 14,
  /** Issue #5298. A runtime behind 17 has no implementation, so the condition
   *  reports itself once and never holds. */
  unit_attacked: 17,
  /** Issue #5846. A runtime behind 24 has no implementation for any of them,
   *  so each reports itself once and never holds. */
  feature_reclaimed: 24,
  feature_destroyed: 24,
  feature_gone: 24,
  /** Issue #7510. A runtime behind 26 has no implementation for any of them, so
   *  every door stays as the map has it. */
  door_open: 26,
  open_door: 26,
  shut_door: 26,
};

/**
 * The runtime version that first read one parameter of a type that shipped
 * earlier, keyed by type and then parameter (issue #5292).
 *
 * A runtime behind it reads past the parameter and answers the question without
 * it, which is a different question: `units_in_zone` with a `group` counts every
 * unit in the zone. So a scenario that sets one asks for the version. A boolean
 * written `false`, or an emptied list, is the question every runtime has always
 * answered and asks for nothing.
 *
 * Add a parameter here in the same change that adds it to the type's table and
 * bumps `missions/runtime.lua`.
 */
export const PARAM_RUNTIME_VERSION: Record<string, Record<string, number>> = {
  units_in_zone: { group: 14, all: 14, exceptDefs: 15 },
  unit_count: { group: 14, exceptDefs: 15 },
};

/**
 * The parameter sets a type needs at least one of, which the table cannot say
 * because each is optional on its own. `unit_count` counts a team's units or a
 * group's, and a step naming neither counts nothing.
 */
export const REQUIRES_ONE_OF: Record<string, readonly (readonly string[])[]> = {
  unit_count: [["team", "group"]],
  unit_attacked: [["actor", "group"]],
};

/**
 * The lowest runtime version that implements a condition or action.
 *
 * Version 1 for anything this build has not been told otherwise about, which
 * covers every type version 1 shipped and every type a game's own
 * `missions/extensions.lua` declares. An extension type is the game's to
 * implement, so it says nothing about which coilbox runtime a scenario needs.
 */
export function typeRuntimeVersion(type: string): number {
  return TYPE_RUNTIME_VERSION[type] ?? 1;
}
