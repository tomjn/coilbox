/**
 * Editing a scenario by pointing at the map: what a click, a drag and a delete
 * do to the document.
 *
 * Everything here is arithmetic on plain values, so the rules a mode relies on
 * can be tested without a GPU. What the gesture itself was is read in
 * `@/placement/pointer`, and the three.js half that turns a pointer event into a
 * point on the ground and a hit on a drawn unit lives in `useMapEditing.ts`.
 *
 * The three shapes a document places do not all move the same way. An actor is a
 * unit at a point, so it moves on its own. A group's units are a formation
 * around one point and carry no positions of their own, so dragging any of them
 * moves the whole group. A base's buildings are offsets from an origin held in
 * the blueprint it was placed from, so dragging one changes that layout and
 * leaves the rest of the base where it is.
 */

import { BUILD_SQUARE, type SnapBuilding } from "@/blueprint/footprint";
import type { BlueprintBuilding } from "@/blueprint/model";
import {
  addBase,
  editBase,
  editBaseLayout,
  type LayoutEdit,
  removeBuilding,
  setBlueprintOrdered,
} from "@/lib/scenarioEditing/bases";
import {
  actorHeading,
  normaliseHeading,
  QUARTER_TURN,
  withActorHeading,
} from "@/lib/scenarioEditing/heading";
import {
  type PlacementRef,
  parsePlacementKey,
  placementKey,
} from "@/placement/placements";
import type {
  ActorState,
  Facing,
  Point,
  Scenario,
  ScenarioActor,
  ScenarioFeature,
  ScenarioGroup,
} from "@/scenario/model";
import { baseBuildings } from "@/scenario/model";

/** Positions are whole elmos. The engine takes fractions, but nothing in an
 *  editor gains from writing 1023.9997 into a document. */
function round(pos: Point): Point {
  return { x: Math.round(pos.x), z: Math.round(pos.z) };
}

/** Which of a group's `units` entries the `index`th drawn unit came from, or
 *  `-1` when the group has fewer units than that. */
function groupEntryAt(group: ScenarioGroup, index: number): number {
  let seen = 0;
  for (let i = 0; i < group.units.length; i++) {
    seen += group.units[i].count;
    if (index < seen) return i;
  }
  return -1;
}

/** Replace one entry of a registry by id, dropping it when the update returns
 *  `null`. Returns the original list when the id is not in it, or when the
 *  update decided there was nothing to change. */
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
 * The document with one building of a base changed, in the blueprint the base
 * was placed from.
 *
 * Where a building stands and which way it faces are the layout, not the
 * placement, so this is the half of a base that a saved blueprint carries and
 * that another mission placing the same one would get. Which is why it goes
 * through {@link editBaseLayout}: a base sharing its layout with another gets a
 * copy of its own rather than dragging the other base's building with it.
 */
function editBaseBuilding(
  scenario: Scenario,
  ref: PlacementRef,
  how: LayoutEdit,
  update: (building: BlueprintBuilding) => BlueprintBuilding,
): Scenario {
  return editBaseLayout(scenario, ref.id, how, (buildings) => {
    const building = buildings[ref.index];
    if (!building) return null;
    const next = buildings.slice();
    next[ref.index] = update(building);
    return next;
  });
}

/**
 * The document with the thing this key names moved by `delta` elmos.
 *
 * The same document back when the key names nothing, so a caller can compare
 * identities to decide whether there is anything to save.
 *
 * A base's building is put on the build grid on the way down, because that is
 * where the engine will stand it and a layout drawn anywhere else is a layout
 * that cannot be built. Without a `snap` it lands where it was dropped, which is
 * what happens while the game's units are still being read.
 *
 * It is carried from the square it is drawn on rather than from the point its
 * layout names (issue #1517). The two are up to half a build square apart on any
 * layout coilbox did not author, and a drag is somebody moving the building they
 * can see: measured from the other point, a drag of two elmos landed a whole
 * square away. So the first drag of such a building writes its own square down,
 * which changes the number on the axis that was not dragged without moving the
 * building along it.
 */
