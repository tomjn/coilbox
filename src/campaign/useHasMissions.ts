import { useHasScenarios } from "../scenario/useListedScenarios";
import { useHasCampaigns } from "./campaigns";

/**
 * Whether the Campaigns page has anything on it, a campaign or a standalone
 * scenario, which decides whether its sidebar item shows (issue #6240).
 *
 * It is not in `campaigns.ts`, because `useListedScenarios` reads that file.
 */
export function useHasMissions(): boolean {
  const campaigns = useHasCampaigns();
  const scenarios = useHasScenarios();
  return campaigns || scenarios;
}
