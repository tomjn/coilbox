import { describe, expect, it, vi } from "vitest";
import type { LobbyState } from "./bindings";

// store.tsx transitively pulls in @picoframe/frame and @picoframe/plugin-sdk,
// whose published dist uses extensionless relative imports that Vitest's node
// resolver won't load from node_modules. The reducer tests never touch the
// provider or any command, so stubbing these leaf packages is enough to let the
// module load.
vi.mock("@picoframe/frame", () => ({
  useSetting: () => [{}, () => {}],
}));
vi.mock("@picoframe/plugin-sdk", () => ({
  defineCommand: () => async () => ({}),
}));
// ringEffect, ingameCue and mentionCue all touch `window` at module top-level for
// their audio-unlock listeners, which the `node` test environment lacks; the reducer
// tests never ring or cue, so stub all three.
vi.mock("./ringEffect", () => ({
  triggerRing: () => {},
}));
vi.mock("./ingameCue", () => ({
  triggerIngameCue: () => {},
}));
vi.mock("./chat/mentionCue", () => ({
  triggerMentionCue: () => {},
}));
const notifySpy = vi.hoisted(() => vi.fn());
const recordQuietlySpy = vi.hoisted(() => vi.fn());
vi.mock("../notify/notify", () => ({
  notify: notifySpy,
  recordQuietly: recordQuietlySpy,
}));
const openSpy = vi.hoisted(() => vi.fn(() => false));
vi.mock("./chat/openConversations", () => ({ isConversationOpen: openSpy }));

import {
  type Connections,
  connectBlockedReason,
  connectionLabelIfSeveral,
  initialMirror,
  mentionsMe,
  mirrorReducer,
  notifyMention,
  RECONNECT_DELAYS_MS,
  reconnectDelay,
  serverAddressFromKey,
  serverHostFromKey,
  serverMessagesSince,
  serverNameFor,
  usernameFromKey,
} from "./store";

const emptyState = {} as LobbyState;

describe("notifyMention", () => {
  const base = { from: "Alice", text: "hi bob", at: 0, id: null };

  it("links a channel mention to that channel on the same server", () => {
    notifySpy.mockClear();
    notifyMention({ ...base, channel: "main", kind: "said" }, "srv");
    expect(notifySpy).toHaveBeenCalledWith({
      title: "Alice mentioned you in #main",
      body: "hi bob",
      to: "/chat?channel=main&server=srv",
    });
  });

  it("leaves IRC codes out of the notification body", () => {
    notifySpy.mockClear();
    notifyMention(
      { ...base, text: "\x0304hi \x02bob", channel: "main", kind: "said" },
      "srv",
    );
    expect(notifySpy.mock.calls[0][0].body).toBe("hi bob");
  });

  it("links a battle chat mention to the battle room", () => {
    notifySpy.mockClear();
    notifyMention(
      { ...base, channel: "__battle__7", kind: "saidBattle" },
      "srv",
    );
    expect(notifySpy.mock.calls[0][0].title).toBe(
      "Alice mentioned you in battle chat",
    );
    expect(notifySpy.mock.calls[0][0].to).not.toContain("/chat");
  });

  it("links a private mention to the conversation with the sender", () => {
    notifySpy.mockClear();
    notifyMention({ ...base, channel: null, kind: "private" }, "srv");
    expect(notifySpy.mock.calls[0][0].to).toBe("/chat?dm=Alice&server=srv");
  });

  describe("in the conversation you are reading", () => {
    const said = { ...base, channel: "main", kind: "said" as const };

    it("only goes in the bell while coilbox has focus", () => {
      notifySpy.mockClear();
      recordQuietlySpy.mockClear();
      openSpy.mockReturnValueOnce(true);
      notifyMention(said, "srv", () => true);
      expect(openSpy).toHaveBeenLastCalledWith("srv", "channel:main");
      expect(notifySpy).not.toHaveBeenCalled();
      expect(recordQuietlySpy.mock.calls[0][0].title).toBe(
        "Alice mentioned you in #main",
      );
    });

    it("still notifies when coilbox is in the background", () => {
      notifySpy.mockClear();
      recordQuietlySpy.mockClear();
      openSpy.mockReturnValueOnce(true);
      notifyMention(said, "srv", () => false);
      expect(notifySpy).toHaveBeenCalledOnce();
      expect(recordQuietlySpy).not.toHaveBeenCalled();
    });

    it("keys a private mention by the sender", () => {
      openSpy.mockClear();
      notifyMention(
        { ...base, channel: null, kind: "private" },
        "srv",
        () => true,
      );
      expect(openSpy).toHaveBeenLastCalledWith("srv", "dm:Alice");
    });
  });
});

