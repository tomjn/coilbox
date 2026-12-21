import { afterEach, describe, expect, it, vi } from "vitest";
import { containerKindName, containerKindPlural } from "@/container/names";
import {
  describeItem,
  fetchHubGames,
  fetchHubItems,
  fetchHubMapPacks,
  fetchHubWidget,
  HUB_KINDS,
  HUB_LIST_KINDS,
  hubGameFactionsUrl,
  hubGamesUrl,
  hubItemsUrl,
  hubItemUrl,
  hubMapPacksUrl,
  kindLabelPlural,
  kindsPlural,
  readFactionsBody,
  readGamesBody,
  readItemBody,
  readItemsBody,
  readLobbyServersBody,
  readMapPacksBody,
} from "./api";

const BASE = "https://hub.example";

function itemsBody(items: unknown[] = []) {
  return {
    format: "coilbox-hub-items",
    version: 1,
    page: 1,
    page_size: 24,
    total: items.length,
    items,
  };
}

/** Stub `fetch` with one canned response. */
function stubFetch(
  response: Partial<Response> & { json?: () => Promise<unknown> },
) {
  const fn = vi.fn(async () => response as Response);
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("hubItemsUrl", () => {
  it("asks only for widgets beside items when nothing is filtered", () => {
    expect(hubItemsUrl(BASE, {})).toBe(`${BASE}/api/v1/items?widgets=1`);
  });

  it("leaves blank filters off rather than sending them empty", () => {
    expect(hubItemsUrl(BASE, { kind: [], tag: [""], q: "  ", game: "" })).toBe(
      `${BASE}/api/v1/items?widgets=1`,
    );
  });

  it("carries every filter the API accepts", () => {
    const url = new URL(
      hubItemsUrl(BASE, {
        kind: ["challenge"],
        game: "Balanced Annihilation",
        map: "Comet Catcher",
        tag: ["1v1"],
        author: ["tomjn"],
        q: "obsidian",
        sort: "title",
        page: 3,
      }),
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      kind: "challenge",
      game: "Balanced Annihilation",
      map: "Comet Catcher",
      tag: "1v1",
      author: "tomjn",
      q: "obsidian",
      widgets: "1",
      sort: "title",
      page: "3",
    });
  });

  it("repeats kind, author and tag for more than one value", () => {
    const url = new URL(
      hubItemsUrl(BASE, {
        kind: ["preset", "blueprint"],
        author: ["tomjn", "someone"],
        tag: ["1v1", "flat"],
      }),
    );
    expect(url.searchParams.getAll("kind")).toEqual(["preset", "blueprint"]);
    expect(url.searchParams.getAll("author")).toEqual(["tomjn", "someone"]);
    expect(url.searchParams.getAll("tag")).toEqual(["1v1", "flat"]);
  });

  it("omits sort when it is newest, the default", () => {
    expect(hubItemsUrl(BASE, { sort: undefined })).toBe(
      `${BASE}/api/v1/items?widgets=1`,
    );
  });

  it("omits page 1, which is the default", () => {
    expect(hubItemsUrl(BASE, { page: 1 })).toBe(
      `${BASE}/api/v1/items?widgets=1`,
    );
  });

  it("keeps a hub served under a path prefix working", () => {
    expect(hubItemsUrl("https://example.com/hub/", {})).toBe(
      "https://example.com/hub/api/v1/items?widgets=1",
    );
  });

  it("escapes an id in an item URL", () => {
    expect(hubItemUrl(BASE, "a/b")).toBe(`${BASE}/api/v1/items/a%2Fb`);
  });
});

describe("readItemsBody", () => {
  it("reads a listing", () => {
    const result = readItemsBody(itemsBody([{ id: "1", title: "One" }]));
    expect(result).toMatchObject({
      ok: true,
      value: { page: 1, pageSize: 24, total: 1 },
    });
  });

  it("refuses a version this build predates", () => {
    const result = readItemsBody({ ...itemsBody(), version: 2 });
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.reason).toContain("newer than this copy");
  });

  it("refuses a response that is not the hub's at all", () => {
    const result = readItemsBody({ hello: "world" });
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.reason).toContain("not a coilbox hub");
  });

  it("refuses a listing whose items are missing", () => {
    const result = readItemsBody({ ...itemsBody(), items: undefined });
    expect(result).toMatchObject({ ok: false });
  });
});

