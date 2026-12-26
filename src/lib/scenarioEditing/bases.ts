/**
 * Bases as the editor edits them: what a base is made of, where its buildings
 * sit relative to it, and what a factory in one is told to build.
 *
 * Arithmetic on plain values, so the rules can be tested without a GPU. Moving
 * and turning a single building already live in `editing.ts`, because a base's
 * building is picked on the map the way an actor is. What is here is everything
 * that is about the base rather than about one of its buildings.
 *
 * A base is two things in the document (issue #1310): a blueprint holding the
 * layout, and a placement naming that blueprint plus the team, the origin and
 * the mission-only fields on each building. The editor puts one down as a pair
 * and every operation here keeps the pair in step, so an author still works on
 * one base. Which half an edit lands in is the point of the split: changing the
 * team or moving the whole base touches the placement, and adding a building or
 * moving one within the base changes the layout, which is what makes that layout
 * worth keeping and using somewhere else.
 *
 * Two things come from the runtime and are not the editor's to decide. A
 * building's `offset` is measured from the base's origin, so moving one building
 * and moving the whole base are different edits. And the runtime only puts a def
 * the game calls a building through `Spring.Pos2BuildPos`: anything else spawns
 * where it is put, off the build grid, so the picker offers buildings only and
 * {@link strayDefs} says so about a document that already names something else.
 *
 * ## What two bases sharing one layout means (issue #1414)
 *
 * A placement is an instance. Nothing stops two bases naming one layout, and
 * once a saved blueprint can be dropped into a mission twice that is the point
 * of the feature rather than a mistake, but an author who drags a solar in one
 * of them means to move that solar and not the one in the base across the map.
 *
 * So an edit made through a base that shares its layout is copy on write: the
 * base gets a layout of its own, named after the one it was made from, and every
 * other base carries on standing where it stood. Nobody's work is lost either
 * way round, which is what picks this over editing them all in place.
 *
 * Editing them all in place is still worth wanting, because a layout used twice
 * in one mission is sometimes meant as one thing in two places, so every
 * function that changes a layout takes a {@link LayoutEdit} and `"shared"` says
 * to write through. Nothing defaults to it: the editor asks for it deliberately,
 * because a write through cannot be told from a copy by looking at the base in
 * front of you.
 */

import { BUILD_SQUARE } from "@/blueprint/footprint";
import type {
  BaseBlueprint,
  BlueprintBuilding,
  TerrainStep,
} from "@/blueprint/model";
import { copyTerrainStep } from "@/blueprint/payload";
import {
  type SubstitutionPlan,
  substituteQueue,
} from "@/blueprint/substitution";
import { stepsFirst } from "@/blueprint/terrainEdit";
import type { UnitDatasetEntry } from "@/content/bindings";
import type {
  BaseBuildingRole,
  PlacedBuilding,
  Point,
  Scenario,
  ScenarioBase,
} from "@/scenario/model";

/** Whole elmos. The engine takes fractions, but an author never means
 *  1023.9997. */
function round(pos: Point): Point {
  return { x: Math.round(pos.x), z: Math.round(pos.z) };
}

/** Replace one entry of a registry by id, dropping it when the update returns
 *  `null`. The list's own identity back when there is nothing to change. */
function edit<T extends { id: string }>(
  list: T[],
  id: string,
  update: (entry: T) => T | null,
): T[] {
  const at = list.findIndex((entry) => entry.id === id);
  if (at < 0) return list;
  const next = update(list[at]);
  if (next === list[at]) return list;
  const out = list.slice();
  if (next === null) out.splice(at, 1);
  else out[at] = next;
  return out;
}

/**
 * One entry moved `delta` places along a list, or the list back when the move
 * would go off either end, so an end is a no-op rather than a wrap around and a
 * caller can compare identities.
 */
function movedInList<T>(list: T[], index: number, delta: number): T[] {
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) {
    return list;
  }
  const out = list.slice();
  const [item] = out.splice(index, 1);
  out.splice(to, 0, item);
  return out;
}

/**
 * The mission-only half of a building, with the fields nothing has set left out,
 * so a base nobody has named anything in stays free of empty entries.
 */
function buildingRole(building: PlacedBuilding): BaseBuildingRole {
  const role: BaseBuildingRole = {};
  if (building.id !== undefined) role.id = building.id;
  if (building.queue !== undefined) role.queue = building.queue;
  if (building.repeat !== undefined) role.repeat = building.repeat;
  return role;
}

