import { i18n, type MessageDescriptor } from "@lingui/core";
import { msg, plural, t } from "@lingui/core/macro";
import { lowerFirstMidSentence } from "@/i18n/midSentence";
import { describeError } from "@/i18n/uiError";
import { scenarioEvalMission, scenarioReadMission } from "./bindings";
import { missionPath } from "./compile";
import { builtInto, doorLabels, type MapRooms } from "./mapRooms";
import {
  amountVar,
  DIFFICULTIES,
  type Difficulty,
  type Scenario,
} from "./model";
import {
  ACTION_TYPES,
  CONDITION_TYPES,
  isUnitDefParam,
  type ParamKind,
  REQUIRES_ONE_OF,
  type TypeSpec,
} from "./triggerTypes";

/**
 * The read-back validator: load the compiled `mission.lua` the way the mission
 * runtime will, and report every id reference that does not resolve.
 *
 * Most mission bugs are typos in ids, and the engine's answer to one is silence:
 * a trigger that never fires, or a spawn that never happens. So the compile step
 * refuses first.
 *
 * The work is split across the language boundary on purpose:
 *
 * - Rust (`scenario_read_mission`) evaluates the file through `VFS.Include` in a
 *   sandboxed Spring Lua VM rooted at the game archive. That is the gadget's own
 *   code path, so a file the engine cannot load fails here rather than in-game.
 * - This module resolves the ids in what came back, because the table that says
 *   which trigger parameters *are* references is `triggerTypes.ts`. A second
 *   copy of it in Rust would drift the first time a trigger type is added.
 *
 * Everything below therefore reads the *compiled* names, not the document's: a
 * `teams` map keyed by participant id, registries as arrays of records with an
 * `id`, and `vars` keyed by variable name. Those names are pinned by
 * `crates/coilbox-springlua/tests/eval.rs`, which evaluates real emitter output.
 */

/** One thing wrong with a mission, located by where it sits in the compiled file. */
export interface MissionIssue {
  /** For example `triggers["open"].actions[0].params.group`. */
  path: string;
  message: string;
  /**
   * How much it matters. An error is a mission that will not play as written,
   * and it is refused before the engine is started. A warning is a mission that
   * plays with something in it the player will read as a bug, so it is shown and
   * let through. Absent means an error.
   */
  severity?: "error" | "warning";
}

/** True when an issue stops a launch, which is everything but a warning. */
export const isBlocking = (issue: MissionIssue): boolean =>
  issue.severity !== "warning";

/**
 * A map's extent in elmos, the way `useMissionMapAssets` reports it.
 *
 * The validator reads a file, not a map, so a caller that knows which map the
 * scenario is set on hands the size in. Without it only the near edge can be
 * checked, because a coordinate below zero is off every map and one above zero
 * is only off a map you have measured.
 */
export interface MapExtent {
  width: number;
  height: number;
}

/**
 * The parameter kinds that hold a cross-reference, and what to call each one.
 * Descriptors, resolved by {@link noun} when a message is written, so a table
 * built at module load still follows the Language picker.
 */
const NOUN = {
  zoneId: msg`zone`,
  actorId: msg`actor or building`,
  groupId: msg`group`,
  baseId: msg`base`,
  featureId: msg`placed feature`,
  doorId: msg`door`,
  triggerId: msg`trigger`,
  objectiveId: msg`objective`,
  dialogueId: msg`dialogue line`,
  teamId: msg`team`,
  varName: msg`variable`,
} as const;

type IdKind = keyof typeof NOUN;

const noun = (kind: IdKind): string => i18n._(NOUN[kind]);

const isIdKind = (kind: ParamKind): kind is IdKind => kind in NOUN;

/** Every id the compiled mission declares, by the kind that references it. */
type Registry = Record<IdKind, Set<string>>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const asRecord = (v: unknown): Record<string, unknown> =>
  isRecord(v) ? v : {};

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The ids declared by one registry array (`zones`, `actors`, ...). */
function declared(list: unknown): Set<string> {
  const ids = new Set<string>();
  for (const entry of asArray(list)) {
    const id = asRecord(entry).id;
    if (typeof id === "string") ids.add(id);
  }
  return ids;
}

/**
 * The ids the prefab buildings declare. A named building answers to the same
 * `units` table an actor does, so it is picked out of the same list and resolves
 * against the same kind (issue #878).
 */
function declaredBuildings(prefabs: unknown): Set<string> {
  const ids = new Set<string>();
  for (const prefab of asArray(prefabs)) {
    for (const id of declared(asRecord(prefab).buildings)) ids.add(id);
  }
  return ids;
}

function registries(mission: Record<string, unknown>): Registry {
  return {
    zoneId: declared(mission.zones),
    actorId: new Set([
      ...declared(mission.actors),
      ...declaredBuildings(mission.prefabs),
    ]),
    groupId: declared(mission.groups),
    baseId: declared(mission.prefabs),
    featureId: declared(mission.features),
    doorId: declared(mission.doors),
    triggerId: declared(mission.triggers),
    objectiveId: declared(mission.objectives),
    dialogueId: declared(mission.dialogue),
    teamId: new Set(Object.keys(asRecord(mission.teams))),
    varName: new Set(Object.keys(asRecord(mission.vars))),
  };
}

