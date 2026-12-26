//! Coilbox's end of the engine's autohost interface. The unit builder's sandbox
//! reloads a running game's Lua through it (issue #3346), and a game hosted on a
//! lobby server hears a returning player's new script password through it.
//!
//! The engine does not listen. Coilbox binds a UDP socket on loopback, the
//! engine reads its port from `AutohostPort`, and when the game's server starts
//! it connects from a port of its own and says so. Each command goes back to
//! that address as one datagram. `docs/developers/engine-reload.md` has the
//! engine source this follows and the test it was proved in.

use coilbox_ui_error::UiError;
use std::collections::{BTreeMap, BTreeSet};
use std::net::{SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// Codes for the refusals a player reads (issue #4596). The frontend's message
/// table in `src/i18n/uiError.ts` has an entry for each.
pub const NOT_CONNECTED: &str = "play.autohost.not_connected";
pub const NOT_STARTED: &str = "play.autohost.not_started";
pub const NO_ANSWER: &str = "play.autohost.no_answer";

/// The message types this reads, from `EVENT` in the engine's
/// `rts/Net/AutohostInterface.cpp`. Everything else it ignores.
const SERVER_STARTED: u8 = 0;
const SERVER_QUIT: u8 = 1;
const SERVER_STARTPLAYING: u8 = 2;
const GAME_LUAMSG: u8 = 20;

/// Where a Lua message's text starts in a `GAME_LUAMSG` datagram: the type,
/// then the engine's own `NETMSG_LUAMSG` packet, which is a magic byte, a
/// `u16` size, the player, a `u16` script id and the UI mode
/// (`CBaseNetProtocol::SendLuaMsg`).
const LUAMSG_TEXT: usize = 8;

/// How often the reader wakes to see whether it has been closed. The same
/// interval the launch polls the engine's exit on.
const READ_POLL: Duration = super::POLL_INTERVAL;

#[derive(Default)]
struct State {
    /// The address the engine sends from, once it has said anything.
    engine: Option<SocketAddr>,
    /// Whether the game has started, which `/luarules reload` needs.
    playing: bool,
    /// How many callers are waiting for a Lua message.
    asking: usize,
    /// Lua messages a player sent since the last reload asked. Kept only while
    /// somebody waits for one, because a game can send them all match long.
    lua: Vec<String>,
    /// The script password of each player whose engine is asked for one.
    passwords: BTreeMap<String, String>,
    /// The players whose password changed before the engine said anything.
    unsent: BTreeSet<String>,
}

/// One running game's autohost connection.
pub struct Autohost {
    socket: UdpSocket,
    state: Mutex<State>,
    changed: Condvar,
    closed: AtomicBool,
}

impl Autohost {
    /// Bind a loopback port the operating system picks, and start reading it.
    /// `passwords` are the players' in the game's start script, by name.
    pub fn bind(passwords: BTreeMap<String, String>) -> std::io::Result<Arc<Self>> {
        let socket = UdpSocket::bind(("127.0.0.1", 0))?;
        socket.set_read_timeout(Some(READ_POLL))?;
        let host = Arc::new(Self {
            socket,
            state: Mutex::new(State {
                passwords,
                ..State::default()
            }),
            changed: Condvar::new(),
            closed: AtomicBool::new(false),
        });
        let reader = host.clone();
        std::thread::spawn(move || reader.read());
        Ok(host)
    }

    pub fn port(&self) -> u16 {
        self.socket.local_addr().map(|a| a.port()).unwrap_or(0)
    }

    /// Stop reading. The socket goes when the last handle does.
    pub fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        self.changed.notify_all();
    }

    /// Whether the game this was opened for is over.
    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::SeqCst)
    }

    fn read(&self) {
        let mut buf = [0u8; 65536];
        while !self.closed.load(Ordering::SeqCst) {
            let Ok((len, from)) = self.socket.recv_from(&mut buf) else {
                continue;
            };
            let Some(&kind) = buf[..len].first() else {
                continue;
            };
            let mut state = self.state.lock().unwrap();
            state.engine = Some(from);
            match kind {
                SERVER_STARTED => state.playing = false,
                SERVER_STARTPLAYING => state.playing = true,
                SERVER_QUIT => state.playing = false,
                GAME_LUAMSG if len > LUAMSG_TEXT && state.asking > 0 => state
                    .lua
                    .push(String::from_utf8_lossy(&buf[LUAMSG_TEXT..len]).into_owned()),
                _ => {}
            }
            for name in std::mem::take(&mut state.unsent) {
                if let Err(e) = self.send_password(from, &name, &state.passwords[&name]) {
                    eprintln!("play: {e}");
                }
            }
            drop(state);
            self.changed.notify_all();
        }
    }

    fn send(&self, to: SocketAddr, command: &str) -> Result<(), String> {
        self.socket
            .send_to(command.as_bytes(), to)
            .map(|_| ())
            .map_err(|e| format!("could not send {command} to the game: {e}"))
    }

    fn send_password(&self, to: SocketAddr, name: &str, password: &str) -> Result<(), String> {
        self.socket
            .send_to(format!("/adduser {name} {password}").as_bytes(), to)
            .map(|_| ())
            .map_err(|e| format!("could not tell the game {name} is back: {e}"))
    }

    /// Give the running game a player's new script password. Before the engine
    /// has said anything the newest one waits, and goes out when it does.
    ///
    /// Answers whether there was anything to tell. A player whose engine is not
    /// asked for a password gets in without one, and the engine would add a name
    /// it does not know as another spectator, so neither is sent.
    pub fn set_password(&self, name: &str, password: &str) -> Result<bool, String> {
        // The engine splits the command at white space.
        let one_word = |text: &str| {
            !text.is_empty() && !text.contains(|c: char| c.is_whitespace() || c.is_control())
        };
        if !one_word(name) || !one_word(password) {
            return Err("a player's name and password have to be one word each".into());
        }
        let mut state = self.state.lock().unwrap();
        match state.passwords.get_mut(name) {
            Some(held) if held != password => *held = password.to_string(),
            _ => return Ok(false),
        }
        match state.engine {
            Some(engine) => self.send_password(engine, name, password)?,
            None => {
                state.unsent.insert(name.to_string());
            }
        }
        Ok(true)
    }

    /// Send `/luarules <message>`, which reaches every synced gadget's
    /// `GotChatMsg`, and wait up to `wait` for a Lua message starting with
    /// `reply`. Answers that message and how long it took to come.
    ///
    /// A plain `/luarules` message needs no cheats, unlike `/luarules reload`.
    /// A message that arrived before this one went out does not count.
    pub fn ask_lua_rules(
        &self,
        message: &str,
        reply: &str,
        wait: Duration,
    ) -> Result<(String, Duration), String> {
        if message.is_empty() || message.contains(['\n', '\r', '\0']) {
            return Err(format!("not a LuaRules message: {message:?}"));
        }
        let mut state = self.state.lock().unwrap();
        let Some(engine) = state.engine else {
            return Err(
                UiError::new(NOT_CONNECTED, "The game has not connected to coilbox.").into(),
            );
        };
        if !state.playing {
            return Err(UiError::new(NOT_STARTED, "The game has not started yet.").into());
        }
        state.lua.clear();
        state.asking += 1;
        let (mut state, answer) = self.wait_for_lua(state, engine, message, reply, wait);
        state.asking -= 1;
        if state.asking == 0 {
            state.lua = Vec::new();
        }
        answer
    }

    /// Send the message and wait for its reply, with [`State::asking`] counting
    /// this caller.
    fn wait_for_lua<'a>(
        &'a self,
        mut state: MutexGuard<'a, State>,
        engine: SocketAddr,
        message: &str,
        reply: &str,
        wait: Duration,
    ) -> (MutexGuard<'a, State>, Result<(String, Duration), String>) {
        let started = Instant::now();
        if let Err(e) = self.send(engine, &format!("/luarules {message}")) {
            return (state, Err(e));
        }
        let deadline = started + wait;
        loop {
            if let Some(answer) = state.lua.iter().find(|m| m.starts_with(reply)) {
                let answer = answer.clone();
                return (state, Ok((answer, started.elapsed())));
            }
            let now = Instant::now();
            if now >= deadline || self.closed.load(Ordering::SeqCst) {
                let seconds = wait.as_secs();
                let error = UiError::new(
                    NO_ANSWER,
                    format!(
                        "The game did not answer within {seconds} seconds. Its infolog says why."
                    ),
                )
                .param("seconds", seconds);
                return (state, Err(error.into()));
            }
            state = self.changed.wait_timeout(state, deadline - now).unwrap().0;
        }
    }
}

