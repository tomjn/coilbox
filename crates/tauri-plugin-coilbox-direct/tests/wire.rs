//! What a room puts on the socket, checked byte for byte, and what it does with
//! a socket that stops talking.
//!
//! The room is driven by the real lobby client in the multiplayer plugin's
//! `direct_loopback` tests, which is where every behaviour above the handshake is
//! proved. Two things are left over that no client can show, and both are here:
//! the exact bytes of the two lines a client hangs without, and the sweep that
//! drops a peer whose machine went to sleep.

use std::net::Ipv4Addr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use coilbox_lobby_protocol::{command, default_battle_status, BattleStatus};
use tauri_plugin_coilbox_direct::room::{Room, RoomOptions};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;

/// A room on a port the OS picked, so the tests never fight each other or a room
/// the developer is running.
async fn room() -> Room {
    Room::start(RoomOptions {
        host: "alice".to_string(),
        host_key: "hunter2".to_string(),
        ip: Some("192.168.0.5".to_string()),
        public_address: None,
        port: 0,
        approve_joins: false,
        // No beacon: this is about the bytes on the TCP socket, and a room
        // announcing itself would put datagrams on the developer's network.
        advertise: false,
    })
    .await
    .expect("a free port")
}

/// A socket that reads and writes lines, and nothing more. Deliberately not the
/// lobby client: this test is about what is on the wire, not what a client makes
/// of it.
struct RawPeer {
    lines: tokio::io::Lines<BufReader<tokio::net::tcp::OwnedReadHalf>>,
    write: tokio::net::tcp::OwnedWriteHalf,
}

impl RawPeer {
    async fn connect(room: &Room) -> RawPeer {
        let stream = TcpStream::connect(("127.0.0.1", room.port()))
            .await
            .expect("the room is listening");
        let (read, write) = stream.into_split();
        RawPeer {
            lines: BufReader::new(read).lines(),
            write,
        }
    }

    async fn send(&mut self, line: &str) {
        self.write
            .write_all(format!("{line}\n").as_bytes())
            .await
            .expect("the room is still there");
    }

    /// The next line, or `None` if the room closed the connection first.
    async fn next(&mut self) -> Option<String> {
        self.lines.next_line().await.expect("a readable socket")
    }

    /// Read until a line starts with `prefix`, answering with every line read,
    /// that one last. Panics if the socket ends first, because a room that stops
    /// talking mid-exchange is the failure these tests exist to catch.
    async fn read_to(&mut self, prefix: &str) -> Vec<String> {
        let mut seen = Vec::new();
        while let Some(line) = self.next().await {
            let done = line.starts_with(prefix);
            seen.push(line);
            if done {
                return seen;
            }
        }
        panic!("the socket ended before {prefix}: {seen:?}");
    }

    /// Log in and read the burst that follows, so the peer is ready to be told
    /// about a battle.
    async fn log_in(&mut self, name: &str) -> Vec<String> {
        self.next().await.expect("a greeting");
        self.send(&format!(
            "LOGIN {name} KrljkMfb40Od500MmwsXZw== 0 127.0.0.1 Coilbox 0.1\t1\tu sp"
        ))
        .await;
        self.read_to("LOGININFOEND").await
    }
}

/// The two lines the whole design rests on, as bytes.
///
/// A greeting with any arity but four parses as an unknown line and the client's
/// login machine never starts. `COMPFLAGS` is what it is waiting for next, and
/// there is no timeout behind either of them.
#[tokio::test]
async fn the_handshake_lines_are_exactly_what_the_client_parses() {
    let room = room().await;
    let mut peer = RawPeer::connect(&room).await;

    let greeting = peer.next().await.expect("a greeting");
    assert_eq!(greeting, "TASSERVER 0.38 * 8452 0");
    assert_eq!(greeting.split(' ').count(), 5, "exactly four fields");

    peer.send("LISTCOMPFLAGS").await;
    assert_eq!(peer.next().await.as_deref(), Some("COMPFLAGS u sp"));

    peer.send("LOGIN alice KrljkMfb40Od500MmwsXZw== 0 127.0.0.1 Coilbox 0.1\t1\tu sp")
        .await;
    assert_eq!(peer.next().await.as_deref(), Some("ACCEPTED alice"));

    // The rest of the login burst, ending in the one line that makes a client
    // ready. Nothing else does, and there is nothing to fall back on.
    let mut burst = Vec::new();
    while let Some(line) = peer.next().await {
        let done = line == "LOGININFOEND";
        burst.push(line);
        if done {
            break;
        }
    }
    assert_eq!(burst.last().map(String::as_str), Some("LOGININFOEND"));
    assert!(burst.contains(&"ADDUSER alice ?? 1 Coilbox 0.1".to_string()));

    room.stop("done").await;
}

