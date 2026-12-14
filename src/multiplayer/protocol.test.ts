import { describe, expect, it, vi } from "vitest";

// protocol.ts imports the server catalog from lobby-servers/config, which pulls in
// useSetting from @picoframe/frame and, via profile.ts, defineCommand from
// @picoframe/plugin-sdk. Both published dists use extensionless relative imports
// that Vitest's node resolver won't load from node_modules, and nothing here calls
// either, so stubbing the leaves is enough to let the module load.
vi.mock("@picoframe/frame", () => ({
  useSetting: () => [{}, () => {}],
}));
vi.mock("@picoframe/plugin-sdk", () => ({
  defineCommand: () => async () => ({}),
}));

import { BUILTIN_SERVERS, type LobbyServer } from "../lobby-servers/config";
import type { LobbyState } from "./bindings";
import { type Connections, newConnection } from "./connections";
import {
  autoJoinsChannels,
  carriesBotAlly,
  founderRunsTheGame,
  liveHostableKeys,
  liveTachyonKeys,
  messageLimit,
  protocolForKey,
  publishesStatus,
  relayHostingAvailable,
  seatIsServerAssigned,
  serverSendsTheMatch,
  startPositionsUnavailable,
  syncsOnReady,
  unitRestrictionsUnavailable,
} from "./protocol";

/** A built-in server by id, failing loudly if the catalog entry is renamed. */
function builtin(id: string): LobbyServer {
  const server = BUILTIN_SERVERS.find((s) => s.id === id);
  if (!server) throw new Error(`no built-in server with id ${id}`);
  return server;
}

const bar = builtin("bar-ssl");
const tachyon = builtin("bar-tachyon");

describe("protocolForKey", () => {
  it("reads a Tachyon connection off its server key", () => {
    const key = `player@${tachyon.host}:${tachyon.port}`;
    expect(protocolForKey(key, BUILTIN_SERVERS)).toBe("tachyon");
  });

  it("reads a TASServer connection off its server key", () => {
    const key = `player@${bar.host}:${bar.port}`;
    expect(protocolForKey(key, BUILTIN_SERVERS)).toBe("tasserver");
  });

  it("tells the two Beyond All Reason endpoints apart by port", () => {
    // The same host runs both protocols, so the port is the whole discriminator.
    expect(bar.host).toBe(tachyon.host);
    expect(protocolForKey(`p@${bar.host}:8201`, BUILTIN_SERVERS)).toBe(
      "tasserver",
    );
    expect(protocolForKey(`p@${bar.host}:443`, BUILTIN_SERVERS)).toBe(
      "tachyon",
    );
  });

  it("is not confused by a username that ends in a host and port", () => {
    const key = `me@evil.example:8200@${tachyon.host}:${tachyon.port}`;
    expect(protocolForKey(key, BUILTIN_SERVERS)).toBe("tachyon");
  });

  it("reads no connection as tasserver", () => {
    expect(protocolForKey(null, BUILTIN_SERVERS)).toBe("tasserver");
  });

  it("reads a key with no configured server as tasserver", () => {
    expect(protocolForKey("player@nowhere.example:8200", [])).toBe("tasserver");
  });

  it("honours a custom server's protocol", () => {
    const custom: LobbyServer = {
      id: "mine",
      name: "Mine",
      host: "lobby.example",
      port: 443,
      tls: true,
      allowSelfSigned: false,
      protocol: "tachyon",
    };
    expect(protocolForKey("player@lobby.example:443", [custom])).toBe(
      "tachyon",
    );
  });
});

