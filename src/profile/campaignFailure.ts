import { t } from "@lingui/core/macro";
/**
 * What to say about a campaign coilbox would not load. The scenario half is
 * `scenarioFailure.ts`, and this is its own module for the same reason.
 */

import { describeJsonError } from "./jsonError";

/** One rejected campaign, in the words the health checklist lists it by. */
export interface CampaignFailureText {
  /** The campaign's own title, or a placeholder when nothing readable says. */
  name: string;
  /** Why it was rejected. */
  error: string;
}

interface Titled {
  title?: unknown;
}

/**
 * The campaign's title, from each place `parseCampaignJson` finds the document:
 * an export's `payload`, `payload.campaign` when it carries clips, `campaign` in
 * the older wrapper, or the file itself.
 */
function campaignTitle(json: string): string {
  try {
    const o = JSON.parse(json) as Titled & {
      payload?: Titled & { campaign?: Titled };
      campaign?: Titled;
    };
    const documents = [o?.payload?.campaign, o?.payload, o?.campaign, o];
    for (const document of documents) {
      const title = document?.title;
      if (typeof title === "string" && title.trim()) return title;
    }
  } catch {
    // Unparseable, so the syntax error is the useful part, not the title.
  }
  return t`(unnamed)`;
}

/** Why a campaign was rejected: a located JSON syntax error, or a schema mismatch. */
function campaignError(json: string): string {
  try {
    JSON.parse(json);
  } catch (e) {
    return describeJsonError(json, e).message;
  }
  return t`valid JSON but does not match the campaign schema`;
}

/** One rejected campaign document, named and explained. */
export function describeCampaignFailure(json: string): CampaignFailureText {
  return { name: campaignTitle(json), error: campaignError(json) };
}
