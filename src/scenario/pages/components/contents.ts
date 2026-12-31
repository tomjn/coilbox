/**
 * What a scenario has put on its map, as a list.
 *
 * Units are drawn true to size, which is right, so a factory on a 16km map is a
 * few pixels across at the zoom the whole map is framed at and an author has to
 * hunt for their own placements (#830). This is the other way in: everything the
 * document holds, by name, in one list, so a thing is found by what it is rather
 * than by hitting the right pixel.
 *
 * Arithmetic on plain values, so it can be tested without a GPU. The panel that
 * shows it is `ContentsList.tsx`, and where the camera goes when an entry is
 * picked is `focusCamera` in `scene.ts`.
 */

import { plural, t } from "@lingui/core/macro";
import { countLine } from "@/blueprint/countLine";
import type { TerrainStep } from "@/blueprint/model";
import { GROUP_SPACING } from "@/lib/scenarioEditing/placements";
import { parsePlacementKey, placementKey } from "@/placement/placements";
import { doorMiddle, doorStateLabel } from "../../mapRooms";
import {
  baseBuildings,
  type PlacedBuilding,
  type Point,
  type Scenario,
} from "../../model";
import { doorKey, type NamedMapDoor, parseDoorKey } from "./doors";
import {
  baseLabels,
  groupLabels,
  groupSize,
  parsePathKey,
  uniqueLabels,
} from "./groups";
import { parseZoneKey, zoneCenter, zoneExtent, zoneKey } from "./zones";

/** The kinds of thing the list holds, in the order it lists them. */
export type ContentKind =
  | "actor"
  | "group"
  | "base"
  | "feature"
  | "zone"
  | "door";

/** One thing the document put on the map. */
export interface ContentEntry {
  /**
   * What picking this entry selects, in the surface's one selection namespace,
   * so a pick from the list and a click on the map say the same thing.
   */
  key: string;
  kind: ContentKind;
  /** The id of the actor, group, base or feature, for matching a selection
   *  back to the entry it belongs to. */
  id: string;
  label: string;
  /** What it is made of, in a few words. */
  detail: string;
  /** Where the camera goes to look at it, in elmos. */
  pos: Point;
  /** How far it reaches from `pos`, in elmos, so the camera can stand back far
   *  enough to show all of it. A zone is kilometres across. */
  span: number;
  /** The participant it belongs to, or null for a zone, a feature or a door,
   *  which belong to nobody. */
  team: string | null;
}

/** What a group is made of, and whether it has anywhere to go. The orders are
 *  worth saying here because a group's path is the thing an author comes back
 *  to a group for (#842). */
function groupDetail(group: Scenario["groups"][number]): string {
  const size = groupSize(group);
  const units = plural(size, { one: "# unit", other: "# units" });
  const orderCount = group.orders.length;
  if (orderCount === 0) return units;
  const orders = plural(orderCount, { one: "# order", other: "# orders" });
  return t`${units} · ${orders}`;
}

function buildingCount(count: number): string {
  return plural(count, { one: "# building", other: "# buildings" });
}

/** How far a group's formation reaches from its point, in elmos. The runtime
 *  lays its counts out in a square-ish grid, which is what the editor draws. */
function groupSpan(group: Scenario["groups"][number]): number {
  const side = Math.ceil(Math.sqrt(Math.max(1, groupSize(group))));
  return ((side - 1) / 2) * GROUP_SPACING;
}

/** How far a base's buildings and terrain steps reach from its origin, in
 *  elmos. */
function baseSpan(
  buildings: PlacedBuilding[],
  terrain: readonly TerrainStep[] = [],
): number {
  const reach = (far: number, point: Point) =>
    Math.max(far, Math.abs(point.x), Math.abs(point.z));
  return terrain
    .flatMap((step) => step.points)
    .reduce(reach, buildings.map((b) => b.offset).reduce(reach, 0));
}

/**
 * Everything the document puts on the map, in the order the map draws it:
 * actors, then groups, then bases, then features, then zones.
 *
 * An actor goes by its display name when it has one, the way every other picker
 * in the editor offers one, and a group by its name as `groupLabels` reads it,
 * which is its place in the document until it has one. A base goes by the layout it
 * places (issue #1423), numbered only when two bases place the same one. A
 * zone goes by the name it was given, which is what a trigger names it by.
 *
 * Zones are here for a reason of their own. A click picks whichever zone's sheet
 * the ray reaches first, which is decided by how the sheets drape, so a zone
 * drawn inside another can be impossible to select by clicking at all (#911).
 * Picking it out of a list does not depend on hitting the right pixel.
 *
 * A feature goes by the name an author gave it, and by its type until then
 * (issue #5843), the same way an unnamed actor goes by its unit type.
 *
 * Last come the doors of the map that the mission uses (issue #7510). One that
 * the map does not have stands nowhere, so only the Doors panel lists it.
 */