describe("protocolForKey with the server written another way (issue #3437)", () => {
  // [saved host, host the connection key was built with]
  const SPELLINGS = [
    ["IPv6 saved bare, key bracketed", "::1", "[::1]"],
    ["IPv6 saved bracketed, key bare", "[::1]", "::1"],
    ["IPv6 long form", "2001:0db8:0:0:0:0:0:1", "2001:db8::1"],
    ["host name case", "Lobby.Example.com", "lobby.example.com"],
    ["host name case, other way", "lobby.example.com", "LOBBY.Example.com"],
    [
      "trailing dot on the saved host",
      "lobby.example.com.",
      "lobby.example.com",
    ],
    ["trailing dot on the key", "lobby.example.com", "lobby.example.com."],
    ["IPv4 in hex", "0x7f.0.0.1", "127.0.0.1"],
    ["IPv4 as one number", "127.0.0.1", "2130706433"],
  ] as const;

  for (const [label, saved, keyed] of SPELLINGS) {
    it(`finds the server: ${label}`, () => {
      const server: LobbyServer = {
        id: "mine",
        name: "Mine",
        host: saved,
        port: 443,
        tls: true,
        allowSelfSigned: false,
        protocol: "tachyon",
      };
      expect(protocolForKey(`me@${keyed}:443`, [server])).toBe("tachyon");
    });
  }

  it("does not match another port or another host", () => {
    const server: LobbyServer = {
      id: "mine",
      name: "Mine",
      host: "::1",
      port: 443,
      tls: true,
      allowSelfSigned: false,
      protocol: "tachyon",
    };
    expect(protocolForKey("me@[::1]:8200", [server])).toBe("tasserver");
    expect(protocolForKey("me@[::2]:443", [server])).toBe("tasserver");
  });

  it("matches a host the normaliser refuses by its exact text", () => {
    for (const host of ["fe80::1%eth0", "my_lobby.example", "bücher.example"]) {
      const server: LobbyServer = {
        id: "mine",
        name: "Mine",
        host,
        port: 443,
        tls: true,
        allowSelfSigned: false,
        protocol: "tachyon",
      };
      expect(protocolForKey(`me@${host}:443`, [server]), host).toBe("tachyon");
    }
  });

  it("does not read two zone ids as one server", () => {
    const server: LobbyServer = {
      id: "mine",
      name: "Mine",
      host: "fe80::1%eth0",
      port: 443,
      tls: true,
      allowSelfSigned: false,
      protocol: "tachyon",
    };
    expect(protocolForKey("me@fe80::1%eth1:443", [server])).toBe("tasserver");
  });

  it("takes the entry spelled exactly as the key before one that only matches normalised", () => {
    const other: LobbyServer = {
      id: "other",
      name: "Other",
      host: "[::1]",
      port: 443,
      tls: true,
      allowSelfSigned: false,
      protocol: "tachyon",
    };
    const mine: LobbyServer = {
      ...other,
      id: "mine",
      host: "::1",
      protocol: "tasserver",
    };
    expect(protocolForKey("me@::1:443", [other, mine])).toBe("tasserver");
  });

  it("splits a key whose username has an @ in it at the last one", () => {
    const server: LobbyServer = {
      id: "mine",
      name: "Mine",
      host: "::1",
      port: 443,
      tls: true,
      allowSelfSigned: false,
      protocol: "tachyon",
    };
    expect(protocolForKey("me@home@[::1]:443", [server])).toBe("tachyon");
  });
});

describe("liveTachyonKeys", () => {
  const t1 = `p@${tachyon.host}:${tachyon.port}`;
  const t2 = "q@lobby.example:443";
  const bar1 = `p@${bar.host}:${bar.port}`;
  const custom: LobbyServer = {
    id: "mine",
    name: "Mine",
    host: "lobby.example",
    port: 443,
    tls: true,
    allowSelfSigned: false,
    protocol: "tachyon",
  };
  const servers = [...BUILTIN_SERVERS, custom];

  function conns(...entries: [string, boolean][]): Connections {
    return Object.fromEntries(
      entries.map(([key, live]) => [key, { ...newConnection(key), live }]),
    );
  }

  it("finds every live Tachyon connection", () => {
    expect(
      liveTachyonKeys(
        conns([t1, true], [t2, true], [bar1, true]),
        servers,
        null,
      ),
    ).toEqual([t1, t2]);
  });

  it("skips a Tachyon connection that has dropped", () => {
    expect(
      liveTachyonKeys(conns([t1, false], [t2, true]), servers, null),
    ).toEqual([t2]);
  });

  it("puts the focused connection first when it is among them", () => {
    expect(liveTachyonKeys(conns([t1, true], [t2, true]), servers, t2)).toEqual(
      [t2, t1],
    );
  });

  it("leaves the order alone when the focused connection is not Tachyon", () => {
    expect(
      liveTachyonKeys(conns([t1, true], [bar1, true]), servers, bar1),
    ).toEqual([t1]);
  });

  it("is empty with no live Tachyon connection", () => {
    expect(liveTachyonKeys(conns([bar1, true]), servers, null)).toEqual([]);
  });
});