/** Name a registry entry by its id where it has one, so a message can be found. */
function at(
  list: string,
  entry: Record<string, unknown>,
  index: number,
): string {
  const id = entry.id;
  return typeof id === "string"
    ? `${list}[${JSON.stringify(id)}]`
    : `${list}[${index}]`;
}

function resolve(
  kind: IdKind,
  value: unknown,
  path: string,
  known: Registry,
  issues: MissionIssue[],
): void {
  if (typeof value !== "string" || value === "") {
    const what = noun(kind);
    issues.push({ path, message: t`no ${what} given` });
    return;
  }
  if (!known[kind].has(value)) {
    const what = noun(kind);
    issues.push({ path, message: t`no ${what} called "${value}"` });
  }
}

/**
 * A `guard` or `attack` order aims at one thing the mission placed, which the
 * document allows to be an actor, a named prefab building or a group, so the
 * target resolves against both registries. The first two share a registry.
 *
 * A `hunt` order names a participant, and one the group itself belongs to is a
 * group walking at its own side, so `ownTeam` is passed when it is known.
 */
function checkOrders(
  value: unknown,
  path: string,
  known: Registry,
  issues: MissionIssue[],
  ownTeam?: unknown,
): void {
  asArray(value).forEach((raw, index) => {
    const order = asRecord(raw);
    if (order.kind === "hunt") {
      const where = `${path}[${index}].team`;
      resolve("teamId", order.team, where, known, issues);
      if (order.team !== "" && order.team === ownTeam) {
        issues.push({
          path: where,
          message: t`a group cannot hunt its own team`,
        });
      }
      return;
    }
    if (!("target" in order)) return;
    const where = `${path}[${index}].target`;
    const target = order.target;
    if (typeof target !== "string" || target === "") {
      issues.push({ path: where, message: t`no target given` });
      return;
    }
    if (!known.actorId.has(target) && !known.groupId.has(target)) {
      issues.push({
        path: where,
        message: t`nothing called "${target}" for an order to aim at`,
      });
    }
  });
}

/**
 * An `amount` parameter: a number, or `{ var = name }` naming the var to read
 * one out of (issue #808). A named var resolves against the same registry a
 * `varName` parameter does, because it is the same table the runtime reads.
 */
function checkAmount(
  value: unknown,
  path: string,
  known: Registry,
  issues: MissionIssue[],
): void {
  const name = amountVar(value);
  if (name !== null) {
    resolve("varName", name, `${path}.var`, known, issues);
    return;
  }
  if (typeof value !== "number") {
    issues.push({ path, message: t`no number or variable given` });
  }
}

/**
 * One condition or action. A type coilbox does not know belongs to a game's
 * `missions/extensions.lua`, and its parameters are that game's business, so it
 * passes through untouched exactly as the parser passes it through.
 */
function checkStep(
  raw: unknown,
  types: Record<string, TypeSpec>,
  path: string,
  known: Registry,
  issues: MissionIssue[],
  groupTeams: Map<unknown, unknown>,
): void {
  const step = asRecord(raw);
  const type = typeof step.type === "string" ? step.type : "";
  const spec: TypeSpec | undefined = types[type];
  if (!spec) return;

  const params = asRecord(step.params);
  for (const [name, param] of Object.entries(spec)) {
    const where = `${path}.params.${name}`;
    const value = params[name];
    if (param.kind === "orders") {
      checkOrders(value, where, known, issues, groupTeams.get(params.group));
      continue;
    }
    if (param.kind === "amount") {
      if (value === undefined && param.optional) continue;
      checkAmount(value, where, known, issues);
      continue;
    }
    if (!isIdKind(param.kind)) continue;
    // An absent optional parameter is the runtime applying its default.
    if (value === undefined && param.optional) continue;
    resolve(param.kind, value, where, known, issues);
  }

  for (const names of REQUIRES_ONE_OF[type] ?? []) {
    if (names.every((name) => params[name] === undefined)) {
      const list = names.join(", ");
      issues.push({
        path: `${path}.params`,
        message: t`needs one of ${list}`,
      });
    }
  }
}

/* -------------------------------------------------------------------------- *
 * Coordinates that are not on the map.
 *
 * Spring measures a map from its north-west corner, so every position in a
 * scenario is a positive offset from that corner and a negative one is off the
 * map. `CUnit::PreInit` answers an off-map creation by clamping it into bounds
 * rather than refusing it, so the mission that plays is not the mission that was
 * authored: units pile onto the edge and nothing says why. Issue #868 shipped
 * three fixtures laid out around a centre origin and the headless engine run
 * passed anyway.
 *
 * This is about the places a mission puts something, so a zone's own bounds are
 * left out. A zone is an area a condition tests against rather than a creation,
 * nothing clamps it, and an area that overhangs the edge simply covers less
 * ground. The editor draws one that way itself: `atLeastMinimum` in `zones.ts`
 * grows a box below the minimum size about its own centre, so a small zone drawn
 * against the edge legitimately sits a few elmos past it.
 *
 * Zero is the map edge, not off it, for the same reason. The editor's
 * `clampToMap` puts a drag that overshoots on exactly zero, so refusing it here
 * would refuse an ordinary edit. The fixture corpus is stricter about its own
 * coordinates for a different reason, that a fixture sitting on the edge cannot
 * show it was not clamped there.
 * -------------------------------------------------------------------------- */