/**
 * The document without one of its layouts, and without the bases placed from it
 * (issue #1424).
 *
 * The only way a layout leaves a scenario. Deleting a base used to take its
 * layout with it whenever nothing else placed it, which was fine while every
 * layout was minted for one base and an unplaced one was unreachable, and wrong
 * the moment a layout is a thing an author imported and means to keep: moving a
 * base by deleting it and putting it back somewhere else threw the geometry
 * away in between.
 *
 * So a placement going never takes geometry with it, and geometry going always
 * takes its placements with it. A base is a layout put somewhere, so a base
 * whose layout has gone would be a thing the document held and nobody could
 * draw, select or delete.
 */
export function removeBlueprint(scenario: Scenario, id: string): Scenario {
  if (!scenario.blueprints.some((b) => b.id === id)) return scenario;
  return {
    ...scenario,
    blueprints: scenario.blueprints.filter((b) => b.id !== id),
    bases: scenario.bases.filter((base) => base.blueprint !== id),
  };
}

/**
 * Whether an edit made through one base changes the layout every base placed
 * from it uses, or gives this base a layout of its own.
 *
 * `"own"` everywhere by default. See the note at the top of this file.
 */
export type LayoutEdit = "own" | "shared";

/** The other bases placed from the same layout as this one, which is what makes
 *  the layout shared. */
export function sharingLayout(scenario: Scenario, id: string): string[] {
  const base = scenario.bases.find((entry) => entry.id === id);
  if (!base) return [];
  return scenario.bases
    .filter((entry) => entry.blueprint === base.blueprint && entry.id !== id)
    .map((entry) => entry.id);
}

/** A name for a copy that nothing in `taken` already answers to, so two copies
 *  of one layout are told apart in a list rather than both called the same. */
export function copyName(taken: string[], name: string): string {
  const first = `${name} copy`;
  if (!taken.includes(first)) return first;
  let n = 2;
  while (taken.includes(`${first} ${n}`)) n++;
  return `${first} ${n}`;
}

/**
 * What a layout the editor mints is called until somebody names it.
 *
 * A number rather than nothing, because a blueprint with no name shows up in a
 * picker as a blank row, and rather than the id, because the id is a UUID
 * (issue #1414).
 */
export function nextLayoutName(blueprints: BaseBlueprint[]): string {
  const taken = new Set(blueprints.map((b) => b.name));
  let n = 1;
  while (taken.has(`Blueprint ${n}`)) n++;
  return `Blueprint ${n}`;
}

/**
 * The document with a layout changed through one of the bases placed from it,
 * copying it first when another base is placed from it too.
 *
 * The copy carries the edit rather than being made and then edited, so a caller
 * cannot end up with a copy identical to the layout it came from.
 */
function writeLayout(
  scenario: Scenario,
  base: ScenarioBase,
  layout: BaseBlueprint,
  how: LayoutEdit,
  patch: Partial<Omit<BaseBlueprint, "id">>,
): Scenario {
  const shared = scenario.bases.some(
    (entry) => entry.blueprint === layout.id && entry.id !== base.id,
  );
  if (how === "shared" || !shared) {
    return {
      ...scenario,
      blueprints: edit<BaseBlueprint>(scenario.blueprints, layout.id, (b) => ({
        ...b,
        ...patch,
      })),
    };
  }
  const copy: BaseBlueprint = {
    ...layout,
    ...patch,
    // Minted here rather than passed in, because a copy is made by a drag rather
    // than by a caller that knew a layout was about to exist.
    id: crypto.randomUUID(),
    name:
      patch.name ??
      copyName(
        scenario.blueprints.map((b) => b.name),
        layout.name,
      ),
  };
  return {
    ...scenario,
    blueprints: [...scenario.blueprints, copy],
    bases: edit<ScenarioBase>(scenario.bases, base.id, (entry) => ({
      ...entry,
      blueprint: copy.id,
    })),
  };
}

/**
 * The document with one base's layout changed, as {@link LayoutEdit} says.
 *
 * The update returns `null` for an edit that lands on nothing, so a drag of a
 * building the layout has not got is the same document back rather than a copy
 * of the layout with nothing changed in it.
 */