describe("readItemBody", () => {
  it("reads an item with a container address", () => {
    const result = readItemBody({
      format: "coilbox-hub-item",
      version: 1,
      item: { id: "1", container_url: `${BASE}/i/1` },
    });
    expect(result).toMatchObject({
      ok: true,
      value: { container_url: `${BASE}/i/1` },
    });
  });

  it("refuses an item with no container address", () => {
    const result = readItemBody({
      format: "coilbox-hub-item",
      version: 1,
      item: { id: "1" },
    });
    expect(result).toMatchObject({ ok: false });
  });
});

describe("fetchHubItems", () => {
  it("names the host when the hub cannot be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const result = await fetchHubItems(BASE, {});
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) {
      expect(result.reason).toContain("hub.example");
      expect(result.reason).toContain("waking up");
    }
  });

  it("passes a 400 back in the hub's own words", async () => {
    stubFetch({
      ok: false,
      status: 400,
      json: async () => ({ error: "Unknown kind: nope" }),
    });
    const result = await fetchHubItems(BASE, {});
    expect(result).toEqual({ ok: false, reason: "Unknown kind: nope" });
  });

  it("blames a cold start for a 5xx", async () => {
    stubFetch({
      ok: false,
      status: 503,
      json: async () => ({ error: "The gallery could not be read just now." }),
    });
    const result = await fetchHubItems(BASE, {});
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.reason).toContain("waking up");
  });

  // The read side appends the same advice the same way, so it had the same
  // problem (issue #2959): a row the database refuses is permanent, however
  // it is worded, and no amount of waiting changes it.
  it("does not blame a cold start for a row the database refused", async () => {
    stubFetch({
      ok: false,
      status: 500,
      json: async () => ({
        error: 'duplicate key value violates unique constraint "item_pkey"',
      }),
    });
    const result = await fetchHubItems(BASE, {});
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) {
      expect(result.reason).not.toContain("waking up");
      expect(result.reason).toContain("trying again will not help");
    }
  });

  it("survives an error response with no JSON body", async () => {
    stubFetch({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError("Unexpected token <");
      },
    });
    const result = await fetchHubItems(BASE, {});
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.reason).toContain("could not answer");
  });

  it("returns the page on a good response", async () => {
    stubFetch({
      ok: true,
      status: 200,
      json: async () => itemsBody([{ id: "1" }]),
    });
    const result = await fetchHubItems(BASE, { q: "x" });
    expect(result).toMatchObject({ ok: true, value: { total: 1 } });
  });
});

function gamesBody(games: unknown[] = []) {
  return {
    format: "coilbox-hub-games",
    version: 1,
    games,
  };
}

const A_GAME = {
  shortname: "BA",
  title: "Balanced Annihilation",
  description: null,
  featured: true,
  downloads: [{ kind: "rapid", value: "ba:stable" }],
  logo: null,
  card: null,
  faction_count: 2,
  unit_count: 400,
  item_count: 12,
};

describe("hubGamesUrl", () => {
  it("builds the games listing address", () => {
    expect(hubGamesUrl(BASE)).toBe(`${BASE}/api/v1/games`);
  });
});

describe("readFactionsBody", () => {
  const body = (factions: unknown) => ({
    format: "coilbox-hub-factions",
    version: 1,
    shortname: "SF",
    factions,
  });

  it("reads each faction, with blank text read as none", () => {
    const result = readFactionsBody(
      body([
        { key: "a", name: "Arm", tagline: "Robots", description: "Long" },
        { key: "c", name: "Core", tagline: " ", description: null },
      ]),
    );
    expect(result).toEqual({
      ok: true,
      value: [
        { key: "a", name: "Arm", tagline: "Robots", description: "Long" },
        { key: "c", name: "Core", tagline: null, description: null },
      ],
    });
  });

  it("drops an entry with no name", () => {
    const result = readFactionsBody(body([{ key: "x" }, null, "Arm"]));
    expect(result).toEqual({ ok: true, value: [] });
  });

  it("refuses a body whose factions are missing", () => {
    expect(readFactionsBody(body(undefined))).toMatchObject({ ok: false });
  });

  it("refuses another format", () => {
    expect(
      readFactionsBody({ ...body([]), format: "coilbox-hub-games" }),
    ).toMatchObject({ ok: false });
  });

  it("builds the URL with the shortname encoded", () => {
    expect(hubGameFactionsUrl(`${BASE}/`, "S F")).toBe(
      `${BASE}/api/v1/games/S%20F/factions`,
    );
  });
});

