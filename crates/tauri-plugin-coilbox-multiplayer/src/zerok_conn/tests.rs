//! The real connection task against a real socket.
//!
//! A stand-in server on loopback, so what is under test is the socket, the
//! framing and the task that owns them rather than a mock of any of it. The one
//! thing loopback cannot prove is the TCP keepalive, which only shows up against
//! something that would otherwise forget the connection.

use std::time::Duration;

use coilbox_zerok_protocol::{line, types, ZerokMessage};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;

use super::*;
use crate::dmlog::ScratchLogs;

/// A stand-in Zero-K server. Answers one connection, sends `send` on it, and
/// reports every line it is sent.
async fn serve(send: Vec<String>) -> (u16, mpsc::UnboundedReceiver<String>) {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .expect("bind a loopback port");
    let port = listener.local_addr().expect("it has an address").port();
    let (heard_tx, heard_rx) = mpsc::unbounded_channel();

    tokio::spawn(async move {
        let (socket, _) = listener.accept().await.expect("a client connects");
        let (read, mut write) = socket.into_split();
        for line in send {
            let framed = format!("{line}\n");
            if write.write_all(framed.as_bytes()).await.is_err() {
                return;
            }
        }
        let mut reader = BufReader::new(read).lines();
        while let Ok(Some(line)) = reader.next_line().await {
            if heard_tx.send(line).is_err() {
                return;
            }
        }
    });
    (port, heard_rx)
}

/// Everything the connection task emitted, drained once it has settled.
///
/// A `Channel` needs a Tauri app to build, which a unit test has no business
/// starting, so the task is driven directly and its socket end read here.
async fn connect_to(port: u16) -> TcpStream {
    let cancel = CancellationToken::new();
    connect("127.0.0.1", port, Duration::from_secs(5), &cancel)
        .await
        .unwrap_or_else(|_| panic!("connect to the stand-in server on {port}"))
}

#[tokio::test]
async fn the_server_speaks_first_and_the_line_parses() {
    // Zero-K sends Welcome unprompted. Nothing is written to get it.
    let welcome = r#"Welcome {"Engine":"105.1.1","Game":"Zero-K v1.12.6.0","UserCount":7}"#;
    let (port, _heard) = serve(vec![welcome.to_string()]).await;

    let stream = connect_to(port).await;
    let mut framed = Framed::new(stream, LinesCodec::new());
    let raw = tokio::time::timeout(Duration::from_secs(5), framed.next())
        .await
        .expect("the greeting arrives")
        .expect("there is a line")
        .expect("it reads");

    assert_eq!(raw, welcome, "the line arrives with its newline stripped");
    let Some(ZerokMessage::Welcome(parsed)) = line::parse_line(&raw) else {
        panic!("the greeting did not parse as a Welcome: {raw}");
    };
    assert_eq!(parsed.user_count, 7);
    assert_eq!(parsed.game.as_deref(), Some("Zero-K v1.12.6.0"));
}

#[tokio::test]
async fn a_body_holding_spaces_survives_the_socket() {
    // The one framing mistake worth a test of its own. A message split on every
    // space rather than the first loses everything after the first word.
    let said = r#"Say {"User":"someone","Text":"good game all","Place":0}"#;
    let (port, _heard) = serve(vec![said.to_string()]).await;

    let stream = connect_to(port).await;
    let mut framed = Framed::new(stream, LinesCodec::new());
    let raw = tokio::time::timeout(Duration::from_secs(5), framed.next())
        .await
        .expect("the line arrives")
        .expect("there is a line")
        .expect("it reads");

    let Some(ZerokMessage::Say(say)) = line::parse_line(&raw) else {
        panic!("Say did not parse: {raw}");
    };
    assert_eq!(say.text.as_deref(), Some("good game all"));
    assert_eq!(say.user.as_deref(), Some("someone"));
}

#[tokio::test]
async fn a_line_the_server_could_not_have_sent_does_not_end_the_connection() {
    // Upstream throws on a line with no space in it. There is nothing useful to
    // do with one, but dropping the connection over it would be worse.
    let (port, _heard) = serve(vec![
        "nonsense".to_string(),
        r#"DefaultEngineChanged {"Engine":"105.1.1"}"#.to_string(),
    ])
    .await;

    let stream = connect_to(port).await;
    let mut framed = Framed::new(stream, LinesCodec::new());
    let mut seen = Vec::new();
    for _ in 0..2 {
        let raw = tokio::time::timeout(Duration::from_secs(5), framed.next())
            .await
            .expect("a line arrives")
            .expect("there is a line")
            .expect("it reads");
        seen.push(line::parse_line(&raw));
    }
    assert!(seen[0].is_none(), "a line with no space is not a line");
    assert!(
        matches!(seen[1], Some(ZerokMessage::DefaultEngineChanged(_))),
        "the line after it still reads"
    );
}