describe("reconnectDelay backoff", () => {
  it("returns the scheduled delay per attempt", () => {
    expect(reconnectDelay(0)).toBe(RECONNECT_DELAYS_MS[0]);
    expect(reconnectDelay(1)).toBe(RECONNECT_DELAYS_MS[1]);
  });

  it("clamps beyond the budget to the final (capped) delay", () => {
    const last = RECONNECT_DELAYS_MS[RECONNECT_DELAYS_MS.length - 1];
    expect(reconnectDelay(RECONNECT_DELAYS_MS.length)).toBe(last);
    expect(reconnectDelay(999)).toBe(last);
  });

  it("clamps a negative attempt to the first delay", () => {
    expect(reconnectDelay(-1)).toBe(RECONNECT_DELAYS_MS[0]);
  });
});

describe("mirrorReducer Tachyon phases", () => {
  it("records the two phases a Tachyon connect reports before its socket exists", () => {
    let m = mirrorReducer(initialMirror, { type: "connecting" });
    expect(m.phase).toBeNull();
    for (const phase of ["tachyonAuthorizing", "tachyonOpening"] as const) {
      m = mirrorReducer(m, {
        type: "event",
        ev: { kind: "phase", phase, agreement: null },
      });
      expect(m.phase).toBe(phase);
    }
    // Then straight to ready, because a socket that opened is already
    // authenticated. Everything that gates on a live connection reads this.
    m = mirrorReducer(m, {
      type: "event",
      ev: { kind: "phase", phase: "ready", agreement: null },
    });
    expect(m.phase).toBe("ready");
  });

  it("puts a Tachyon frame in the console the way a wire line goes there", () => {
    const frame = '{"type":"event","commandId":"user/updated"}';
    const m = mirrorReducer(initialMirror, {
      type: "event",
      ev: { kind: "console", direction: "in", line: frame },
    });
    expect(m.consoleLines).toEqual([`<< ${frame}`]);
  });
});

describe("server announcements kept for a delivery run", () => {
  const said = (text: string) =>
    ({
      type: "event",
      ev: {
        kind: "delta",
        delta: { kind: "serverMessage", text, boxed: false },
      },
    }) as const;

  it("records each announcement and counts every one that ever arrived", () => {
    let m = mirrorReducer(initialMirror, said("Maintenance in 5 minutes"));
    m = mirrorReducer(m, said("message length limit of 10000 chars"));
    expect(m.serverMessages).toEqual([
      "Maintenance in 5 minutes",
      "message length limit of 10000 chars",
    ]);
    expect(m.serverMessageCount).toBe(2);
  });

  it("answers what arrived since a count taken earlier", () => {
    let m = mirrorReducer(initialMirror, said("before"));
    const mark = m.serverMessageCount;
    m = mirrorReducer(m, said("during one"));
    m = mirrorReducer(m, said("during two"));
    expect(serverMessagesSince(m, mark)).toEqual(["during one", "during two"]);
    expect(serverMessagesSince(m, m.serverMessageCount)).toEqual([]);
  });

  it("keeps the count honest past the cap, and answers with what it still has", () => {
    let m = initialMirror;
    for (let i = 0; i < 25; i += 1) m = mirrorReducer(m, said(`msg ${i}`));
    expect(m.serverMessageCount).toBe(25);
    expect(m.serverMessages).toHaveLength(20);
    // Asked for more than survived the cap, it hands back everything it kept
    // rather than inventing the ones it threw away.
    expect(serverMessagesSince(m, 0)).toHaveLength(20);
    expect(serverMessagesSince(m, 23)).toEqual(["msg 23", "msg 24"]);
  });
});