describe("readGamesBody", () => {
  it("reads a listing", () => {
    const result = readGamesBody(gamesBody([A_GAME]));
    expect(result).toEqual({ ok: true, value: [A_GAME] });
  });

  it("reads an empty listing as no games, not a failure", () => {
    const result = readGamesBody(gamesBody([]));
    expect(result).toEqual({ ok: true, value: [] });
  });

  it("refuses a listing whose games are missing", () => {
    const result = readGamesBody({ ...gamesBody(), games: undefined });
    expect(result).toMatchObject({ ok: false });
  });

  describe("a download's sha256", () => {
    const HASH = "a".repeat(64);
    const downloadsOf = (...sha256: unknown[]) => {
      const result = readGamesBody(
        gamesBody([
          {
            ...A_GAME,
            downloads: sha256.map((h) => ({
              kind: "url",
              value: "https://m.example/g.sdz",
              filename: "g.sdz",
              sha256: h,
            })),
          },
        ]),
      );
      if (!result.ok) throw new Error("expected a listing");
      return result.value[0].downloads.map((d) => d.sha256);
    };

    it("is kept when it is 64 lowercase hex characters", () => {
      expect(downloadsOf(HASH)).toEqual([HASH]);
    });

    it("is dropped when it is anything else", () => {
      expect(
        downloadsOf(
          "A".repeat(64),
          "a".repeat(63),
          "a".repeat(65),
          "g".repeat(64),
          "",
          null,
          42,
        ),
      ).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
    });

    it("leaves the download itself in the list when its hash is dropped", () => {
      const result = readGamesBody(
        gamesBody([
          {
            ...A_GAME,
            downloads: [
              { kind: "url", value: "u", filename: "f", sha256: "x" },
            ],
          },
        ]),
      );
      expect(result).toMatchObject({
        ok: true,
        value: [{ downloads: [{ kind: "url", value: "u", filename: "f" }] }],
      });
    });
  });
});

describe("fetchHubGames", () => {
  // The hub deliberately answers 503 rather than an empty list when its
  // catalog cannot be read (`GET /api/v1/games` in coilbox-hub): an empty list
  // is a claim the hub holds no games, and a 503 says it could not check.
  it("blames a cold start for a 503, rather than reading it as no games", async () => {
    stubFetch({
      ok: false,
      status: 503,
      json: async () => ({ error: "The catalog could not be read just now." }),
    });
    const result = await fetchHubGames(BASE);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.reason).toContain("waking up");
  });

  it("passes a 4xx back in the hub's own words", async () => {
    stubFetch({
      ok: false,
      status: 400,
      json: async () => ({ error: "nope" }),
    });
    const result = await fetchHubGames(BASE);
    expect(result).toEqual({ ok: false, reason: "nope" });
  });

  it("returns the games on a good response", async () => {
    stubFetch({
      ok: true,
      status: 200,
      json: async () => gamesBody([A_GAME]),
    });
    const result = await fetchHubGames(BASE);
    expect(result).toEqual({ ok: true, value: [A_GAME] });
  });
});

function mapPacksBody(packs: unknown[] = []) {
  return {
    format: "coilbox-hub-map-packs",
    version: 1,
    packs,
  };
}

const A_MAP_PACK = {
  id: "bar-classics",
  title: "BAR classics",
  blurb: "The maps everyone plays",
  featured: true,
  maps: [
    {
      id: "isis",
      title: "Isis",
      download: { kind: "map", springName: "Isis 1.3" },
    },
  ],
};

describe("hubMapPacksUrl", () => {
  it("builds the map packs listing address", () => {
    expect(hubMapPacksUrl(BASE)).toBe(`${BASE}/api/v1/map-packs`);
  });
});

describe("readMapPacksBody", () => {
  it("reads a listing", () => {
    const result = readMapPacksBody(mapPacksBody([A_MAP_PACK]));
    expect(result).toEqual({ ok: true, value: [A_MAP_PACK] });
  });

  it("reads an empty listing as no packs, not a failure", () => {
    const result = readMapPacksBody(mapPacksBody([]));
    expect(result).toEqual({ ok: true, value: [] });
  });

  it("refuses a listing whose packs are missing", () => {
    const result = readMapPacksBody({ ...mapPacksBody(), packs: undefined });
    expect(result).toMatchObject({ ok: false });
  });
});

