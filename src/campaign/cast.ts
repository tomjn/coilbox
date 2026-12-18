import type { BriefingLine, Campaign, CampaignMission } from "./model";

/** Every script a mission holds: what its voiceover and its cutscene say. */
function scripts(mission: CampaignMission): BriefingLine[] {
  return [...(mission.script ?? []), ...(mission.cutsceneScript ?? [])];
}

/** How many lines, across every mission's scripts, name this cast member. */
export function castLineCount(campaign: Campaign, castId: string): number {
  let count = 0;
  for (const mission of campaign.missions) {
    for (const line of scripts(mission)) {
      if (line.speaker === castId) count++;
    }
  }
  return count;
}

/** The lines with `castId` as speaker no longer name them. Others keep their identity. */
function withoutSpeaker(
  lines: BriefingLine[] | undefined,
  castId: string,
): BriefingLine[] | undefined {
  if (!lines?.some((line) => line.speaker === castId)) return lines;
  return lines.map((line) => {
    if (line.speaker !== castId) return line;
    const { speaker: _speaker, ...rest } = line;
    return rest;
  });
}

/**
 * The campaign without one cast member. Lines that named them keep their text
 * and lose their speaker, and nothing else in any script changes. An empty cast
 * is left off the document, as a campaign that never had one has none.
 */
export function removeCastMember(campaign: Campaign, castId: string): Campaign {
  const cast = campaign.cast?.filter((c) => c.id !== castId);
  const missions = campaign.missions.map((mission) => {
    const script = withoutSpeaker(mission.script, castId);
    const cutsceneScript = withoutSpeaker(mission.cutsceneScript, castId);
    if (
      script === mission.script &&
      cutsceneScript === mission.cutsceneScript
    ) {
      return mission;
    }
    return {
      ...mission,
      ...(script ? { script } : {}),
      ...(cutsceneScript ? { cutsceneScript } : {}),
    };
  });
  return {
    ...campaign,
    cast: cast?.length ? cast : undefined,
    missions,
  };
}
