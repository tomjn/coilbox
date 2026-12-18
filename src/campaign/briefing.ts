import type {
  BriefingFact,
  BriefingLayout,
  BriefingLine,
  Campaign,
  CampaignMission,
} from "./model";

/**
 * What a mission's briefing shows, read from the campaign document. No screen
 * is here: the briefing, the editor and the captions all ask these functions,
 * so they agree on what a layout, a fact list and a current line are.
 */

/** A line with text is one with something other than spaces in it. */
export function hasText(line: BriefingLine): boolean {
  return line.text.trim() !== "";
}

/**
 * The layout a mission's briefing uses: the mission's own, else the campaign's,
 * else `dossier`. A `transmission` mission whose script has no line with text
 * has nothing to show in that layout, so it falls back to `dossier`.
 */
export function missionBriefingLayout(
  campaign: Pick<Campaign, "briefingLayout">,
  mission: CampaignMission,
): BriefingLayout {
  const layout = mission.briefingLayout ?? campaign.briefingLayout ?? "dossier";
  if (layout === "transmission" && !mission.script?.some(hasText)) {
    return "dossier";
  }
  return layout;
}

/**
 * The mission asks for the transmission layout and has no line to show in it,
 * so its briefing is drawn as a dossier (issue #6273). `campaign` is absent
 * when the editor does not know the campaign's own layout.
 */
export function layoutFallsBack(
  campaign: Pick<Campaign, "briefingLayout"> | undefined,
  mission: CampaignMission,
): boolean {
  const asked = mission.briefingLayout ?? campaign?.briefingLayout;
  return (
    asked === "transmission" &&
    missionBriefingLayout(campaign ?? {}, mission) === "dossier"
  );
}

/**
 * The mission has a voiceover and a script with something to say, but the
 * script is not timed, so no caption will show over the voiceover (issue #6273).
 */
export function captionsWillNotShow(mission: CampaignMission): boolean {
  const script = mission.script;
  if (!mission.voiceover || !script?.some(hasText)) return false;
  return !scriptIsTimed(script);
}

/**
 * The facts a mission's briefing lists. A mission's own list replaces the
 * campaign's, and an empty one means none.
 */
export function missionBriefingFacts(
  campaign: Campaign,
  mission: CampaignMission,
): BriefingFact[] {
  return mission.briefingFacts ?? campaign.briefingFacts ?? [];
}

/**
 * Whether every line with text has a `start` and the starts never go down.
 * False for a script with no line with text, so nothing offers captions for it.
 */
export function scriptIsTimed(script: BriefingLine[]): boolean {
  const lines = script.filter(hasText);
  if (lines.length === 0) return false;
  let previous = 0;
  for (const line of lines) {
    if (line.start === undefined || line.start < previous) return false;
    previous = line.start;
  }
  return true;
}

/**
 * The line being spoken `time` seconds in: the last line with text and a start
 * at or before `time`. It ends at its own `end`, else at the next such line's
 * `start`, else never. Between an `end` and the next `start`, and before the
 * first `start`, nothing is being spoken.
 */
export function currentLine(
  script: BriefingLine[],
  time: number,
): BriefingLine | undefined {
  const timed = script.filter(
    (line) => hasText(line) && line.start !== undefined,
  );
  let index = -1;
  for (let i = 0; i < timed.length; i++) {
    if ((timed[i].start as number) <= time) index = i;
  }
  if (index < 0) return undefined;
  const line = timed[index];
  const end = line.end ?? timed[index + 1]?.start;
  return end !== undefined && time >= end ? undefined : line;
}