#[tokio::test]
async fn a_command_reaches_the_server_as_one_line() {
    let (port, mut heard) = serve(Vec::new()).await;
    let stream = connect_to(port).await;
    let mut framed = Framed::new(stream, LinesCodec::new());

    let out = line::to_line(&types::JoinChannel {
        channel_name: Some("zk".into()),
        password: None,
    })
    .expect("JoinChannel serialises");
    framed.send(out.clone()).await.expect("it goes out");

    let arrived = tokio::time::timeout(Duration::from_secs(5), heard.recv())
        .await
        .expect("the server hears it")
        .expect("it is a line");
    assert_eq!(arrived, out);
    // A password left unset is left out, not sent as null. Upstream's serialiser
    // does the same, and its server reads an explicit null as no password.
    assert_eq!(arrived, r#"JoinChannel {"ChannelName":"zk"}"#);
}

#[tokio::test]
async fn a_connect_that_is_cancelled_does_not_open() {
    let cancel = CancellationToken::new();
    cancel.cancel();
    // Port 1 on loopback, which nothing listens on, so the only way this returns
    // anything other than Cancelled is by ignoring the token.
    let opened = connect("127.0.0.1", 1, Duration::from_secs(5), &cancel).await;
    assert!(matches!(opened, Err(ConnectError::Cancelled)));
}

#[tokio::test]
async fn a_connect_to_nothing_says_so_rather_than_hanging() {
    let cancel = CancellationToken::new();
    // A port nothing is bound to, taken and released so the number is real and
    // free rather than picked out of the air.
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.expect("bind");
    let port = listener.local_addr().expect("an address").port();
    drop(listener);

    let opened = connect("127.0.0.1", port, Duration::from_secs(5), &cancel).await;
    match opened {
        Err(ConnectError::Failed(message)) => {
            assert!(message.contains(&port.to_string()), "it names the port");
        }
        Err(ConnectError::TimedOut) => {
            panic!("a refused connection should fail rather than time out")
        }
        Err(ConnectError::Cancelled) => panic!("nothing cancelled it"),
        Ok(_) => panic!("nothing is listening there"),
    }
}

// -------------------------------------------------------------------------
// The login exchange, through the whole connection task.
// -------------------------------------------------------------------------

/// How long a test waits for something that should happen in milliseconds.
const PATIENCE: Duration = Duration::from_secs(5);

/// A stand-in server that greets the way Zero-K's does, keeps whatever the
/// client answers with, and replies with `answer`.
///
/// The greeting goes out unprompted, because that is the behaviour under test:
/// a client that waits to be asked never logs in.
///
/// It answers only the command the answer is a response to, which the real
/// server also does and which matters more than it looks. Answering whatever
/// arrives lets every test about the response pass while the client sends the
/// wrong command entirely.
async fn greet_and_answer(answer: Option<String>) -> (u16, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .expect("bind a loopback port");
    let port = listener.local_addr().expect("it has an address").port();
    let heard: Arc<Mutex<Vec<String>>> = Arc::default();
    let keep = Arc::clone(&heard);
    let asked = answer.as_deref().map(expected_request).map(str::to_string);

    tokio::spawn(async move {
        let (socket, _) = listener.accept().await.expect("a client connects");
        let (read, mut write) = socket.into_split();
        let greeting = "Welcome {\"Engine\":\"105.1.1\",\"UserCount\":3}\n";
        if write.write_all(greeting.as_bytes()).await.is_err() {
            return;
        }
        let mut reader = BufReader::new(read).lines();
        while let Ok(Some(line)) = reader.next_line().await {
            let name = line::split_line(&line)
                .map(|(name, _)| name.to_string())
                .unwrap_or_default();
            let first = {
                let mut kept = keep.lock().unwrap_or_else(|e| e.into_inner());
                kept.push(line);
                kept.len() == 1
            };
            if first && asked.as_deref() == Some(name.as_str()) {
                if let Some(answer) = &answer {
                    let framed = format!("{answer}\n");
                    if write.write_all(framed.as_bytes()).await.is_err() {
                        return;
                    }
                }
            }
        }
    });
    (port, heard)
}

/// The command a response answers, so the stand-in server can hold back an
/// answer to something the client never asked.
fn expected_request(answer: &str) -> &'static str {
    match line::split_line(answer).map(|(name, _)| name) {
        Some("LoginResponse") => "Login",
        Some("RegisterResponse") => "Register",
        other => panic!("no request is known to produce {other:?}"),
    }
}

/// One connected client, with everything a test needs to watch it.
struct Client {
    key: String,
    registry: Registry,
    /// Every event the connection streamed, as the JSON the frontend receives.
    events: Arc<Mutex<Vec<String>>>,
    /// Where this connection's conversation log lives, deleted with the client.
    _logs: ScratchLogs,
}

impl Client {
    async fn connect(port: u16, username: &str) -> Client {
        Client::open(port, username, LoginMode::Login).await
    }

    /// The same, answering the greeting with `Register` instead.
    async fn register(port: u16, username: &str, email: Option<&str>) -> Client {
        let mode = LoginMode::Register {
            email: email.map(str::to_string),
        };
        Client::open(port, username, mode).await
    }

    async fn open(port: u16, username: &str, mode: LoginMode) -> Client {
        Client::open_within(port, username, mode, HANDSHAKE_SILENCE).await
    }

    /// The same, with the silence the login tolerates chosen by the test.
    async fn open_within(port: u16, username: &str, mode: LoginMode, silence: Duration) -> Client {
        let stream = connect_to(port).await;
        let logs = ScratchLogs::new();
        let events: Arc<Mutex<Vec<String>>> = Arc::default();
        let sink = Arc::clone(&events);
        let channel = Channel::new(move |body: tauri::ipc::InvokeResponseBody| {
            if let tauri::ipc::InvokeResponseBody::Json(json) = body {
                sink.lock().unwrap_or_else(|e| e.into_inner()).push(json);
            }
            Ok(())
        });
        let registry = Registry::default();
        let key = format!("{username}@127.0.0.1:{port}");
        spawn_connection_within(
            registry.clone(),
            key.clone(),
            stream,
            ZerokLogin {
                username: username.to_string(),
                password_hash: "X03MO1qnZdYdgyfeuILPmQ==".to_string(),
                lobby_version: "Coilbox 9.9.9".to_string(),
                install_id: "test-install".to_string(),
                mode,
            },
            channel,
            logs.dms(&key),
            silence,
        );
        Client {
            key,
            registry,
            events,
            _logs: logs,
        }
    }

    /// The phase this connection has reached, or `None` once it has been torn
    /// down and evicted from the registry.
    fn phase(&self) -> Option<LoginPhase> {
        let registry = self.registry.lock().unwrap_or_else(|e| e.into_inner());
        registry.get(&self.key).map(|c| *c.phase.borrow())
    }

    /// The name this connection believes it is logged in as.
    fn username(&self) -> Option<String> {
        let registry = self.registry.lock().unwrap_or_else(|e| e.into_inner());
        let name = registry
            .get(&self.key)?
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .my_username
            .clone();
        name
    }

