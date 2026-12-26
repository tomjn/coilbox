import { describe, expect, it } from "vitest";
import type { Battle } from "../multiplayer/bindings";
import type { DirectRoomStatus } from "./bindings";
import {
  announcementNote,
  autohostHearsChat,
  battleOpened,
  closeEndsTheRoom,
  DEFAULT_ROOM_PORT,
  directServer,
  gameAddressNote,
  hostBlockedReason,
  hostedRoomKey,
  newPendingNames,
  pendingJoinsHeadline,
  playerNameProblem,
  roomMovedNotice,
  roomPasswordProblem,
  roomPortProblem,
  roomStopReason,
  roomSummary,
  startButtonLabel,
  startRoomFailure,
  waitingJoinNotice,
} from "./room";

describe("directServer", () => {
  it("dials loopback in the clear, because the socket never leaves the machine", () => {
    const server = directServer(8200);
    expect(server.host).toBe("127.0.0.1");
    expect(server.port).toBe(8200);
    expect(server.tls).toBe(false);
    expect(server.protocol).toBe("tasserver");
  });

  it("dials somebody else's room where their beacon came from", () => {
    const server = directServer(8300, "192.168.1.5");
    expect(server.host).toBe("192.168.1.5");
    expect(server.port).toBe(8300);
    expect(server.tls).toBe(false);
    expect(server.name).toContain("192.168.1.5");
  });
});

describe("hostBlockedReason", () => {
  it("lets a client with no connection host", () => {
    expect(hostBlockedReason(null)).toBeNull();
  });

  // The key of somebody else's room is `bob@192.168.1.45:8200`, which is the
  // shape of a server's and was read as one (issue #1618).
  it("says to leave somebody else's room, and names it", () => {
    const reason = hostBlockedReason("Tom@192.168.1.45:8200");
    expect(reason).toContain("in a room already");
    expect(reason).toContain("192.168.1.45:8200");
  });

  // A room's name is whatever the host typed, so the key can hold an `@` or a
  // `:` before the one that separates it from the address (issue #3442).
  it.each([
    ["me@home@192.168.1.45:8200", "192.168.1.45:8200"],
    ["a:b@192.168.1.45:8200", "192.168.1.45:8200"],
    ["a:b@::1:8200", "[::1]:8200"],
    ["me@home@::1:8200", "[::1]:8200"],
  ])("names the address of the room keyed %s", (key, address) => {
    expect(hostBlockedReason(key)).toContain(`at ${address}. Leave it first`);
  });

  it("no longer says coilbox holds one lobby connection", () => {
    const reason = String(hostBlockedReason("Tom@192.168.1.45:8200"));
    expect(reason).not.toContain("one lobby connection");
    expect(reason).not.toContain("Log out");
  });
});

describe("hostedRoomKey", () => {
  it("is the key the host's own loopback connection is filed under", () => {
    expect(hostedRoomKey({ host: "Tom", port: 8300 })).toBe(
      "Tom@127.0.0.1:8300",
    );
  });

  it("is null when this client hosts no room", () => {
    expect(hostedRoomKey(null)).toBeNull();
  });
});

describe("startRoomFailure", () => {
  // The wording differs per platform, and a host meets this failure more than any
  // other, so both families have to reach the same sentence.
  it("names the port and what to do about it on unix", () => {
    const message = startRoomFailure(
      new Error(
        "cannot listen on port 8200: Address already in use (os error 48)",
      ),
      8200,
    );
    expect(message).toContain("Port 8200 is already in use");
    expect(message).toContain("Pick another port");
  });

  it("recognises the same failure in Windows's words", () => {
    const message = startRoomFailure(
      "cannot listen on port 8200: Only one usage of each socket address is normally permitted. (os error 10048)",
      8200,
    );
    expect(message).toContain("Port 8200 is already in use");
  });

  it("passes anything else through rather than guessing", () => {
    expect(startRoomFailure(new Error("permission denied"), 80)).toBe(
      "permission denied",
    );
  });

  it("still says something when the failure carried no words", () => {
    expect(startRoomFailure(null, 8200)).toBe(
      "Could not start a room on port 8200.",
    );
  });
});