/** One `{ x, z }` found in a compiled mission, and where it sits. */
interface FoundPoint {
  path: string;
  x: number;
  z: number;
}

const isPoint = (v: unknown): v is { x: number; z: number } =>
  isRecord(v) && typeof v.x === "number" && typeof v.z === "number";

/**
 * Every `{ x, z }` anywhere in a value, with the compiled path it sits at.
 *
 * A walk rather than a list of the fields that hold one, because a position
 * reaches the file through an actor, a group, a waypoint, a prefab and any
 * `point` trigger parameter, including one a game's own extension declared. An
 * entry carrying an id is named by it, the way {@link at} names one.
 */
function pointsIn(value: unknown, path = ""): FoundPoint[] {
  if (isPoint(value)) return [{ path, x: value.x, z: value.z }];
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => {
      const id = asRecord(entry).id;
      const ref = typeof id === "string" ? JSON.stringify(id) : String(index);
      return pointsIn(entry, `${path}[${ref}]`);
    });
  }
  if (isRecord(value)) {
    return Object.entries(value).flatMap(([key, entry]) =>
      pointsIn(entry, path ? `${path}.${key}` : key),
    );
  }
  return [];
}

/** Why a position is not on the map, or null when it is. */
function offMap(x: number, z: number, map?: MapExtent): string | null {
  if (x < 0 || z < 0) {
    return t`${x},${z} is off the map. Spring measures a map from its north-west corner, so x and z start at 0.`;
  }
  if (!map || map.width <= 0 || map.height <= 0) return null;
  if (x > map.width || z > map.height) {
    const { width, height } = map;
    return t`${x},${z} is off the map, which is ${width} by ${height} elmos.`;
  }
  return null;
}

function checkPositions(
  mission: Record<string, unknown>,
  map: MapExtent | undefined,
  issues: MissionIssue[],
): void {
  for (const point of pointsIn(mission)) {
    // A zone is an area rather than a placement, and an ordinary edit puts one a
    // little past the edge. See the note above.
    if (point.path.startsWith("zones")) continue;
    // A prefab building's offset is measured from its prefab's origin and is
    // free to point north or west of it. Where it lands is checked below.
    if (point.path.endsWith(".offset")) continue;
    // So is a terrain step's point (issue #4799). A step that runs off the map
    // is cut at the edge, as the engine cuts any ground change, so it is not
    // refused either.
    if (/\.terrain\[\d+\]\.points\[\d+\]$/.test(point.path)) continue;
    const message = offMap(point.x, point.z, map);
    if (message) issues.push({ path: point.path, message });
  }

  asArray(mission.prefabs).forEach((raw, index) => {
    const prefab = asRecord(raw);
    const origin = prefab.origin;
    if (!isPoint(origin)) return;
    const where = at("prefabs", prefab, index);
    asArray(prefab.buildings).forEach((entry, i) => {
      const building = asRecord(entry);
      const offset = building.offset;
      if (!isPoint(offset)) return;
      const message = offMap(origin.x + offset.x, origin.z + offset.z, map);
      if (message) {
        issues.push({ path: `${where}.buildings[${i}].offset`, message });
      }
    });
  });
}

/**
 * Two things answering to one name. Actors and named prefab buildings share the
 * runtime's `units` table, so a building that takes an actor's id, or another
 * building's, leaves every trigger naming it pointing at whichever the runtime
 * placed last.
 */
function checkUnitNames(
  mission: Record<string, unknown>,
  issues: MissionIssue[],
): void {
  const taken = declared(mission.actors);
  asArray(mission.prefabs).forEach((raw, index) => {
    const prefab = asRecord(raw);
    const where = at("prefabs", prefab, index);
    asArray(prefab.buildings).forEach((entry, i) => {
      const id = asRecord(entry).id;
      if (typeof id !== "string" || id === "") return;
      if (taken.has(id)) {
        issues.push({
          path: `${where}.buildings[${i}].id`,
          message: t`"${id}" already names an actor or another building, and a trigger naming it would reach only one of them.`,
        });
      }
      taken.add(id);
    });
  });
}

/**
 * A feature taking the id of an actor, a group or a named prefab building.
 * Triggers will name a placed feature by its id (issue #5846), so the three
 * registries share one name space and the second to claim a name is the one
 * reported (issue #5841).
 */
function checkFeatureIds(
  mission: Record<string, unknown>,
  issues: MissionIssue[],
): void {
  const taken = new Set([
    ...declared(mission.actors),
    ...declared(mission.groups),
    ...declaredBuildings(mission.prefabs),
  ]);
  asArray(mission.features).forEach((raw, index) => {
    const feature = asRecord(raw);
    const id = feature.id;
    if (typeof id !== "string" || id === "") return;
    if (taken.has(id)) {
      issues.push({
        path: `${at("features", feature, index)}.id`,
        message: t`"${id}" already names an actor, a group or a building, and a trigger naming it would reach only one of them.`,
      });
    }
    taken.add(id);
  });
}

/**
 * A placed feature naming a type the game and the map do not define (issue
 * #5843). The engine creates nothing for one, so the rock an author placed is
 * not in the game. Skipped when the types have not been read, and when the read
 * came back empty, since nothing could be checked against an empty list.
 */