/// An `OPENBATTLE` that overtakes its own login is answered on the socket.
///
/// Over loopback the login lands first almost every time, which is what made this
/// so hard to see: the one run where it does not leaves the room holding a socket,
/// no battle, and a host reading an empty battle list with nothing said to them
/// (issue #1587). A raw peer can put the two lines in that order on purpose, which
/// a client cannot, so the room's answer is checked here rather than through one.
#[tokio::test]
async fn a_battle_command_that_overtakes_its_login_is_answered() {
    let room = room().await;
    let mut peer = RawPeer::connect(&room).await;
    peer.next().await.expect("a greeting");

    peer.send(&command::open_battle(
        0,
        0,
        "letmein",
        8452,
        16,
        -1,
        0,
        -1,
        "spring",
        "105.1.1",
        "Red Comet",
        "Tom's LAN game",
        "Beyond All Reason test-1234",
    ))
    .await;
    // Bounded, because the failure being guarded against is silence, and an
    // unbounded read of a room that has nothing to say never returns.
    let answer = tokio::time::timeout(Duration::from_secs(5), peer.next())
        .await
        .expect("the room to answer rather than say nothing");
    assert_eq!(
        answer.as_deref(),
        Some("OPENBATTLEFAILED you are not logged in yet")
    );
    assert!(
        room.status().await.is_some_and(|s| s.battle.is_none()),
        "and no battle was opened by it"
    );

    room.stop("done").await;
}

/// A room a joiner cannot reach is worse than no room, so a refusal has to be a
/// line and not a closed socket.
#[tokio::test]
async fn a_refused_login_is_told_why_before_it_is_dropped() {
    let room = room().await;
    let mut first = RawPeer::connect(&room).await;
    first.next().await;
    first
        .send("LOGIN alice KrljkMfb40Od500MmwsXZw== 0 127.0.0.1 Coilbox 0.1\t1\tu sp")
        .await;

    let mut second = RawPeer::connect(&room).await;
    second.next().await;
    second
        .send("LOGIN alice KrljkMfb40Od500MmwsXZw== 0 127.0.0.1 Coilbox 0.1\t2\tu sp")
        .await;

    assert_eq!(
        second.next().await.as_deref(),
        Some("DENIED that name is already in this room, try alice2")
    );
    assert_eq!(second.next().await, None, "and then dropped");

    room.stop("done").await;
}

/// A kicked peer is named the way a closed room already names itself (issue
/// #2737): `alice removed you from this room` rather than an anonymous "you
/// were kicked", so the two read the same way over the wire. Checked here
/// rather than through the lobby client in `direct_loopback`, because that
/// test folds the line through `parse_line` and never shows the raw order: the
/// battle-scoped `LEFTBATTLE` broadcast lands on the kicked peer's own socket
/// first, and the `SERVERMSG` naming the host comes after it but still before
/// the close, with nothing queued behind either.
#[tokio::test]
async fn a_kicked_peer_is_told_by_name_before_the_socket_closes() {
    let room = room().await;
    let mut host = RawPeer::connect(&room).await;
    host.log_in("alice").await;
    host.send(&command::open_battle(
        0,
        0,
        "*",
        8452,
        16,
        -1,
        0,
        -1,
        "spring",
        "105.1.1",
        "Red Comet",
        "Tom's LAN game",
        "Beyond All Reason test-1234",
    ))
    .await;
    host.read_to("REQUESTBATTLESTATUS").await;

    let mut bob = RawPeer::connect(&room).await;
    bob.log_in("bob").await;
    bob.send("JOINBATTLE 1 * s3cret").await;
    // Auto-seated on the next free team and ally rather than asked (#2735).
    bob.read_to("CLIENTBATTLESTATUS bob").await;

    host.send(&command::kick_from_battle("bob")).await;

    let seen = bob.read_to("SERVERMSG").await;
    assert_eq!(
        seen.last().map(String::as_str),
        Some("SERVERMSG alice removed you from this room"),
        "told who kicked them, before anything else: {seen:?}"
    );
    assert_eq!(
        bob.next().await,
        None,
        "and then dropped, with nothing else queued behind it"
    );

    room.stop("done").await;
}