describe("closeEndsTheRoom", () => {
  const ROOM = "Tom@127.0.0.1:8200";
  const LOBBY = "Tom@server4.beyondallreason.info:8201";

  // The failure this exists for (issue #2057). The room and the battle in it are
  // one thing to the host who started them together, so closing the battle has
  // to take the room with it or the promise on the button is not kept.
  it("takes the room down with the battle the host opened in it", () => {
    expect(
      closeEndsTheRoom({ selfHost: true, serverKey: ROOM, roomKey: ROOM }),
    ).toBe(true);
  });

  // A battle this client founded on a lobby server, while its own room runs
  // beside it (issue #2850). Leaving closes the battle and nothing else,
  // because the room is not behind this battle.
  it("leaves a battle on a server alone while this client hosts a room", () => {
    expect(
      closeEndsTheRoom({ selfHost: true, serverKey: LOBBY, roomKey: ROOM }),
    ).toBe(false);
  });

  // In somebody else's room. Their room is theirs, and this client hosts none.
  it("never closes a room this client is only a guest in", () => {
    expect(
      closeEndsTheRoom({
        selfHost: true,
        serverKey: "Tom@192.168.1.45:8200",
        roomKey: null,
      }),
    ).toBe(false);
  });

  // The founder is the one the room gave host powers to, so a battle in our own
  // room that somebody else founded is not ours to close either.
  it("wants the battle to be ours as well as the room", () => {
    expect(
      closeEndsTheRoom({ selfHost: false, serverKey: ROOM, roomKey: ROOM }),
    ).toBe(false);
  });

  it("closes nothing when the battle has no connection", () => {
    expect(
      closeEndsTheRoom({ selfHost: true, serverKey: null, roomKey: null }),
    ).toBe(false);
  });
});

describe("autohostHearsChat", () => {
  // The failure this exists for (issue #2738). Coilbox's own room server does
  // not read SPADS commands, so a joiner pressing one posts into a chat
  // nobody answers.
  it("hears nothing in a direct room", () => {
    expect(autohostHearsChat(true)).toBe(false);
  });

  // An ordinary lobby battle is assumed to have SPADS behind it, which is
  // the case this panel and this button were built for.
  it("hears a command on a battle hosted through a real lobby server", () => {
    expect(autohostHearsChat(false)).toBe(true);
  });
});

describe("roomStopReason", () => {
  it("names the host, so the drop is not anonymous", () => {
    expect(roomStopReason("Tom")).toBe("Tom closed this room");
  });

  it("falls back to a reason rather than an empty message", () => {
    expect(roomStopReason("  ")).toBe("the host closed this room");
  });
});

describe("startButtonLabel", () => {
  it("says a press landed, so nobody presses twice", () => {
    expect(startButtonLabel(true, true)).toBe("Starting…");
  });

  it("says what it is waiting on before the hashes land", () => {
    expect(startButtonLabel(false, false)).toBe("Reading content…");
  });

  it("offers the start once there is something to start", () => {
    expect(startButtonLabel(false, true)).toBe("Start room");
  });
});

describe("roomSummary", () => {
  const room = (over: Partial<DirectRoomStatus> = {}): DirectRoomStatus => ({
    port: 8200,
    host: "Tom",
    ip: "127.0.0.1",
    hostKey: "key",
    approveJoins: false,
    advertise: true,
    peers: 1,
    pending: [],
    battle: null,
    ...over,
  });
  const battle = (passworded: boolean) => ({ passworded }) as unknown as Battle;

  it("counts the host out of the peers, since one of them is their own client", () => {
    expect(roomSummary(room({ peers: 1 }))).toContain("nobody has joined yet");
    expect(roomSummary(room({ peers: 2 }))).toContain("1 player joined");
    expect(roomSummary(room({ peers: 4 }))).toContain("3 players joined");
  });

  it("says where the room is and whose name holds it", () => {
    expect(roomSummary(room({ port: 8452, host: "Ada" }))).toContain(
      "Hosting on port 8452 as Ada",
    );
  });

  it("says whether a joiner needs the password", () => {
    expect(roomSummary(room({ battle: battle(true) }))).toContain(
      "password needed",
    );
    expect(roomSummary(room({ battle: battle(false) }))).toContain(
      "no password",
    );
  });

  // Between binding the port and opening the battle there is nothing to read the
  // answer off, and "no password" would be wrong for every passworded room.
  it("says nothing about a password before there is a battle to ask", () => {
    const line = roomSummary(room());
    expect(line).not.toContain("password");
    expect(line).toBe("Hosting on port 8200 as Tom, nobody has joined yet");
  });

  // A room's own count never goes below its host, but it is read off another
  // process and a line reading "-1 players joined" would be worse than a stale one.
  it("does not go negative if the room answers before the host is counted", () => {
    expect(roomSummary(room({ peers: 0 }))).toContain("nobody has joined yet");
  });
});

