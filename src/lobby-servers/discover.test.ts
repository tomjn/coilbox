import { describe, expect, it } from "vitest";
import type { HubLobbyAddress, HubLobbyServer } from "../hub/api";
import type { LobbyServer } from "./config";
import {
  chooseHubAddress,
  discoverableHubServers,
  hubServerNeedsSelfSigned,
  hubServerToLobbyServer,
} from "./discover";

function address(over: Partial<HubLobbyAddress> = {}): HubLobbyAddress {
  return {
    host: "lobby.example.org",
    port: 8200,
    protocol: "tasserver",
    tls: "none",
    selfSigned: false,
    ...over,
  };
}

function hubServer(
  addresses: HubLobbyAddress[],
  over: Partial<HubLobbyServer> = {},
): HubLobbyServer {
  return {
    slug: "example",
    name: "Example",
    description: null,
    page: null,
    icon: null,
    mapServiceUrl: null,
    addresses,
    games: [],
    ...over,
  };
}

describe("hubServerNeedsSelfSigned", () => {
  it("is true when the address chosen is encrypted and self-signed", () => {
    const signed = address({ tls: "direct", selfSigned: true });
    expect(hubServerNeedsSelfSigned(hubServer([signed]))).toBe(true);
  });

  it("is false when an address that needs no self-signed certificate is chosen", () => {
    const signed = address({ port: 8201, tls: "direct", selfSigned: true });
    const plain = address({ port: 8200 });
    expect(hubServerNeedsSelfSigned(hubServer([signed, plain]))).toBe(false);
  });

  it("is false for a plain address the hub marks self-signed, which has no certificate", () => {
    const flagged = address({ tls: "none", selfSigned: true });
    expect(hubServerNeedsSelfSigned(hubServer([flagged]))).toBe(false);
  });

  it("is false for a server with no usable address", () => {
    expect(hubServerNeedsSelfSigned(hubServer([]))).toBe(false);
  });
});

describe("chooseHubAddress", () => {
  it("prefers TASServer to Tachyon, as Beyond All Reason lists both", () => {
    const tachyon = address({ port: 443, protocol: "tachyon", tls: "direct" });
    const tas = address({ port: 8200 });
    expect(chooseHubAddress(hubServer([tachyon, tas]))).toBe(tas);
  });

  it("prefers Zero-K's protocol to Tachyon", () => {
    const tachyon = address({ port: 443, protocol: "tachyon" });
    const zerok = address({ port: 8200, protocol: "zerok" });
    expect(chooseHubAddress(hubServer([tachyon, zerok]))).toBe(zerok);
  });

  it("reads no protocol as TASServer, after an address that states it", () => {
    const unset = address({ port: 8200, protocol: null });
    const stated = address({ port: 8201 });
    expect(chooseHubAddress(hubServer([unset, stated]))).toBe(stated);
    expect(chooseHubAddress(hubServer([unset]))).toBe(unset);
  });

  it("skips a protocol Coilbox does not speak", () => {
    const other = address({ protocol: "irc" });
    const tachyon = address({ port: 443, protocol: "tachyon" });
    expect(chooseHubAddress(hubServer([other, tachyon]))).toBe(tachyon);
    expect(chooseHubAddress(hubServer([other]))).toBeNull();
  });

  it("prefers an address that needs no self-signed certificate", () => {
    const signed = address({ port: 8200, tls: "stls", selfSigned: true });
    const plain = address({ port: 8201, tls: "none" });
    expect(chooseHubAddress(hubServer([signed, plain]))).toBe(plain);
  });

  it("prefers an encrypted address to a plain one, then the hub's order", () => {
    const plain = address({ port: 8200, tls: "none" });
    const direct = address({ port: 8201, tls: "direct" });
    const unset = address({ port: 8202, tls: null });
    expect(chooseHubAddress(hubServer([plain, direct]))).toBe(direct);
    expect(chooseHubAddress(hubServer([plain, unset]))).toBe(plain);
  });

  it("skips a host or port the custom server form would refuse", () => {
    const good = address({ host: "ok.example.org", port: 8201 });
    const bad = [
      address({ port: 0 }),
      address({ port: 65536 }),
      address({ port: 8200.5 }),
      address({ host: "not a host" }),
    ];
    expect(chooseHubAddress(hubServer([...bad, good]))).toBe(good);
    expect(chooseHubAddress(hubServer(bad))).toBeNull();
  });

  it("gives null for a server with no address", () => {
    expect(chooseHubAddress(hubServer([]))).toBeNull();
  });
});