describe("mirrorReducer join-failure handling", () => {
  it("sets lastJoinError from a joinBattleFailed delta", () => {
    const m = mirrorReducer(initialMirror, {
      type: "event",
      ev: {
        kind: "delta",
        delta: { kind: "joinBattleFailed", reason: "Wrong password" },
      },
    });
    expect(m.lastJoinError).toBe("Wrong password");
  });

  it("sets lastJoinError from an openBattleFailed delta", () => {
    const m = mirrorReducer(initialMirror, {
      type: "event",
      ev: {
        kind: "delta",
        delta: { kind: "openBattleFailed", reason: "Nope" },
      },
    });
    expect(m.lastJoinError).toBe("Nope");
  });

  it("puts a refused relay credential in front of whoever was hosting", () => {
    const m = mirrorReducer(initialMirror, {
      type: "event",
      ev: {
        kind: "delta",
        delta: {
          kind: "turnCredentialsRefused",
          reason: "you asked too often",
        },
      },
    });
    expect(m.lastJoinError).toBe(
      "the lobby would not hand out a relay credential: you asked too often",
    );
  });

  it("says nothing about a relay credential that was minted", () => {
    const m = mirrorReducer(initialMirror, {
      type: "event",
      ev: {
        kind: "delta",
        delta: { kind: "turnCredentials", expiresAt: 1786086400000 },
      },
    });
    expect(m.lastJoinError).toBeNull();
  });

  it("ignores unrelated deltas", () => {
    const m = mirrorReducer(initialMirror, {
      type: "event",
      ev: { kind: "delta", delta: { kind: "battleOpened", id: 4 } },
    });
    expect(m.lastJoinError).toBeNull();
  });

  it("clearJoinError resets it", () => {
    const withErr = { ...initialMirror, lastJoinError: "x" };
    expect(
      mirrorReducer(withErr, { type: "clearJoinError" }).lastJoinError,
    ).toBeNull();
  });

  it("snapshot preserves lastJoinError", () => {
    const withErr = { ...initialMirror, lastJoinError: "x" };
    expect(
      mirrorReducer(withErr, { type: "snapshot", state: emptyState })
        .lastJoinError,
    ).toBe("x");
  });
});

describe("mirrorReducer login-denial handling", () => {
  it("sets loginError from a loginDenied delta", () => {
    const m = mirrorReducer(initialMirror, {
      type: "event",
      ev: {
        kind: "delta",
        delta: { kind: "loginDenied", reason: "wrong password" },
      },
    });
    expect(m.loginError).toBe("wrong password");
  });

  it("preserves loginError across the following disconnected event", () => {
    // The delta arrives just before teardown; the inline "Login failed" must
    // survive the disconnected handler so it isn't replaced by "Disconnected: …".
    const denied = mirrorReducer(initialMirror, {
      type: "event",
      ev: {
        kind: "delta",
        delta: { kind: "loginDenied", reason: "wrong password" },
      },
    });
    const closed = mirrorReducer(denied, {
      type: "event",
      ev: { kind: "disconnected", reason: "wrong password" },
    });
    expect(closed.loginError).toBe("wrong password");
  });

  it("clears loginError when a new connect attempt starts", () => {
    const withErr = { ...initialMirror, loginError: "wrong password" };
    expect(
      mirrorReducer(withErr, { type: "connecting" }).loginError,
    ).toBeNull();
  });

  it("leaves loginError untouched for unrelated deltas", () => {
    const m = mirrorReducer(initialMirror, {
      type: "event",
      ev: { kind: "delta", delta: { kind: "battleOpened", id: 4 } },
    });
    expect(m.loginError).toBeNull();
  });
});