export function editBaseLayout(
  scenario: Scenario,
  id: string,
  how: LayoutEdit,
  update: (buildings: BlueprintBuilding[]) => BlueprintBuilding[] | null,
): Scenario {
  const base = scenario.bases.find((entry) => entry.id === id);
  const layout = base
    ? scenario.blueprints.find((b) => b.id === base.blueprint)
    : undefined;
  if (!base || !layout) return scenario;
  const buildings = update(layout.buildings);
  if (!buildings) return scenario;
  return writeLayout(scenario, base, layout, how, { buildings });
}

/**
 * The document with one base's terrain steps changed, as {@link LayoutEdit}
 * says (issue #4793). The same as {@link editBaseLayout}, for the steps rather
 * than the buildings: the update returns `null` for an edit that lands on
 * nothing, and the field goes when the last step does.
 */
export function editBaseTerrain(
  scenario: Scenario,
  id: string,
  how: LayoutEdit,
  update: (
    terrain: TerrainStep[],
    layout: BaseBlueprint,
  ) => TerrainStep[] | null,
): Scenario {
  const base = scenario.bases.find((entry) => entry.id === id);
  const layout = base
    ? scenario.blueprints.find((b) => b.id === base.blueprint)
    : undefined;
  if (!base || !layout) return scenario;
  const terrain = update(layout.terrain ?? [], layout);
  if (!terrain) return scenario;
  // Every step comes before every building (issue #4817), so one read in
  // with a later place is written back first.
  return writeLayout(scenario, base, layout, how, {
    terrain: terrain.length > 0 ? stepsFirst(terrain) : undefined,
  });
}

/**
 * The document with a layout's order said to be the build order, or said not to
 * be (issue #1418).
 *
 * An edit to the layout like a rename, so a layout two bases share is copied
 * rather than written through unless the author asked for that. Whether the
 * sequence was meant is part of the layout, so a copy made from it is a copy of
 * a build order.
 */
export function setBlueprintOrdered(
  scenario: Scenario,
  id: string,
  ordered: boolean,
  how: LayoutEdit = "own",
): Scenario {
  const base = scenario.bases.find((entry) => entry.id === id);
  const layout = base
    ? scenario.blueprints.find((b) => b.id === base.blueprint)
    : undefined;
  if (!base || !layout || (layout.ordered === true) === ordered) {
    return scenario;
  }
  return writeLayout(scenario, base, layout, how, {
    ordered: ordered ? true : undefined,
  });
}

/**
 * The document with the layout one base is placed from renamed.
 *
 * A rename is an edit to the layout like any other, so renaming one two bases
 * share names a copy rather than renaming what the other base is placed from.
 * That is what "save this one as something else" means, and `"shared"` is there
 * for renaming the thing itself.
 */
export function renameBlueprint(
  scenario: Scenario,
  id: string,
  name: string,
  how: LayoutEdit = "own",
): Scenario {
  const base = scenario.bases.find((entry) => entry.id === id);
  const layout = base
    ? scenario.blueprints.find((b) => b.id === base.blueprint)
    : undefined;
  const wanted = name.trim();
  if (!base || !layout || !wanted || wanted === layout.name) return scenario;
  return writeLayout(scenario, base, layout, how, { name: wanted });
}

/**
 * The document with one of its layouts replaced by an edited version of itself
 * (issue #1416).
 *
 * This is what editing a layout as a layout does, rather than editing a base
 * that happens to be placed from one. There is no copy on write here and there
 * should not be: an author who opened "The keep" and moved a solar meant to move
 * the solar in The keep, and every base placed from The keep is a base with that
 * solar moved. Copy on write is for an edit made through one base, which cannot
 * be told from a write through by looking at the base in front of you.
 *
 * A layout emptied of buildings and terrain steps takes its bases with it, and
 * the layout itself. A base with nothing in it draws nothing and can never be
 * selected again, so it would be a thing the document held and the author could
 * not reach. One with terrain steps left stays (issues #4790, #4829).
 *
 * `from` says where each building was before the edit, so every base keeps its
 * ids and queues on the right buildings (issue #6771). Left out, no building
 * changed place.
 */
