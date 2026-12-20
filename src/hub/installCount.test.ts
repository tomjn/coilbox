import { afterEach, describe, expect, it, vi } from "vitest";

// Same stubs as importCount.test.ts: the published picoframe dists use
// extensionless relative imports Vitest's node resolver won't load.
vi.mock("@picoframe/frame", () => ({
  useSetting: () => [true, () => {}],
}));
vi.mock("@picoframe/plugin-sdk", () => ({
  defineCommand: () => async () => ({}),
}));

import { installCountUrl, reportInstall } from "./installCount";

const HUB = "https://hub.test";

describe("installCountUrl", () => {
  it("addresses the widget listing that was installed", () => {
    expect(installCountUrl("widgets", "w1", HUB, true)).toBe(
      "https://hub.test/api/v1/widgets/w1/installed",
    );
  });

  it("addresses the skin listing that was installed", () => {
    expect(installCountUrl("skins", "s1", HUB, true)).toBe(
      "https://hub.test/api/v1/skins/s1/installed",
    );
  });

  it("keeps a hub served under a path prefix", () => {
    expect(
      installCountUrl("skins", "s1", "https://example.test/hub/", true),
    ).toBe("https://example.test/hub/api/v1/skins/s1/installed");
  });

  it("encodes an id that would otherwise change the path", () => {
    expect(installCountUrl("widgets", "a/b", HUB, true)).toBe(
      "https://hub.test/api/v1/widgets/a%2Fb/installed",
    );
  });

  it("reports nothing for an install that came from no listing", () => {
    expect(installCountUrl("widgets", undefined, HUB, true)).toBeNull();
  });

  it("reports nothing when there is no hub this session trusts", () => {
    expect(installCountUrl("widgets", "w1", null, true)).toBeNull();
  });

  it("reports nothing for a distribution that switched counting off", () => {
    expect(installCountUrl("widgets", "w1", HUB, false)).toBeNull();
  });
});

describe("reportInstall", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts with no body", () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);

    reportInstall(`${HUB}/api/v1/widgets/w1/installed`);

    expect(fetch).toHaveBeenCalledWith(
      "https://hub.test/api/v1/widgets/w1/installed",
      { method: "POST" },
    );
  });

  it("sends nothing when there is nothing to report", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    reportInstall(null);

    expect(fetch).not.toHaveBeenCalled();
  });

  it("raises nothing when the hub cannot be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );

    expect(() =>
      reportInstall(`${HUB}/api/v1/skins/s1/installed`),
    ).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("raises nothing when fetch throws at once", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("blocked");
      }),
    );

    expect(() =>
      reportInstall(`${HUB}/api/v1/skins/s1/installed`),
    ).not.toThrow();
  });
});
