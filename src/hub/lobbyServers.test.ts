import { describe, expect, it } from "vitest";
import { BUILTIN_SERVERS, type LobbyServer } from "../lobby-servers/config";
import type { HubLobbyServer } from "./api";
import { lobbyServerLook, matchHubLobbyServer } from "./lobbyServers";

const HUB = "https://hub.coilbox.org";
const ICON = "https://hub.coilbox.org/assets/lobby-servers/2/icon/abc";

function hubServer(
  name: string,
  addresses: Array<[string, number]>,
  icon: string | null = ICON,
): HubLobbyServer {
  return {
    slug: name.toLowerCase(),
    name,
    description: null,
    page: null,
    icon,
    mapServiceUrl: null,
    addresses: addresses.map(([host, port]) => ({
      host,
      port,
      protocol: "tasserver",
      tls: null,
      selfSigned: false,
    })),
    games: [],
  };
}

const bar = (id: string) => {
  const found = BUILTIN_SERVERS.find((s) => s.id === id);
  if (!found) throw new Error(`no built-in ${id}`);
  return found;
};

const custom: LobbyServer = {
  id: "my-own",
  name: "My own name",
  host: "lobby.example.org",
  port: 8200,
  tls: false,
  allowSelfSigned: false,
};

describe("matchHubLobbyServer", () => {
  const hub = [hubServer("Example", [["lobby.example.org", 8200]])];

  it("matches by host and port", () => {
    expect(matchHubLobbyServer(hub, custom)?.name).toBe("Example");
  });

  it("does not match the same host on another port", () => {
    expect(matchHubLobbyServer(hub, { ...custom, port: 8201 })).toBeUndefined();
  });

  it("matches a host written in capitals with a trailing dot", () => {
    expect(
      matchHubLobbyServer(hub, { ...custom, host: "Lobby.Example.org." }),
    ).toBeDefined();
  });

  it("matches on any one of the hub server's addresses", () => {
    const many = [
      hubServer("Many", [
        ["a.example", 443],
        ["lobby.example.org", 8200],
      ]),
    ];
    expect(matchHubLobbyServer(many, custom)?.name).toBe("Many");
  });

  it("matches nothing without a list", () => {
    expect(matchHubLobbyServer(null, custom)).toBeUndefined();
  });
});

describe("lobbyServerLook", () => {
  const catalog = [...BUILTIN_SERVERS, custom];
  const hub = [
    hubServer("BAR on the hub", [
      ["server4.beyondallreason.info", 8200],
      ["server4.beyondallreason.info", 443],
    ]),
    hubServer("Recoil on the hub", [["lobby.recoilengine.org", 8200]]),
    hubServer("Example", [["lobby.example.org", 8200]]),
  ];

  it("gives a built-in the hub's name and icon when it differs and the entry is alone", () => {
    expect(lobbyServerLook(bar("recoil-official"), catalog, hub, HUB)).toEqual({
      name: "Recoil on the hub",
      iconUrl: ICON,
    });
  });

  it("keeps a built-in's own name when another entry is the same hub server", () => {
    const tachyon = lobbyServerLook(bar("bar-tachyon"), catalog, hub, HUB);
    expect(tachyon.name).toBe("Beyond All Reason (Tachyon)");
    expect(tachyon.iconUrl).toBe(ICON);
    expect(lobbyServerLook(bar("bar-ssl"), catalog, hub, HUB).name).toBe(
      "Beyond All Reason",
    );
  });

  it("keeps the same name when a profile leaves the other entry out of the catalog", () => {
    const narrowed = catalog.filter((s) => s.id !== "bar-tachyon");
    expect(lobbyServerLook(bar("bar-ssl"), narrowed, hub, HUB).name).toBe(
      "Beyond All Reason",
    );
  });

  it("keeps a custom server's name but gives it the hub's icon", () => {
    expect(lobbyServerLook(custom, catalog, hub, HUB)).toEqual({
      name: "My own name",
      iconUrl: ICON,
    });
  });

  it("looks as it does now for a server the hub does not list", () => {
    const unknown = { ...custom, host: "elsewhere.example" };
    expect(lobbyServerLook(unknown, catalog, hub, HUB)).toEqual({
      name: "My own name",
      iconUrl: null,
    });
  });

  it("looks as it does now when the hub could not be read", () => {
    expect(lobbyServerLook(bar("recoil-official"), catalog, null, HUB)).toEqual(
      {
        name: "Recoil Official",
        iconUrl: null,
      },
    );
    expect(lobbyServerLook(bar("recoil-official"), catalog, [], HUB)).toEqual({
      name: "Recoil Official",
      iconUrl: null,
    });
  });

  it("looks as it does now when there is no trusted hub", () => {
    expect(lobbyServerLook(bar("recoil-official"), catalog, hub, null)).toEqual(
      { name: "Recoil Official", iconUrl: null },
    );
  });

  it("refuses an icon that is not on the hub or its asset CDN, keeping the name", () => {
    const stray = [
      hubServer(
        "Recoil on the hub",
        [["lobby.recoilengine.org", 8200]],
        "https://evil.example/icon.png",
      ),
    ];
    expect(
      lobbyServerLook(bar("recoil-official"), catalog, stray, HUB),
    ).toEqual({ name: "Recoil on the hub", iconUrl: null });
  });
});
