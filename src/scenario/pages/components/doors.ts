/**
 * The doors of the map that a mission uses (issue #7510), as the editor edits them. The map has the
 * door. The document has a name for it and the state it starts in.
 *
 * The name is the id, as with a variable: triggers point at it, so renaming one rewrites them.
 */

import type { ExtensionTypes } from "../../extensions";
import { doorLabels, type MapDoor } from "../../mapRooms";
import type { DoorStart, Scenario, ScenarioDoor } from "../../model";
import { rewriteRefs } from "./triggers";

/** The key that a door is selected by on the map, from its id in the map. A door that no mission
 *  uses has one too. */
export const doorKey = (inMap: string | number): string => `door:${inMap}`;

/** The id in the map of the door that a key names, or null for a key of something else. */
export const parseDoorKey = (key: string): string | null =>
  key.startsWith("door:") ? key.slice("door:".length) || null : null;

/** The door of the mission that is this door of the map. */
export const missionDoor = (
  scenario: Pick<Scenario, "doors">,
  inMap: string | number,
): ScenarioDoor | undefined =>
  scenario.doors?.find(({ door }) => door === String(inMap));

/** One door of the map with what to call it. */
export interface NamedMapDoor extends MapDoor {
  id: string;
  label: string;
}

/** The doors that a mission can use. One without leaves is a gap in a wall. */
export function usableDoors(
  doors: readonly MapDoor[] | undefined,
): NamedMapDoor[] {
  if (!doors) return [];
  const labels = doorLabels(doors);
  return doors
    .filter(({ moves }) => moves !== false)
    .map((door) => {
      const id = String(door.id);
      return { ...door, id, label: labels.get(id) ?? id };
    })
    .sort((a, b) =>
      a.label.localeCompare(b.label, undefined, { numeric: true }),
    );
}

function editDoor(
  scenario: Scenario,
  id: string,
  update: (door: ScenarioDoor) => ScenarioDoor,
): Scenario {
  if (!scenario.doors?.some((door) => door.id === id)) return scenario;
  return {
    ...scenario,
    doors: scenario.doors.map((door) => (door.id === id ? update(door) : door)),
  };
}

/** The document with one more door of the map, called what the map calls it. */
export function addDoor(
  scenario: Scenario,
  { id: door, label }: Pick<NamedMapDoor, "id" | "label">,
): Scenario {
  if (missionDoor(scenario, door)) return scenario;
  const doors = scenario.doors ?? [];
  const taken = new Set(doors.map(({ id }) => id));
  let id = label;
  for (let n = 2; taken.has(id); n++) id = `${label} (${n})`;
  return { ...scenario, doors: [...doors, { id, door }] };
}

/** The document with a door under another name, and every trigger that names it. Unchanged when the
 *  name is empty or another door has it. */
export function renameDoor(
  scenario: Scenario,
  from: string,
  to: string,
  extensions?: ExtensionTypes,
): Scenario {
  const id = to.trim();
  if (!id || id === from || scenario.doors?.some((door) => door.id === id))
    return scenario;
  const renamed = editDoor(scenario, from, (door) => ({ ...door, id }));
  return renamed === scenario
    ? scenario
    : rewriteRefs(renamed, "doorId", from, id, extensions);
}

/** The document with a door that starts in another state, or as it is on the map for undefined. */
export const setDoorStart = (
  scenario: Scenario,
  id: string,
  starts: DoorStart | undefined,
): Scenario =>
  editDoor(scenario, id, ({ starts: _, ...door }) => ({
    ...door,
    ...(starts && { starts }),
  }));

/** The document with a door that is another door of the map. Triggers go on naming it. */
export const setDoorInMap = (
  scenario: Scenario,
  id: string,
  door: string,
): Scenario =>
  missionDoor(scenario, door)
    ? scenario
    : editDoor(scenario, id, (one) => ({ ...one, door }));

/** The document without a door. Triggers that name it stay, and the problems list says so. */
export function removeDoor(scenario: Scenario, id: string): Scenario {
  if (!scenario.doors?.some((door) => door.id === id)) return scenario;
  const { doors, ...rest } = scenario;
  const left = doors.filter((door) => door.id !== id);
  return left.length > 0 ? { ...rest, doors: left } : rest;
}
