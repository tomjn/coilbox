/**
 * Whether a scenario or a campaign mission is released to players (issue #6214).
 *
 * A document that is Ready carries nothing, so one written before the status
 * existed is Ready. It lives beside the scenario model because the campaign
 * model imports from this folder and not the other way round.
 */

export interface Release {
  status: "draft" | "soon";
  /** Whether players see it listed and locked, or do not see it at all. */
  players: "locked" | "hidden";
}

/** What players see when the author has picked a status and nothing else. */
export function defaultRelease(status: Release["status"]): Release {
  return { status, players: status === "draft" ? "hidden" : "locked" };
}

/**
 * Narrow a document's `release` value, returning undefined for Ready. A status
 * this build does not know reads as Draft and Hidden, so a newer file does not
 * release something by accident.
 */
export function parseRelease(value: unknown): Release | undefined {
  if (value === undefined || value === null) return undefined;
  const raw = typeof value === "object" ? value : {};
  const status = "status" in raw ? raw.status : undefined;
  if (status === "ready") return undefined;
  if (status !== "draft" && status !== "soon") return defaultRelease("draft");
  const players = "players" in raw ? raw.players : undefined;
  return players === "locked" || players === "hidden"
    ? { status, players }
    : defaultRelease(status);
}

export function isReady(item: { release?: Release }): boolean {
  return item.release === undefined;
}
