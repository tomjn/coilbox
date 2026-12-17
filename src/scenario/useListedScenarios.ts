import { useMemo } from "react";
import { useCampaigns } from "../campaign/campaigns";
import { useFeature } from "../general/features";
import { campaignScenarioIds, scenarioIsListed } from "./listing";
import { useScenarios } from "./scenarios";
import { isEditable } from "./storage";

/**
 * Every stored scenario, and the ones of them the Scenarios page lists. Both
 * lists wait for the campaigns, or a campaign's own scenario would be listed
 * until they had loaded (issue #6214).
 */
export function useListedScenarios() {
  const { scenarios, loading, error } = useScenarios();
  const { campaigns, loading: campaignsLoading } = useCampaigns();
  const builderOn = useFeature("missions");
  const listed = useMemo(() => {
    const inCampaigns = campaignScenarioIds(campaigns.map((c) => c.campaign));
    return scenarios.filter(
      (l) =>
        !inCampaigns.has(l.scenario.id) &&
        scenarioIsListed(l.scenario, builderOn && isEditable(l)),
    );
  }, [scenarios, campaigns, builderOn]);
  return { scenarios, listed, loading: loading || campaignsLoading, error };
}

/**
 * Whether there is anything on the Scenarios page, which is what decides
 * whether a player sees it in the nav at all. Mirrors the Campaigns item, which
 * appears once a campaign exists.
 */
export function useHasScenarios(): boolean {
  const { listed, loading } = useListedScenarios();
  return !loading && listed.length > 0;
}