export function movePlacement(
  scenario: Scenario,
  key: string,
  delta: Point,
  snap?: SnapBuilding,
  how: LayoutEdit = "own",
): Scenario {
  const ref = parsePlacementKey(key);
  if (!ref) return scenario;
  const shift = (pos: Point): Point =>
    round({ x: pos.x + delta.x, z: pos.z + delta.z });

  if (ref.kind === "actor") {
    const actors = edit<ScenarioActor>(scenario.actors, ref.id, (actor) => ({
      ...actor,
      pos: shift(actor.pos),
    }));
    return actors === scenario.actors ? scenario : { ...scenario, actors };
  }

  if (ref.kind === "group") {
    const groups = edit<ScenarioGroup>(scenario.groups, ref.id, (group) => ({
      ...group,
      pos: shift(group.pos),
    }));
    return groups === scenario.groups ? scenario : { ...scenario, groups };
  }

  // A feature lands where it was dropped: the engine stands one at any point,
  // not on the build grid (issue #5843).
  if (ref.kind === "feature") {
    return editFeature(scenario, ref.id, (feature) => ({
      ...feature,
      pos: shift(feature.pos),
    }));
  }

  const origin = scenario.bases.find((entry) => entry.id === ref.id)?.origin;
  if (!origin) return scenario;
  return editBaseBuilding(scenario, ref, how, (building) => {
    const named = {
      x: origin.x + building.offset.x,
      z: origin.z + building.offset.z,
    };
    const drawn = snap ? snap(named, building.def, building.facing) : named;
    const moved = shift(drawn);
    const at = snap ? snap(moved, building.def, building.facing) : moved;
    return {
      ...building,
      offset: round({ x: at.x - origin.x, z: at.z - origin.z }),
    };
  });
}

/** Whether the thing a key names has a facing to turn. A group's units are
 *  spawned facing south together, so a group has none. A feature turns to any
 *  angle, and a quarter turn is one of those (issue #5844). */
export function canTurn(key: string): boolean {
  const ref = parsePlacementKey(key);
  return (
    ref?.kind === "actor" || ref?.kind === "base" || ref?.kind === "feature"
  );
}

/** A facing turned `steps` quarter turns clockwise, staying in the engine's
 *  0 south, 1 east, 2 north, 3 west. */
export function turnFacing(facing: Facing, steps: number): Facing {
  const turned = (((facing + steps) % 4) + 4) % 4;
  return turned as Facing;
}

/**
 * A point turned `steps` quarter turns about another point, the same way round
 * as {@link turnFacing} turns a facing.
 *
 * One quarter turn is `x' = x0 - z0 + z`, `z' = z0 + x0 - x`, which sends a
 * point due south of the pivot to due east of it: exactly the way a facing of
 * south becomes a facing of east. Position and facing turning opposite ways
 * would tear a cluster apart rather than turn it.
 *
 * A quarter turn is addition and subtraction, so on the whole elmos a document
 * stores there is no rounding here at all, and four of them are the point
 * itself again rather than nearly it. That exactness is the whole reason a
 * selection can be turned about a common centre when a single building cannot
 * be re-snapped (issue #1523): nothing is measured, nothing is put back on a
 * grid, and so nothing creeps.
 */
export function turnedAbout(pos: Point, pivot: Point, steps: number): Point {
  const quarters = ((steps % 4) + 4) % 4;
  let out = pos;
  for (let turn = 0; turn < quarters; turn++) {
    out = {
      x: pivot.x - pivot.z + out.z,
      z: pivot.z + pivot.x - out.x,
    };
  }
  return out;
}

