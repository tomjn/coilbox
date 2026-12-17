import { t } from "@lingui/core/macro";
import type { NodeEmphasis } from "../../conquest/galaxy3d/GalaxyView";
import { type GalaxyDoc, NEUTRAL } from "../../conquest/model";
import { hslToHex } from "../../lib/teamColor";
import { RUN_DIM, TYPE_COLOR } from "../../runlite/galaxyAdapter";
import { isReady } from "../../scenario/release";
import type { Campaign } from "../model";
import type { MissionState } from "../progress";
import { campaignRoute } from "./route";

export const CAMPAIGN_PLAYER = "you";
export const CAMPAIGN_ENEMY = "enemy";

/** `edit` is the campaign builder, where any location can receive a mission. */
export type CampaignMapMode = "play" | "edit";

/** What `GalaxyView` takes to show how far the campaign has got. */
export interface CampaignOverlay {
  owners: Record<string, string>;
  /** Link keys as `"a b"`, in the order the map writes each link. */
  pathLinks: Set<string>;
  choiceIds: Set<string>;
  inertIds: Set<string>;
  /** Links the view must not light as a way forward, keyed as `pathLinks` is. */
  closedLinks: Set<string>;
  /**
   * In play mode, every location with nothing to play is faded, as Warpath
   * fades all but its next steps. A location with an available mission then
   * stands out on any map, with or without a lit link leading to it.
   */
  emphasis: Map<string, NodeEmphasis>;
}

/** A campaign's `accent` is an `H S% L%` triple, which the map view cannot read. */
function accentColor(accent: string | undefined): string {
  const found = accent
    ?.trim()
    .match(/^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%$/);
  if (!found) return TYPE_COLOR.start;
  const [h, s, l] = found.slice(1).map(Number);
  return hslToHex(h % 360, Math.min(s, 100) / 100, Math.min(l, 100) / 100);
}

/**
 * The map document for the view, with the campaign's two factions in place of
 * the map's own. A new document rebuilds the scene, so this depends on nothing
 * that changes as missions are played or placed.
 */
export function campaignMapDoc(
  map: GalaxyDoc,
  accent: string | undefined,
): GalaxyDoc {
  return {
    ...map,
    playerFactionId: CAMPAIGN_PLAYER,
    playableFactionIds: undefined,
    rules: undefined,
    factions: [
      { id: CAMPAIGN_PLAYER, name: t`You`, color: accentColor(accent) },
      { id: CAMPAIGN_ENEMY, name: t`Enemies`, color: TYPE_COLOR.battle },
    ],
    nodes: map.nodes.map((node) => ({ ...node, owner: NEUTRAL })),
  };
}

export function campaignOverlay(
  doc: GalaxyDoc,
  campaign: Campaign,
  states: Map<string, MissionState>,
  mode: CampaignMapMode,
): CampaignOverlay {
  const route = campaignRoute(doc, campaign);
  const complete = route.map((s) => states.get(s.mission.id) === "complete");
  const shown =
    mode === "edit" ? route : route.slice(0, complete.lastIndexOf(true) + 1);

  const owners: Record<string, string> = {};
  const choiceIds = new Set<string>();
  const inertIds = new Set<string>();
  const emphasis = new Map<string, NodeEmphasis>();
  for (const { id } of doc.nodes) {
    const placed = route.filter((s) => s.location === id);
    // A mission that is not Ready colours only a location with no Ready one.
    const ready = placed.filter((s) => isReady(s.mission));
    const here = (ready.length > 0 ? ready : placed).map((s) =>
      states.get(s.mission.id),
    );
    if (here.length === 0) {
      owners[id] = NEUTRAL;
      if (mode === "play") {
        inertIds.add(id);
        emphasis.set(id, { opacity: RUN_DIM.unreachable });
      }
    } else if (mode === "edit" || here.every((state) => state === "complete")) {
      owners[id] = CAMPAIGN_PLAYER;
    } else {
      owners[id] = CAMPAIGN_ENEMY;
      // Complete and locked with nothing available stays closed, as the
      // mission the location would open is the locked one.
      if (here.includes("available")) choiceIds.add(id);
      else {
        inertIds.add(id);
        emphasis.set(id, { opacity: RUN_DIM.future });
      }
    }
  }

  return {
    owners,
    pathLinks: new Set(
      shown.flatMap((s) => s.links.map(([a, b]) => `${a} ${b}`)),
    ),
    choiceIds,
    inertIds,
    // Unnamed, the view lights every link from the player's locations.
    closedLinks: new Set(
      doc.links
        .filter(([a, b]) => owners[a] !== CAMPAIGN_PLAYER || !choiceIds.has(b))
        .map(([a, b]) => `${a} ${b}`),
    ),
    emphasis,
  };
}