function checkFeatureDefs(
  mission: Record<string, unknown>,
  features: { name: string }[] | undefined,
  issues: MissionIssue[],
): void {
  if (!features || features.length === 0) return;
  const have = new Set(features.map((f) => f.name.toLowerCase()));
  const named = typeof mission.game === "string" ? mission.game : "";
  const game = named === "" ? t`the game` : named;
  asArray(mission.features).forEach((raw, index) => {
    const feature = asRecord(raw);
    const def = feature.featureDef;
    if (typeof def !== "string" || def === "") return;
    if (have.has(def.toLowerCase())) return;
    issues.push({
      path: `${at("features", feature, index)}.featureDef`,
      message: t`no feature type called "${def}" in ${game} or on its map`,
    });
  });
}

/** The doors that a mission moves, by their ids in it. */
function movedDoors(mission: Record<string, unknown>): Set<unknown> {
  const starts = asArray(mission.doors)
    .map(asRecord)
    .filter((door) => door.starts !== undefined)
    .map((door) => door.id);
  const moves = asArray(mission.triggers)
    .flatMap((trigger) => asArray(asRecord(trigger).actions))
    .map(asRecord)
    .filter(({ type }) => type === "open_door" || type === "shut_door")
    .map((action) => asRecord(action.params).door);
  return new Set([...starts, ...moves]);
}

/**
 * What a mission does with an indoor map that cannot be (issue #7510): it uses a
 * door that the map does not have, moves one that does not move, or puts a
 * building into a wall or a doorway. The runtime says the first two in the log
 * and goes on, so the gate the mission is about never opens.
 *
 * `null` is a map with no rooms, and then no door is there.
 */
function checkRooms(
  mission: Record<string, unknown>,
  rooms: MapRooms | null | undefined,
  units: UnitType[] | undefined,
  issues: MissionIssue[],
): void {
  if (rooms === undefined) return;
  const moved = movedDoors(mission);
  asArray(mission.doors).forEach((raw, index) => {
    const door = asRecord(raw);
    const where = at("doors", door, index);
    const inMap = String(door.door);
    const own = rooms?.doors.find(({ id }) => String(id) === inMap);
    if (!rooms || !own) {
      issues.push({
        path: `${where}.door`,
        message: t`this door is not on the map`,
      });
    } else if (moved.has(door.id) && !rooms.deformable) {
      issues.push({
        path: where,
        message: t`the ground of this map cannot change, so its doors do not move`,
      });
    } else if (moved.has(door.id) && own.state === "broken") {
      issues.push({
        path: where,
        message: t`this door is broken on the map, so it does not move`,
      });
    } else if (moved.has(door.id) && own.moves === false) {
      issues.push({
        path: where,
        message: t`this door has no leaves on the map, so it does not move`,
      });
    }
  });
  if (!rooms) return;

  const labels = doorLabels(rooms.doors);
  const types = new Map(units?.map((unit) => [unit.name.toLowerCase(), unit]));
  const check = (
    path: string,
    def: unknown,
    place: { x: number; z: number },
    facing: unknown,
  ) => {
    const type = types.get(String(def).toLowerCase());
    const into = builtInto(rooms, {
      ...{ x: place.x, z: place.z },
      facing: typeof facing === "number" ? facing : 0,
      across: Math.max(1, type?.footprintX ?? 1),
      deep: Math.max(1, type?.footprintZ ?? 1),
    });
    if (!into) return;
    const name = into === "solid" ? "" : (labels.get(String(into.id)) ?? "");
    issues.push({
      path,
      message:
        into === "solid"
          ? t`this building stands in a wall or over a drop`
          : t`this building stands in the doorway of "${name}", so that door cannot shut`,
      severity: "warning",
    });
  };
  asArray(mission.actors).forEach((raw, index) => {
    const actor = asRecord(raw);
    const type = types.get(String(actor.unitDef).toLowerCase());
    if (type?.mobile !== false || !isPoint(actor.pos)) return;
    const where = `${at("actors", actor, index)}.pos`;
    check(where, actor.unitDef, actor.pos, actor.facing);
  });
  asArray(mission.prefabs).forEach((raw, index) => {
    const prefab = asRecord(raw);
    const { origin } = prefab;
    if (!isPoint(origin)) return;
    asArray(prefab.buildings).forEach((entry, i) => {
      const { def, offset, facing } = asRecord(entry);
      if (!isPoint(offset)) return;
      const place = { x: origin.x + offset.x, z: origin.z + offset.z };
      const where = `${at("prefabs", prefab, index)}.buildings[${i}].offset`;
      check(where, def, place, facing);
    });
  });
}

/* -------------------------------------------------------------------------- *
 * Unit types the game does not have.
 *
 * Every check above answers out of the compiled file alone. This one cannot: it
 * needs the game's unit list, which is a unitsync read. So the list is passed
 * in, and a caller that has no engine to ask still gets every other check.
 *
 * The engine's answer to a def it does not know is the same silence it gives a
 * bad id: `armcomm` spawns nothing and says nothing. That is what makes these
 * errors rather than warnings. A team's `startUnits` (issue #899) is the sharp
 * end of it, because that is the force the mission hands the player at the start
 * position, and a typo there is a mission that opens on an empty patch of map.
 * -------------------------------------------------------------------------- */

/**
 * The unit defs in `defs` that a game's unit list does not have. Compared case
 * insensitively, because a def name is written however a scenario's author typed
 * it and the engine resolves it either way.
 *
 * Also what the setup panel's "changing the game" notice reads, so the notice
 * and the validator answer the same question the same way.
 */