    /// Every event streamed so far, parsed.
    fn events(&self) -> Vec<serde_json::Value> {
        self.events
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .filter_map(|raw| serde_json::from_str(raw).ok())
            .collect()
    }

    /// The first event of a kind, if one has arrived.
    fn event(&self, kind: &str) -> Option<serde_json::Value> {
        self.events()
            .into_iter()
            .find(|event| event["kind"] == kind || event["delta"]["kind"] == kind)
    }

    /// Wait for the connection to leave the registry, which frees its key for a
    /// retry. That happens just after the `disconnected` event goes out.
    async fn wait_until_evicted(&self) {
        let deadline = std::time::Instant::now() + PATIENCE;
        while std::time::Instant::now() < deadline {
            if self.phase().is_none() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
        panic!("{} is still in the registry", self.key);
    }

    async fn wait_for(&self, kind: &'static str) -> serde_json::Value {
        let deadline = std::time::Instant::now() + PATIENCE;
        while std::time::Instant::now() < deadline {
            if let Some(event) = self.event(kind) {
                return event;
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
        panic!("timed out waiting for a {kind} event on {}", self.key);
    }
}

/// The line the client answered the greeting with, once it has answered.
async fn first_line(heard: &Arc<Mutex<Vec<String>>>) -> String {
    let deadline = std::time::Instant::now() + PATIENCE;
    while std::time::Instant::now() < deadline {
        if let Some(line) = heard
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .first()
            .cloned()
        {
            return line;
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    panic!("the client never answered the greeting");
}

#[tokio::test]
async fn the_greeting_is_answered_with_a_login() {
    let (port, heard) = greet_and_answer(None).await;
    let client = Client::connect(port, "someone").await;

    let line = first_line(&heard).await;
    let Some(ZerokMessage::Login(login)) = line::parse_line(&line) else {
        panic!("the client answered the greeting with {line}");
    };

    assert_eq!(login.name.as_deref(), Some("someone"));
    assert_eq!(
        login.password_hash.as_deref(),
        Some("X03MO1qnZdYdgyfeuILPmQ==")
    );
    assert_eq!(login.install_id.as_deref(), Some("test-install"));
    // Names coilbox and its version, so a player who sees it knows what they
    // are talking to.
    assert_eq!(login.lobby_version.as_deref(), Some("Coilbox 9.9.9"));
    // 1 is ZeroKLobby. There is no value for a third-party client, and a type
    // the server does not know is worse than one that is not strictly true.
    assert_eq!(login.client_type, types::ClientTypes::ZeroKLobby);
    assert_eq!(login.user_id, 0);

    // The Steam and RSA members the server does not ask for go out unset rather
    // than as null, which is what upstream's serialiser does.
    let (_, body) = line::split_line(&line).expect("it is a line");
    let sent: serde_json::Value = serde_json::from_str(body).expect("the body is JSON");
    let object = sent.as_object().expect("it is an object");
    for unset in [
        "SteamAuthToken",
        "ClientPubKey",
        "SignedChallengeToken",
        "EncryptedPasswordHash",
    ] {
        assert!(!object.contains_key(unset), "{unset} should not be sent");
    }

    assert_eq!(client.phase(), Some(LoginPhase::AwaitAccepted));
    drop(client);
}

#[tokio::test]
async fn a_login_the_server_accepts_reaches_ready() {
    let (port, _heard) = greet_and_answer(Some(
        r#"LoginResponse {"ResultCode":0,"Name":"Someone"}"#.into(),
    ))
    .await;
    let client = Client::connect(port, "someone").await;

    let delta = client.wait_for("loggedIn").await;
    // Zero-K answers with the name it knows the account by, which here differs
    // from the one that was typed only in case. Taking the server's is what
    // keeps every later message matching.
    assert_eq!(delta["delta"]["username"], "Someone");
    assert_eq!(client.username().as_deref(), Some("Someone"));
    assert_eq!(client.phase(), Some(LoginPhase::Ready));
}

#[tokio::test]
async fn a_refused_login_says_why_in_the_server_s_own_words() {
    let (port, _heard) = greet_and_answer(Some(r#"LoginResponse {"ResultCode":3}"#.into())).await;
    let client = Client::connect(port, "someone").await;

    let delta = client.wait_for("loginDenied").await;
    // Upstream's own [Description] for code 3, generated rather than
    // transcribed, so a reworded reason arrives with the next refresh.
    assert_eq!(delta["delta"]["reason"], "invalid password");

    // The denial reaches the login form ahead of the disconnect that follows it.
    let disconnected = client.wait_for("disconnected").await;
    assert_eq!(disconnected["reason"], "invalid password");
}

#[tokio::test]
async fn a_ban_carries_the_reason_the_server_gave_for_it() {
    let (port, _heard) = greet_and_answer(Some(
        r#"LoginResponse {"ResultCode":4,"BanReason":"smurfing"}"#.into(),
    ))
    .await;
    let client = Client::connect(port, "someone").await;

    let delta = client.wait_for("loginDenied").await;
    assert_eq!(delta["delta"]["reason"], "banned: smurfing");
}

#[tokio::test]
async fn a_refusal_code_we_do_not_know_still_says_something() {
    // A server ahead of the pinned commit. The number is worth more than
    // nothing, and the message still has to end the connection.
    let (port, _heard) =
        greet_and_answer(Some(r#"LoginResponse {"ResultCode":9999}"#.into())).await;
    let client = Client::connect(port, "someone").await;

    let delta = client.wait_for("loginDenied").await;
    assert_eq!(
        delta["delta"]["reason"],
        "the server refused the login (code 9999)"
    );
}

#[tokio::test]
async fn a_refused_login_leaves_nothing_in_the_registry_to_retry() {
    // The key has to free up, so a second attempt with a corrected password is
    // not refused as a duplicate connection.
    let (port, _heard) = greet_and_answer(Some(r#"LoginResponse {"ResultCode":3}"#.into())).await;
    let client = Client::connect(port, "someone").await;
    client.wait_for("disconnected").await;

    let deadline = std::time::Instant::now() + PATIENCE;
    while std::time::Instant::now() < deadline {
        if client.phase().is_none() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    panic!("the refused connection is still in the registry");
}

// -------------------------------------------------------------------------
// A server that goes quiet during the login (issue #5141).
// -------------------------------------------------------------------------

/// A server that accepts the socket and never sends a byte. The socket is held
/// open until the returned sender is dropped, because a close is the case the
/// connection already reports.
async fn silent_server() -> (u16, tokio::sync::oneshot::Sender<()>) {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .expect("bind a loopback port");
    let port = listener.local_addr().expect("it has an address").port();
    let (hang_up, held) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move {
        let Ok((socket, _)) = listener.accept().await else {
            return;
        };
        let _ = held.await;
        drop(socket);
    });
    (port, hang_up)
}

#[tokio::test]
async fn a_server_that_accepts_the_socket_and_sends_no_welcome_times_out_with_a_reason() {
    let (port, _hang_up) = silent_server().await;
    let started = std::time::Instant::now();
    let client = Client::open_within(
        port,
        "someone",
        LoginMode::Login,
        Duration::from_millis(200),
    )
    .await;

    let disconnected = client.wait_for("disconnected").await;

    let reason = disconnected["reason"]
        .as_str()
        .expect("a reason the login form can show");
    assert!(
        reason.contains("no greeting"),
        "the reason should say the welcome never came, got {reason:?}"
    );
    assert!(
        started.elapsed() < PATIENCE,
        "the attempt took {:?}",
        started.elapsed()
    );
    client.wait_until_evicted().await;
}

#[tokio::test]
async fn a_server_that_welcomes_and_then_never_answers_the_login_times_out_with_a_reason() {
    let (port, heard) = greet_and_answer(None).await;
    let client = Client::open_within(
        port,
        "someone",
        LoginMode::Login,
        Duration::from_millis(200),
    )
    .await;

    let disconnected = client.wait_for("disconnected").await;

    assert_eq!(
        line::split_line(&first_line(&heard).await).map(|(name, _)| name),
        Some("Login"),
        "the welcome should have been answered before the silence"
    );
    let reason = disconnected["reason"].as_str().map(str::to_string);
    assert!(
        reason
            .as_deref()
            .is_some_and(|r| r.contains("stopped answering")),
        "got {reason:?}"
    );
}

#[tokio::test]
async fn a_registration_the_server_never_answers_times_out_too() {
    let (port, _heard) = greet_and_answer(None).await;
    let client = Client::open_within(
        port,
        "newcomer",
        LoginMode::Register { email: None },
        Duration::from_millis(200),
    )
    .await;

    let disconnected = client.wait_for("disconnected").await;

    assert!(disconnected["reason"]
        .as_str()
        .is_some_and(|r| r.contains("stopped answering")));
}

/// Cancel during the stalled handshake, after the socket is up. The silence
/// limit is the real one, so a pass cannot come from the deadline firing.
#[tokio::test]
async fn cancel_ends_a_login_stalled_after_the_socket_is_up() {
    let (port, _hang_up) = silent_server().await;
    let client = Client::connect(port, "someone").await;
    client.wait_for("connected").await;

    let started = std::time::Instant::now();
    assert!(crate::conn::cancel_unanswered_login(
        &client.registry,
        &client.key
    ));
    let disconnected = client.wait_for("disconnected").await;

    assert!(
        started.elapsed() < HANDSHAKE_SILENCE,
        "cancel took {:?}, so it waited for the deadline",
        started.elapsed()
    );
    assert_eq!(
        disconnected["reason"],
        serde_json::Value::Null,
        "a cancel is not a failure and should carry no reason"
    );
    client.wait_until_evicted().await;
}

/// Logging out frees the key at once, so a login straight after can take it
/// while the old connection is still closing.
#[tokio::test]
async fn a_connection_that_ends_leaves_a_newer_login_in_place() {
    let (port, _hang_up) = silent_server().await;
    let client = Client::connect(port, "someone").await;
    client.wait_for("connected").await;

    let old = lock_or_recover(&client.registry)
        .insert(
            client.key.clone(),
            crate::hosting::tests::a_connection_hosting_nothing(),
        )
        .expect("the connection is registered");
    old.tx
        .send(Outbound::Shutdown)
        .expect("the connection is running");
    tokio::time::timeout(Duration::from_secs(5), old.tx.closed())
        .await
        .expect("the old connection ends");

    assert!(
        lock_or_recover(&client.registry).contains_key(&client.key),
        "the newer login has to stay registered"
    );
}

#[test]
fn a_connection_is_registered_before_it_runs() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
    let port = listener.local_addr().expect("it has an address").port();
    crate::conn::tests::assert_registered_before_it_runs(
        connect_to(port),
        |registry, key, stream, events| {
            let logs = ScratchLogs::new();
            spawn_connection(
                registry,
                key.clone(),
                stream,
                ZerokLogin {
                    username: "someone".to_string(),
                    password_hash: "X03MO1qnZdYdgyfeuILPmQ==".to_string(),
                    lobby_version: "Coilbox 9.9.9".to_string(),
                    install_id: "test-install".to_string(),
                    mode: LoginMode::Login,
                },
                events,
                logs.dms(&key),
            );
        },
    );
}

/// The deadline must not touch a server that behaves. A login that is finished
/// is not waiting on anything, so it outlives the silence limit.
#[tokio::test]
async fn a_server_that_welcomes_and_answers_is_not_timed_out() {
    let silence = Duration::from_millis(200);
    let (port, _heard) = greet_and_answer(Some(
        r#"LoginResponse {"ResultCode":0,"Name":"Someone"}"#.into(),
    ))
    .await;
    let client = Client::open_within(port, "someone", LoginMode::Login, silence).await;
    client.wait_for("loggedIn").await;

    tokio::time::sleep(silence * 3).await;

    assert_eq!(client.phase(), Some(LoginPhase::Ready));
    assert!(
        client.event("disconnected").is_none(),
        "a logged in connection was dropped for being quiet"
    );
    assert!(
        !crate::conn::cancel_unanswered_login(&client.registry, &client.key),
        "Cancel must not log out a connection that is already logged in"
    );
}

// -------------------------------------------------------------------------
// Registering, which runs on a connection of its own.
// -------------------------------------------------------------------------

#[tokio::test]
async fn the_greeting_is_answered_with_a_register_when_that_is_what_was_asked() {
    let (port, heard) = greet_and_answer(None).await;
    let client = Client::register(port, "newcomer", Some("  someone@example.com  ")).await;

    let line = first_line(&heard).await;
    let Some(ZerokMessage::Register(register)) = line::parse_line(&line) else {
        panic!("the client answered the greeting with {line}");
    };
    assert_eq!(register.name.as_deref(), Some("newcomer"));
    assert_eq!(
        register.password_hash.as_deref(),
        Some("X03MO1qnZdYdgyfeuILPmQ==")
    );
    // Trimmed, because a stray space in an email box is the caller's typo and
    // not something to store against the account.
    assert_eq!(register.email.as_deref(), Some("someone@example.com"));
    assert_eq!(register.install_id.as_deref(), Some("test-install"));
    assert_eq!(register.user_id, 0);

    assert_eq!(client.phase(), Some(LoginPhase::AwaitRegistration));
}

#[tokio::test]
async fn no_email_means_no_email_member_rather_than_an_empty_one() {
    let (port, heard) = greet_and_answer(None).await;
    let _client = Client::register(port, "newcomer", None).await;

    let line = first_line(&heard).await;
    let (name, body) = line::split_line(&line).expect("it is a line");
    // Named, because a Login has no Email member either and this would pass
    // against one without saying anything.
    assert_eq!(name, "Register");
    let sent: serde_json::Value = serde_json::from_str(body).expect("the body is JSON");
    assert!(
        !sent.as_object().expect("an object").contains_key("Email"),
        "an unset email is left out, not sent as an empty string"
    );
}

#[tokio::test]
async fn an_accepted_registration_reaches_the_registered_phase() {
    let (port, _heard) =
        greet_and_answer(Some(r#"RegisterResponse {"ResultCode":0}"#.into())).await;
    let client = Client::register(port, "newcomer", None).await;

    let deadline = std::time::Instant::now() + PATIENCE;
    while std::time::Instant::now() < deadline {
        if client.phase() == Some(LoginPhase::Registered) {
            // The connection stays up, and the caller drops it before logging in
            // on a fresh one. Registering never logs anybody in.
            assert!(client.event("disconnected").is_none());
            return;
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    panic!("the registration never reached the registered phase");
}

#[tokio::test]
async fn a_taken_name_says_so_in_the_server_s_own_words() {
    // Code 2, which on a RegisterResponse is NameAlreadyTaken. On a
    // LoginResponse the same number is InvalidName, which is why the two
    // refusals are read through their own enums rather than one shared one.
    let (port, _heard) =
        greet_and_answer(Some(r#"RegisterResponse {"ResultCode":2}"#.into())).await;
    let client = Client::register(port, "taken", None).await;

    let delta = client.wait_for("registrationDenied").await;
    assert_eq!(delta["delta"]["reason"], "name already exists");

    let disconnected = client.wait_for("disconnected").await;
    assert_eq!(disconnected["reason"], "name already exists");
}

#[tokio::test]
async fn a_registration_the_server_bans_carries_its_reason() {
    let (port, _heard) = greet_and_answer(Some(
        r#"RegisterResponse {"ResultCode":4,"BanReason":"ban evasion"}"#.into(),
    ))
    .await;
    let client = Client::register(port, "newcomer", None).await;

    let delta = client.wait_for("registrationDenied").await;
    assert_eq!(delta["delta"]["reason"], "banned: ban evasion");
}

// -------------------------------------------------------------------------
// The battle list and the player directory, through the whole connection task.
// -------------------------------------------------------------------------

/// A stand-in server that greets, accepts the login, and then sends `then`.
///
/// The directory arrives after the login rather than instead of it, which is
/// what the real server does and what makes the ordering worth testing: the
/// frontend has to be told it is logged in before it is handed a battle list.
async fn greet_accept_and_send(then: Vec<String>) -> u16 {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .expect("bind a loopback port");
    let port = listener.local_addr().expect("it has an address").port();

    tokio::spawn(async move {
        let (socket, _) = listener.accept().await.expect("a client connects");
        let (read, mut write) = socket.into_split();
        if write
            .write_all(b"Welcome {\"Engine\":\"105.1.1\",\"UserCount\":3}\n")
            .await
            .is_err()
        {
            return;
        }
        let mut reader = BufReader::new(read).lines();
        while let Ok(Some(line)) = reader.next_line().await {
            if line::split_line(&line).map(|(name, _)| name) != Some("Login") {
                continue;
            }
            let mut flood = vec![r#"LoginResponse {"ResultCode":0,"Name":"someone"}"#.to_string()];
            flood.extend(then.clone());
            for line in flood {
                let framed = format!("{line}\n");
                if write.write_all(framed.as_bytes()).await.is_err() {
                    return;
                }
            }
        }
    });
    port
}

impl Client {
    /// The battle list this connection holds.
    fn battles(&self) -> std::collections::HashMap<u32, coilbox_lobby_protocol::Battle> {
        let registry = self.registry.lock().unwrap_or_else(|e| e.into_inner());
        registry
            .get(&self.key)
            .map(|c| {
                c.state
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .battles
                    .clone()
            })
            .unwrap_or_default()
    }

    /// Who this connection believes is online.
    fn users(&self) -> Vec<String> {
        let registry = self.registry.lock().unwrap_or_else(|e| e.into_inner());
        let mut names: Vec<String> = registry
            .get(&self.key)
            .map(|c| {
                c.state
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .users
                    .keys()
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        names.sort();
        names
    }
}

#[tokio::test]
async fn the_battle_stream_fills_the_list_the_other_protocols_fill() {
    let port = greet_accept_and_send(vec![
        r#"BattleAdded {"Header":{"BattleID":42,"Title":"Teams All Welcome","Map":"Comet Catcher Remake 1.8","Game":"Zero-K v1.12.6.0","Engine":"105.1.1-2590","MaxPlayers":16,"PlayerCount":5}}"#.into(),
        r#"BattleAdded {"Header":{"BattleID":43,"Title":"1v1 Ranked","PlayerCount":2}}"#.into(),
        r#"BattleUpdate {"Header":{"BattleID":42,"PlayerCount":6}}"#.into(),
        r#"BattleRemoved {"BattleID":43}"#.into(),
    ])
    .await;
    let client = Client::connect(port, "someone").await;
    client.wait_for("battleClosed").await;

    let battles = client.battles();
    assert_eq!(battles.len(), 1, "the closed one is gone: {battles:?}");
    let battle = &battles[&42];
    assert_eq!(battle.title, "Teams All Welcome");
    assert_eq!(battle.map, "Comet Catcher Remake 1.8");
    assert_eq!(battle.modname, "Zero-K v1.12.6.0");
    assert_eq!(battle.version, "105.1.1-2590");
    assert_eq!(battle.max_players, 16);
    // The update named the count and nothing else, and the rest above survived.
    assert_eq!(battle.player_count, Some(6));
}

#[tokio::test]
async fn the_directory_says_who_is_online_and_where_they_are() {
    let port = greet_accept_and_send(vec![
        r#"BattleAdded {"Header":{"BattleID":42,"Title":"Teams All Welcome"}}"#.into(),
        r#"User {"Name":"someone","AccountID":4271,"Country":"GB"}"#.into(),
        r#"User {"Name":"another","AccountID":9001,"BattleID":42}"#.into(),
    ])
    .await;
    let client = Client::connect(port, "someone").await;
    client.wait_for("memberJoined").await;

    assert_eq!(client.users(), vec!["another", "someone"]);
    assert!(client.battles()[&42].members.contains_key("another"));
}

/// The frontend logs the server's own greeting into the lobby console, which is
/// where Zero-K's news belongs: it is the same thing, pushed at every client on
/// connect.
#[tokio::test]
async fn the_news_reaches_the_console() {
    let port = greet_accept_and_send(vec![
        r#"NewsList {"NewsItems":[{"Header":"Tournament this Saturday","Text":"Sign up on the site.","Url":"https://zero-k.info/News"},{"Header":"Patch notes"}]}"#.into(),
    ])
    .await;
    let client = Client::connect(port, "someone").await;
    client.wait_for("motd").await;

    let lines: Vec<String> = client
        .events()
        .into_iter()
        .filter(|event| event["delta"]["kind"] == "motd")
        .filter_map(|event| event["delta"]["line"].as_str().map(str::to_string))
        .collect();
    assert_eq!(
        lines,
        vec![
            "Tournament this Saturday (https://zero-k.info/News)",
            "Patch notes",
        ]
    );
}

/// The two-step join, over a real socket.
///
/// Nothing about a seat can be sent until the server has confirmed we are in the
/// room, so the status the room needs goes out when the confirmation lands and
/// not when the join does.
#[tokio::test]
async fn a_join_is_answered_with_a_status_once_the_server_confirms_it() {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .expect("bind a loopback port");
    let port = listener.local_addr().expect("it has an address").port();
    let heard: Arc<Mutex<Vec<String>>> = Arc::default();
    let keep = Arc::clone(&heard);

    tokio::spawn(async move {
        let (socket, _) = listener.accept().await.expect("a client connects");
        let (read, mut write) = socket.into_split();
        let send = |line: &str| -> Vec<u8> { format!("{line}\n").into_bytes() };
        if write
            .write_all(&send("Welcome {\"UserCount\":3}"))
            .await
            .is_err()
        {
            return;
        }
        let mut reader = BufReader::new(read).lines();
        while let Ok(Some(raw)) = reader.next_line().await {
            let name = line::split_line(&raw)
                .map(|(name, _)| name.to_string())
                .unwrap_or_default();
            keep.lock().unwrap_or_else(|e| e.into_inner()).push(raw);
            let answer = match name.as_str() {
                "Login" => send(r#"LoginResponse {"ResultCode":0,"Name":"someone"}"#),
                "JoinBattle" => send(
                    r#"JoinBattleSuccess {"BattleID":42,"Players":[{"Name":"someone"}],"Options":{"MaxUnits":"2000"}}"#,
                ),
                _ => continue,
            };
            if write.write_all(&answer).await.is_err() {
                return;
            }
        }
    });

    let client = Client::connect(port, "someone").await;
    client.wait_for("loggedIn").await;
    {
        let registry = client.registry.lock().unwrap_or_else(|e| e.into_inner());
        registry[&client.key]
            .tx
            .send(Outbound::Zerok(ZerokAction::Room(
                zerok_room::RoomAction::Join {
                    battle: 42,
                    password: None,
                },
            )))
            .expect("the connection takes it");
    }
    client.wait_for("enteredBattle").await;

    let deadline = std::time::Instant::now() + PATIENCE;
    while std::time::Instant::now() < deadline {
        let sent = heard.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if sent.len() >= 3 {
            assert_eq!(sent[1], r#"JoinBattle {"BattleID":42}"#);
            // The sync flag, which the room needs and which nothing prompts for.
            assert_eq!(
                sent[2],
                r#"UpdateUserBattleStatus {"AllyNumber":0,"IsSpectator":true,"Name":"someone","Sync":2}"#
            );
            let battles = client.battles();
            assert_eq!(battles[&42].script_tags["game/modoptions/maxunits"], "2000");
            return;
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    panic!(
        "the join was not answered: {:?}",
        heard.lock().unwrap_or_else(|e| e.into_inner())
    );
}

/// The server joins an account to its default channels while it logs in, and
/// refuses a second join for one of them. The friend list follows those joins,
/// so a join asked for before it waits, and by then the state says which of
/// them the server has already made.
#[tokio::test]
async fn a_channel_join_waits_for_the_server_s_own_joins() {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .expect("bind a loopback port");
    let port = listener.local_addr().expect("it has an address").port();
    let heard: Arc<Mutex<Vec<String>>> = Arc::default();
    let keep = Arc::clone(&heard);

    tokio::spawn(async move {
        let (socket, _) = listener.accept().await.expect("a client connects");
        let (read, mut write) = socket.into_split();
        if write
            .write_all(b"Welcome {\"UserCount\":3}\n")
            .await
            .is_err()
        {
            return;
        }
        let mut reader = BufReader::new(read).lines();
        while let Ok(Some(raw)) = reader.next_line().await {
            let name = line::split_line(&raw)
                .map(|(name, _)| name.to_string())
                .unwrap_or_default();
            keep.lock().unwrap_or_else(|e| e.into_inner()).push(raw);
            let answer: &[&str] = match name.as_str() {
                "Login" => &[r#"LoginResponse {"ResultCode":0,"Name":"someone"}"#],
                // The status is queued behind the two joins, so hearing it
                // first is the joins having waited.
                "ChangeUserStatus" => &[
                    r#"JoinChannelResponse {"Success":true,"ChannelName":"zk","Channel":{"ChannelName":"zk","Users":["someone"]}}"#,
                    r#"FriendList {"Friends":[]}"#,
                ],
                _ => continue,
            };
            for line in answer {
                if write
                    .write_all(format!("{line}\n").as_bytes())
                    .await
                    .is_err()
                {
                    return;
                }
            }
        }
    });

    let client = Client::connect(port, "someone").await;
    client.wait_for("loggedIn").await;
    {
        let registry = client.registry.lock().unwrap_or_else(|e| e.into_inner());
        let tx = &registry[&client.key].tx;
        for channel in ["zk", "elsewhere"] {
            tx.send(Outbound::Zerok(ZerokAction::Chat(
                zerok_chat::ChatAction::JoinChannel {
                    channel: channel.into(),
                    password: None,
                },
            )))
            .expect("the connection takes it");
        }
        tx.send(Outbound::Zerok(ZerokAction::Status {
            ingame: false,
            away: true,
        }))
        .expect("the connection takes it");
    }

    let deadline = std::time::Instant::now() + PATIENCE;
    while std::time::Instant::now() < deadline {
        let sent = heard.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if sent.len() >= 3 {
            assert!(sent[1].starts_with("ChangeUserStatus "), "{sent:?}");
            // The joins go out in the order they were asked for, so `zk`
            // would have been ahead of this one had it been sent.
            assert_eq!(sent[2], r#"JoinChannel {"ChannelName":"elsewhere"}"#);
            return;
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    panic!(
        "the held join never went out: {:?}",
        heard.lock().unwrap_or_else(|e| e.into_inner())
    );
}

/// Chat through the whole task, and the one place Zero-K parts company with the
/// TASServer path: it relays our own private message back to us, so nothing is
/// recorded when it goes out and the thread is built from the echo.
#[tokio::test]
async fn a_private_message_we_send_is_filed_from_the_server_s_echo() {
    let port = greet_accept_and_send(vec![
        r#"Say {"Place":2,"User":"someone","Target":"another","Text":"hello yourself"}"#.into(),
        r#"Say {"Place":0,"Target":"zk","User":"another","Text":"good game all"}"#.into(),
    ])
    .await;
    let client = Client::connect(port, "someone").await;
    client.wait_for("chatMessage").await;

    let registry = client.registry.lock().unwrap_or_else(|e| e.into_inner());
    let held = registry[&client.key]
        .state
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    // Filed under the other end even though we are the sender, because the
    // server echoes a private message to both parties.
    let thread = &held.dms["another"];
    assert_eq!(thread.len(), 1);
    assert_eq!(thread[0].from, "someone");
    assert_eq!(thread[0].text, "hello yourself");
    assert_eq!(held.channels["zk"].messages[0].text, "good game all");
}

/// Zero-K has no status bitfield, so what goes out is the pair of flags on their
/// own rather than a packed number.
#[tokio::test]
async fn a_status_change_goes_out_as_the_two_flags() {
    let (port, heard) = greet_and_answer(None).await;
    let client = Client::connect(port, "someone").await;
    first_line(&heard).await;

    {
        let registry = client.registry.lock().unwrap_or_else(|e| e.into_inner());
        registry[&client.key]
            .tx
            .send(Outbound::Zerok(ZerokAction::Status {
                ingame: true,
                away: false,
            }))
            .expect("the connection takes it");
    }

    let deadline = std::time::Instant::now() + PATIENCE;
    while std::time::Instant::now() < deadline {
        let sent = heard
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(1)
            .cloned();
        if let Some(sent) = sent {
            assert_eq!(sent, r#"ChangeUserStatus {"IsAfk":false,"IsInGame":true}"#);
            return;
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    panic!("the status never went out");
}

#[tokio::test]
async fn the_two_refusal_codes_are_not_confused_for_one_another() {
    // The check the shape of this code is built around. Both enums have a 2 and
    // they mean different things, so reading a registration refusal through the
    // login enum would tell somebody their name was invalid when it was taken.
    assert_eq!(
        coilbox_zerok_protocol::types::LoginResponseCode::from(2).description(),
        Some("invalid name")
    );
    assert_eq!(
        coilbox_zerok_protocol::types::RegisterResponseCode::from(2).description(),
        Some("name already exists")
    );
}

/// The match start, through the whole task. The server's `ConnectSpring` is
/// what says where the match is, and nothing asked for it, so it has to fill
/// the slot the launch reads and tell the frontend to launch on its own.
#[tokio::test]
async fn a_connect_spring_is_where_the_launch_reads_the_match_from() {
    let port = greet_accept_and_send(vec![
        r#"ConnectSpring {"Engine":"105.1.1-2590","Game":"Zero-K v1.12.6.0","Ip":"203.0.113.7","Map":"Comet Catcher Remake 1.8","Port":8452,"ScriptPassword":"1873462391","Mode":5,"IsSpectator":false}"#.into(),
    ])
    .await;
    let client = Client::connect(port, "someone").await;
    client.wait_for("battleStarting").await;

    let registry = client.registry.lock().unwrap_or_else(|e| e.into_inner());
    let started = registry[&client.key]
        .started
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .expect("the match is held for the launch");
    assert_eq!(started["isHost"], false);
    assert_eq!(started["hostIp"], "203.0.113.7");
    assert_eq!(started["hostPort"], 8452);
    assert_eq!(started["myPasswd"], "1873462391");
    // The name the server logged us in as.
    assert_eq!(started["myPlayerName"], "someone");
}

/// A dropped player is offered the match on login. The offer reaches the
/// frontend as an event, and nothing is sent back until the player accepts.
#[tokio::test]
async fn a_rejoin_option_reaches_the_frontend_and_launches_nothing() {
    let port = greet_accept_and_send(vec![r#"RejoinOption {"BattleID":42}"#.into()]).await;
    let client = Client::connect(port, "someone").await;
    let event = client.wait_for("rejoinOffered").await;
    assert_eq!(event["battleId"], 42);

    let registry = client.registry.lock().unwrap_or_else(|e| e.into_inner());
    assert!(registry[&client.key]
        .started
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_none());
    drop(registry);
    assert!(client.event("battleStarting").is_none());
}

/// The way back into a running match, and the request the rejoin offer will
/// send too: the battle, as one line.
#[tokio::test]
async fn asking_where_a_match_is_goes_out_as_one_line() {
    let (port, heard) = greet_and_answer(None).await;
    let client = Client::connect(port, "someone").await;
    first_line(&heard).await;

    {
        let registry = client.registry.lock().unwrap_or_else(|e| e.into_inner());
        registry[&client.key]
            .tx
            .send(Outbound::Zerok(ZerokAction::RequestConnectSpring {
                battle_id: 42,
            }))
            .expect("the connection takes it");
    }

    let deadline = std::time::Instant::now() + PATIENCE;
    while std::time::Instant::now() < deadline {
        let sent = heard
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(1)
            .cloned();
        if let Some(sent) = sent {
            assert_eq!(sent, r#"RequestConnectSpring {"BattleID":42}"#);
            return;
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    panic!("the request never went out");
}

// -------------------------------------------------------------------------
// What the protocol console shows.
// -------------------------------------------------------------------------

/// Waits for a console line with this command, and returns what it shows.
async fn console_line(client: &Client, command: &str) -> String {
    let deadline = std::time::Instant::now() + PATIENCE;
    while std::time::Instant::now() < deadline {
        let shown = client.events().into_iter().find_map(|event| {
            let line = event["line"].as_str()?;
            let (name, _) = line::split_line(line)?;
            (event["kind"] == "console" && name == command).then(|| line.to_owned())
        });
        if let Some(line) = shown {
            return line;
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    panic!("the console never showed a {command} line");
}

#[tokio::test]
async fn the_console_shows_a_login_without_its_hash() {
    let answer = r#"LoginResponse {"ResultCode":0,"Name":"someone","SessionToken":"made-up"}"#;
    let (port, heard) = greet_and_answer(Some(answer.into())).await;
    let client = Client::connect(port, "someone").await;
    let sent = first_line(&heard).await;
    let Some(ZerokMessage::Login(login)) = line::parse_line(&sent) else {
        panic!("the client answered the greeting with {sent}");
    };
    let hash = login.password_hash.expect("the server is sent the hash");

    let shown = console_line(&client, "Login").await;
    assert_eq!(shown, sent.replace(&hash, "<redacted>"));
    let shown = console_line(&client, "LoginResponse").await;
    assert_eq!(shown, answer.replace("made-up", "<redacted>"));
}

#[tokio::test]
async fn the_console_shows_a_registration_without_its_hash() {
    let (port, heard) = greet_and_answer(None).await;
    let client = Client::register(port, "someone", None).await;
    let sent = first_line(&heard).await;
    let Some(ZerokMessage::Register(register)) = line::parse_line(&sent) else {
        panic!("the client answered the greeting with {sent}");
    };
    let hash = register.password_hash.expect("the server is sent the hash");

    let shown = console_line(&client, "Register").await;
    assert_eq!(shown, sent.replace(&hash, "<redacted>"));
}

#[tokio::test]
async fn the_console_shows_rooms_and_channels_without_their_passwords() {
    let start = r#"ConnectSpring {"Ip":"203.0.113.7","Port":8452,"ScriptPassword":"made-up"}"#;
    let (port, _heard) = serve(vec![
        r#"FriendList {"Friends":[]}"#.into(),
        start.to_string(),
    ])
    .await;
    let client = Client::connect(port, "someone").await;
    let shown = console_line(&client, "ConnectSpring").await;
    assert_eq!(shown, start.replace("made-up", "<redacted>"));

    let password = Some("made-up".to_string());
    {
        let registry = client.registry.lock().unwrap_or_else(|e| e.into_inner());
        let tx = &registry[&client.key].tx;
        for action in [
            ZerokAction::Room(zerok_room::RoomAction::Join {
                battle: 42,
                password: password.clone(),
            }),
            ZerokAction::Room(zerok_room::RoomAction::Open {
                title: "a room".into(),
                map: None,
                mode: types::AutohostMode::None,
                max_players: 4,
                password: password.clone(),
            }),
            ZerokAction::Chat(zerok_chat::ChatAction::JoinChannel {
                channel: "zk".into(),
                password,
            }),
        ] {
            tx.send(Outbound::Zerok(action))
                .expect("the connection takes it");
        }
    }
    let hidden = r#""Password":"<redacted>""#;
    for (command, kept) in [
        ("JoinBattle", "42"),
        ("OpenBattle", "a room"),
        ("JoinChannel", "zk"),
    ] {
        let shown = console_line(&client, command).await;
        assert!(shown.contains(kept) && shown.contains(hidden), "{shown}");
        assert!(!shown.contains("made-up"), "{shown}");
    }
}