/// The sweep and the reclaim, against each other, on one clock.
///
/// The sweep exists to free a name whose socket died quietly, so its owner can
/// log back in under it. A seat is remembered by name and not by socket, so the
/// sweep taking the socket away cannot take the seat with it. This is that claim,
/// with the ninety seconds actually elapsing.
///
/// The room runs on [`Room::start_on_a_manual_clock`] rather than a paused
/// runtime clock. A paused clock auto-advances the moment the runtime believes
/// it has nothing else to do, and a test waiting on a real socket hands it that
/// chance constantly. Under load, the host's keepalive line could still be in
/// flight over the loopback socket, not yet visible to the reactor, when the
/// clock jumped straight past the moment it was meant to land, so the sweep
/// took the host as well as bob and the keepalive's next write landed on a
/// socket the room had already closed (issue #2496, seen as a Broken Pipe
/// panic from `RawPeer::send`). A manual clock only moves when this test
/// tells it to, so there is nothing left for real I/O timing to race.
#[tokio::test]
async fn the_sweep_frees_a_name_and_leaves_the_seat_alone() {
    let (room, clock) = Room::start_on_a_manual_clock(RoomOptions {
        host: "alice".to_string(),
        host_key: "hunter2".to_string(),
        ip: Some("192.168.0.5".to_string()),
        public_address: None,
        port: 0,
        approve_joins: false,
        advertise: false,
    })
    .await
    .expect("a free port");
    let mut host = RawPeer::connect(&room).await;
    host.log_in("alice").await;
    host.send(&command::open_battle(
        0,
        0,
        "*",
        8452,
        16,
        -1,
        0,
        -1,
        "spring",
        "105.1.1",
        "Red Comet",
        "Tom's LAN game",
        "Beyond All Reason test-1234",
    ))
    .await;
    host.read_to("REQUESTBATTLESTATUS").await;

    let seat = BattleStatus {
        mode: true,
        ally: 2,
        team_id: 3,
        ..default_battle_status()
    };
    let taken = format!("CLIENTBATTLESTATUS bob {} 16711680", seat.to_int());
    let mut bob = RawPeer::connect(&room).await;
    bob.log_in("bob").await;
    bob.send("JOINBATTLE 1 * s3cret").await;
    // Bob is the only other player, so he is auto-seated on the next free team
    // and ally rather than asked for one (issue #2735), then picks his own.
    bob.read_to("CLIENTBATTLESTATUS bob").await;
    bob.send(&command::my_battle_status(seat, 16_711_680)).await;
    assert_eq!(bob.read_to("CLIENTBATTLESTATUS").await.last(), Some(&taken));

    // Bob's machine goes to sleep. The host keeps talking, once per clock
    // advance, the way the real client's thirty second keepalive does, and
    // waits for the PONG that proves the room counted it as heard before the
    // clock moves again, so refreshing the host can never race the sweep.
    // Broadcasts about bob queued on the host's socket meanwhile, so the wait
    // reads past those rather than expecting the PONG to be the very next line.
    for _ in 0..2 {
        clock.advance(Duration::from_secs(30));
        host.send("PING keepalive").await;
        assert_eq!(
            host.read_to("PONG").await.last(),
            Some(&"PONG keepalive".to_string())
        );
    }
    // The third thirty seconds: bob has now said nothing for the full ninety,
    // and the sweep takes him on this tick.
    clock.advance(Duration::from_secs(30));
    assert_eq!(bob.next().await, None, "bob's socket is swept");
    assert_eq!(room.status().await.map(|s| s.peers), Some(1));

    // The name is free, which is what the sweep is for, and the seat is still
    // his, which is what it must not cost.
    let mut again = RawPeer::connect(&room).await;
    let burst = again.log_in("bob").await;
    assert!(burst.contains(&"ACCEPTED bob".to_string()), "{burst:?}");
    again.send("JOINBATTLE 1 * fresh-sp").await;
    let joined = again.read_to("CLIENTBATTLESTATUS bob").await;
    assert_eq!(joined.last(), Some(&taken));
    assert!(
        !joined.contains(&"REQUESTBATTLESTATUS".to_string()),
        "asking is answered with the default and undoes the reclaim: {joined:?}"
    );

    room.stop("done").await;
}