export function replaceBlueprint(
  scenario: Scenario,
  layout: BaseBlueprint,
  from?: BuildingsFrom,
): Scenario {
  if (!scenario.blueprints.some((b) => b.id === layout.id)) return scenario;
  if (layout.buildings.length === 0) {
    // A layout of terrain steps alone is still a layout (issue #4790), and a
    // mission applies its steps with nothing standing (issue #4829), so the
    // bases placed from it stay.
    if (!layout.terrain?.length) return removeBlueprint(scenario, layout.id);
  }
  return {
    ...scenario,
    blueprints: edit<BaseBlueprint>(
      scenario.blueprints,
      layout.id,
      () => layout,
    ),
    bases: from
      ? scenario.bases.map((base) =>
          base.blueprint === layout.id ? withRolesFrom(base, from) : base,
        )
      : scenario.bases,
  };
}

/* -------------------------------------------------------------------------- *
 * The document. Every one of these hands the same document back when the id
 * names nothing, so a caller can compare identities to decide whether there is
 * anything to save.
 * -------------------------------------------------------------------------- */

/**
 * The document with one more base on it, and the layout it is placed from.
 *
 * Both ids are passed in so the caller can select the building it just placed.
 * The layout gets one of its own rather than sharing the base's, because the two
 * are separate registries and a base is free to be pointed at a different layout
 * later without its own id moving.
 */
export function addBase(
  scenario: Scenario,
  id: string,
  blueprintId: string,
  base: {
    team: string;
    origin: Point;
    /** What the layout is called. Its id when the caller has nothing better,
     *  which is what a base drawn on the map has until it is saved by name. */
    name?: string;
    /** The map it is being drawn on, so the layout remembers what terrain it
     *  was shaped around (issue #1315). Empty when there is no map, which is
     *  the standalone editor, and kept as it is given for a layout that came
     *  from somewhere else already carrying one. */
    designedFor?: string;
    buildings: PlacedBuilding[];
    /** The layout's changes to the ground, carried over from the layout this
     *  one is a copy of (issue #4790). */
    terrain?: TerrainStep[];
  },
): Scenario {
  return {
    ...scenario,
    blueprints: [
      ...scenario.blueprints,
      {
        id: blueprintId,
        name: base.name ?? nextLayoutName(scenario.blueprints),
        designedFor: base.designedFor?.trim() || undefined,
        buildings: base.buildings.map((b) => ({
          def: b.def,
          offset: round(b.offset),
          facing: b.facing,
        })),
        ...(base.terrain?.length
          ? { terrain: base.terrain.map(copyTerrainStep) }
          : {}),
      },
    ],
    bases: [
      ...scenario.bases,
      {
        id,
        blueprint: blueprintId,
        team: base.team,
        origin: round(base.origin),
        buildings: base.buildings.map(buildingRole),
      },
    ],
  };
}

/**
 * The document with one more base placed from a layout it already holds
 * (issues #1327, #1450).
 *
 * The other way of adding a base. {@link addBase} mints geometry as it goes,
 * which is what drawing one building at a time needs, and this places geometry
 * the document has: a layout an author deleted the last base of while they
 * thought about where to put it back, or one just copied in from the library.
 * Nothing is duplicated, so placing "The keep" twice is one layout in two
 * places and an edit through either goes through {@link LayoutEdit}.
 *
 * The base arrives with no building roles at all. A trigger addressable id and
 * a factory queue belong to a base rather than to a layout, so a layout has
 * never carried one and a base placed from one starts without them. They are
 * added after placement rather than assumed.
 */
export function placeBlueprint(
  scenario: Scenario,
  id: string,
  blueprintId: string,
  base: { team: string; origin: Point },
): Scenario {
  if (!scenario.blueprints.some((b) => b.id === blueprintId)) return scenario;
  return {
    ...scenario,
    bases: [
      ...scenario.bases,
      {
        id,
        blueprint: blueprintId,
        team: base.team,
        origin: round(base.origin),
        buildings: [],
      },
    ],
  };
}

/**
 * The document with one more building in a base.
 *
 * The offset is measured from the base's origin, which is what the caller has to
 * work out: a click on the map is a point, and what goes in the document is that
 * point less the origin. The new building is the last one, so its index is the
 * building count before this call.
 */
