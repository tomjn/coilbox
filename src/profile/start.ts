import { t } from "@lingui/core/macro";
import type { Campaign, CampaignMission } from "../campaign/model";
import { readyMissions } from "../campaign/release";
import { isSetUp } from "../scenario/listing";
import type { Scenario } from "../scenario/model";
import { isReady } from "../scenario/release";

/**
 * Where a distribution wants a new player to start (issue #3378): a campaign it
 * bundles, and optionally one mission in it. Both are the `id` fields of the
 * campaign document, which is what the routes and the progress file key on.
 *
 * Or a scenario it bundles on its own, with no campaign around it (issue
 * #3549). One or the other, never both.
 */
export interface StartConfig {
  /** The bundled campaign's `id`. */
  campaign?: string;
  /** A mission `id` in that campaign. Omitted means the campaign's first Ready mission. */
  mission?: string;
  /** The bundled scenario's `id`, in place of `campaign`. */
  scenario?: string;
}

/** A loaded campaign reduced to what resolving `start` reads. */
export interface StartCampaign {
  campaign: Campaign;
  source: "local" | "bundled" | "game";
}

/** A loaded scenario reduced to what resolving `start` reads. */
export interface StartScenario {
  scenario: Scenario;
  source: "local" | "bundled" | "game";
}

/**
 * What a profile's `start` key resolved to.
 *
 * `none` is a profile with no `start` key, which is every profile written before
 * the key existed. `problem` is a key that names nothing playable, in words the
 * health panel shows the author. The home page treats both the same way and
 * draws no card.
 *
 * `ok` is a campaign mission and `scenario` is a scenario bundled on its own.
 * Two statuses rather than one with optional fields, so code that reads the
 * mission cannot be handed a scenario by mistake.
 */
export type StartResolution =
  | { status: "none" }
  | { status: "ok"; campaign: Campaign; mission: CampaignMission }
  | { status: "scenario"; scenario: Scenario }
  | { status: "problem"; issue: string };

/**
 * Resolve the profile's `start` key against the loaded campaigns and scenarios.
 *
 * Only a bundled campaign or scenario counts. A local one with the same id
 * exists on the author's machine and nowhere else, so accepting it would hide
 * the mistake from the one person who can fix it.
 *
 * Takes the raw value because `profile.json` is cast rather than validated, so
 * anything can arrive here.
 */
export function resolveStart(
  raw: unknown,
  campaigns: readonly StartCampaign[],
  scenarios: readonly StartScenario[] = [],
): StartResolution {
  if (raw === undefined || raw === null) return { status: "none" };
  const start = raw as Partial<Record<keyof StartConfig, unknown>>;
  if (typeof raw === "object" && start.scenario !== undefined) {
    return resolveStartScenario(start, scenarios);
  }
  if (
    typeof raw !== "object" ||
    typeof start.campaign !== "string" ||
    start.campaign === ""
  ) {
    return {
      status: "problem",
      issue: t`\`start\` must be an object with a \`campaign\` id or a \`scenario\` id`,
    };
  }
  if (start.mission !== undefined && typeof start.mission !== "string") {
    return {
      status: "problem",
      issue: t`\`start.mission\` must be a mission id`,
    };
  }
  const campaignId = start.campaign;
  const named = campaigns.filter((c) => c.campaign.id === campaignId);
  const found = named.find((c) => c.source === "bundled") ?? named[0];
  if (!found) {
    return {
      status: "problem",
      issue: t`start campaign ''${campaignId}'' is not bundled. Put its export in .coilbox/campaigns/ and use the \`id\` from that file`,
    };
  }
  if (found.source === "game") {
    return {
      status: "problem",
      issue: t`start campaign ''${campaignId}'' ships inside a game, not with this distribution. Players will not have it until its export is in .coilbox/campaigns/`,
    };
  }
  if (found.source !== "bundled") {
    return {
      status: "problem",
      issue: t`start campaign ''${campaignId}'' is a local campaign, not a bundled one. Players will not have it until its export is in .coilbox/campaigns/`,
    };
  }
  const { campaign } = found;
  const campaignTitle = campaign.title;
  if (start.mission === undefined) {
    if (campaign.missions.length === 0) {
      return {
        status: "problem",
        issue: t`start campaign ''${campaignTitle}'' has no missions`,
      };
    }
    const first = readyMissions(campaign)[0];
    if (!first) {
      return {
        status: "problem",
        issue: t`start campaign ''${campaignTitle}'' has no missions that are ready`,
      };
    }
    return { status: "ok", campaign, mission: first };
  }
  const missionId = start.mission;
  const mission = campaign.missions.find((m) => m.id === missionId);
  if (!mission) {
    return {
      status: "problem",
      issue: t`start mission ''${missionId}'' is not in campaign ''${campaignTitle}''`,
    };
  }
  if (!isReady(mission)) {
    return {
      status: "problem",
      issue: t`start mission ''${missionId}'' in campaign ''${campaignTitle}'' is not ready, so players cannot open it`,
    };
  }
  return { status: "ok", campaign, mission };
}

/** The `scenario` form of `start`, once the key is known to be there. */
function resolveStartScenario(
  start: Partial<Record<keyof StartConfig, unknown>>,
  scenarios: readonly StartScenario[],
): StartResolution {
  if (start.campaign !== undefined) {
    return {
      status: "problem",
      issue: t`\`start\` names both a \`campaign\` and a \`scenario\`. Keep one of them`,
    };
  }
  if (start.mission !== undefined) {
    return {
      status: "problem",
      issue: t`\`start.mission\` goes with \`campaign\`, not with \`scenario\``,
    };
  }
  const id = start.scenario;
  if (typeof id !== "string" || id === "") {
    return {
      status: "problem",
      issue: t`\`start.scenario\` must be a scenario id`,
    };
  }
  const named = scenarios.filter((s) => s.scenario.id === id);
  const found = named.find((s) => s.source === "bundled");
  if (!found) {
    return {
      status: "problem",
      issue:
        named.length > 0
          ? t`start scenario ''${id}'' is not a bundled one. Players will not have it until its export is in .coilbox/scenarios/`
          : t`start scenario ''${id}'' is not bundled. Put its export in .coilbox/scenarios/ and use the \`id\` from that file`,
    };
  }
  if (!isReady(found.scenario)) {
    const scenarioName = found.scenario.name;
    return {
      status: "problem",
      issue: t`start scenario ''${scenarioName}'' is not ready, so players cannot play it`,
    };
  }
  if (!isSetUp(found.scenario)) {
    const scenarioName = found.scenario.name;
    return {
      status: "problem",
      issue: t`start scenario ''${scenarioName}'' names no game and map, so there is nothing to play`,
    };
  }
  return { status: "scenario", scenario: found.scenario };
}