export function defsMissingFrom(
  defs: string[],
  units: { name: string }[],
): string[] {
  const have = new Set(units.map((u) => u.name.toLowerCase()));
  return defs.filter((def) => !have.has(def.toLowerCase()));
}

/** What the checks read of a unit type. `UnitDatasetEntry` has all of it. */
export interface UnitType {
  name: string;
  mobile?: boolean;
  /** In squares of 16 elmos. */
  footprintX?: number;
  footprintZ?: number;
}

/** One unit def the mission names, and where it sits. */
export interface FoundDef {
  path: string;
  def: string;
}

/**
 * Every unit def the mission names.
 *
 * A named list rather than a walk like {@link pointsIn}, because a def is a bare
 * string and a walk would sweep up every other string in the file. The places
 * are: a team's start units, an actor, a group's members, a base building and
 * its factory queue, and the parameters of a known trigger type that hold one.
 *
 * A game extension's parameters are left alone, exactly as {@link checkStep}
 * leaves them: an unknown type's defs are that game's business.
 *
 * Takes anything, because the setup panel's "changing the game" notice asks the
 * same question of the document the author is editing (issue #940), so the
 * notice cannot say a game has everything the mission needs while the validator
 * refuses the launch over a def in a factory queue.
 *
 * Bases are the one field the two shapes spell differently. A document holds a
 * layout and its placements apart (issue #1310) and the compiled file puts them
 * back together under `prefabs`, so both spellings are read and whichever is
 * there answers.
 */
export function unitDefsIn(document: unknown): FoundDef[] {
  const mission = asRecord(document);
  const found: FoundDef[] = [];
  const add = (path: string, value: unknown) => {
    if (typeof value === "string" && value !== "")
      found.push({ path, def: value });
  };
  const addEach = (path: string, value: unknown) => {
    asArray(value).forEach((entry, i) => {
      add(`${path}[${i}]`, entry);
    });
  };

  for (const [id, raw] of Object.entries(asRecord(mission.teams))) {
    addEach(
      `teams[${JSON.stringify(id)}].startUnits`,
      asRecord(raw).startUnits,
    );
  }

  asArray(mission.actors).forEach((raw, index) => {
    const actor = asRecord(raw);
    add(`${at("actors", actor, index)}.unitDef`, actor.unitDef);
  });

  asArray(mission.groups).forEach((raw, index) => {
    const group = asRecord(raw);
    const where = at("groups", group, index);
    asArray(group.units).forEach((entry, i) => {
      add(`${where}.units[${i}].def`, asRecord(entry).def);
    });
  });

  // The compiled shape: layout and mission fields on one building.
  asArray(mission.prefabs).forEach((raw, index) => {
    const prefab = asRecord(raw);
    const where = at("prefabs", prefab, index);
    asArray(prefab.buildings).forEach((entry, i) => {
      const building = asRecord(entry);
      add(`${where}.buildings[${i}].def`, building.def);
      addEach(`${where}.buildings[${i}].queue`, building.queue);
    });
  });

  // The document's shape: the defs are the layout's, the queues the base's.
  asArray(mission.blueprints).forEach((raw, index) => {
    const blueprint = asRecord(raw);
    const where = at("blueprints", blueprint, index);
    asArray(blueprint.buildings).forEach((entry, i) => {
      add(`${where}.buildings[${i}].def`, asRecord(entry).def);
    });
  });

  asArray(mission.bases).forEach((raw, index) => {
    const base = asRecord(raw);
    const where = at("bases", base, index);
    asArray(base.buildings).forEach((entry, i) => {
      addEach(`${where}.buildings[${i}].queue`, asRecord(entry).queue);
    });
  });

  const stepDefs = (
    raw: unknown,
    types: Record<string, TypeSpec>,
    path: string,
  ) => {
    const step = asRecord(raw);
    const spec = types[typeof step.type === "string" ? step.type : ""];
    if (!spec) return;
    const params = asRecord(step.params);
    for (const name of Object.keys(spec)) {
      if (!isUnitDefParam(name)) continue;
      const where = `${path}.params.${name}`;
      if (spec[name].kind === "strings") addEach(where, params[name]);
      else add(where, params[name]);
    }
  };

  asArray(mission.triggers).forEach((raw, index) => {
    const trigger = asRecord(raw);
    const where = at("triggers", trigger, index);
    asArray(asRecord(trigger.conditions).conditions).forEach((c, i) => {
      stepDefs(c, CONDITION_TYPES, `${where}.conditions[${i}]`);
    });
    asArray(trigger.actions).forEach((a, i) => {
      stepDefs(a, ACTION_TYPES, `${where}.actions[${i}]`);
    });
  });

  return found;
}

/**
 * Every unit def the mission names, against the units the game actually has.
 *
 * `units` absent means the caller could not ask, so nothing is checked and
 * nothing is said: that is the pure path, and every other check still runs.
 * `units` empty means the caller asked and got nothing back, which is a real
 * state (a game whose unitsync read failed), and it is said rather than passed
 * over as a mission with no unit problems.
 */