#[cfg(test)]
mod tests {
    //! A stand-in engine on a socket of its own, talking the autohost protocol
    //! the way `AutohostInterface.cpp` does.

    use super::*;

    const ASK: &str = "coilbox_sandbox reload_scripts";
    const REPLY: &str = "coilbox_sandbox:";

    struct Engine(UdpSocket);

    impl Engine {
        fn connect(host: &Autohost) -> Self {
            let socket = UdpSocket::bind(("127.0.0.1", 0)).expect("bind");
            socket.connect(("127.0.0.1", host.port())).expect("connect");
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .expect("timeout");
            Self(socket)
        }

        fn say(&self, bytes: &[u8]) {
            self.0.send(bytes).expect("send");
        }

        fn started_playing(&self) {
            self.say(&[SERVER_STARTED]);
            // The real message carries the game's id and script after the type.
            self.say(&[SERVER_STARTPLAYING, 0, 0, 0, 0]);
        }

        /// A Lua message as a player's client sends it and the server copies it.
        fn lua(&self, text: &str) {
            let mut packet = vec![GAME_LUAMSG, 50, 0, 0, 0, 100, 0, 0];
            packet.extend_from_slice(text.as_bytes());
            self.say(&packet);
        }

        fn heard(&self) -> String {
            let mut buf = [0u8; 512];
            let len = self.0.recv(&mut buf).expect("a command");
            String::from_utf8_lossy(&buf[..len]).into_owned()
        }
    }