/**
 * The document with the thing this key names turned, or the same document when
 * it has no facing.
 *
 * Turning a building moves it, and there is no way to turn one without moving
 * it. A footprint's sides swap on an odd facing, so a rectangle that centred in
 * the middle of a build square on one axis centres on the corner between four
 * of them once it is on its side, and both answers are half a build square from
 * where it was drawn.
 *
 * So a turn writes the facing and nothing else (issue #1523). The point the
 * layout names is what the engine is asked about at every facing, which is what
 * makes a turn mean one thing: the same facing always puts the building on the
 * same square, turning back puts it back, and a full circle leaves it where it
 * started. Writing the new square down instead re-asked the engine about its
 * own last answer, and the engine breaks the tie the same way every time, so
 * four quarter turns walked a fusion plant a square east and two squares south.
 *
 * Which is why this takes no `snap`. A drag has to be measured from the square
 * the building is drawn on, because a drag is a distance and the author is
 * moving what they can see (issue #1517). A turn is not a distance, and
 * measuring it from the drawn square is what makes it creep.
 */
export function turnPlacement(
  scenario: Scenario,
  key: string,
  steps = 1,
  how: LayoutEdit = "own",
): Scenario {
  const ref = parsePlacementKey(key);
  if (!ref) return scenario;

  if (ref.kind === "actor") {
    return turnActor(scenario, ref.id, steps * QUARTER_TURN);
  }

  if (ref.kind === "base") {
    return editBaseBuilding(scenario, ref, how, (building) => ({
      ...building,
      facing: turnFacing(building.facing, steps),
    }));
  }

  if (ref.kind === "feature") {
    return turnFeature(scenario, ref.id, steps * QUARTER_TURN);
  }

  return scenario;
}

/**
 * The document with the thing this key names removed.
 *
 * What "removed" means follows what was clicked. An actor goes. One of a group's
 * units is one off that def's count, and the group goes when its last unit does.
 * A base's building goes, and the base goes with its last building, because an
 * empty cluster is not a thing an author can see or select again.
 */
export function removePlacement(
  scenario: Scenario,
  key: string,
  how: LayoutEdit = "own",
): Scenario {
  const ref = parsePlacementKey(key);
  if (!ref) return scenario;

  if (ref.kind === "actor") {
    const actors = scenario.actors.filter((actor) => actor.id !== ref.id);
    return actors.length === scenario.actors.length
      ? scenario
      : { ...scenario, actors };
  }

  if (ref.kind === "group") {
    const groups = edit<ScenarioGroup>(scenario.groups, ref.id, (group) => {
      const at = groupEntryAt(group, ref.index);
      if (at < 0) return group;
      const units = group.units.slice();
      const entry = units[at];
      if (entry.count > 1) units[at] = { ...entry, count: entry.count - 1 };
      else units.splice(at, 1);
      return units.length === 0 ? null : { ...group, units };
    });
    return groups === scenario.groups ? scenario : { ...scenario, groups };
  }

  if (ref.kind === "feature") {
    return editFeature(scenario, ref.id, () => null);
  }

  return removeBuilding(scenario, ref.id, ref.index, how);
}

/** How far a duplicate lands from the placement it was copied from, in
 *  elmos: one build square, so the copy is never drawn stacked exactly on the
 *  original with nothing on screen to tell the two apart. */
const DUPLICATE_OFFSET = BUILD_SQUARE;

/**
 * A copy of the placement this key names, offset one build square so it is
 * never drawn on top of the original, with a fresh id so nothing that already
 * addresses the original - a base building's own addressable id, most of all -
 * now also names the copy.
 *
 * Null for a key naming anything {@link parsePlacementKey} does not: a zone or
 * a point on a path, which Cmd+D leaves alone (issue #2277). Null too when the
 * key names a placement the document no longer has, the same "gone" case
 * every other map key answers with nothing done.
 *
 * A base is duplicated with its own copy of the layout it was placed from
 * rather than sharing the original's, the same choice {@link addBase} makes
 * for a base drawn fresh: the two are separate registries, and a duplicate
 * that silently shared geometry with the base it was copied from would turn
 * one edit into two.
 */