describe("mirrorReducer channel-list completion", () => {
  it("starts the completion counter at zero", () => {
    expect(initialMirror.channelListReceivedSeq).toBe(0);
  });

  it("advances the counter on each channelListReceived delta", () => {
    const once = mirrorReducer(initialMirror, {
      type: "event",
      ev: { kind: "delta", delta: { kind: "channelListReceived" } },
    });
    expect(once.channelListReceivedSeq).toBe(1);
    const twice = mirrorReducer(once, {
      type: "event",
      ev: { kind: "delta", delta: { kind: "channelListReceived" } },
    });
    expect(twice.channelListReceivedSeq).toBe(2);
  });

  it("leaves the counter untouched for unrelated deltas", () => {
    const m = mirrorReducer(initialMirror, {
      type: "event",
      ev: { kind: "delta", delta: { kind: "battleOpened", id: 4 } },
    });
    expect(m.channelListReceivedSeq).toBe(0);
  });

  it("snapshot preserves the counter", () => {
    const withSeq = { ...initialMirror, channelListReceivedSeq: 3 };
    expect(
      mirrorReducer(withSeq, { type: "snapshot", state: emptyState })
        .channelListReceivedSeq,
    ).toBe(3);
  });
});

describe("mirrorReducer rejoin offer", () => {
  it("holds the offered battle, as a new object for each offer", () => {
    const once = mirrorReducer(initialMirror, {
      type: "event",
      ev: { kind: "rejoinOffered", battleId: 42 },
    });
    expect(once.rejoinOffer).toEqual({ battleId: 42 });
    const twice = mirrorReducer(once, {
      type: "event",
      ev: { kind: "rejoinOffered", battleId: 42 },
    });
    expect(twice.rejoinOffer).not.toBe(once.rejoinOffer);
  });

  it("starts empty and does not launch anything by itself", () => {
    expect(initialMirror.rejoinOffer).toBeNull();
    const m = mirrorReducer(initialMirror, {
      type: "event",
      ev: { kind: "rejoinOffered", battleId: 42 },
    });
    expect(m.battleStartSeq).toBe(0);
  });
});

describe("mirrorReducer Tachyon battle start", () => {
  it("starts the counter at zero", () => {
    expect(initialMirror.battleStartSeq).toBe(0);
  });

  it("advances the counter each time the server says where the match is", () => {
    const once = mirrorReducer(initialMirror, {
      type: "event",
      ev: { kind: "battleStarting" },
    });
    expect(once.battleStartSeq).toBe(1);
    // A second match in the same lobby has to read as a second launch, not as
    // the first one still standing.
    const twice = mirrorReducer(once, {
      type: "event",
      ev: { kind: "battleStarting" },
    });
    expect(twice.battleStartSeq).toBe(2);
  });

  it("survives the snapshot the room fetches after it", () => {
    const started = mirrorReducer(initialMirror, {
      type: "event",
      ev: { kind: "battleStarting" },
    });
    expect(
      mirrorReducer(started, { type: "snapshot", state: emptyState })
        .battleStartSeq,
    ).toBe(1);
  });

  it("leaves the counter alone for everything else", () => {
    const m = mirrorReducer(initialMirror, {
      type: "event",
      ev: { kind: "delta", delta: { kind: "battleOpened", id: 4 } },
    });
    expect(m.battleStartSeq).toBe(0);
  });
});

/** A saved host and the host a connection key was built with, for one server. */
const SAME_SERVER_SPELLINGS = [
  ["IPv6 saved bare, key bracketed", "::1", "[::1]"],
  ["IPv6 saved bracketed, key bare", "[::1]", "::1"],
  ["IPv6 long form", "2001:0db8:0:0:0:0:0:1", "2001:db8::1"],
  ["host name case", "Lobby.Example.com", "lobby.example.com"],
  ["trailing dot on the saved host", "lobby.example.com.", "lobby.example.com"],
  ["trailing dot on the key", "lobby.example.com", "lobby.example.com."],
  ["IPv4 in hex", "0x7f.0.0.1", "127.0.0.1"],
  ["IPv4 as one number", "127.0.0.1", "2130706433"],
] as const;