    /// The reader runs on its own thread, so wait for it to have read what the
    /// stand-in said, rather than sleeping for a guess.
    fn until_playing(host: &Autohost) {
        let state = host.state.lock().unwrap();
        let (state, _) = host
            .changed
            .wait_timeout_while(state, Duration::from_secs(5), |s| !s.playing)
            .unwrap();
        assert!(state.playing, "the stand-in never got as far as playing");
    }

    #[test]
    fn a_message_goes_to_lua_rules_and_the_reply_comes_back() {
        let host = Autohost::bind(BTreeMap::new()).expect("bind");
        let engine = Engine::connect(&host);
        engine.started_playing();
        until_playing(&host);

        let answering = std::thread::spawn(move || {
            let heard = engine.heard();
            engine.lua("someone else's message");
            engine.lua("coilbox_sandbox:loaded");
            heard
        });
        let (answer, took) = host
            .ask_lua_rules(ASK, REPLY, Duration::from_secs(5))
            .expect("answered");

        assert_eq!(
            answering.join().unwrap(),
            "/luarules coilbox_sandbox reload_scripts"
        );
        assert_eq!(answer, "coilbox_sandbox:loaded");
        assert!(took < Duration::from_secs(5));
        host.close();
    }

    #[test]
    fn a_message_before_the_engine_has_connected_is_refused() {
        let host = Autohost::bind(BTreeMap::new()).expect("bind");
        let err = host
            .ask_lua_rules(ASK, REPLY, Duration::from_secs(1))
            .expect_err("refused");
        assert_eq!(UiError::parse(&err).expect("a UiError").code, NOT_CONNECTED);
        host.close();
    }

    #[test]
    fn a_message_before_the_game_has_started_is_refused() {
        let host = Autohost::bind(BTreeMap::new()).expect("bind");
        let engine = Engine::connect(&host);
        engine.say(&[SERVER_STARTED]);
        {
            let state = host.state.lock().unwrap();
            let _ = host
                .changed
                .wait_timeout_while(state, Duration::from_secs(5), |s| s.engine.is_none())
                .unwrap();
        }
        let err = host
            .ask_lua_rules(ASK, REPLY, Duration::from_secs(1))
            .expect_err("refused");
        assert_eq!(UiError::parse(&err).expect("a UiError").code, NOT_STARTED);
        host.close();
    }

