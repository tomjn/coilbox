import type { GalaxyDoc } from "../../conquest/model";
import { isReady } from "../../scenario/release";
import type { Campaign, CampaignMission } from "../model";
import type { MissionState } from "../progress";

type Link = GalaxyDoc["links"][number];

/** A placed mission, and the way to it from the placed mission before it. */
export interface RouteStep {
  mission: CampaignMission;
  location: string;
  /** Each link as the map writes it. Empty for the first placed mission. */
  links: Link[];
}

/**
 * The links of a shortest path between two locations, or none when there is no
 * path. Links run both ways. The search takes each location's links in the
 * order the map lists them, so equally short paths resolve the same way on
 * every machine.
 */
function shortestPath(links: Link[], from: string, to: string): Link[] {
  const roads = new Map<string, [string, Link][]>();
  const addRoad = (at: string, road: [string, Link]) => {
    const list = roads.get(at);
    if (list) list.push(road);
    else roads.set(at, [road]);
  };
  for (const link of links) {
    const [a, b] = link;
    addRoad(a, [b, link]);
    addRoad(b, [a, link]);
  }

  const cameBy = new Map<string, [string, Link]>();
  const queue = [from];
  // The queue grows while it is walked.
  for (const at of queue) {
    for (const [next, link] of roads.get(at) ?? []) {
      if (next === from || cameBy.has(next)) continue;
      cameBy.set(next, [at, link]);
      queue.push(next);
    }
  }

  const path: Link[] = [];
  for (let step = cameBy.get(to); step; step = cameBy.get(step[0])) {
    path.unshift(step[1]);
  }
  return path;
}

/**
 * The campaign's route across a map, in play order. A mission whose location
 * the map does not have takes no part.
 */
export function campaignRoute(doc: GalaxyDoc, campaign: Campaign): RouteStep[] {
  const known = new Set(doc.nodes.map((n) => n.id));
  const route: RouteStep[] = [];
  for (const mission of campaign.missions) {
    const { location } = mission;
    if (location === undefined || !known.has(location)) continue;
    const previous = route.at(-1);
    route.push({
      mission,
      location,
      links: previous
        ? shortestPath(doc.links, previous.location, location)
        : [],
    });
  }
  return route;
}

/**
 * The mission a location opens: the first one there that is not complete, or
 * the last one when all are complete. Those that are not Ready are passed over
 * unless the location has no other.
 */
export function missionAtLocation(
  campaign: Campaign,
  states: Map<string, MissionState>,
  location: string,
): CampaignMission | undefined {
  const all = campaign.missions.filter((m) => m.location === location);
  const ready = all.filter(isReady);
  const here = ready.length > 0 ? ready : all;
  return here.find((m) => states.get(m.id) !== "complete") ?? here.at(-1);
}