export function addBuilding(
  scenario: Scenario,
  id: string,
  building: PlacedBuilding,
  how: LayoutEdit = "own",
): Scenario {
  const base = scenario.bases.find((entry) => entry.id === id);
  const layout = base
    ? scenario.blueprints.find((b) => b.id === base.blueprint)
    : undefined;
  if (!base || !layout) return scenario;

  const at = layout.buildings.length;
  const roles = base.buildings.slice();
  // Filled out to the layout's length first. A placement's list is allowed to
  // stop short where the buildings before this one say nothing, which is what a
  // layout dropped in from outside looks like, and without the padding the new
  // building's id would land on one of them.
  while (roles.length < at) roles.push({});
  roles[at] = buildingRole(building);

  const withLayout = editBaseLayout(scenario, id, how, (buildings) => [
    ...buildings,
    {
      def: building.def,
      offset: round(building.offset),
      facing: building.facing,
    },
  ]);
  return editBase(withLayout, id, { buildings: roles });
}

/** The document with one base's own fields changed. Its buildings are edited
 *  through {@link addBuilding}, {@link setQueue} and the shared move, turn and
 *  remove in `editing.ts`. */
export function editBase(
  scenario: Scenario,
  id: string,
  patch: Partial<
    Pick<
      ScenarioBase,
      "team" | "origin" | "buildings" | "difficulty" | "dormant"
    >
  >,
): Scenario {
  const bases = edit<ScenarioBase>(scenario.bases, id, (base) => ({
    ...base,
    ...patch,
  }));
  return bases === scenario.bases ? scenario : { ...scenario, bases };
}

/**
 * The document with a whole base moved towards `pos`.
 *
 * The buildings keep their offsets, which is the difference between this and
 * dragging one of them: the cluster arrives with its layout intact, its first
 * building near the point that was clicked.
 *
 * Near, rather than on, because the move is in whole build squares. Every
 * building in the base stands on the grid where it was put, and the grid repeats
 * every 16 elmos, so a base shifted by anything else arrives with all of it off
 * the grid and the engine free to shuffle each building up to half a square on
 * its own. Stopping on the square is what keeps a layout a layout.
 */
export function setOrigin(
  scenario: Scenario,
  id: string,
  pos: Point,
): Scenario {
  const from = scenario.bases.find((entry) => entry.id === id)?.origin;
  if (!from) return scenario;
  const squares = (was: number, wanted: number) =>
    was + Math.round((wanted - was) / BUILD_SQUARE) * BUILD_SQUARE;
  return editBase(scenario, id, {
    origin: round({ x: squares(from.x, pos.x), z: squares(from.z, pos.z) }),
  });
}

/**
 * The document without a base, buildings and queues and all.
 *
 * The layout it was placed from stays, even when this was the last base placed
 * from it. See {@link removeBlueprint}: what the author deleted is a base, and
 * the layout is listed as one nothing places until they say otherwise.
 */
export function removeBase(scenario: Scenario, id: string): Scenario {
  const bases = scenario.bases.filter((base) => base.id !== id);
  return bases.length === scenario.bases.length
    ? scenario
    : { ...scenario, bases };
}

/**
 * The document with one of a base's buildings gone, from both halves at once.
 *
 * The base goes with its last building, because an empty cluster is not a thing
 * an author can see or select again. Its layout stays, holding the building that
 * was left, which is the same rule deleting the base itself follows.
 */
export function removeBuilding(
  scenario: Scenario,
  id: string,
  index: number,
  how: LayoutEdit = "own",
): Scenario {
  const base = scenario.bases.find((entry) => entry.id === id);
  const layout = base
    ? scenario.blueprints.find((b) => b.id === base.blueprint)
    : undefined;
  if (!base || !layout) return scenario;
  // A base of terrain steps alone is selected by an anchor at index 0 (issue
  // #4829), and deleting it deletes the base.
  if (layout.buildings.length === 0 && index === 0) {
    return removeBase(scenario, id);
  }
  if (!layout.buildings[index]) return scenario;
  if (layout.buildings.length === 1) return removeBase(scenario, id);

  const from = [...layout.buildings.keys()].filter((i) => i !== index);
  return editBaseLayout(
    carryRoles(scenario, id, how, from),
    id,
    how,
    (buildings) => buildings.filter((_, i) => i !== index),
  );
}

/**
 * The document with one of a base's buildings moved `delta` places along the
 * layout, which is what changing a build order is (issue #1418).
 *
 * The array is the order, so this is the only edit there is to make: there is
 * nothing beside the buildings holding a sequence that could disagree with them.
 *
 * The base's own list moves with it, because the two are read by position and a
 * building's id, queue and repeat belong to that building rather than to third
 * place in the base.
 */
