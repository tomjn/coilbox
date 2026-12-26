import { describe, expect, it } from "vitest";
import { type Campaign, parseCampaignJson } from "../campaign/model";
import { wrapCampaignForExport } from "../campaign/transfer";
import { newScenario } from "../scenario/create";
import { describeCampaignFailure } from "./campaignFailure";

const good: Campaign = {
  schemaVersion: 1,
  id: "basic",
  type: "ta",
  title: "Basic Training",
  description: "",
  missions: [
    {
      id: "m1",
      title: "First",
      briefing: "",
      objectives: [],
      disabledUnits: [],
      skippable: false,
      snapshot: newScenario("First").setup,
    },
  ],
  createdAt: "t0",
  updatedAt: "t1",
} as unknown as Campaign;

/** The campaign with a mission that has lost its setup. */
const damaged = {
  ...good,
  missions: [{ id: "m1", title: "First" }],
} as unknown as Campaign;

const media = {
  portraits: { "a.png": "data:image/png;base64,aGk=" },
} as unknown as Parameters<typeof wrapCampaignForExport>[1];

const shapes: [string, (c: Campaign) => unknown][] = [
  ["the bare document", (c) => c],
  ["an export", (c) => wrapCampaignForExport(c)],
  [
    "an export that carries clips",
    (c) => {
      const file = wrapCampaignForExport(c) as unknown as { payload: unknown };
      return { ...file, payload: { campaign: c, media } };
    },
  ],
  [
    "the older wrapper",
    (c) => ({ format: "coilbox-campaign", version: 1, campaign: c }),
  ],
];

describe("describeCampaignFailure", () => {
  it.each(shapes)("names a damaged campaign in %s", (_, shape) => {
    // The shape itself loads, so only the damage stops the other one.
    expect(parseCampaignJson(JSON.stringify(shape(good)))).not.toBeNull();
    const json = JSON.stringify(shape(damaged));
    expect(parseCampaignJson(json)).toBeNull();
    expect(describeCampaignFailure(json)).toEqual({
      name: "Basic Training",
      error: "valid JSON but does not match the campaign schema",
    });
  });

  it.each(["{ title: ", "null", "[]", '{"title": "  "}', '{"title": 4}'])(
    "calls %s unnamed",
    (json) => {
      const failure = describeCampaignFailure(json);
      expect(failure.name).toBe("(unnamed)");
      expect(failure.error).not.toBe("");
    },
  );
});