export function duplicatePlacement(
  scenario: Scenario,
  key: string,
): { scenario: Scenario; key: string } | null {
  const ref = parsePlacementKey(key);
  if (!ref) return null;
  const shift = (pos: Point): Point =>
    round({ x: pos.x + DUPLICATE_OFFSET, z: pos.z + DUPLICATE_OFFSET });

  if (ref.kind === "actor") {
    const actor = scenario.actors.find((one) => one.id === ref.id);
    if (!actor) return null;
    const id = crypto.randomUUID();
    const actors = [
      ...scenario.actors,
      { ...actor, id, pos: shift(actor.pos) },
    ];
    return {
      scenario: { ...scenario, actors },
      key: placementKey("actor", id),
    };
  }

  if (ref.kind === "group") {
    const group = scenario.groups.find((one) => one.id === ref.id);
    if (!group) return null;
    const id = crypto.randomUUID();
    const groups = [
      ...scenario.groups,
      { ...group, id, pos: shift(group.pos) },
    ];
    return {
      scenario: { ...scenario, groups },
      key: placementKey("group", id, 0),
    };
  }

  if (ref.kind === "feature") {
    const feature = scenario.features?.find((one) => one.id === ref.id);
    if (!feature) return null;
    const id = crypto.randomUUID();
    return {
      scenario: addFeature(scenario, id, {
        ...feature,
        pos: shift(feature.pos),
      }),
      key: placementKey("feature", id),
    };
  }

  const base = scenario.bases.find((one) => one.id === ref.id);
  if (!base) return null;
  const buildings = baseBuildings(scenario.blueprints, base);
  if (buildings.length === 0) return null;
  const layout = scenario.blueprints.find((one) => one.id === base.blueprint);
  const id = crypto.randomUUID();
  const placed = addBase(scenario, id, crypto.randomUUID(), {
    team: base.team,
    origin: shift(base.origin),
    name: layout?.name,
    designedFor: layout?.designedFor,
    terrain: layout?.terrain,
    buildings: buildings.map((building) => ({
      def: building.def,
      offset: building.offset,
      facing: building.facing,
      // A fresh id for any building a trigger can address, so the copy
      // never answers to the id the original does.
      id: building.id === undefined ? undefined : crypto.randomUUID(),
      queue: building.queue,
      repeat: building.repeat,
    })),
  });
  const settings = {
    ...(base.dormant !== undefined ? { dormant: base.dormant } : {}),
    ...(base.difficulty ? { difficulty: base.difficulty } : {}),
  };
  return {
    scenario: setBlueprintOrdered(
      editBase(placed, id, settings),
      id,
      layout?.ordered === true,
    ),
    key: placementKey("base", id, 0),
  };
}

/**
 * The document with one more actor on it.
 *
 * The id is passed in rather than minted here so the caller can select what it
 * just placed, and so this stays a pure function of its arguments.
 */
export function addActor(
  scenario: Scenario,
  id: string,
  actor: Omit<ScenarioActor, "id">,
): Scenario {
  return {
    ...scenario,
    actors: [...scenario.actors, { ...actor, id, pos: round(actor.pos) }],
  };
}

/**
 * The document with one more feature on it (issue #5843), the id passed in for
 * the reason {@link addActor} takes one.
 */
export function addFeature(
  scenario: Scenario,
  id: string,
  feature: Omit<ScenarioFeature, "id">,
): Scenario {
  return {
    ...scenario,
    features: [
      ...(scenario.features ?? []),
      { ...feature, id, pos: round(feature.pos) },
    ],
  };
}

/**
 * The document with one feature changed by `update`, or dropped when it
 * returns null. The same document when no feature has that id. A list left
 * empty is taken off the document, which is how one that never placed a
 * feature is written.
 */
export function editFeature(
  scenario: Scenario,
  id: string,
  update: (feature: ScenarioFeature) => ScenarioFeature | null,
): Scenario {
  const before = scenario.features ?? [];
  const features = edit<ScenarioFeature>(before, id, update);
  if (features === before) return scenario;
  if (features.length > 0) return { ...scenario, features };
  const { features: _gone, ...rest } = scenario;
  return rest;
}