function savedAt(host: string, id = "mine", name = "Mine") {
  return {
    id,
    name,
    host,
    port: 8200,
    tls: false,
    allowSelfSigned: false,
  };
}

describe("serverNameFor with the server written another way (issue #3437)", () => {
  for (const [label, saved, keyed] of SAME_SERVER_SPELLINGS) {
    it(`names the saved server: ${label}`, () => {
      expect(serverNameFor(`me@${keyed}:8200`, [savedAt(saved)])).toBe("Mine");
    });
  }

  it("falls back to the address for a different server", () => {
    expect(serverNameFor("me@[::2]:8200", [savedAt("::1")])).toBe("[::2]:8200");
  });

  it("names a host the normaliser refuses by its exact text", () => {
    expect(
      serverNameFor("me@fe80::1%eth0:8200", [savedAt("fe80::1%eth0")]),
    ).toBe("Mine");
    expect(
      serverNameFor("me@fe80::1%eth1:8200", [savedAt("fe80::1%eth0")]),
    ).toBe("[fe80::1%eth1]:8200");
  });

  it("takes the entry spelled exactly as the key first", () => {
    const servers = [
      savedAt("[::1]", "a", "Brackets"),
      savedAt("::1", "b", "Bare"),
    ];
    expect(serverNameFor("me@::1:8200", servers)).toBe("Bare");
    expect(serverNameFor("me@[::1]:8200", servers)).toBe("Brackets");
  });
});

describe("a key whose username has an @ in it (issue #3437)", () => {
  // An email address is typed as the name in the password recovery form, and a
  // direct room is named for whoever typed its name.
  it("reads the address and the username either side of the last @", () => {
    expect(serverAddressFromKey("a@b.example@[::1]:8200")).toBe("[::1]:8200");
    expect(serverAddressFromKey("a@b.example@::1:8200")).toBe("[::1]:8200");
    expect(usernameFromKey("a@b.example@[::1]:8200")).toBe("a@b.example");
    expect(serverHostFromKey("a@b.example@Lobby.Example.com:8200")).toBe(
      "lobby.example.com",
    );
  });

  it("reads a plain key as it did", () => {
    expect(usernameFromKey("me@lobby.example.com:8200")).toBe("me");
    expect(serverAddressFromKey("me@lobby.example.com:8200")).toBe(
      "lobby.example.com:8200",
    );
  });
});

describe("serverHostFromKey with the server written another way (issue #3437)", () => {
  for (const [label, saved, keyed] of SAME_SERVER_SPELLINGS) {
    it(`gives both spellings one host: ${label}`, () => {
      expect(serverHostFromKey(`me@${saved}:8200`)).toBe(
        serverHostFromKey(`me@${keyed}:8200`),
      );
    });
  }

  it("keeps two different hosts apart", () => {
    expect(serverHostFromKey("me@[::1]:8200")).not.toBe(
      serverHostFromKey("me@[::2]:8200"),
    );
    expect(serverHostFromKey("me@127.0.0.1:8200")).not.toBe(
      serverHostFromKey("me@127.0.0.2:8200"),
    );
  });

  it("keeps two zone ids apart and one zone id together", () => {
    expect(serverHostFromKey("me@fe80::1%eth0:8200")).not.toBe(
      serverHostFromKey("me@fe80::1%eth1:8200"),
    );
    expect(serverHostFromKey("me@fe80::1%eth0:8200")).toBe(
      serverHostFromKey("me@fe80::1%eth0:8201"),
    );
  });
});

