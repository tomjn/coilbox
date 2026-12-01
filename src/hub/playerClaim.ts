import { t } from "@lingui/core/macro";
import { defineCommand } from "@picoframe/plugin-sdk";
import { describeError } from "@/i18n/uiError";
import { coldStart, serverError } from "./api";
import { isHubOrigin } from "./config";

/**
 * Claiming a player's hub page (issue #5580): `POST /api/v1/players/claims`, the
 * contract in `hub-php/docs/player-claims.md` in tomjn/coilbox-hub. The request is
 * made in Rust, where the access token is, as a publish is (see `./publish`).
 * What the hub's answer means is worded here.
 *
 * The hub cannot check a lobby sign-in, so it takes Coilbox's word for which
 * account this is. Callers pass only the account a live connection is signed in
 * as.
 */

/** The lobby account to claim: the server as Coilbox connected to it, and the
 *  `userId` that server gave the signed-in user. */
export interface PlayerClaim {
  host: string;
  port: number;
  account: number;
}

/**
 * How an attempt ended. `claimed` stands. `waiting` is held for a moderator,
 * because somebody else holds the account or a moderator took it from the same
 * user before. `page` is the player's page, where the owner changes what it
 * shows, and is null when the hub has no page for that server yet.
 */
export type PlayerClaimResult =
  | { kind: "claimed"; page: string | null }
  | { kind: "waiting"; page: string | null }
  | { kind: "refused"; reason: string };

const hubClaimPlayerPage = defineCommand<
  { hubUrl: string; claim: PlayerClaim },
  { status: number; body: unknown }
>("coilbox-hub", "hub_claim_player_page");

/**
 * The number the hub wants for a lobby `userId`, or null when the server gave
 * none. The hub reads 0 as "the lobby gave none", so that is null here too, and
 * only digits count, so a stray name or sign never becomes a claim.
 */
export function lobbyAccountNumber(userId: string | undefined): number | null {
  const digits = userId?.trim() ?? "";
  if (!/^\d+$/.test(digits)) return null;
  const account = Number(digits);
  return Number.isSafeInteger(account) && account > 0 ? account : null;
}

/** The answer's `page`, kept only when it is a page of the hub it came from,
 *  since it is opened in a browser. */
function pageOf(body: unknown, hubUrl: string): string | null {
  const url = (body as { page?: unknown } | null | undefined)?.page;
  return typeof url === "string" && isHubOrigin(url, hubUrl) ? url : null;
}

function refusalMessage(status: number, body: unknown): string {
  if (status === 401) {
    return t`The hub would not accept your sign-in. Sign out and back in under Settings > Coilbox hub, then try again.`;
  }
  const said = serverError(body);
  if (status >= 500) {
    return `${said ?? t`The hub could not take the claim.`} ${coldStart()}`;
  }
  return said ?? t`The hub refused that request (HTTP ${status}).`;
}

/** Claim a player page as whoever is signed in to the hub. Never throws. */
export async function claimPlayerPage(
  hubUrl: string,
  claim: PlayerClaim,
): Promise<PlayerClaimResult> {
  let answer: { status: number; body: unknown };
  try {
    answer = await hubClaimPlayerPage({ hubUrl, claim });
  } catch (e) {
    return { kind: "refused", reason: describeError(e) };
  }
  const { status, body } = answer;
  const state = (body as { state?: unknown } | null | undefined)?.state;
  if (status === 200 && (state === "claimed" || state === "waiting")) {
    return { kind: state, page: pageOf(body, hubUrl) };
  }
  return { kind: "refused", reason: refusalMessage(status, body) };
}