function checkUnitDefs(
  mission: Record<string, unknown>,
  units: { name: string }[] | undefined,
  issues: MissionIssue[],
): void {
  if (!units) return;
  const found = unitDefsIn(mission);
  if (found.length === 0) return;

  const named = typeof mission.game === "string" ? mission.game : "";
  const game = named === "" ? t`the game` : named;

  if (units.length === 0) {
    const count = found.length;
    issues.push({
      path: "mission",
      message: plural(count, {
        one: `coilbox could not read ${game}'s units, so the # unit type this mission names was not checked against it.`,
        other: `coilbox could not read ${game}'s units, so the # unit types this mission names were not checked against it.`,
      }),
      severity: "warning",
    });
    return;
  }

  const missing = new Set(
    defsMissingFrom(
      found.map((entry) => entry.def),
      units,
    ).map((def) => def.toLowerCase()),
  );
  for (const entry of found) {
    if (!missing.has(entry.def.toLowerCase())) continue;
    const def = entry.def;
    issues.push({
      path: entry.path,
      message: t`no unit type called "${def}" in ${game}`,
    });
  }
}

/**
 * Text the player reads that nobody wrote.
 *
 * An objective with no text reaches the objectives panel as a blank line, and a
 * dialogue line with no text opens the radio panel on an empty message, held
 * there by the panel's own minimum reading time. Neither stops anything working,
 * and both read to a player as a bug in the game rather than as an unfinished
 * mission.
 *
 * So they are warnings rather than errors. Writing the triggers first and the
 * words afterwards is the ordinary way a mission gets written, and refusing to
 * play one until every line is filled in would refuse a mission mid-edit.
 *
 * Whitespace counts as empty, because the editor's own lists already say "No
 * text yet" about a `text.trim()` of nothing.
 */
function checkText(
  mission: Record<string, unknown>,
  issues: MissionIssue[],
): void {
  const blank = (value: unknown) =>
    typeof value !== "string" || value.trim() === "";

  const say = (list: "objectives" | "dialogue", message: string) => {
    asArray(mission[list]).forEach((raw, index) => {
      const entry = asRecord(raw);
      if (!blank(entry.text)) return;
      issues.push({
        path: `${at(list, entry, index)}.text`,
        message,
        severity: "warning",
      });
    });
  };

  say("objectives", t`no text, so the objectives panel shows a blank line`);
  say("dialogue", t`no text, so the radio panel opens on an empty message`);
}

/**
 * Resolve every cross-reference in an evaluated mission, and report all of them
 * rather than the first. An author fixing one typo at a time through the engine
 * is the failure this whole step exists to avoid.
 *
 * `map` is the extent of the map the scenario is set on, when the caller knows
 * it. Without it a position is only checked against the near edge.
 *
 * `units` is the game's own unit list, when the caller has read one. Without it
 * no unit def is checked, and every other check still runs.
 */
/**
 * A difficulty range nothing can satisfy (issue #2164).
 *
 * `atLeast: "hard"` with `atMost: "easy"` compiles, validates against every
 * other check and then quietly never happens, at any setting. That is the same
 * failure a refused spawn is, so it is said out loud. A warning rather than an
 * error, because the mission plays: what the author lost is one squad, and
 * refusing the launch over it would be the editor deciding they made a mistake.
 */
function checkDifficulty(
  mission: Record<string, unknown>,
  issues: MissionIssue[],
): void {
  const rank = (value: unknown): number | null => {
    const at = DIFFICULTIES.indexOf(value as Difficulty);
    return at === -1 ? null : at;
  };

  for (const list of [
    "actors",
    "features",
    "groups",
    "prefabs",
    "triggers",
  ] as const) {
    asArray(mission[list]).forEach((raw, index) => {
      const entry = asRecord(raw);
      const range = entry.difficulty;
      if (!isRecord(range)) return;
      const least = rank(range.atLeast);
      const most = rank(range.atMost);
      if (least === null || most === null || least <= most) return;
      const atLeast = String(range.atLeast);
      const atMost = String(range.atMost);
      issues.push({
        path: `${at(list, entry, index)}.difficulty`,
        message: t`it is only there from ${atLeast} up and only up to ${atMost}, which is no difficulty at all, so it never appears`,
        severity: "warning",
      });
    });
  }
}

