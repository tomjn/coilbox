/**
 * Which scenarios a player is offered, and what a row says about one.
 *
 * The Scenarios page and the Scenario builder list the same documents for
 * different reasons, so the two questions they share live here: what a scenario
 * holds, and whether it is a document worth putting in front of the engine at
 * all.
 */

import { plural, t } from "@lingui/core/macro";
import type { Campaign } from "../campaign/model";
import type { Scenario } from "./model";

/** The kinds of content a scenario is counted by, in the order they are read. */
export type ScenarioCountKey =
  | "placements"
  | "zones"
  | "triggers"
  | "objectives";

/** How many of one kind a scenario holds, and what that kind is called. */
export type ScenarioCount = {
  key: ScenarioCountKey;
  count: number;
  /** Singular, so a caller can phrase it either way. */
  noun: string;
};

/**
 * What a scenario holds, counted.
 *
 * The counts are given as data rather than as a finished string because the two
 * screens listing scenarios want different pictures of them. The Scenarios page
 * and the campaign pickers read them as a sentence, in the middle of a
 * paragraph. The Scenario builder draws them as chips (issue #2180), where a
 * wall of near identical sentences was the problem. Both start here, so neither
 * can drift from the other about what a placement is.
 */
export function scenarioCounts(scenario: Scenario): ScenarioCount[] {
  return [
    {
      key: "placements",
      count: scenario.actors.length + scenario.groups.length,
      noun: t`unit placement`,
    },
    { key: "zones", count: scenario.zones.length, noun: t`zone` },
    { key: "triggers", count: scenario.triggers.length, noun: t`trigger` },
    {
      key: "objectives",
      count: scenario.objectives.length,
      noun: t`objective`,
    },
  ];
}

/** One count named, pluralised against itself: "1 zone", "0 zones". */
export function countPhrase({ key, count }: ScenarioCount): string {
  switch (key) {
    case "placements":
      return plural(count, {
        one: "# unit placement",
        other: "# unit placements",
      });
    case "zones":
      return plural(count, { one: "# zone", other: "# zones" });
    case "triggers":
      return plural(count, { one: "# trigger", other: "# triggers" });
    case "objectives":
      return plural(count, { one: "# objective", other: "# objectives" });
  }
}

/** What a scenario holds, as a sentence, for a list row's second line. */
export function scenarioContents(scenario: Scenario): string {
  return scenarioCounts(scenario).map(countPhrase).join(" · ");
}

/**
 * Whether a scenario names both a game and a map. One that does not is a draft
 * the author has not set up yet, and nothing can be launched from it.
 */
export function isSetUp(scenario: Scenario): boolean {
  return !!scenario.setup.gameName && !!scenario.setup.mapName;
}

/**
 * The ids of the scenarios a campaign's missions carry a copy of. The Scenarios
 * page is for standalone ones, and a campaign's own are played through the
 * campaign, where an unfinished mission stays shut (issue #6214).
 */
export function campaignScenarioIds(campaigns: Campaign[]): Set<string> {
  return new Set(
    campaigns.flatMap((c) =>
      c.missions.flatMap((m) => (m.scenario ? [m.scenario.id] : [])),
    ),
  );
}

/**
 * Whether the Scenarios page lists a standalone scenario (issue #6214). One that
 * is not released is listed to its author alone: a Locked one with its label,
 * even with no game or map, and a Hidden one not at all. The author is whoever
 * can edit it with the mission builders on.
 */
export function scenarioIsListed(scenario: Scenario, author = false): boolean {
  if (scenario.release) {
    return author && scenario.release.players === "locked";
  }
  return isSetUp(scenario);
}

/**
 * The campaigns with a mission carrying a copy of this scenario, by title.
 *
 * More than one is possible. Two missions can attach the same scenario, in one
 * campaign or in two, and the attach picker does not hide a scenario that is
 * already in use. A campaign is counted once however many of its missions carry
 * it, because the question a row is answering is which campaigns depend on this
 * scenario, not how many times it appears in them.
 *
 * `scenarioIsAttached` answers the same question as a yes or no, for the delete
 * confirmation. This one keeps the titles, so a row can say how many.
 */
export function campaignsUsingScenario(
  campaigns: Campaign[],
  scenarioId: string,
): string[] {
  return campaigns
    .filter((c) => c.missions.some((m) => m.scenario?.id === scenarioId))
    .map((c) => c.title);
}

/**
 * The scenarios with something to launch, newest edit first, as
 * {@link listScenarios} already orders them. An author picks from these, so the
 * release status does not narrow them ({@link scenarioIsListed} is the player's
 * question).
 *
 * Only setup is judged here. Whether the game is *installed* is a separate
 * question, asked per row by `scenarioLaunchBlocker` so the answer can be a
 * sentence rather than a disappearance.
 */
export function playableScenarios(scenarios: Scenario[]): Scenario[] {
  return scenarios.filter(isSetUp);
}
