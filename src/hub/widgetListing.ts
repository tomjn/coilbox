import { t } from "@lingui/core/macro";
import { defineCommand } from "@picoframe/plugin-sdk";
import { describeError } from "@/i18n/uiError";
import { coldStart, serverError } from "./api";
import { isHubOrigin } from "./config";

/**
 * Adding a widget listing to the hub (issue #5553): `POST /api/v1/widgets`, the
 * contract in `hub-php/docs/widget-listings.md` in tomjn/coilbox-hub. The
 * request is made in Rust, where the access token is, as a publish is (see
 * `./publish`). What the hub's answer means is worded here.
 */

/** The request body, by the hub's field names. */
export interface WidgetListing {
  /** The address in the file's `@updateURL` header, exactly as written. */
  source_url: string;
  /** Game shortnames, as the hub's games list spells them. */
  games: string[];
  title: string;
  description: string;
  author: string;
  licence: string;
}

/** How an attempt ended. `page` is the listing's page on the hub: the new one,
 *  or the one that already has the address. */
export type ListingResult =
  | { ok: true; page: string | null }
  | { ok: false; reason: string; page: string | null };

const hubPublishWidget = defineCommand<
  { hubUrl: string; listing: WidgetListing },
  { status: number; body: unknown }
>("coilbox-hub", "hub_publish_widget");

/** A listing's `page_url`, kept only when it is a page of the hub it came
 *  from, since it is opened in a browser. */
function pageOf(listing: unknown, hubUrl: string): string | null {
  const url = (listing as { page_url?: unknown } | null | undefined)?.page_url;
  return typeof url === "string" && isHubOrigin(url, hubUrl) ? url : null;
}

function refusalMessage(status: number, body: unknown): string {
  if (status === 401) {
    return t`The hub would not accept your sign-in. Sign out and back in under Settings > Coilbox hub, then try again.`;
  }
  const said = serverError(body);
  if (status >= 500) {
    return `${said ?? t`The hub could not add it.`} ${coldStart()}`;
  }
  return said ?? t`The hub refused that request (HTTP ${status}).`;
}

/**
 * Read the hub's answer to a new listing. `taken` names the field in which a
 * refusal carries the listing that already has the address. Never throws.
 */
export async function readListingAnswer(
  hubUrl: string,
  send: () => Promise<{ status: number; body: unknown }>,
  taken: "widget" | "skin",
): Promise<ListingResult> {
  let answer: { status: number; body: unknown };
  try {
    answer = await send();
  } catch (e) {
    return { ok: false, reason: describeError(e), page: null };
  }
  const { status, body } = answer;
  if (status === 201) return { ok: true, page: pageOf(body, hubUrl) };
  return {
    ok: false,
    reason: refusalMessage(status, body),
    page: pageOf((body as Record<string, unknown> | null)?.[taken], hubUrl),
  };
}

/** Add a listing as whoever is signed in. Never throws. */
export function addWidgetToHub(
  hubUrl: string,
  listing: WidgetListing,
): Promise<ListingResult> {
  return readListingAnswer(
    hubUrl,
    () => hubPublishWidget({ hubUrl, listing }),
    "widget",
  );
}
