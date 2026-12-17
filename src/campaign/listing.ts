/**
 * What a campaign row says about a campaign (issue #2187).
 *
 * The twin of `scenario/listing.ts`, and kept apart from the page for the same
 * reason: the questions a row asks are worth a plain unit test, and the answers
 * are the same wherever a campaign is listed.
 *
 * A scenario row can name its game and its map because a scenario is one setup.
 * A campaign is a sequence of them, so the row answers the version of that
 * question a campaign can answer: which game its missions are on, and how many
 * games that is when they are not all on one.
 *
 * It also answers what order the rows come in (issue #2213), which is a question
 * about the list rather than about any one campaign, but is read off the same
 * fields and is worth the same plain unit test.
 */

import { plural, t } from "@lingui/core/macro";
import { sameGameFamily, stripVersionSuffix } from "../content/resolveContent";
import { relativeTime } from "../lib/relativeTime";
import type { LoadedScenario } from "../scenario/storage";
import type { LoadedCampaign } from "./campaigns";
import type { CampaignGameOrigin } from "./gameCampaigns";
import type { Campaign, ProgressFile } from "./model";
import { activePlaythrough } from "./progress";
import { leadMission, readyMissions, shownMissions } from "./release";
import { answersTo } from "./unlock";

/**
 * The game names that say which game a campaign is on: its Ready missions', so
 * that an unreleased one on another game moves nothing (issue #6214). With none
 * Ready, whichever games its missions name.
 */
function judgedGames(campaign: Campaign): (string | undefined)[] {
  const ready = readyMissions(campaign);
  if (ready.length > 0) return ready.map((m) => m.snapshot?.gameName);
  return campaign.missions.map((m) => m.snapshot?.gameName).filter(Boolean);
}

/**
 * Which game a campaign's missions are on, or null when nothing has been
 * attached yet and there is no answer.
 *
 * Every mission snapshots its own game, so a campaign can legitimately span
 * several. Rather than calling that "Mixed", it is counted: "3 games" says how
 * mixed, and an author who wrote a campaign meant to sit on one game can see at
 * a glance that it does not.
 */
export function campaignGameLabel(campaign: Campaign): string | null {
  const names = new Set(judgedGames(campaign).filter(Boolean));
  if (names.size === 0) return null;
  if (names.size === 1) return [...names][0] as string;
  const gameCount = names.size;
  return plural(gameCount, { one: "# game", other: "# games" });
}

/**
 * The game a campaign belongs to (issue #6030), or null when it has none. A
 * game's own campaign belongs to that game. Any other belongs to a game only
 * when every mission names it, at whatever version, so a campaign with no
 * missions, with a mission naming no game, or spanning games has none.
 */
export function campaignGame(loaded: LoadedCampaign): string | null {
  if (loaded.origin) return loaded.origin.gameName;
  const names = judgedGames(loaded.campaign);
  const [first] = names;
  if (!first) return null;
  return names.every((n) => n && sameGameFamily(n, first)) ? first : null;
}

/** A game's name without its version. A development copy says `$VERSION`. */
export function gameLabel(game: string): string {
  return stripVersionSuffix(game.replace("$VERSION", ""));
}

/**
 * One game's campaigns and standalone scenarios. `game` is null for those that
 * have none.
 */
export interface CampaignGroup {
  game: string | null;
  campaigns: LoadedCampaign[];
  scenarios: LoadedScenario[];
}

/**
 * Campaigns and scenarios grouped by game, a campaign's by {@link campaignGame}.
 * A scenario's is the game that ships it, else the one it is set up for.
 *
 * Games with campaigns come most recently played first, then those never played
 * in the order {@link sortCampaigns} gives their first campaign. Games with only
 * scenarios follow by name, and what has no game comes last. Scenarios keep the
 * order given.
 */
