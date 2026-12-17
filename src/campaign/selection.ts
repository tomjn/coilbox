/**
 * What the Campaigns page has selected, held in its address (issue #6240).
 * Plain functions. The address is shared, so a write keeps every parameter the
 * selection does not own.
 */

import { t } from "@lingui/core/macro";
import { addressProblem } from "../scenario/addressProblem";
import { isReady } from "../scenario/release";
import type { LoadedScenario } from "../scenario/storage";
import type { ScenarioWins } from "../scenario/wins";
import type { LoadedCampaign } from "./campaigns";
import type { CampaignGroup } from "./listing";
import type { ProgressFile } from "./model";
import { openingCampaign, SELECTED_PARAM } from "./status";

/** The search parameter holding the selected scenario's id. */
const SCENARIO_PARAM = "scenario";

export interface Selection {
  kind: "campaign" | "scenario";
  id: string;
}

/** A scenario wins when the address names both. */
export function readSelection(params: URLSearchParams): Selection | null {
  const scenario = params.get(SCENARIO_PARAM);
  if (scenario) return { kind: "scenario", id: scenario };
  const campaign = params.get(SELECTED_PARAM);
  return campaign ? { kind: "campaign", id: campaign } : null;
}

/** The parameters with this selected in place of whatever was. */
export function writeSelection(
  params: URLSearchParams,
  { kind, id }: Selection,
): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete(SELECTED_PARAM);
  next.delete(SCENARIO_PARAM);
  next.set(kind === "scenario" ? SCENARIO_PARAM : SELECTED_PARAM, id);
  return next;
}

/**
 * The scenario a game's Standalone scenarios card opens on: the first not won,
 * else the first. An unreleased one can never be won, so it is passed over while
 * there is a released one.
 */
export function openingScenario(
  scenarios: readonly LoadedScenario[],
  wins: ScenarioWins,
): LoadedScenario | undefined {
  const released = scenarios.filter((l) => isReady(l.scenario));
  const from = released.length > 0 ? released : scenarios;
  return from.find((l) => !wins[l.scenario.id]) ?? from[0];
}

/** The campaign or scenario on the stage. */
export type Selected =
  | { kind: "campaign"; loaded: LoadedCampaign }
  | { kind: "scenario"; loaded: LoadedScenario };

/** The first mission that carries a copy of a scenario, and its campaign. */
function missionWithScenario(
  campaigns: readonly LoadedCampaign[],
  scenarioId: string,
) {
  for (const loaded of campaigns) {
    for (const { release, scenario } of loaded.campaign.missions) {
      if (scenario?.id === scenarioId) return { loaded, release, scenario };
    }
  }
  return undefined;
}

/**
 * What the page shows for an address. A scenario that a campaign uses opens its
 * campaign. What the address names and the page does not have opens as if it
 * had not been named. Undefined when there is nothing to show at all.
 */
export function openSelection(
  params: URLSearchParams,
  groups: readonly CampaignGroup[],
  progress: ProgressFile,
  wins: ScenarioWins,
): Selected | undefined {
  const campaigns = groups.flatMap((g) => g.campaigns);
  const asked = readSelection(params);
  if (asked?.kind === "scenario") {
    const listed = groups
      .flatMap((g) => g.scenarios)
      .find((l) => l.scenario.id === asked.id);
    if (listed) return { kind: "scenario", loaded: listed };
    const used = missionWithScenario(campaigns, asked.id);
    if (used) return { kind: "campaign", loaded: used.loaded };
  }
  // Read here and not from `asked`, which has no campaign beside a scenario.
  const selected = params.get(SELECTED_PARAM);
  const campaign =
    campaigns.find((l) => l.campaign.id === selected) ??
    openingCampaign(groups, progress);
  if (campaign) return { kind: "campaign", loaded: campaign };
  const scenario = groups[0] && openingScenario(groups[0].scenarios, wins);
  return scenario && { kind: "scenario", loaded: scenario };
}

/**
 * What to tell a player whose address names a scenario the page does not list,
 * or null when it lists it. The listed ones come first, because an author's own
 * unreleased scenario is on the page.
 */
export function selectionNotice(
  scenarioId: string,
  listed: readonly LoadedScenario[],
  scenarios: LoadedScenario[],
  campaigns: readonly LoadedCampaign[],
): string | null {
  if (listed.some((l) => l.scenario.id === scenarioId)) return null;
  const used = missionWithScenario(campaigns, scenarioId);
  if (!used) return addressProblem(scenarios, scenarioId);
  // A hidden mission is not named, here or anywhere else.
  if (used.release?.players === "hidden") {
    return t`That scenario is not released yet.`;
  }
  const name = used.scenario.name;
  const campaign = used.loaded.campaign.title;
  return t`${name} is part of ${campaign}, so it is played there.`;
}