export function validateMission(
  mission: unknown,
  map?: MapExtent,
  units?: UnitType[],
  /** The feature types the game and the map define, by name. Left out when
   *  they have not been read, and then placed features are not checked. */
  features?: { name: string }[],
  /** The rooms of the map, or null for a map with none. Left out when they have
   *  not been read, and then doors are only checked against the mission. */
  rooms?: MapRooms | null,
): MissionIssue[] {
  if (!isRecord(mission)) {
    return [
      {
        path: "mission",
        message: t`the compiled mission returned no table`,
      },
    ];
  }
  const issues: MissionIssue[] = [];
  const known = registries(mission);
  const groupTeams = new Map<unknown, unknown>(
    asArray(mission.groups).map((raw) => {
      const entry = asRecord(raw);
      return [entry.id, entry.team];
    }),
  );

  // A team with no engine team number cannot be spawned for. The emitter keeps
  // the entry rather than dropping it precisely so this is sayable. The neutral
  // team has none on purpose, because the runtime asks the engine for Gaia's.
  for (const [id, raw] of Object.entries(asRecord(mission.teams))) {
    const entry = asRecord(raw);
    if (entry.gaia !== true && typeof entry.team !== "number") {
      issues.push({
        path: `teams[${JSON.stringify(id)}]`,
        message: t`"${id}" has no engine team, so nothing can spawn for it. It names a spectator, or a participant the setup does not have.`,
      });
    }
  }

  for (const list of ["actors", "groups", "prefabs"] as const) {
    asArray(mission[list]).forEach((raw, index) => {
      const entry = asRecord(raw);
      const where = at(list, entry, index);
      resolve("teamId", entry.team, `${where}.team`, known, issues);
      if (list === "groups") {
        checkOrders(entry.orders, `${where}.orders`, known, issues, entry.team);
      }
    });
  }

  asArray(mission.triggers).forEach((raw, index) => {
    const trigger = asRecord(raw);
    const where = at("triggers", trigger, index);
    const group = asRecord(trigger.conditions);
    asArray(group.conditions).forEach((condition, i) => {
      checkStep(
        condition,
        CONDITION_TYPES,
        `${where}.conditions[${i}]`,
        known,
        issues,
        groupTeams,
      );
    });
    asArray(trigger.actions).forEach((action, i) => {
      checkStep(
        action,
        ACTION_TYPES,
        `${where}.actions[${i}]`,
        known,
        issues,
        groupTeams,
      );
    });
  });

  checkDifficulty(mission, issues);
  checkUnitNames(mission, issues);
  checkFeatureIds(mission, issues);
  checkPositions(mission, map, issues);
  checkUnitDefs(mission, units, issues);
  checkFeatureDefs(mission, features, issues);
  checkRooms(mission, rooms, units, issues);
  checkText(mission, issues);

  return issues;
}

/* -------------------------------------------------------------------------- *
 * Saying where an issue is, in the author's words.
 *
 * The paths above locate a problem in the compiled file, which is the right
 * thing to carry around and the wrong thing to put in front of the person who
 * wrote the scenario. `triggers["open"].actions[0].params.group` is the same
 * fact as `Trigger "open", action 1, group`, and only the second one tells them
 * where to click.
 *
 * An id is still not what the author calls a thing, which is the rest of the
 * job (issue #2249). Only the document knows that, and a trigger's name is not
 * even in the compiled file, so a caller that has the document hands
 * {@link missionIssueLabels} in and the sentence carries both. Everything above
 * this line reads the compiled mission and nothing else.
 * -------------------------------------------------------------------------- */

/** What each part of a compiled path is called in the editor. */
const PART: Record<string, MessageDescriptor> = {
  mission: msg`Mission`,
  actors: msg`Actor`,
  features: msg`Feature`,
  doors: msg`Door`,
  groups: msg`Group`,
  // The compiled mission still spells a base "prefabs", because the runtime a
  // game vendored reads that key. The editor calls it a base.
  prefabs: msg`Base`,
  bases: msg`Base`,
  blueprints: msg`Blueprint`,
  zones: msg`Zone`,
  triggers: msg`Trigger`,
  objectives: msg`Objective`,
  dialogue: msg`Dialogue line`,
  teams: msg`Team`,
  conditions: msg`Condition`,
  actions: msg`Action`,
  orders: msg`Order`,
  waypoints: msg`Waypoint`,
  buildings: msg`Building`,
  startUnits: msg`Start unit`,
  units: msg`Unit`,
  queue: msg`Queue item`,
};

/** A name, optionally subscripted by an id or a position. */
const PART_PATTERN =
  /([A-Za-z_][A-Za-z0-9_]*)(?:\[(\d+|"(?:[^"\\]|\\.)*")\])?/y;

interface PathPart {
  name: string;
  /** The `["id"]` or `[0]` that followed the name, verbatim. */
  ref: string | null;
}

/**
 * Split a compiled path into its parts, or null when it is not one. The load
 * failure an unreadable mission comes back as is located by file name rather
 * than by path, and that is worth showing as it stands.
 */
function pathParts(path: string): PathPart[] | null {
  const parts: PathPart[] = [];
  let at = 0;
  while (at < path.length) {
    PART_PATTERN.lastIndex = at;
    const match = PART_PATTERN.exec(path);
    if (!match) return null;
    parts.push({ name: match[1], ref: match[2] ?? null });
    at = PART_PATTERN.lastIndex;
    if (at === path.length) break;
    if (path[at] !== ".") return null;
    at += 1;
  }
  return parts.length > 0 ? parts : null;
}

/**
 * What the author calls each id, keyed by the compiled list that holds it.
 *
 * A plain record rather than the document itself, so this half of the module
 * stays free of the editor and a caller with no document still gets a sentence.
 * An id with no entry has no label, which is the ordinary state of an actor, a
 * group, and anything the author has not got round to naming.
 */
export type IssueLabels = Record<string, Record<string, string>>;

/** A `list -> id -> label` map, dropping every label that is blank. */
function labelsFor<T>(
  entries: readonly T[],
  id: (entry: T) => string,
  label: (entry: T) => string | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of entries) {
    const said = label(entry)?.trim();
    if (said) out[id(entry)] = said;
  }
  return out;
}

/**
 * The author's own words for everything in a document a problem can name.
 *
 * One table rather than a rule per kind, because the split between the id in
 * the file and the words beside it is every registry's, not the trigger's. What
 * counts as the label is whatever the editor's own list puts in the row: a
 * zone's and a trigger's name, an objective's text, a dialogue line's speaker,
 * an actor's display name, and for a base the layout it places, since a base id
 * is a minted UUID and the contents list reads one the same way.
 *
 * A team is keyed by participant id, so its label is that participant's name.
 * Groups are missing on purpose: nothing in the document names one.
 */