/// A closed laptop lid leaves a live TCP connection behind. Nothing in TCP will
/// mention it for hours, and the name on that connection is one its owner cannot
/// reconnect under. So a peer that has said nothing for three of the client's
/// own keepalives is treated as gone.
///
/// The room's clock is this test's to move, so the ninety seconds pass in no time
/// at all and nothing is swept until the test says so. A paused runtime clock
/// cannot do that job here: it auto-advances to the next timer whenever the
/// runtime has nothing left to run, and every wait on this test's socket is one
/// of those, so the sweep used to tick while the test was still connecting
/// (issue #1644).
#[tokio::test]
async fn a_peer_that_stops_talking_is_dropped() {
    let (room, clock) = Room::start_on_a_manual_clock(RoomOptions {
        host: "alice".to_string(),
        host_key: "hunter2".to_string(),
        ip: Some("192.168.0.5".to_string()),
        public_address: None,
        port: 0,
        approve_joins: false,
        advertise: false,
    })
    .await
    .expect("a free port");
    let mut peer = RawPeer::connect(&room).await;
    peer.next().await.expect("a greeting");
    assert_eq!(room.status().await.map(|s| s.peers), Some(1));

    // Three times over, so nothing here turns on the exact moment the sweep
    // happens to fall. That a peer inside the timeout is left alone is the
    // `idle_peers` unit test's job.
    clock.advance(Duration::from_secs(270));

    // The socket first, because the room closes it by dropping the peer it has
    // just swept. Reading the end of it is how this test knows the sweep is over
    // and the count it asks for next is the one after. Bounded, because a sweep
    // that stops working leaves nothing to wait for.
    let ended = tokio::time::timeout(Duration::from_secs(5), peer.next())
        .await
        .expect("the sweep to close the socket");
    assert_eq!(ended, None, "the socket is closed");
    assert_eq!(room.status().await.map(|s| s.peers), Some(0));

    room.stop("done").await;
}

/// A host connects to a VPN halfway through, and the room follows them.
///
/// The address a joining engine dials was worked out once, when the room
/// started, so everybody who arrived after the host moved was sent to an address
/// nothing answers on (issue #2116). This is the whole path on real sockets:
/// the room re-reads the machine's addresses on its own timer, moves the battle,
/// tells bob who is already in it, and hands carol the new address at login
/// without being asked.
///
/// The machine underneath is the one thing that is not real. Moving this Mac's
/// address needs root, so the address list the room reads is the test's to move
/// and everything downstream of it is the room doing its ordinary job.
#[tokio::test(flavor = "multi_thread")]
async fn a_room_that_works_out_its_own_address_follows_it() {
    let home = Ipv4Addr::new(192, 168, 1, 45);
    let vpn = Ipv4Addr::new(10, 8, 0, 2);
    let machine = Arc::new(Mutex::new(vec![home, Ipv4Addr::LOCALHOST]));
    let reading = Arc::clone(&machine);

    let room = Room::start_on_chosen_addresses(
        RoomOptions {
            host: "alice".to_string(),
            host_key: "hunter2".to_string(),
            // The whole point: no address given, so the room works one out and
            // keeps working it out.
            ip: None,
            public_address: None,
            port: 0,
            approve_joins: false,
            advertise: false,
        },
        Arc::new(move || reading.lock().expect("the address list").clone()),
    )
    .await
    .expect("a free port");
    assert_eq!(
        room.status().await.map(|s| s.ip).as_deref(),
        Some("192.168.1.45"),
        "the room starts on the address the machine has"
    );

    let mut host = RawPeer::connect(&room).await;
    host.log_in("alice").await;
    host.send(&command::open_battle(
        0,
        0,
        "*",
        8452,
        16,
        -1,
        0,
        -1,
        "spring",
        "105.1.1",
        "Red Comet",
        "Tom's LAN game",
        "Beyond All Reason test-1234",
    ))
    .await;
    host.read_to("REQUESTBATTLESTATUS").await;

    let mut bob = RawPeer::connect(&room).await;
    let burst = bob.log_in("bob").await;
    assert!(
        burst
            .iter()
            .any(|l| l.contains("BATTLEOPENED 1 0 0 alice 192.168.1.45 8452")),
        "bob was told the old address on the way in: {burst:?}"
    );
    bob.send("JOINBATTLE 1 * s3cret").await;
    // Auto-seated on the next free team and ally rather than asked (#2735).
    bob.read_to("CLIENTBATTLESTATUS bob").await;

    // The VPN comes up and takes the default route with it.
    *machine.lock().expect("the address list") = vec![vpn, Ipv4Addr::LOCALHOST];

    // Five of the room's two second ticks, so a busy machine has room to be slow
    // and a room that never moves still fails rather than hanging.
    let told = tokio::time::timeout(Duration::from_secs(10), bob.read_to("BATTLEHOSTMOVED"))
        .await
        .expect("the room to notice the address it is on");
    assert_eq!(
        told.last().map(String::as_str),
        Some("BATTLEHOSTMOVED 1 10.8.0.2 8452"),
        "bob was already in the battle, so he is corrected in place"
    );

    let mut carol = RawPeer::connect(&room).await;
    let arriving = carol.log_in("carol").await;
    assert!(
        arriving
            .iter()
            .any(|l| l.contains("BATTLEOPENED 1 0 0 alice 10.8.0.2 8452")),
        "carol is given the address the host is on now: {arriving:?}"
    );
    assert_eq!(
        room.status().await.map(|s| s.ip).as_deref(),
        Some("10.8.0.2"),
        "and the host's own screen reads the same"
    );

    room.stop("done").await;
}