export function groupCampaigns(
  loaded: readonly LoadedCampaign[],
  progress: ProgressFile,
  scenarios: readonly LoadedScenario[],
): CampaignGroup[] {
  const groups: CampaignGroup[] = [];
  const groupFor = (game: string | null): CampaignGroup => {
    const found = groups.find((g) =>
      g.game === null || game === null
        ? g.game === game
        : sameGameFamily(g.game, game),
    );
    if (found) return found;
    const group: CampaignGroup = { game, campaigns: [], scenarios: [] };
    groups.push(group);
    return group;
  };
  for (const entry of sortCampaigns(loaded)) {
    groupFor(campaignGame(entry)).campaigns.push(entry);
  }
  for (const entry of scenarios) {
    const game = entry.origin?.gameName ?? entry.scenario.setup.gameName;
    groupFor(game || null).scenarios.push(entry);
  }
  const lastPlayed = (group: CampaignGroup) =>
    Math.max(
      ...group.campaigns.map(
        (l) =>
          Date.parse(
            activePlaythrough(progress, l.campaign.id)?.updatedAt ?? "",
          ) || 0,
      ),
    );
  const scenariosOnly = (group: CampaignGroup) => group.campaigns.length === 0;
  // A stable sort, so games never played keep the order they were made in.
  return groups
    .sort(
      (a, b) =>
        Number(a.game === null) - Number(b.game === null) ||
        Number(scenariosOnly(a)) - Number(scenariosOnly(b)) ||
        (scenariosOnly(a)
          ? gameLabel(a.game ?? "").localeCompare(gameLabel(b.game ?? ""))
          : lastPlayed(b) - lastPlayed(a)),
    )
    .map((g) => ({ ...g, campaigns: requiredFirst(g.campaigns) }));
}

/**
 * The same campaigns, each after every one of them it requires, and otherwise in
 * the order given. A requirement that loops back orders nothing, as it locks
 * nothing (see `campaignLock`).
 */
function requiredFirst(campaigns: LoadedCampaign[]): LoadedCampaign[] {
  const needs = new Map(
    campaigns.map((l) => [
      l,
      campaigns.filter(
        (other) =>
          other !== l &&
          l.campaign.requires?.some((r) => answersTo(other, r.id)),
      ),
    ]),
  );
  const reaches = (
    from: LoadedCampaign,
    to: LoadedCampaign,
    seen = new Set<LoadedCampaign>(),
  ): boolean =>
    from === to ||
    (needs.get(from) ?? []).some(
      (next) => !seen.has(next) && reaches(next, to, seen.add(next)),
    );
  const placed = new Set<LoadedCampaign>();
  const rest = [...campaigns];
  while (rest.length > 0) {
    // With the loops left out, one of the rest is always ready.
    const at = rest.findIndex((l) =>
      needs.get(l)?.every((n) => placed.has(n) || reaches(n, l)),
    );
    placed.add(rest.splice(at, 1)[0]);
  }
  return [...placed];
}

/**
 * The row's second line: the game, the size of the campaign, and when it was
 * last written. Segments with no answer are dropped rather than printed empty,
 * so a campaign with no missions reads "0 missions" rather than leading with a
 * gap where its game would be.
 */
export function campaignSummary(
  campaign: Campaign,
  now: number = Date.now(),
): string {
  const parts: string[] = [];
  const game = campaignGameLabel(campaign);
  if (game) parts.push(game);
  const count = campaign.missions.length;
  parts.push(plural(count, { one: "# mission", other: "# missions" }));
  const edited = relativeTime(campaign.updatedAt, now);
  if (edited) parts.push(t`edited ${edited}`);
  return parts.join(" · ");
}

/**
 * Whether a campaign can be played from its first mission to its last.
 *
 * Three things stop it, and all are reachable without leaving the builder:
 *
 * - No missions at all. A campaign starts this way, and one that was never
 *   finished stays this way.
 * - No Ready mission (issue #6214).
 * - A Ready mission whose snapshot names no game or no map. The preset picker offers
 *   a preset reading "No game · No map" as readily as a complete one, and the
 *   snapshot is a copy of whatever was picked. Play order is the array order, so
 *   one such mission blocks every mission after it.
 *
 * A mission with no attached scenario is not one of them. That is a preset-only
 * mission, which plays as an ordinary skirmish by design (see
 * `CampaignMission.scenario`), so a campaign made entirely of them is finished.
 */
