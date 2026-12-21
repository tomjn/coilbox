import { describe, expect, it } from "vitest";
import type { HubLobbyServer } from "../hub/api";
import type { LobbyServer } from "./config";
import { mapServiceUrlFor, mapServiceUrlForKey } from "./mapService";

const ECLIPSE_URL = "http://51.81.81.166:8090/find";

function server(over: Partial<LobbyServer> = {}): LobbyServer {
  return {
    id: "eclipse",
    name: "Eclipse",
    host: "51.81.81.166",
    port: 8200,
    tls: false,
    allowSelfSigned: false,
    ...over,
  };
}

function hubServer(mapServiceUrl: string | null): HubLobbyServer {
  return {
    slug: "eclipse",
    name: "Eclipse",
    description: null,
    page: null,
    icon: null,
    mapServiceUrl,
    addresses: [
      {
        host: "51.81.81.166",
        port: 8200,
        protocol: "tasserver",
        tls: null,
        selfSigned: false,
      },
    ],
    games: [],
  };
}

describe("mapServiceUrlFor", () => {
  it("takes the URL from the hub entry for the same server", () => {
    expect(mapServiceUrlFor(server(), [hubServer(ECLIPSE_URL)])).toBe(
      ECLIPSE_URL,
    );
  });

  it("is null when the hub entry names no URL", () => {
    expect(mapServiceUrlFor(server(), [hubServer(null)])).toBeNull();
  });

  it("is null with no hub list and nothing saved", () => {
    expect(mapServiceUrlFor(server(), null)).toBeNull();
  });

  it("does not take the URL of a hub entry for another server", () => {
    expect(
      mapServiceUrlFor(server({ host: "lobby.example.org" }), [
        hubServer(ECLIPSE_URL),
      ]),
    ).toBeNull();
  });

  it("prefers the URL saved on the server to the hub's", () => {
    const mine = "https://maps.example.org/find";
    expect(
      mapServiceUrlFor(server({ mapServiceUrl: ` ${mine} ` }), [
        hubServer(ECLIPSE_URL),
      ]),
    ).toBe(mine);
  });

  it("falls back to the hub's when the saved URL is not an address", () => {
    expect(
      mapServiceUrlFor(server({ mapServiceUrl: "not a url" }), [
        hubServer(ECLIPSE_URL),
      ]),
    ).toBe(ECLIPSE_URL);
    expect(
      mapServiceUrlFor(server({ mapServiceUrl: "not a url" }), null),
    ).toBeNull();
  });
});

describe("mapServiceUrlForKey", () => {
  const servers = [
    server({ id: "a", host: "lobby.example.org" }),
    server({ mapServiceUrl: ECLIPSE_URL }),
  ];

  it("reads the URL of the server a connection key is signed in to", () => {
    expect(mapServiceUrlForKey("alice@51.81.81.166:8200", servers, null)).toBe(
      ECLIPSE_URL,
    );
    expect(
      mapServiceUrlForKey("alice@lobby.example.org:8200", servers, null),
    ).toBeNull();
  });

  it("is null with no connection or an unknown server", () => {
    expect(mapServiceUrlForKey(null, servers, null)).toBeNull();
    expect(
      mapServiceUrlForKey("alice@other.example:8200", servers, null),
    ).toBeNull();
  });
});