/// A VPS with Docker on it hands out the address the internet reaches it at,
/// not the bridge.
///
/// The machine holds 172.17.0.1 and 209.35.91.246, and the address a room
/// worked out for itself was the bridge, because that is the private one and
/// `lan_address_of` prefers a private one. Everything else on that machine said
/// the host was directly reachable and said it correctly, so a joiner reached
/// the room at the public address and was then told to dial 172.17.0.1
/// (issue #2130).
///
/// The second half is why the measurement is not simply copied into
/// `RoomOptions::ip`. It is checked against the machine on every tick, so a
/// machine that stops holding the address STUN saw goes back to working one out.
///
/// The address list is the test's to move, for the reason the test above says:
/// moving this Mac's real addresses needs root. Everything downstream of it is
/// the room on real sockets.
#[tokio::test(flavor = "multi_thread")]
async fn a_room_on_a_public_address_announces_it_rather_than_the_docker_bridge() {
    let bridge = Ipv4Addr::new(172, 17, 0, 1);
    let public = Ipv4Addr::new(209, 35, 91, 246);
    // The bridge first, which is the order `local_nets_named` ranks them in and
    // the order that produced the bug.
    let machine = Arc::new(Mutex::new(vec![bridge, public, Ipv4Addr::LOCALHOST]));
    let reading = Arc::clone(&machine);

    let room = Room::start_on_chosen_addresses(
        RoomOptions {
            host: "alice".to_string(),
            host_key: "hunter2".to_string(),
            ip: None,
            // What the reachability panel measured: STUN came back with an
            // address this machine holds itself, so there is no router in front.
            public_address: Some(public),
            port: 0,
            approve_joins: false,
            advertise: false,
        },
        Arc::new(move || reading.lock().expect("the address list").clone()),
    )
    .await
    .expect("a free port");
    assert_eq!(
        room.status().await.map(|s| s.ip).as_deref(),
        Some("209.35.91.246"),
        "the room starts on the address the internet reaches this machine at"
    );

    let mut host = RawPeer::connect(&room).await;
    host.log_in("alice").await;
    host.send(&command::open_battle(
        0,
        0,
        "*",
        8452,
        16,
        -1,
        0,
        -1,
        "spring",
        "105.1.1",
        "Red Comet",
        "Tom's game",
        "Beyond All Reason test-1234",
    ))
    .await;
    host.read_to("REQUESTBATTLESTATUS").await;

    let mut bob = RawPeer::connect(&room).await;
    let burst = bob.log_in("bob").await;
    assert!(
        burst
            .iter()
            .any(|l| l.contains("BATTLEOPENED 1 0 0 alice 209.35.91.246 8452")),
        "bob is given an address he can dial from outside: {burst:?}"
    );
    bob.send("JOINBATTLE 1 * s3cret").await;
    // Auto-seated on the next free team and ally rather than asked (#2735).
    bob.read_to("CLIENTBATTLESTATUS bob").await;

    // The public interface goes away and the bridge is all that is left, so the
    // measurement names an address the machine no longer has.
    *machine.lock().expect("the address list") = vec![bridge, Ipv4Addr::LOCALHOST];

    let told = tokio::time::timeout(Duration::from_secs(10), bob.read_to("BATTLEHOSTMOVED"))
        .await
        .expect("the room to drop an address the machine no longer holds");
    assert_eq!(
        told.last().map(String::as_str),
        Some("BATTLEHOSTMOVED 1 172.17.0.1 8452"),
        "a measurement the machine has outgrown is dropped, not obeyed"
    );

    room.stop("done").await;
}

/// Whatever a peer sends, the room may not stop answering the others.
#[tokio::test]
async fn a_line_the_room_cannot_read_is_ignored_rather_than_fatal() {
    let room = room().await;
    let mut peer = RawPeer::connect(&room).await;
    peer.next().await.expect("a greeting");

    for nonsense in [
        "FROBNICATE the gizmo",
        "MYSTATUS",
        "OPENBATTLE 0 0 * 8452",
        "",
    ] {
        peer.send(nonsense).await;
    }
    // Still listening, and still answering the one thing it does understand.
    peer.send("LISTCOMPFLAGS").await;
    assert_eq!(peer.next().await.as_deref(), Some("COMPFLAGS u sp"));

    room.stop("done").await;
}
