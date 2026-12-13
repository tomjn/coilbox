/**
 * The history state that tells the campaign page which mission's briefing the
 * player is coming back from, so it opens on that mission's location.
 */
export function cameFromMission(missionId: string) {
  return { cameFromMission: missionId };
}

/** The mission named by a campaign page's history state, if any. */
export function missionCameFrom(state: unknown): string | undefined {
  const id = (state as { cameFromMission?: unknown } | null)?.cameFromMission;
  return typeof id === "string" ? id : undefined;
}