export function missionIssueLabels(scenario: Scenario): IssueLabels {
  const layouts = new Map(scenario.blueprints.map((b) => [b.id, b.name]));
  return {
    zones: labelsFor(
      scenario.zones,
      (z) => z.id,
      (z) => z.name,
    ),
    actors: labelsFor(
      scenario.actors,
      (a) => a.id,
      (a) => a.state?.name,
    ),
    // The compiled mission spells a base "prefabs", which is the key a path
    // arrives under. See PART above.
    prefabs: labelsFor(
      scenario.bases,
      (b) => b.id,
      (b) => layouts.get(b.blueprint),
    ),
    triggers: labelsFor(
      scenario.triggers,
      (t) => t.id,
      (t) => t.name,
    ),
    objectives: labelsFor(
      scenario.objectives,
      (o) => o.id,
      (o) => o.text,
    ),
    dialogue: labelsFor(
      scenario.dialogue,
      (d) => d.id,
      (d) => d.speaker,
    ),
    teams: labelsFor(
      scenario.setup.participants ?? [],
      (p) => p.id,
      (p) => p.name,
    ),
  };
}

/**
 * Where an issue is, in the terms the editor uses. Null when the path does not
 * point into the mission table.
 *
 * A list position is counted from one, because that is how the panel that holds
 * it is read. An entry that has an id is named by whatever `labels` calls it,
 * and by the id as well.
 */
export function issueLocation(
  path: string,
  labels: IssueLabels = {},
): string | null {
  const parts = pathParts(path);
  if (!parts) return null;
  const said: string[] = [];
  for (const { name, ref } of parts) {
    // `params` is how the compiled file nests a step's parameters. The author
    // sees the parameter, not the table it sits in.
    if (name === "params") continue;
    // A name with no entry here is a parameter or a field, which is already
    // what the form calls it.
    const part = PART[name];
    const label = part ? i18n._(part) : name;
    if (ref === null) said.push(label);
    else if (ref.startsWith('"'))
      said.push(`${label} ${named(ref, labels[name])}`);
    else said.push(`${label} ${Number(ref) + 1}`);
  }
  const [first, ...rest] = said;
  if (!first) return null;
  return [first, ...rest.map(lowerFirstMidSentence)].join(", ");
}

/**
 * One entry of a registry, as the author reads it: their own name for it, then
 * the id in brackets.
 *
 * Both, rather than one or the other. The label is the row they are looking at,
 * and the id is what `mission.lua` carries and what the objective and dialogue
 * panels keep beside the row for exactly this (issue #2248). It is also what
 * tells two zones called "north" apart, because a label is not unique and is
 * not meant to be.
 *
 * The id alone when there is no label, when the label is the id, or when the
 * path is quoted in a way that will not parse. That covers a kind with no name
 * of its own and a thing the author has not named yet, which is where an
 * objective with no text starts and where the warning about it fires.
 */
function named(
  ref: string,
  labels: Record<string, string> | undefined,
): string {
  let id: string;
  try {
    id = String(JSON.parse(ref));
  } catch {
    return ref;
  }
  const label = labels?.[id];
  return label === undefined || label === id ? `"${id}"` : `"${label}" (${id})`;
}

/** One issue as the author is told it: where it is, then what is wrong. */
export function describeIssue(
  issue: MissionIssue,
  labels: IssueLabels = {},
): string {
  const where = issueLocation(issue.path, labels) ?? issue.path;
  const { message } = issue;
  return t`${where}: ${message}`;
}

/**
 * Read a compiled mission back out of the game archive at `root` and validate
 * it. An empty array means the engine can be shown the mission.
 *
 * A file that will not load at all comes back as one issue rather than a thrown
 * error, so a caller has a single list to put in front of the author whatever
 * went wrong.
 */
export async function validateCompiledMission(
  root: string,
  scenarioId: string,
  map?: MapExtent,
  units?: { name: string }[],
  features?: { name: string }[],
  rooms?: MapRooms | null,
): Promise<MissionIssue[]> {
  const path = missionPath(scenarioId);
  let mission: unknown;
  try {
    ({ mission } = await scenarioReadMission({ root, path }));
  } catch (err) {
    const message = describeError(err);
    return [{ path, message }];
  }
  return validateMission(mission, map, units, features, rooms);
}

/**
 * Validate a compiled mission that has already been read, whatever read it.
 *
 * A mission inside a packaged `.sd7`/`.sdz` has no path on disk for
 * `VFS.Include` to open, so the archive reader pulls the bytes out and hands
 * the text here. `scenario_eval_mission` builds the same table
 * `scenario_read_mission` does, so a mission is told the same things whichever
 * way it was read.
 */
export async function validateCompiledMissionText(
  missionLua: string,
  map?: MapExtent,
  units?: { name: string }[],
  features?: { name: string }[],
  rooms?: MapRooms | null,
): Promise<MissionIssue[]> {
  let mission: unknown;
  try {
    ({ mission } = await scenarioEvalMission({ source: missionLua }));
  } catch (err) {
    const message = describeError(err);
    return [{ path: "mission.lua", message }];
  }
  return validateMission(mission, map, units, features, rooms);
}