describe("connectBlockedReason with the server written another way (issue #3437)", () => {
  const live = (serverKey: string) => ({
    serverKey,
    opening: false,
    direct: false,
  });

  for (const [label, saved, keyed] of SAME_SERVER_SPELLINGS) {
    it(`treats both spellings as one lobby server: ${label}`, () => {
      expect(
        connectBlockedReason(
          [live(`a@${saved}:8200`)],
          `b@${keyed}:8200`,
          false,
        ),
      ).toContain("already logged in");
    });
  }

  it("lets a different host through", () => {
    expect(
      connectBlockedReason([live("a@[::1]:8200")], "b@[::2]:8200", false),
    ).toBeNull();
  });
});

describe("connectBlockedReason", () => {
  const bar = "AF_@server4.beyondallreason.info:8201";
  const barTachyon = "Bob@server4.beyondallreason.info:443";
  const techa = "AF_@lobby.techa-rts.com:8200";
  const room = "AF@127.0.0.1:8200";
  const live = (serverKey: string, direct = false) => ({
    serverKey,
    opening: false,
    direct,
  });
  const opening = (serverKey: string, direct = false) => ({
    serverKey,
    opening: true,
    direct,
  });

  it("lets a connect through when there is nothing to be in the way", () => {
    expect(connectBlockedReason([], techa, false)).toBeNull();
    expect(connectBlockedReason([], room, true)).toBeNull();
  });

  it("lets a login to another server open beside a live one", () => {
    expect(connectBlockedReason([live(bar)], techa, false)).toBeNull();
    expect(connectBlockedReason([opening(bar)], techa, false)).toBeNull();
  });

  it("refuses a second account on the same server and names the first", () => {
    const reason = connectBlockedReason(
      [live(bar)],
      "Zed@server4.beyondallreason.info:8201",
      false,
    );
    expect(reason).toContain("AF_");
    expect(reason).toContain("server4.beyondallreason.info");
  });

  it("counts the same host on another port as the same server", () => {
    // Beyond All Reason's TASServer and Tachyon entries share a host.
    const reason = connectBlockedReason([live(bar)], barTachyon, false);
    expect(reason).toContain("AF_");
    expect(connectBlockedReason([live(barTachyon)], bar, false)).toContain(
      "Bob",
    );
  });

  it("compares hosts without regard to case", () => {
    expect(
      connectBlockedReason(
        [live(bar)],
        "Zed@Server4.BeyondAllReason.info:8201",
        false,
      ),
    ).not.toBeNull();
  });

  it("refuses a connect racing one to the same server that is still opening", () => {
    const reason = connectBlockedReason([opening(bar)], barTachyon, false);
    expect(reason).toContain("AF_");
    expect(reason).toContain("already opening");
  });

  it("names the live connection over the one still opening", () => {
    const reason = connectBlockedReason(
      [opening(barTachyon), live(bar)],
      "Zed@server4.beyondallreason.info:8201",
      false,
    );
    expect(reason).toContain("AF_");
    expect(reason).not.toContain("already opening");
  });

  // Issue #2850: a room sits beside lobby logins, in either order.
  it("lets a room open beside lobby logins, and a login beside a room", () => {
    expect(connectBlockedReason([live(techa)], room, true)).toBeNull();
    expect(connectBlockedReason([opening(techa)], room, true)).toBeNull();
    expect(connectBlockedReason([live(room, true)], techa, false)).toBeNull();
    expect(
      connectBlockedReason([opening(room, true)], techa, false),
    ).toBeNull();
  });

  // A lobby server on this machine shares a host with a room, and is still
  // not the same thing as one.
  it("does not count a room as a lobby server on the same host", () => {
    const local = "AF_@127.0.0.1:8300";
    expect(connectBlockedReason([live(room, true)], local, false)).toBeNull();
    expect(connectBlockedReason([live(local)], room, true)).toBeNull();
  });

  it("refuses a second room and names the first", () => {
    const other = "AF@192.168.1.45:8200";
    const reason = connectBlockedReason(
      [live(techa), live(room, true)],
      other,
      true,
    );
    expect(reason).toContain("127.0.0.1:8200");
    expect(reason).not.toContain("lobby.techa-rts.com");
    expect(reason).not.toContain("only connection");
    const racing = connectBlockedReason([opening(room, true)], other, true);
    expect(racing).toContain("already opening");
  });

  it("refuses a connect to a key that is already open", () => {
    // The Rust side refuses it as well, but by then the store has pointed the
    // key at a new event channel and the open connection goes unheard.
    expect(connectBlockedReason([live(bar)], bar, false)).toContain(
      "already logged in",
    );
    expect(connectBlockedReason([opening(bar)], bar, false)).toContain(
      "already opening",
    );
    expect(connectBlockedReason([live(room, true)], room, true)).toContain(
      "in a room already",
    );
  });

  it("never uses a word the room join failure reads as a socket error", () => {
    // A refused `connectDirect` reaches the join form through
    // `joinRoomFailure`, which rewrites anything that looks like a dead socket
    // and passes everything else through. This reason has to be everything
    // else, or the join drawer would tell somebody their address was wrong.
    const reasons = [
      connectBlockedReason([live(room, true)], "AF@10.0.0.2:8200", true),
      connectBlockedReason([opening(room, true)], "AF@10.0.0.2:8200", true),
      connectBlockedReason([live(bar)], barTachyon, false),
      connectBlockedReason([opening(bar)], barTachyon, false),
    ];
    for (const reason of reasons) {
      expect(reason).not.toBeNull();
      const lower = String(reason).toLowerCase();
      for (const word of [
        "refused",
        "timed out",
        "timeout",
        "unreachable",
        "no route",
        "dns",
        "resolve",
        "nodename",
        "not known",
      ]) {
        expect(lower).not.toContain(word);
      }
    }
  });
});