describe("announcementNote", () => {
  // The answer the "Yours" row in the network list used to carry, which listed
  // the host's room a second time (issue #1608).
  it("confirms an announced room the client has heard back", () => {
    expect(announcementNote(true, true)).toBe("Announced on this network.");
  });

  // What a host wants to know when nobody is joining, and the one case the old
  // badge said nothing about: it was simply absent, which is also what a room
  // that had only just started looked like.
  it("says so when the announcement has not been heard", () => {
    const note = announcementNote(true, false);
    expect(note).toContain("Not heard announcing itself yet");
    expect(note).toContain("need your address");
  });

  // A host who turned announcing off is not missing anything, so this is what
  // they have to do instead rather than a fault.
  it("names the address as the way in when the room announces nothing", () => {
    expect(announcementNote(false, false)).toBe(
      "Not announced on this network, so give joiners your address.",
    );
  });
});

describe("gameAddressNote", () => {
  it("names the address the room puts in its battle", () => {
    expect(gameAddressNote("192.168.1.45", null)).toBe(
      "The room hands joiners 192.168.1.45 for the game itself.",
    );
  });

  // The whole reason this is drawn at all. A room with no address of the host's
  // own choosing follows the machine (issue #2116), so a VPN moves it, and
  // "10.8.0.2" on its own does not read as something having changed.
  it("names the address it moved off when the room has moved", () => {
    expect(gameAddressNote("10.8.0.2", "192.168.1.45")).toBe(
      "The room hands joiners 10.8.0.2 for the game itself. It was handing out 192.168.1.45 earlier.",
    );
  });

  // The fallback for a machine on no network, and the one value here that
  // cannot work. Said flatly it reads as fine.
  it("says loopback is nobody else's address", () => {
    const note = gameAddressNote("127.0.0.1", null);
    expect(note).toContain("hands joiners 127.0.0.1");
    expect(note).toContain(
      "points back at their own machine rather than yours",
    );
  });

  // Loopback and a move are independent facts, and a room that fell back to
  // loopback because the network went is exactly when both are true at once.
  it("says both when a room has moved onto loopback", () => {
    const note = gameAddressNote("127.0.0.1", "192.168.1.45");
    expect(note).toContain(
      "points back at their own machine rather than yours",
    );
    expect(note).toContain("It was handing out 192.168.1.45 earlier.");
  });
});

describe("roomMovedNotice", () => {
  // Leads with the move, unlike gameAddressNote, because this appears out of
  // nothing at the top of a page about a game rather than sitting in a block
  // about the room.
  it("names both addresses and says the room moved between them", () => {
    expect(roomMovedNotice("10.8.0.2", "192.168.1.45")).toBe(
      "Your room has moved onto a different address. It was handing out 192.168.1.45 earlier and now hands joiners 10.8.0.2 for the game itself.",
    );
  });

  // The move is the whole of what this is for, so with nothing to report there
  // is no sentence to draw a strip around.
  it("has nothing to say about a room that has not moved", () => {
    expect(roomMovedNotice("192.168.1.45", null)).toBe("");
  });

  // A machine that loses every interface falls back here, which is the worst
  // move a room can make, so it must not read like any other one.
  it("says loopback is nobody else's address when a room lands on it", () => {
    const note = roomMovedNotice("127.0.0.1", "192.168.1.45");
    expect(note).toContain("now hands joiners 127.0.0.1 for the game itself");
    expect(note).toContain(
      "points back at their own machine rather than yours",
    );
  });
});

describe("pendingJoinsHeadline", () => {
  it("says one person without a number, because the buttons name them", () => {
    expect(pendingJoinsHeadline(1)).toBe("Somebody is waiting to join");
  });

  it("counts a queue, so a host knows to keep reading past the first", () => {
    expect(pendingJoinsHeadline(3)).toBe("3 people are waiting to join");
  });
});

describe("newPendingNames", () => {
  it("names only who has just started waiting", () => {
    expect(newPendingNames(["bob"], ["bob", "carol"])).toEqual(["carol"]);
  });

  // The list is republished every two seconds. Notifying off the list rather
  // than off the arrivals would be a toast every two seconds for as long as
  // anybody waits.
  it("says nothing about a queue that has not changed", () => {
    expect(newPendingNames(["bob", "carol"], ["bob", "carol"])).toEqual([]);
  });

  it("says nothing when a queue empties", () => {
    expect(newPendingNames(["bob"], [])).toEqual([]);
  });

  it("notices somebody who left the queue and came back", () => {
    expect(newPendingNames([], ["bob"])).toEqual(["bob"]);
  });
});

describe("waitingJoinNotice", () => {
  it("names the one person a host has to decide about", () => {
    expect(waitingJoinNotice(["bob"])).toEqual({
      title: "Somebody is waiting to join",
      body: "bob is waiting for you to let them into your room. Open the battle room to answer.",
    });
  });

  it("puts a whole tick's arrivals in one notification", () => {
    expect(waitingJoinNotice(["bob", "carol"])).toEqual({
      title: "2 people are waiting to join",
      body: "bob and carol are waiting for you to let them into your room. Open the battle room to answer.",
    });
  });
});