export function campaignIsPlayable(campaign: Campaign): boolean {
  return campaignUnplayableReason(campaign) === null;
}

/**
 * The same answer as {@link campaignIsPlayable}, in words a player can act on,
 * or null when the campaign plays (issue #2219).
 *
 * The builder's Draft badge only has to say "this one is not finished", because
 * the author is one click from the editor that shows which mission is short.
 * The play list has no such click: the Campaign builder is behind a toggle
 * and a distribution can hide it outright, so a badge on its own would name a
 * problem the reader cannot even go and look at. Naming the mission is the
 * difference between a dead end and a to-do.
 *
 * The position is the mission's place among those a player sees, counting from
 * one, because that is how the detail page numbers them.
 */
export function campaignUnplayableReason(campaign: Campaign): string | null {
  if (campaign.missions.length === 0) return t`No missions yet`;
  const ready = readyMissions(campaign);
  if (ready.length === 0) return t`No missions are ready yet`;
  const short = ready.find(
    (m) => !m.snapshot?.gameName || !m.snapshot?.mapName,
  );
  if (!short) return null;
  const { snapshot } = short;
  const position = shownMissions(campaign).indexOf(short) + 1;
  if (!snapshot?.gameName && !snapshot?.mapName) {
    return t`Mission ${position} has no game or map`;
  }
  if (!snapshot?.gameName) return t`Mission ${position} has no game`;
  return t`Mission ${position} has no map`;
}

/**
 * Local campaigns before bundled ones, as the plugin already reads them, and a
 * game's own campaigns last (issue #2161).
 */
const sourceRank = { local: 0, bundled: 1, game: 2 } as const;

/**
 * The campaign list in the order an author wants to read it: their own
 * campaigns first, newest edit at the top of each group.
 *
 * The timestamp rule is `listScenarios`'s, so the two builders agree about what
 * "first" means and the campaign just saved is where the scenario just saved
 * would be. What differs is the grouping. `listScenarios` sorts local and
 * bundled together, which is fine there because the scenario list is grouped by
 * game and can be filtered by source. The campaign list is one flat list, so a
 * distribution bundling ten campaigns packaged this morning would push an
 * author's own work off the bottom of the screen. A bundled campaign's
 * `updatedAt` is whoever packaged the distribution last saving it, which is not
 * a date the reader did anything on, so it does not get to outrank one they did.
 *
 * A campaign with no `updatedAt` sorts last within its group, which is where a
 * campaign nobody can date belongs. Nothing coilbox writes is in that state:
 * every save stamps the field. A hand-authored document, or one bundled by a
 * distribution that wrote the JSON itself, can leave it out, and
 * `parseCampaignJson` reads that as the empty string rather than refusing the
 * document. The empty string sorts below every real timestamp for free, and the
 * sort is stable, so those campaigns hold the order they were read in rather
 * than shuffling between sessions.
 */
export function sortCampaigns<
  T extends { campaign: Campaign; source: "local" | "bundled" | "game" },
>(loaded: readonly T[]): T[] {
  return [...loaded].sort(
    (a, b) =>
      sourceRank[a.source] - sourceRank[b.source] ||
      b.campaign.updatedAt.localeCompare(a.campaign.updatedAt),
  );
}

/**
 * The map a campaign's row can draw when the campaign has no emblem of its own:
 * the {@link leadMission}'s, because that is the one the campaign opens on. Null
 * when there is no such mission, or it has no map.
 */
export function campaignFallbackMap(campaign: Campaign): string | null {
  return leadMission(campaign)?.snapshot?.mapName || null;
}

/**
 * The badge a read-only campaign carries in a list, or null for the player's
 * own. A game's campaign (issue #2161) names its game, which is where a player
 * would go to find out more and what has to stay installed for it to be listed.
 */
export function campaignSourceBadge(loaded: {
  source: "local" | "bundled" | "game";
  origin?: CampaignGameOrigin;
}): string | null {
  if (loaded.source === "bundled") return t`Bundled`;
  if (loaded.source === "game") {
    const game = loaded.origin?.gameName ?? "";
    return game ? t`From ${game}` : t`From a game`;
  }
  return null;
}