export function moveBuilding(
  scenario: Scenario,
  id: string,
  index: number,
  delta: number,
  how: LayoutEdit = "own",
): Scenario {
  const base = scenario.bases.find((entry) => entry.id === id);
  const layout = base
    ? scenario.blueprints.find((b) => b.id === base.blueprint)
    : undefined;
  if (!base || !layout) return scenario;

  const places = [...layout.buildings.keys()];
  const from = movedInList(places, index, delta);
  if (from === places) return scenario;

  return editBaseLayout(
    carryRoles(scenario, id, how, from),
    id,
    how,
    (buildings) => movedInList(buildings, index, delta),
  );
}

/** Where each building of an edited layout was before the edit, by position.
 *  Undefined for a building the edit added. */
export type BuildingsFrom = readonly (number | undefined)[];

/** A base with its own list following its layout's buildings to their new
 *  places, or the same base when nothing it says changed place. */
function withRolesFrom(base: ScenarioBase, from: BuildingsFrom): ScenarioBase {
  const was = base.buildings;
  if (was.every((_, i) => from[i] === i)) return base;
  const buildings = from.map((at) => (at === undefined ? {} : (was[at] ?? {})));
  return { ...base, buildings: trimmedRoles(buildings) };
}

/**
 * The document with every base a layout edit reaches carrying its ids and
 * queues along with the buildings (issue #6771).
 *
 * Call this before the layout edit, while the bases sharing the layout are
 * still the bases sharing it.
 */
function carryRoles(
  scenario: Scenario,
  id: string,
  how: LayoutEdit,
  from: BuildingsFrom,
): Scenario {
  const reached = basesEdited(scenario, id, how);
  return {
    ...scenario,
    bases: scenario.bases.map((base) =>
      reached.has(base.id) ? withRolesFrom(base, from) : base,
    ),
  };
}

/** The bases an edit made through one of them changes, as {@link LayoutEdit}
 *  says. */
function basesEdited(
  scenario: Scenario,
  id: string,
  how: LayoutEdit,
): Set<string> {
  const base = scenario.bases.find((entry) => entry.id === id);
  return new Set(
    how === "shared"
      ? scenario.bases
          .filter((entry) => entry.blueprint === base?.blueprint)
          .map((entry) => entry.id)
      : [id],
  );
}

/** A base's own list with the empty entries on the end dropped, which is how it
 *  is read back: a run of them says nothing their absence does not. */
function trimmedRoles(roles: BaseBuildingRole[]): BaseBuildingRole[] {
  let end = roles.length;
  while (end > 0 && Object.keys(roles[end - 1]).length === 0) end--;
  return roles.slice(0, end);
}

/* -------------------------------------------------------------------------- *
 * Build queues. A factory in a base can be handed a list of units to build and
 * told to loop it, which the runtime issues as build orders once the base is on
 * the map.
 * -------------------------------------------------------------------------- */

/**
 * A queue and its repeat flag as they are worth writing down.
 *
 * Both fields are optional in the format and mean nothing when the queue is
 * empty, so an empty one is left out rather than stored as `[]`, and `repeat`
 * goes with it: looping a queue with nothing in it is not a thing to say about a
 * building.
 */
export function normaliseQueue(
  queue: string[],
  repeat: boolean,
): Pick<BaseBuildingRole, "queue" | "repeat"> {
  const kept = queue.filter((def) => def.trim().length > 0);
  if (kept.length === 0) return { queue: undefined, repeat: undefined };
  return { queue: kept, repeat: repeat ? true : undefined };
}

/** The document with one building's queue replaced, dropping what
 *  {@link normaliseQueue} decides is not worth storing. */
export function setQueue(
  scenario: Scenario,
  id: string,
  index: number,
  queue: string[],
  repeat: boolean,
): Scenario {
  const bases = edit<ScenarioBase>(scenario.bases, id, (base) => {
    const layout = scenario.blueprints.find((b) => b.id === base.blueprint);
    if (!layout?.buildings[index]) return base;
    const buildings = base.buildings.slice();
    while (buildings.length <= index) buildings.push({});
    buildings[index] = {
      ...buildings[index],
      ...normaliseQueue(queue, repeat),
    };
    return { ...base, buildings };
  });
  return bases === scenario.bases ? scenario : { ...scenario, bases };
}