describe("connectionLabelIfSeveral", () => {
  const live = (...keys: string[]) =>
    Object.fromEntries(
      keys.map((k) => [k, { live: true }]),
    ) as unknown as Connections;
  const servers = [savedAt("lobby.example", "a", "Example")];

  it("names the account and the server once two connections are live", () => {
    expect(
      connectionLabelIfSeveral(
        "me@lobby.example:8200",
        live("me@lobby.example:8200", "other@elsewhere:8200"),
        servers,
      ),
    ).toBe("me on Example");
  });

  it("says nothing with one connection, where there is nothing to tell apart", () => {
    expect(
      connectionLabelIfSeveral(
        "me@lobby.example:8200",
        live("me@lobby.example:8200"),
        servers,
      ),
    ).toBeNull();
  });

  it("does not count a connection that has dropped", () => {
    const connections = {
      ...live("me@lobby.example:8200"),
      "other@elsewhere:8200": { live: false },
    } as unknown as Connections;
    expect(
      connectionLabelIfSeveral("me@lobby.example:8200", connections, servers),
    ).toBeNull();
  });

  it("says nothing without a connection to name", () => {
    expect(
      connectionLabelIfSeveral(null, live("a@x:1", "b@y:2"), servers),
    ).toBeNull();
  });
});

describe("mentionsMe", () => {
  const hl = { words: [], own: true };
  const said = {
    from: "Alice",
    text: "hi Bob",
    at: 0,
    id: null,
    channel: "main",
    kind: "said" as const,
  };

  it("fires for live chat that names you", () => {
    expect(mentionsMe(said, "Bob", hl, false)).toBe(true);
  });

  it("stays quiet when the sender is on your ignore list", () => {
    expect(mentionsMe(said, "Bob", hl, true)).toBe(false);
    expect(
      mentionsMe({ ...said, kind: "private", channel: null }, "Bob", hl, true),
    ).toBe(false);
  });

  it("stays quiet for replayed history and your own lines", () => {
    expect(mentionsMe({ ...said, id: 4 }, "Bob", hl, false)).toBe(false);
    expect(mentionsMe({ ...said, from: "Bob" }, "Bob", hl, false)).toBe(false);
  });
});
