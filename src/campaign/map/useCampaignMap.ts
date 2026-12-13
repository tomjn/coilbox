import { useMemo } from "react";
import { useHandmadeMap } from "../../conquest/handmade/useHandmadeMaps";
import type { GalaxyDoc } from "../../conquest/model";
import type { Campaign } from "../model";
import { resolveCampaignMap } from "./resolve";
import type { CampaignMap } from "./source";

export type CampaignMapState =
  | { state: "none" }
  | { state: "loading" }
  | { state: "ready"; doc: GalaxyDoc }
  | { state: "missing"; title?: string };

/** A campaign's map, as far as it can be drawn. */
export function useCampaignMap(campaign: Campaign): CampaignMapState {
  // Compared by value, because a saved campaign is read back as new objects
  // and the map view rebuilds its whole scene when the document changes.
  const key = campaign.map ? JSON.stringify(campaign.map) : undefined;
  const source = campaign.map?.source;
  const { loading, result } = useHandmadeMap(
    source?.source === "handmade" ? source.id : undefined,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new title alone must not rebuild the document
  return useMemo((): CampaignMapState => {
    if (key === undefined) return { state: "none" };
    if (loading) return { state: "loading" };
    const map = JSON.parse(key) as CampaignMap;
    const doc = resolveCampaignMap(map, campaign, () =>
      result?.ok ? result.doc : null,
    );
    if (doc) return { state: "ready", doc };
    const title = map.source.source === "handmade" && map.source.title;
    return { state: "missing", ...(title ? { title } : {}) };
  }, [key, campaign.id, loading, result]);
}