describe("liveHostableKeys", () => {
  const t1 = `p@${tachyon.host}:${tachyon.port}`;
  const bar1 = `p@${bar.host}:${bar.port}`;
  const bar2 = `q@${bar.host}:${bar.port + 1}`;

  function conns(...entries: [string, boolean][]): Connections {
    return Object.fromEntries(
      entries.map(([key, live]) => [key, { ...newConnection(key), live }]),
    );
  }

  it("finds every live connection that is not Tachyon", () => {
    expect(
      liveHostableKeys(
        conns([bar1, true], [bar2, true], [t1, true]),
        BUILTIN_SERVERS,
        null,
      ),
    ).toEqual([bar1, bar2]);
  });

  it("skips a hostable connection that has dropped", () => {
    expect(
      liveHostableKeys(
        conns([bar1, false], [bar2, true]),
        BUILTIN_SERVERS,
        null,
      ),
    ).toEqual([bar2]);
  });

  it("puts the focused connection first when it can host", () => {
    expect(
      liveHostableKeys(
        conns([bar1, true], [bar2, true]),
        BUILTIN_SERVERS,
        bar2,
      ),
    ).toEqual([bar2, bar1]);
  });

  it("is empty with no live connection that can host", () => {
    expect(liveHostableKeys(conns([t1, true]), BUILTIN_SERVERS, null)).toEqual(
      [],
    );
  });
});

describe("syncsOnReady", () => {
  it("sends the ready-time commands on TASServer", () => {
    expect(syncsOnReady("tasserver")).toBe(true);
  });

  it("sends none of them on Tachyon", () => {
    expect(syncsOnReady("tachyon")).toBe(false);
  });

  it("skips the ready-time sync for a live Tachyon connection", () => {
    const key = `player@${tachyon.host}:${tachyon.port}`;
    expect(syncsOnReady(protocolForKey(key, BUILTIN_SERVERS))).toBe(false);
  });
});

describe("messageLimit", () => {
  it("caps a Tachyon message at what the schema allows", () => {
    expect(messageLimit("tachyon")).toBe(512);
  });

  it("caps a TASServer message below uberserver's command length limit", () => {
    expect(messageLimit("tasserver")).toBe(9966);
  });
});

describe("Zero-K", () => {
  const zerok = builtin("zero-k");

  it("reads a Zero-K connection off its server key", () => {
    const key = `player@${zerok.host}:${zerok.port}`;
    expect(protocolForKey(key, BUILTIN_SERVERS)).toBe("zerok");
  });

  it("is not mistaken for TASServer by its port", () => {
    // Zero-K listens on 8200, the number TASServer conventionally uses, so the
    // host is what tells them apart.
    expect(zerok.port).toBe(8200);
    expect(protocolForKey(`p@lobby.springrts.com:8200`, BUILTIN_SERVERS)).toBe(
      "tasserver",
    );
  });

  it("asks for neither list, because it is sent both unasked", () => {
    expect(syncsOnReady("zerok")).toBe(false);
  });

  it("still rejoins the channels the account is configured for", () => {
    // The server force-joins its own defaults and nothing else, so a channel
    // somebody added themselves is silent after a reconnect without this.
    expect(autoJoinsChannels("zerok")).toBe(true);
  });

  it("still publishes an away and ingame status of its own", () => {
    // The one part of the ready-time sync Zero-K does want. The server pushes
    // the channels and the lists, but only the client knows it is away.
    expect(publishesStatus("zerok")).toBe(true);
  });

  it("sets no message limit, because none is published", () => {
    expect(messageLimit("zerok")).toBeNull();
  });

  // Issue #1979: a connection presents only what it can do. Both of these are
  // real gaps rather than unfinished work. `mp_set_script_tags` splits a tag map
  // into Zero-K's `SetModOptions` and `SetMapOptions`, and neither namespace has
  // a home for a start position type or a unit restriction, so a founder who set
  // one was writing to nothing.
  it("names why start positions cannot be set, rather than offering a dead control", () => {
    expect(startPositionsUnavailable("zerok")).toContain(
      "carries no start positions",
    );
  });

  it("names why unit restrictions cannot be set", () => {
    expect(unitRestrictionsUnavailable("zerok")).toContain(
      "carries no unit restrictions",
    );
  });
});