describe("roomPortProblem", () => {
  it("accepts the default", () => {
    expect(roomPortProblem(String(DEFAULT_ROOM_PORT))).toBeNull();
  });

  it("accepts any other real port", () => {
    expect(roomPortProblem("8452")).toBeNull();
    expect(roomPortProblem("65535")).toBeNull();
  });

  // Clamping this to 65535 is what put a host on a port they never chose, while
  // reading the one they typed out to a joiner.
  it("refuses a port above the range rather than correcting it", () => {
    expect(roomPortProblem("82008300")).toBe("Ports run from 1 to 65535.");
  });

  it("refuses port 0, which a host could not pass on to a joiner", () => {
    expect(roomPortProblem("0")).toBe("Ports run from 1 to 65535.");
  });

  it("asks for a port rather than guessing at an empty field", () => {
    expect(roomPortProblem("  ")).toBe("Enter a port.");
  });

  it("refuses anything that is not digits", () => {
    expect(roomPortProblem("82e3")).toBe("Ports are whole numbers.");
    expect(roomPortProblem("-1")).toBe("Ports are whole numbers.");
  });
});

describe("battleOpened", () => {
  const room = (over: Partial<DirectRoomStatus> = {}): DirectRoomStatus => ({
    port: 8200,
    host: "Tom",
    ip: "127.0.0.1",
    hostKey: "key",
    approveJoins: false,
    advertise: true,
    peers: 1,
    pending: [],
    battle: null,
    ...over,
  });
  const withBattle = room({ battle: {} as unknown as Battle });

  it("answers with the room as soon as it has the battle, without waiting", async () => {
    const waits: number[] = [];
    const opened = await battleOpened(
      async () => withBattle,
      async (ms) => {
        waits.push(ms);
      },
    );
    expect(opened).toBe(withBattle);
    expect(waits).toEqual([]);
  });

  it("keeps looking while the room has only the host's socket", async () => {
    let looks = 0;
    const opened = await battleOpened(
      async () => {
        looks += 1;
        return looks < 3 ? room() : withBattle;
      },
      async () => {},
    );
    expect(opened).toBe(withBattle);
    expect(looks).toBe(3);
  });

  // The failure this exists for: the port is bound, the host's own client is on
  // it, and no battle is ever going to appear. Giving up is what lets the caller
  // stop the room and say so, rather than leaving it up in silence.
  it("gives up rather than waiting on a battle that never comes", async () => {
    let waits = 0;
    const opened = await battleOpened(
      async () => room(),
      async () => {
        waits += 1;
      },
    );
    expect(opened).toBeNull();
    expect(waits).toBe(50);
  });

  it("gives up on a room that has stopped underneath it", async () => {
    const opened = await battleOpened(
      async () => null,
      async () => {},
    );
    expect(opened).toBeNull();
  });
});

describe("playerNameProblem", () => {
  it("takes an ordinary name", () => {
    expect(playerNameProblem("Tom")).toBeNull();
    // Trimmed before it is sent, so the edges are not the player's problem.
    expect(playerNameProblem("  Tom  ")).toBeNull();
  });

  it("asks for a name rather than logging in as nobody", () => {
    expect(playerNameProblem("  ")).toBe("Enter the name others will see.");
  });

  // Sent, this one arrives as two fields and the room refuses the login with
  // nothing on screen to say why.
  it("refuses a name with a space in it", () => {
    expect(playerNameProblem("Tom J")).toContain("No spaces in your name");
  });
});

describe("roomPasswordProblem", () => {
  it("takes an ordinary password, and no password at all", () => {
    expect(roomPasswordProblem("s3cret")).toBeNull();
    expect(roomPasswordProblem("")).toBeNull();
    // Trimmed before it is sent, so the edges are not the host's problem.
    expect(roomPasswordProblem("  s3cret  ")).toBeNull();
  });

  // Sent, this one moves the port, the player limit and both content hashes
  // along a slot, and the battle that opens has a limit of zero: full to every
  // joiner, with nothing said to the host.
  it("refuses a password with a space in it", () => {
    expect(roomPasswordProblem("let me in")).toContain("No spaces");
    expect(roomPasswordProblem("let\tme in")).toContain("No spaces");
  });

  // The same rule the join line holds a joiner to (issue #3518): a password a
  // joiner could not type back is a room nobody can enter.
  it("refuses a password outside the basic keyboard", () => {
    expect(roomPasswordProblem("pässword")).toContain(
      "only letters, numbers and punctuation from the basic keyboard",
    );
  });
});