    /// One message, one line of chat. A line break would be a second command
    /// in the engine's console, and that is not what was asked for.
    #[test]
    fn a_message_that_is_not_one_line_is_refused() {
        let host = Autohost::bind(BTreeMap::new()).expect("bind");
        for bad in ["", "reload\n/quitforce"] {
            let err = host
                .ask_lua_rules(bad, REPLY, Duration::from_secs(1))
                .expect_err("refused");
            assert!(err.contains("not a LuaRules message"), "{err}");
        }
        host.close();
    }

    /// A game can send Lua messages all match long.
    #[test]
    fn a_lua_message_is_kept_only_while_somebody_waits_for_one() {
        let host = Autohost::bind(BTreeMap::new()).expect("bind");
        let engine = Engine::connect(&host);
        engine.lua("a game talking to itself");
        // Read after the message above, so that one has been read too.
        engine.started_playing();
        until_playing(&host);
        assert!(host.state.lock().unwrap().lua.is_empty());

        let answering = std::thread::spawn(move || {
            engine.heard();
            engine.lua("coilbox_sandbox:loaded");
            engine
        });
        host.ask_lua_rules(ASK, REPLY, Duration::from_secs(5))
            .expect("answered");
        answering.join().unwrap();
        assert!(host.state.lock().unwrap().lua.is_empty());
        host.close();
    }

    fn passwords(of: &[(&str, &str)]) -> BTreeMap<String, String> {
        of.iter()
            .map(|(name, password)| (name.to_string(), password.to_string()))
            .collect()
    }

    #[test]
    fn a_new_password_goes_to_the_running_game() {
        let host = Autohost::bind(passwords(&[("bob", "first")])).expect("bind");
        let engine = Engine::connect(&host);
        engine.started_playing();
        until_playing(&host);
        assert_eq!(host.set_password("bob", "second"), Ok(true));
        assert_eq!(engine.heard(), "/adduser bob second");
        // The game already has this one.
        assert_eq!(host.set_password("bob", "second"), Ok(false));
        assert_eq!(host.set_password("bob", "third"), Ok(true));
        assert_eq!(engine.heard(), "/adduser bob third");
        host.close();
    }

    #[test]
    fn a_new_password_waits_until_the_game_is_there_and_only_the_newest_goes() {
        let host = Autohost::bind(passwords(&[("bob", "a"), ("carol", "a")])).expect("bind");
        for (name, password) in [("bob", "b"), ("carol", "b"), ("bob", "c")] {
            assert_eq!(host.set_password(name, password), Ok(true));
        }
        let engine = Engine::connect(&host);
        engine.started_playing();
        assert_eq!(engine.heard(), "/adduser bob c");
        assert_eq!(engine.heard(), "/adduser carol b");
        until_playing(&host);
        assert_eq!(host.set_password("bob", "d"), Ok(true));
        assert_eq!(engine.heard(), "/adduser bob d", "nothing was sent twice");
        host.close();
    }

    #[test]
    fn a_player_the_script_asks_for_no_password_is_left_alone() {
        let host = Autohost::bind(passwords(&[("bob", "a")])).expect("bind");
        let engine = Engine::connect(&host);
        engine.started_playing();
        until_playing(&host);
        assert_eq!(host.set_password("carol", "b"), Ok(false));
        assert_eq!(host.set_password("bob", "b"), Ok(true));
        assert_eq!(engine.heard(), "/adduser bob b", "and nothing before it");
        host.close();
    }

    #[test]
    fn a_name_or_password_that_is_not_one_word_is_refused() {
        let host = Autohost::bind(passwords(&[("bob", "a"), ("bob x", "a")])).expect("bind");
        for (name, password) in [
            ("bob x", "b"),
            ("bob", "b 0"),
            ("bob", "b\n"),
            ("bob", "b\0"),
            ("bob", ""),
            ("", "b"),
        ] {
            assert!(
                host.set_password(name, password).is_err(),
                "{name:?} {password:?}"
            );
        }
        assert!(host.state.lock().unwrap().unsent.is_empty());
        host.close();
    }

