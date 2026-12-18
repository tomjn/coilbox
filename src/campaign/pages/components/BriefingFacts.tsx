import { Plural, Trans } from "@lingui/react/macro";
import { Ban, Flag, Map as MapIcon, Swords } from "lucide-react";
import type { ReactNode } from "react";
import { formatList } from "@/lib/format";
import { RANDOM_SIDE } from "../../../play/participants";
import { missionBriefingFacts } from "../../briefing";
import type { BriefingFact, Campaign, CampaignMission } from "../../model";

/**
 * The player's own side, or nothing when it is empty or random. An empty side
 * means the engine picks the game's first side, and the briefing does not look
 * that up.
 */
function playerSide(mission: CampaignMission): string | undefined {
  const you = mission.snapshot.participants[0];
  if (!you || you.spectator) return undefined;
  const side = you.side.trim();
  return side === "" || you.side === RANDOM_SIDE ? undefined : side;
}

/**
 * The AIs on the other ally teams. A spectating player has no opponents, and an
 * AI row with no AI chosen is an empty slot, not an opponent.
 */
function opponents(mission: CampaignMission) {
  const [you, ...others] = mission.snapshot.participants;
  if (!you || you.spectator) return [];
  return others.filter((p) => p.ai && p.allyTeam !== you.allyTeam);
}

/** The distinct sides the opponents name, leaving out empty and random ones. */
function opponentSides(mission: CampaignMission): string[] {
  const sides = opponents(mission)
    .map((p) => p.side.trim())
    .filter((side) => side !== "" && side !== RANDOM_SIDE);
  return [...new Set(sides)];
}

/** Whether a fact has something to say for this mission. */
function hasFact(fact: BriefingFact, mission: CampaignMission): boolean {
  switch (fact) {
    case "side":
      return playerSide(mission) !== undefined;
    case "opponents":
      return opponents(mission).length > 0;
    case "map":
      return true;
    case "restrictions":
      return mission.disabledUnits.length > 0;
  }
}

const ICON = "size-4";

function FactText({
  fact,
  mission,
}: {
  fact: BriefingFact;
  mission: CampaignMission;
}) {
  switch (fact) {
    case "side": {
      const side = playerSide(mission);
      return <Trans>You play {side}</Trans>;
    }
    case "opponents": {
      const sides = opponentSides(mission);
      if (sides.length > 0) {
        const named = formatList(sides, "conjunction");
        return <Trans>Against {named}</Trans>;
      }
      return (
        <Plural
          value={opponents(mission).length}
          one="Against # opponent"
          other="Against # opponents"
        />
      );
    }
    case "map":
      return <>{mission.snapshot.mapName}</>;
    case "restrictions":
      return (
        <Plural
          value={mission.disabledUnits.length}
          one="# unit withheld"
          other="# units withheld"
        />
      );
  }
}

const ICONS: Record<BriefingFact, ReactNode> = {
  side: <Flag className={ICON} />,
  opponents: <Swords className={ICON} />,
  map: <MapIcon className={ICON} />,
  restrictions: <Ban className={ICON} />,
};

/**
 * The row of facts the campaign's author chose for a briefing, drawn last in the
 * briefing card. A fact with nothing to say for this mission is left out, and
 * when none is left, no row is drawn. A layout that already says a fact
 * elsewhere on the screen leaves it out through `omit`.
 */
export function BriefingFacts({
  campaign,
  mission,
  omit = [],
}: {
  campaign: Campaign;
  mission: CampaignMission;
  omit?: BriefingFact[];
}) {
  const facts = missionBriefingFacts(campaign, mission).filter(
    (fact) => !omit.includes(fact) && hasFact(fact, mission),
  );
  if (facts.length === 0) return null;
  return (
    <ul
      data-testid="briefing-facts"
      className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border/50 pt-3 text-sm"
    >
      {facts.map((fact) => (
        <li key={fact} className="flex items-center gap-1.5">
          <span className="text-muted-foreground" aria-hidden>
            {ICONS[fact]}
          </span>
          <span>
            <FactText fact={fact} mission={mission} />
          </span>
        </li>
      ))}
    </ul>
  );
}