/**
 * The document with a base's factory queues said in another side's units (issue
 * #1493).
 *
 * The other half of converting a placed base. The layout goes through
 * `editBaseLayout` and the queues come through here, by the same plan and the
 * same {@link LayoutEdit}, because a queue is on the placement rather than in the
 * layout and would otherwise leave a Cortex factory told to build Armada's
 * units.
 *
 * `"shared"` reaches every base placed from the layout for the reason it reaches
 * every one of their factories: their buildings are being converted, so their
 * orders are too. Call this before the layout edit, so the bases sharing it are
 * still the bases sharing it rather than whatever the copy left behind.
 *
 * The same document back whenever no queue changes, so a conversion that touches
 * no order is not an undo step.
 */
export function substituteQueues(
  scenario: Scenario,
  id: string,
  plan: SubstitutionPlan,
  how: LayoutEdit = "own",
): Scenario {
  const base = scenario.bases.find((entry) => entry.id === id);
  if (!base || Object.keys(plan).length === 0) return scenario;
  const converting = basesEdited(scenario, id, how);

  let changed = false;
  const bases = scenario.bases.map((entry) => {
    if (!converting.has(entry.id)) return entry;
    let touched = false;
    const buildings = entry.buildings.map((role) => {
      const was = role.queue;
      if (!was) return role;
      const queue = substituteQueue(was, plan);
      if (queue.every((def, at) => def === was[at])) return role;
      touched = true;
      return { ...role, queue };
    });
    if (!touched) return entry;
    changed = true;
    return { ...entry, buildings };
  });

  return changed ? { ...scenario, bases } : scenario;
}

/** One more unit on the end of a queue. A queue is a list of build orders, so
 *  the same def twice is two of it rather than a mistake to fold up. */
export function plusQueued(queue: string[], def: string): string[] {
  return def ? [...queue, def] : queue;
}

/** One unit gone from a queue. */
export function withoutQueued(queue: string[], index: number): string[] {
  if (index < 0 || index >= queue.length) return queue;
  return queue.filter((_, i) => i !== index);
}

/**
 * One unit moved `delta` places along a queue.
 *
 * The queue back when the move would go off either end, so the panel can compare
 * identities and the ends are a no-op rather than a wrap around. Order is the
 * opening build: a factory told to make a builder before a scout makes the
 * builder first (issue #844).
 */
export function movedQueued(
  queue: string[],
  index: number,
  delta: number,
): string[] {
  return movedInList(queue, index, delta);
}

/* -------------------------------------------------------------------------- *
 * The game's units, as a base can use them.
 * -------------------------------------------------------------------------- */

/**
 * The units a base may be built from: the game's static ones.
 *
 * The runtime snaps a def to the build grid only when the game calls it a
 * building, so offering an author a tank here would offer them something that
 * lands off the grid and cannot be rebuilt where it stood. Mobile units belong
 * in actors and groups, which is where the editor puts them. A def the dataset
 * says nothing about is kept, because an unread dataset is not evidence.
 */
export function buildingUnits(units: UnitDatasetEntry[]): UnitDatasetEntry[] {
  return units.filter((unit) => unit.mobile !== true);
}

/**
 * The defs in a base that the game does not call buildings.
 *
 * The picker cannot put one there, but an imported or hand-edited document can,
 * and one that does is worth saying out loud rather than drawing as though it
 * were fine. Empty while the dataset is unread, so a slow read does not accuse a
 * perfectly good base.
 */
export function strayDefs(
  units: UnitDatasetEntry[],
  buildings: { def: string }[],
): string[] {
  if (units.length === 0) return [];
  const mobile = new Set(
    units.filter((unit) => unit.mobile === true).map((unit) => unit.name),
  );
  return [...new Set(buildings.map((b) => b.def).filter((d) => mobile.has(d)))];
}

/**
 * What a building can be told to build, or `null` when the game has not said.
 *
 * A queue only means anything on a factory, and a factory's own `buildoptions`
 * are what it can be asked for, so the picker offers those rather than every
 * unit in the game. `null` is "the dataset does not have this def", which is a
 * different answer from "this def builds nothing" and is shown as one: the first
 * is the editor not knowing, the second is the game saying no.
 */
export function buildableBy(
  units: UnitDatasetEntry[],
  def: string,
): UnitDatasetEntry[] | null {
  const factory = units.find((unit) => unit.name === def);
  if (!factory) return null;
  const options = new Set(factory.buildOptions ?? []);
  return units.filter((unit) => options.has(unit.name));
}