describe("fetchHubMapPacks", () => {
  // The route does not exist on the hub yet (issue #3143), so a live hub
  // answers this with its ordinary 404 for an unknown path until it does.
  it("reads a 404 as no packs to offer, not a crash", async () => {
    stubFetch({
      ok: false,
      status: 404,
      json: async () => ({ error: "not found" }),
    });
    const result = await fetchHubMapPacks(BASE);
    expect(result).toMatchObject({ ok: false });
  });

  it("returns the packs on a good response", async () => {
    stubFetch({
      ok: true,
      status: 200,
      json: async () => mapPacksBody([A_MAP_PACK]),
    });
    const result = await fetchHubMapPacks(BASE);
    expect(result).toEqual({ ok: true, value: [A_MAP_PACK] });
  });
});

/**
 * The sentence a screen uses to say what the hub carries (issue #1502). Built
 * from the kinds rather than written out, because the hand written version sat
 * under a row of filter chips it contradicted.
 */
describe("the kinds, as a sentence", () => {
  it("lists every kind the hub carries, in the plural", () => {
    expect(kindsPlural()).toBe(
      "Presets, challenges, setup packs, scenarios, blueprints, unit tweak projects, unit builder compound parts and widgets",
    );
  });

  it("cannot fall behind the kinds the filter chips offer", () => {
    for (const kind of HUB_LIST_KINDS) {
      expect(kindsPlural().toLowerCase()).toContain(
        kindLabelPlural(kind).toLowerCase(),
      );
    }
  });
});

/**
 * What a filter chip calls a kind (issue #1795). The chips used to keep their
 * own shorter plurals here, because they shared a row with the search box and
 * had no room for the longer words. The chips have a row of their own now, so
 * they read from the same names as everything else.
 */
describe("what a filter chip calls a kind", () => {
  it("uses the name the rest of coilbox gives the kind", () => {
    for (const kind of HUB_KINDS) {
      expect(kindLabelPlural(kind).toLowerCase()).toBe(
        containerKindPlural(kind),
      );
    }
  });

  it("opens with a capital, because a chip is not part of a sentence", () => {
    expect(kindLabelPlural("preset")).toBe("Presets");
    expect(kindLabelPlural("blueprint")).toBe("Blueprints");
  });

  it("carries a unit tweak project, now the hub accepts the kind (issue #2727)", () => {
    expect(HUB_KINDS).toContain("mod-project");
    expect(kindLabelPlural("mod-project")).toBe("Unit tweak projects");
  });

  it("offers unit builder modules and widgets, which the hub lists", () => {
    expect(kindLabelPlural("module")).toBe("Unit builder compound parts");
    expect(kindLabelPlural("widget")).toBe("Widgets");
    expect(describeItem("widget", null)).toBe("Widget");
  });
});

/**
 * The badge on a card (issue #1520). It reads from the same names as every
 * other screen in coilbox, rather than from a second map of names kept here.
 */
describe("what a card's badge calls an item", () => {
  it("uses the name the rest of coilbox gives the kind", () => {
    for (const kind of HUB_KINDS) {
      expect(describeItem(kind, null).toLowerCase()).toBe(
        containerKindName(kind),
      );
    }
  });

  it("opens with a capital, because a badge is not part of a sentence", () => {
    expect(describeItem("preset", null)).toBe("Preset");
    expect(describeItem("blueprint", null)).toBe("Blueprint");
  });

  it("says which of the two a challenge is, in place of the kind", () => {
    expect(describeItem("challenge", "conquest")).toBe("Conquest challenge");
    expect(describeItem("challenge", "warpath")).toBe("Warpath challenge");
    expect(describeItem("challenge", null)).toBe("Challenge");
  });
});

describe("fetchHubWidget", () => {
  const body = {
    id: "w1",
    source_url: "https://example.com/gui_radar.lua",
    title: "Radar overlay",
    author: "Ada",
    games: ["SF"],
  };
  const answer = (json: unknown) =>
    stubFetch({ ok: true, status: 200, json: async () => json });

  it("reads a listing from the widget route", async () => {
    const fetched = answer(body);
    expect(await fetchHubWidget(`${BASE}/`, "a b")).toEqual({
      ok: true,
      value: {
        sourceUrl: "https://example.com/gui_radar.lua",
        title: "Radar overlay",
        author: "Ada",
        games: ["SF"],
      },
    });
    expect(fetched).toHaveBeenCalledWith(
      `${BASE}/api/v1/widgets/a%20b`,
      expect.anything(),
    );
  });

  it.each([
    null,
    {},
    { ...body, source_url: 3 },
    { ...body, source_url: " " },
    { ...body, title: undefined },
  ])("refuses an answer that is not a listing: %o", async (json) => {
    answer(json);
    expect(await fetchHubWidget(BASE, "w1")).toEqual({
      ok: false,
      reason: "The hub sent something coilbox could not read.",
    });
  });

  it("says a widget the hub does not have is no longer on it", async () => {
    stubFetch({
      ok: false,
      status: 404,
      json: async () => ({ error: "Widget not found." }),
    });
    expect(await fetchHubWidget(BASE, "w1")).toEqual({
      ok: false,
      reason: "This widget is no longer on the hub.",
    });
  });
});