export function sceneContents(
  scenario: Pick<
    Scenario,
    "actors" | "groups" | "bases" | "blueprints" | "zones"
  > &
    Partial<Pick<Scenario, "features" | "doors">>,
  mapDoors: readonly NamedMapDoor[] = [],
): ContentEntry[] {
  const actorLabels = uniqueLabels(
    scenario.actors.map((actor) => actor.state?.name?.trim() || actor.unitDef),
  );
  const actors = scenario.actors.map<ContentEntry>((actor, i) => ({
    key: placementKey("actor", actor.id),
    kind: "actor",
    id: actor.id,
    label: actorLabels[i],
    detail: actor.unitDef,
    pos: actor.pos,
    span: 0,
    team: actor.team,
  }));
  const groupNames = groupLabels(scenario.groups);
  const groups = scenario.groups.map<ContentEntry>((group, i) => ({
    key: placementKey("group", group.id, 0),
    kind: "group",
    id: group.id,
    label: groupNames[i],
    detail: groupDetail(group),
    pos: group.pos,
    span: groupSpan(group),
    team: group.team,
  }));
  const baseNames = baseLabels(scenario.blueprints, scenario.bases);
  const bases = scenario.bases.map<ContentEntry>((base, i) => {
    const buildings = baseBuildings(scenario.blueprints, base);
    const terrain =
      scenario.blueprints.find((b) => b.id === base.blueprint)?.terrain ?? [];
    return {
      key: placementKey("base", base.id, 0),
      kind: "base",
      id: base.id,
      label: baseNames[i],
      detail:
        terrain.length > 0
          ? countLine(buildings.length, terrain.length)
          : buildingCount(buildings.length),
      pos: base.origin,
      span: baseSpan(buildings, terrain),
      team: base.team,
    };
  });
  const placedFeatures = scenario.features ?? [];
  const featureLabels = uniqueLabels(
    placedFeatures.map((feature) => feature.name || feature.featureDef),
  );
  const features = placedFeatures.map<ContentEntry>((feature, i) => ({
    key: placementKey("feature", feature.id),
    kind: "feature",
    id: feature.id,
    label: featureLabels[i],
    detail: feature.featureDef,
    pos: feature.pos,
    span: 0,
    team: null,
  }));
  const zoneLabels = uniqueLabels(scenario.zones.map((zone) => zone.name));
  const zones = scenario.zones.map<ContentEntry>((zone, i) => ({
    key: zoneKey(zone.id),
    kind: "zone",
    id: zone.id,
    label: zoneLabels[i],
    detail: zone.shape === "box" ? t`box` : t`circle`,
    pos: zoneCenter(zone),
    span: Math.max(...Object.values(zoneExtent(zone))),
    team: null,
  }));
  const doors = (scenario.doors ?? []).flatMap<ContentEntry>((door) => {
    const own = mapDoors.find(({ id }) => id === door.door);
    if (!own) return [];
    return {
      key: doorKey(own.id),
      kind: "door",
      id: own.id,
      label: door.id,
      detail: doorStateLabel(door.starts ?? own.state),
      pos: doorMiddle(own),
      span: Math.hypot(own.x2 - own.x1, own.z2 - own.z1) / 2,
      team: null,
    };
  });
  return [...actors, ...groups, ...bases, ...features, ...zones, ...doors];
}

/** A layout the scenario holds that no base is placed from. */
export interface LayoutEntry {
  /** The `blueprints` id, which is what deleting it names. */
  id: string;
  name: string;
  /** What it is made of, in a few words. */
  detail: string;
  /** Nothing in it, so there is no base to place from it (issue #1450). A base
   *  with no buildings and no terrain steps draws nothing and can never be
   *  selected again. */
  empty: boolean;
}

/**
 * The layouts this scenario is carrying and not currently placing (issue #1424).
 *
 * A scenario keeps a layout after the last base placed from it goes, so an
 * author who deletes a base while they rethink where it stands still has the
 * geometry to put back. Kept means findable: without this the layout is in the
 * document and nowhere on screen, which is worse than losing it, so the list of
 * what a scenario holds carries these underneath what is on the map.
 *
 * Findable also means usable. A row is where an author puts one back on the map
 * (issue #1450), which is what `empty` is for.
 */
export function unplacedLayouts(
  scenario: Pick<Scenario, "blueprints" | "bases">,
): LayoutEntry[] {
  const placed = new Set(scenario.bases.map((base) => base.blueprint));
  return scenario.blueprints
    .filter((layout) => !placed.has(layout.id))
    .map((layout) => {
      const count = layout.buildings.length;
      const steps = layout.terrain?.length ?? 0;
      const buildings =
        steps > 0 ? countLine(count, steps) : buildingCount(count);
      return {
        id: layout.id,
        name: layout.name,
        detail: layout.ordered ? t`${buildings} · build order` : buildings,
        empty: count === 0 && steps === 0,
      };
    });
}

/**
 * The entry the current selection belongs to, or null when the selection is
 * nothing this list holds.
 *
 * A group's fifth unit and its first are the same entry, and so is a point on
 * one of its paths, so working on a group any of the three ways lights the list
 * up the same way picking from the list does.
 */
export function contentsSelection(
  entries: ContentEntry[],
  selected: string | null,
): string | null {
  if (!selected) return null;
  const ref = parsePlacementKey(selected);
  if (ref)
    return (
      entries.find((entry) => entry.kind === ref.kind && entry.id === ref.id)
        ?.key ?? null
    );
  const path = parsePathKey(selected);
  if (path)
    return (
      entries.find(
        (entry) => entry.kind === "group" && entry.id === path.groupId,
      )?.key ?? null
    );
  // A zone key names either the zone or one of its handles, and both mean the
  // same zone is what is being worked on.
  const zone = parseZoneKey(selected);
  if (zone)
    return (
      entries.find((entry) => entry.kind === "zone" && entry.id === zone.id)
        ?.key ?? null
    );
  const door = parseDoorKey(selected);
  return entries.find(({ key }) => door && key === selected)?.key ?? null;
}