describe("what a connection can carry", () => {
  // The other two protocols declare the same capabilities rather than being
  // assumed to have them, which is what stops the third from being special-cased
  // at every surface that reads one.
  it("sets start positions on both of the protocols that carry them", () => {
    expect(startPositionsUnavailable("tasserver")).toBeNull();
    expect(startPositionsUnavailable("tachyon")).toBeNull();
  });

  it("sets unit restrictions on both of the protocols that carry them", () => {
    expect(unitRestrictionsUnavailable("tasserver")).toBeNull();
    expect(unitRestrictionsUnavailable("tachyon")).toBeNull();
  });

  // The words go on screen, so they have to read as a sentence to somebody who
  // has never heard of a script tag.
  it("says why in a whole sentence, because it is shown to a person", () => {
    const said = startPositionsUnavailable("zerok") ?? "";
    expect(said.startsWith("Zero-K")).toBe(true);
    expect(said.endsWith(".")).toBe(true);
  });
});

describe("autoJoinsChannels", () => {
  it("is true on TASServer and false on Tachyon, which has no channels", () => {
    expect(autoJoinsChannels("tasserver")).toBe(true);
    expect(autoJoinsChannels("tachyon")).toBe(false);
  });
});

describe("seatIsServerAssigned", () => {
  it("is false on TASServer, where the client picks all of it", () => {
    expect(seatIsServerAssigned("tasserver")).toBe(false);
  });

  it("is true on Tachyon and Zero-K, which carry no colour or faction", () => {
    expect(seatIsServerAssigned("tachyon")).toBe(true);
    expect(seatIsServerAssigned("zerok")).toBe(true);
  });
});

describe("carriesBotAlly", () => {
  it("is true where a bot's own message carries its ally team", () => {
    expect(carriesBotAlly("tasserver")).toBe(true);
    expect(carriesBotAlly("zerok")).toBe(true);
  });

  it("is false on Tachyon, whose bot update says nothing about a seat", () => {
    expect(carriesBotAlly("tachyon")).toBe(false);
  });
});

describe("founderRunsTheGame", () => {
  it("is true on TASServer, where a host advertises their own port", () => {
    expect(founderRunsTheGame("tasserver")).toBe(true);
  });

  it("is false on Zero-K, where founding a room runs nothing here", () => {
    expect(founderRunsTheGame("zerok")).toBe(false);
    expect(founderRunsTheGame("tachyon")).toBe(false);
  });
});

describe("serverSendsTheMatch", () => {
  it("is false on TASServer, where the battle carries the host's address", () => {
    expect(serverSendsTheMatch("tasserver")).toBe(false);
  });

  it("is true where the server sends battle/start or ConnectSpring", () => {
    expect(serverSendsTheMatch("tachyon")).toBe(true);
    expect(serverSendsTheMatch("zerok")).toBe(true);
  });
});

describe("relayHostingAvailable", () => {
  /** A connection whose server answered `LISTCOMPFLAGS` with `flags`. */
  const answered = (flags: string[]) => ({ compflags: flags }) as LobbyState;

  it("is true where the server named its relay flag", () => {
    expect(relayHostingAvailable(answered(["u", "sp", "b", "r"]))).toBe(true);
  });

  it("is false where it did not, which is every server today", () => {
    expect(relayHostingAvailable(answered(["u", "sp", "b"]))).toBe(false);
  });

  it("is false with no connection, and on a protocol with no flags", () => {
    expect(relayHostingAvailable(null)).toBe(false);
    expect(relayHostingAvailable(answered([]))).toBe(false);
  });
});

describe("publishesStatus", () => {
  it("is true on TASServer, which packs it into MYSTATUS", () => {
    expect(publishesStatus("tasserver")).toBe(true);
  });

  it("is false on Tachyon, which carries readiness per lobby instead", () => {
    expect(publishesStatus("tachyon")).toBe(false);
  });
});