describe("readLobbyServersBody", () => {
  const envelope = (servers: unknown) => ({
    format: "coilbox-hub-lobby-servers",
    version: 1,
    servers,
  });
  const BAR = {
    slug: "bar",
    name: "Beyond All Reason",
    icon: "https://hub.coilbox.org/assets/lobby-servers/2/icon/abc",
    addresses: [
      {
        host: "server4.beyondallreason.info",
        port: 8200,
        protocol: "tasserver",
      },
    ],
  };

  it("reads a server's name, icon and addresses", () => {
    expect(readLobbyServersBody(envelope([BAR]))).toEqual({
      ok: true,
      value: [
        {
          slug: "bar",
          name: "Beyond All Reason",
          description: null,
          page: null,
          icon: BAR.icon,
          mapServiceUrl: null,
          addresses: [
            {
              host: "server4.beyondallreason.info",
              port: 8200,
              protocol: "tasserver",
              tls: null,
              selfSigned: false,
            },
          ],
          games: [],
        },
      ],
    });
  });

  it("reads the description, page, games and each address's TLS settings", () => {
    const result = readLobbyServersBody(
      envelope([
        {
          ...BAR,
          description: "A server.",
          page: "https://hub.coilbox.org/servers/bar",
          addresses: [
            {
              host: "a.example",
              port: 443,
              protocol: "tachyon",
              tls: "direct",
              self_signed: false,
            },
            {
              host: "a.example",
              port: 8200,
              protocol: null,
              tls: "stls",
              self_signed: true,
            },
            { host: "b.example", port: 1 },
            { host: "c.example", port: 2, tls: "bogus" },
          ],
          games: [
            { name: "Beyond All Reason", shortname: "byar" },
            { name: "Unknown game", shortname: null },
            { shortname: "x" },
            null,
          ],
        },
      ]),
    );
    expect(result.ok && result.value[0]).toMatchObject({
      description: "A server.",
      page: "https://hub.coilbox.org/servers/bar",
      addresses: [
        { port: 443, protocol: "tachyon", tls: "direct", selfSigned: false },
        { port: 8200, protocol: null, tls: "stls", selfSigned: true },
        { port: 1, protocol: null, tls: null, selfSigned: false },
      ],
      games: [
        { name: "Beyond All Reason", shortname: "byar" },
        { name: "Unknown game", shortname: null },
      ],
    });
  });

  it("reads an empty list as one", () => {
    expect(readLobbyServersBody(envelope([]))).toEqual({ ok: true, value: [] });
  });

  it("reads the map service URL when the hub names one", () => {
    const result = readLobbyServersBody(
      envelope([
        { ...BAR, map_service_url: " http://51.81.81.166:8090/find " },
      ]),
    );
    expect(result.ok && result.value[0].mapServiceUrl).toBe(
      "http://51.81.81.166:8090/find",
    );
  });

  it("reads a map service URL that is not http or https as none", () => {
    for (const map_service_url of [
      "ftp://maps.example.org/find",
      "maps.example.org/find",
      "",
      42,
      null,
    ]) {
      const result = readLobbyServersBody(
        envelope([{ ...BAR, map_service_url }]),
      );
      expect(result.ok && result.value[0].mapServiceUrl).toBeNull();
    }
  });

  it("reads a missing icon as null", () => {
    const result = readLobbyServersBody(envelope([{ ...BAR, icon: null }]));
    expect(result.ok && result.value[0].icon).toBeNull();
  });

  it("drops an entry with no name and an address with no port, keeping the rest", () => {
    const result = readLobbyServersBody(
      envelope([
        { slug: "x", addresses: [] },
        null,
        { ...BAR, addresses: [{ host: "a.example" }, ...BAR.addresses] },
      ]),
    );
    expect(result.ok && result.value.map((s) => s.slug)).toEqual(["bar"]);
    expect(result.ok && result.value[0].addresses).toHaveLength(1);
  });

  it("refuses a body that is not a lobby servers list", () => {
    expect(readLobbyServersBody({ ...envelope([]), format: "other" }).ok).toBe(
      false,
    );
    expect(readLobbyServersBody(envelope(undefined)).ok).toBe(false);
  });
});
