import type { Campaign } from "../model";
import type { CampaignMapState } from "./useCampaignMap";

/**
 * The locations a mission can be on, each id with the name to show. Null while
 * the map is still being read.
 *
 * A map that cannot be had lists no locations of its own, so this answers the
 * ids the campaign already uses, under the author's name where there is one.
 */
export function campaignLocations(
  campaign: Campaign,
  map: CampaignMapState,
): Map<string, string> | null {
  if (map.state === "loading") return null;
  if (map.state === "ready") {
    return new Map(map.doc.nodes.map((node) => [node.id, node.name]));
  }
  if (map.state === "none") return new Map();
  const names = campaign.map?.names ?? {};
  const used = campaign.missions.flatMap((m) =>
    m.location === undefined ? [] : [m.location],
  );
  return new Map(
    [...used, ...Object.keys(names)].map((id) => [
      id,
      Object.hasOwn(names, id) ? names[id] : id,
    ]),
  );
}