    /// A reply that came before this message went out, or no reply at all,
    /// must not read as this one having been answered.
    #[test]
    fn only_a_reply_after_the_message_counts() {
        let host = Autohost::bind(BTreeMap::new()).expect("bind");
        let engine = Engine::connect(&host);
        // Read before the start of the match, so by then it has come and gone.
        engine.lua("coilbox_sandbox:loaded");
        engine.started_playing();
        until_playing(&host);

        let err = host
            .ask_lua_rules(ASK, REPLY, Duration::from_millis(300))
            .expect_err("nothing answered this message");
        let err = UiError::parse(&err).expect("a UiError, not plain text");
        assert_eq!(err.code, NO_ANSWER);
        assert_eq!(err.params["seconds"], "0");
        assert_eq!(engine.heard(), "/luarules coilbox_sandbox reload_scripts");
        host.close();
    }
}

/// A host can close coilbox while the game runs on. The engine
/// (`AutohostInterface::GetChatMessage`) then asks how much there is to read and
/// reads only when that is not 0, without expecting the read to fail. Windows
/// keeps the news of a closed port for the next read, so these check that it
/// does not count as something to read. The game carries on because of that.
#[cfg(all(test, windows))]
mod windows_only {
    use std::io::ErrorKind;
    use std::net::UdpSocket;
    use std::os::windows::io::AsRawSocket;
    use std::time::Duration;

    use windows_sys::Win32::Networking::WinSock::{ioctlsocket, FIONREAD, SOCKET};

    /// What asio's `available()` answers.
    fn available(socket: &UdpSocket) -> u32 {
        let mut bytes = 0;
        // SAFETY: the socket is open for the length of the call, and `bytes` is
        // where `FIONREAD` writes its one `u32`.
        let failed = unsafe { ioctlsocket(socket.as_raw_socket() as SOCKET, FIONREAD, &mut bytes) };
        assert_eq!(failed, 0, "{}", std::io::Error::last_os_error());
        bytes
    }

    /// The engine's socket, connected to coilbox's.
    fn connected() -> (UdpSocket, UdpSocket) {
        let coilbox = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        let engine = UdpSocket::bind(("0.0.0.0", 0)).unwrap();
        engine.connect(coilbox.local_addr().unwrap()).unwrap();
        engine.set_nonblocking(true).unwrap();
        (engine, coilbox)
    }

    /// Long enough on loopback for the answer to a send to be back. A chosen
    /// time, and the read at the end of each test fails if it was too short.
    fn send_to_nobody(engine: &UdpSocket) {
        for _ in 0..2 {
            println!("send: {:?}", engine.send(&[0]));
            std::thread::sleep(Duration::from_millis(500));
        }
    }

    #[test]
    fn a_closed_port_leaves_nothing_to_read() {
        let (engine, coilbox) = connected();
        drop(coilbox);
        send_to_nobody(&engine);
        let bytes = available(&engine);
        let read = engine.recv(&mut [0; 64]);
        println!("available: {bytes}, read: {read:?}");
        assert_eq!(bytes, 0);
        // The news was there all along.
        assert_eq!(read.unwrap_err().kind(), ErrorKind::ConnectionReset);
    }

    #[test]
    fn a_command_sent_before_the_port_closed_is_read_first() {
        let (engine, coilbox) = connected();
        coilbox
            .send_to(
                b"/hello",
                ("127.0.0.1", engine.local_addr().unwrap().port()),
            )
            .unwrap();
        drop(coilbox);
        send_to_nobody(&engine);
        let before = available(&engine);
        let read = engine.recv(&mut [0; 64]);
        let after = available(&engine);
        println!("available: {before}, read: {read:?}, then available: {after}");
        assert_eq!(read.unwrap(), 6);
        assert_eq!(after, 0);
    }
}