/** The document with a feature turned to a heading in radians (issue #5844). */
export function setFeatureHeading(
  scenario: Scenario,
  id: string,
  heading: number,
): Scenario {
  const to = normaliseHeading(heading);
  return editFeature(scenario, id, (feature) =>
    feature.heading === to ? feature : { ...feature, heading: to },
  );
}

/** The document with a feature turned `angle` radians from where it faces. */
export function turnFeature(
  scenario: Scenario,
  id: string,
  angle: number,
): Scenario {
  const feature = scenario.features?.find((one) => one.id === id);
  if (!feature) return scenario;
  return setFeatureHeading(scenario, id, feature.heading + angle);
}

/** The document with an actor turned to a heading in radians, and its facing
 *  to the quarter nearest it (issue #5845). */
export function setActorHeading(
  scenario: Scenario,
  id: string,
  heading: number,
): Scenario {
  const actors = edit<ScenarioActor>(scenario.actors, id, (actor) => {
    const turned = withActorHeading(actor, heading);
    return turned.facing === actor.facing && turned.heading === actor.heading
      ? actor
      : turned;
  });
  return actors === scenario.actors ? scenario : { ...scenario, actors };
}

/** The document with an actor turned `angle` radians from where it faces, so a
 *  quarter turn of a unit at 37.5 degrees leaves it at 127.5. */
export function turnActor(
  scenario: Scenario,
  id: string,
  angle: number,
): Scenario {
  const actor = scenario.actors.find((one) => one.id === id);
  if (!actor) return scenario;
  return setActorHeading(scenario, id, actorHeading(actor) + angle);
}

/** The document with a feature's name set, or taken off when it is blank. */
export function renameFeature(
  scenario: Scenario,
  id: string,
  name: string,
): Scenario {
  const trimmed = name.trim();
  return editFeature(scenario, id, (feature) => {
    if ((feature.name ?? "") === trimmed) return feature;
    const { name: _old, ...rest } = feature;
    return trimmed ? { ...rest, name: trimmed } : rest;
  });
}

/**
 * The document with one actor's fields changed, or the same document when no
 * actor has that id.
 *
 * The patch is applied as given, so the caller decides what a field means.
 * Position and state have their own paths: {@link movePlacement} rounds, and
 * {@link setActorState} drops what does not need saying.
 */
export function editActor(
  scenario: Scenario,
  id: string,
  patch: Partial<Omit<ScenarioActor, "id">>,
): Scenario {
  const actors = edit<ScenarioActor>(scenario.actors, id, (actor) => ({
    ...actor,
    ...patch,
  }));
  return actors === scenario.actors ? scenario : { ...scenario, actors };
}

/**
 * The least health an actor can be placed with, as a fraction of its maximum.
 *
 * The runtime sets health to `max * hp` at spawn, and a unit set to nothing dies
 * the moment it is created, which is not what "nearly dead" means to whoever
 * dragged the slider to the bottom.
 */
export const MIN_ACTOR_HP = 0.01;

/**
 * An actor's overrides as they are worth writing down, or `undefined` when it
 * has none.
 *
 * Every field here overrides what the game would do on its own, so a field
 * holding the game's own answer is dropped rather than stored: full health, not
 * invulnerable, selectable, no display name. That keeps a document readable, and
 * keeps an actor nobody has touched free of a `state` block that says nothing.
 */
export function normaliseActorState(state: ActorState): ActorState | undefined {
  const out: ActorState = {};
  const hp = state.hp;
  if (hp !== undefined && Number.isFinite(hp) && hp < 1) {
    out.hp = Math.max(MIN_ACTOR_HP, hp);
  }
  if (state.invulnerable) out.invulnerable = true;
  if (state.unselectable) out.unselectable = true;
  const name = state.name?.trim();
  if (name) out.name = name;
  return Object.keys(out).length ? out : undefined;
}

/** The document with one actor's overrides replaced by {@link
 *  normaliseActorState} of what was given. */
export function setActorState(
  scenario: Scenario,
  id: string,
  state: ActorState,
): Scenario {
  return editActor(scenario, id, { state: normaliseActorState(state) });
}
