import { defineCommand } from "@picoframe/plugin-sdk";
import { type ListingResult, readListingAnswer } from "./widgetListing";

/**
 * Adding a skin listing to the hub (issue #5805): `POST /api/v1/skins`, the
 * contract in `hub-php/docs/skin-listings.md` in tomjn/coilbox-hub. Sent and
 * read as a widget listing is (see `./widgetListing`). A refusal's `error` is
 * the hub's own sentence for the player.
 */
const hubPublishSkin = defineCommand<
  { hubUrl: string; repo: string },
  { status: number; body: unknown }
>("coilbox-hub", "hub_publish_skin");

/** List the skin in `repo` as whoever is signed in. Never throws. */
export function addSkinToHub(
  hubUrl: string,
  repo: string,
): Promise<ListingResult> {
  return readListingAnswer(
    hubUrl,
    () => hubPublishSkin({ hubUrl, repo }),
    "skin",
  );
}