describe("hubServerToLobbyServer", () => {
  it("copies the host, port, TLS style and name", () => {
    const added = hubServerToLobbyServer(
      hubServer([address({ port: 8201, tls: "direct" })], {
        name: " Example ",
      }),
      "id-1",
    );
    expect(added).toEqual({
      id: "id-1",
      name: "Example",
      host: "lobby.example.org",
      port: 8201,
      tls: true,
      tlsStyle: "direct",
      allowSelfSigned: false,
    });
  });

  it("reads STLS as the in-band upgrade", () => {
    const added = hubServerToLobbyServer(
      hubServer([address({ tls: "stls" })]),
      "id-1",
    );
    expect(added?.tls).toBe(true);
    expect(added?.tlsStyle).toBe("stls");
  });

  it("reads no TLS setting, and none, as plain", () => {
    for (const tls of [null, "none"] as const) {
      const added = hubServerToLobbyServer(
        hubServer([address({ tls })]),
        "id-1",
      );
      expect(added?.tls).toBe(false);
      expect(added?.tlsStyle).toBeUndefined();
    }
  });

  it("never allows a self-signed certificate yet, even when the hub marks one", () => {
    const added = hubServerToLobbyServer(
      hubServer([address({ tls: "stls", selfSigned: true })]),
      "id-1",
    );
    expect(added?.allowSelfSigned).toBe(false);
  });

  it("leaves the protocol off for TASServer and sets it for the others", () => {
    const tas = hubServerToLobbyServer(hubServer([address()]), "a");
    expect(tas && "protocol" in tas).toBe(false);
    const zerok = hubServerToLobbyServer(
      hubServer([address({ protocol: "zerok" })]),
      "b",
    );
    expect(zerok?.protocol).toBe("zerok");
    const tachyon = hubServerToLobbyServer(
      hubServer([address({ port: 443, protocol: "tachyon", tls: "direct" })]),
      "c",
    );
    expect(tachyon).toMatchObject({
      protocol: "tachyon",
      port: 443,
      tls: true,
    });
    expect(tachyon?.tlsStyle).toBeUndefined();
  });

  it("names the server by its host when the hub's name is blank", () => {
    expect(
      hubServerToLobbyServer(hubServer([address()], { name: "  " }), "a")?.name,
    ).toBe("lobby.example.org");
  });

  it("gives null for a server with no usable address", () => {
    expect(hubServerToLobbyServer(hubServer([]), "a")).toBeNull();
  });
});

describe("discoverableHubServers", () => {
  const mine: LobbyServer = {
    id: "mine",
    name: "Mine",
    host: "lobby.example.org",
    port: 8200,
    tls: false,
    allowSelfSigned: false,
  };
  const other = hubServer([address({ host: "other.example.org" })], {
    slug: "other",
  });

  it("lists nothing before the hub's list has landed", () => {
    expect(discoverableHubServers(null, [])).toEqual([]);
  });

  it("leaves out a server the player has added, by any of its addresses", () => {
    const added = hubServer(
      [address({ host: "elsewhere.example.org" }), address()],
      { slug: "added" },
    );
    expect(discoverableHubServers([added, other], [mine])).toEqual([other]);
  });

  it("leaves out a built-in server, shown or not", () => {
    const bar = hubServer(
      [
        address({
          host: "server4.beyondallreason.info",
          port: 443,
          protocol: "tachyon",
        }),
        address({ host: "server4.beyondallreason.info" }),
      ],
      { slug: "bar" },
    );
    expect(discoverableHubServers([bar, other], [])).toEqual([other]);
  });

  it("leaves out a server with no address Coilbox can use", () => {
    const bare = hubServer([], { slug: "bare" });
    expect(discoverableHubServers([bare, other], [])).toEqual([other]);
  });

  it("compares hosts as normalised, so a trailing dot or capitals still match", () => {
    expect(
      discoverableHubServers(
        [other],
        [{ ...mine, host: "Other.Example.org.", port: 8200 }],
      ),
    ).toEqual([]);
  });
});
