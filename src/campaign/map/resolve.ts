import type { GenerateOptions } from "../../conquest/generate";
import { generateMap } from "../../conquest/mapStyle";
import { type GalaxyDoc, isLandSkin } from "../../conquest/model";
import { MAP_LAYOUTS } from "../../runlite/mapRun";
import type { Campaign } from "../model";
import type { CampaignMap, GeneratedMapSource } from "./source";

const LAYOUTS: readonly string[] = [...MAP_LAYOUTS, "realstars"];

function generate(
  source: GeneratedMapSource,
  campaign: Pick<Campaign, "id" | "title">,
): GalaxyDoc | null {
  const { style, seed, nodeCount, planet, radiusLy } = source;
  const layout = LAYOUTS.includes(source.layout ?? "")
    ? (source.layout as GenerateOptions["layout"])
    : undefined;
  try {
    return generateMap(
      {
        seed,
        // The generators only copy the game onto the document.
        game: { shortname: "" },
        maps: [],
        nodeCount,
        factionCount: 1,
        layout,
        skin: style,
        // The generator reads a missing planet as Temperate, and a campaign
        // that stores none takes one from its seed.
        planet: planet ?? (isLandSkin(style) ? "random" : undefined),
        radiusLy,
        // No `names`: they come from the player's profile, and two players
        // must see the same location names.
        id: `campaign-${campaign.id}`,
        title: campaign.title,
      },
      new Date(0).toISOString(),
    );
  } catch {
    return null;
  }
}

/**
 * The map a campaign's missions are placed on, with the author's location names
 * laid over it. Null when it cannot be had: the generator failed, or `handmade`
 * does not have the map.
 */
export function resolveCampaignMap(
  map: CampaignMap,
  campaign: Pick<Campaign, "id" | "title">,
  handmade: (id: string) => GalaxyDoc | null,
): GalaxyDoc | null {
  const { source, names } = map;
  const doc =
    source.source === "handmade"
      ? handmade(source.id)
      : generate(source, campaign);
  if (!doc || !names) return doc;
  return {
    ...doc,
    nodes: doc.nodes.map((node) =>
      Object.hasOwn(names, node.id) ? { ...node, name: names[node.id] } : node,
    ),
  };
}
