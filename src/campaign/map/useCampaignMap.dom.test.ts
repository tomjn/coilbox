// @vitest-environment happy-dom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HandmadeMapResult } from "../../conquest/handmade/read";
import type { GalaxyDoc } from "../../conquest/model";
import type { Campaign } from "../model";
import { useCampaignMap } from "./useCampaignMap";

const h = vi.hoisted(() => ({
  read: {} as {
    loading: boolean;
    result?: HandmadeMapResult;
    failure?: string;
  },
}));

vi.mock("../../conquest/handmade/useHandmadeMaps", () => ({
  useHandmadeMap: () => h.read,
}));

const doc = { id: "isles", nodes: [{ id: "a", name: "Alder" }] } as GalaxyDoc;

const campaign = (map?: Campaign["map"]) =>
  ({
    id: "c1",
    title: "The long march",
    missions: [{ id: "m1", title: "Landfall" }],
    ...(map ? { map } : {}),
  }) as Campaign;

const HANDMADE: Campaign["map"] = {
  source: { source: "handmade", id: "isles", title: "The Isles" },
};

const GENERATED: Campaign["map"] = {
  source: { source: "generated", style: "galaxy", seed: 7, nodeCount: 8 },
};

const render = (first: Campaign) =>
  renderHook((c: Campaign) => useCampaignMap(c), { initialProps: first });

beforeEach(() => {
  h.read = { loading: false };
});
afterEach(cleanup);

describe("useCampaignMap", () => {
  it("answers none for a campaign with no map", () => {
    expect(render(campaign()).result.current).toEqual({ state: "none" });
  });

  it("answers loading, then ready once a hand-made map is read", () => {
    h.read = { loading: true };
    const hook = render(campaign(HANDMADE));
    expect(hook.result.current).toEqual({ state: "loading" });
    h.read = { loading: false, result: { ok: true, doc } as HandmadeMapResult };
    hook.rerender(campaign(HANDMADE));
    expect(hook.result.current).toEqual({ state: "ready", doc });
  });

  it("answers missing with the map's title when it cannot be read", () => {
    h.read = { loading: false, result: { ok: false, errors: [] } };
    expect(render(campaign(HANDMADE)).result.current).toEqual({
      state: "missing",
      title: "The Isles",
    });
  });

  it("answers missing when the maps cannot be listed", () => {
    h.read = { loading: false, failure: "no folder" };
    expect(
      render(campaign({ source: { source: "handmade", id: "isles" } })).result
        .current,
    ).toEqual({ state: "missing" });
  });

  it("keeps the document while only a mission changes", () => {
    const hook = render(campaign(GENERATED));
    const first = hook.result.current;
    expect(first.state).toBe("ready");
    hook.rerender({
      ...campaign(structuredClone(GENERATED)),
      missions: [{ id: "m1", title: "Renamed" }],
    } as Campaign);
    expect(hook.result.current).toBe(first);
  });

  it("builds again when the map changes", () => {
    const hook = render(campaign(GENERATED));
    const first = hook.result.current;
    hook.rerender(campaign({ ...GENERATED, names: { "node-0": "Home" } }));
    expect(hook.result.current).not.toBe(first);
  });
});
