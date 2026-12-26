//! The pure state reducer.
//!
//! [`reduce`] applies one [`ServerMessage`] to a [`LobbyState`], mutating it in
//! place and returning the [`Delta`]s the frontend should react to. It performs
//! NO side effects: things like ringing, notifications and launching are
//! represented as [`Delta`] variants for the driving plugin to act on.

use crate::message::ServerMessage;
use crate::state::{
    Battle, Bot, ChannelState, ChatKind, ChatMsg, DirChannel, LobbyState, MemberStatus, Rating,
    StartRect, TurnCredentials, User, Vote,
};
use crate::status::{BattleStatus, ClientStatus};
use crate::vote::{parse_vote_line, VoteLine};
use serde::Serialize;

/// A frontend-facing change produced by [`reduce`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Delta {
    UserAdded {
        name: String,
    },
    UserRemoved {
        name: String,
    },
    UserStatusChanged {
        name: String,
    },
    BattleOpened {
        id: u32,
    },
    BattleClosed {
        id: u32,
    },
    BattleInfoChanged {
        id: u32,
    },
    /// We just entered a battle: our own `JOINBATTLE`/`OPENBATTLE` ack landed.
    /// `own` is `true` when we opened it (host), `false` when we joined someone
    /// else's. Carries no new payload beyond the trigger - the snapshot already
    /// reflects `current_battle` - so the frontend switches into the battle view
    /// off this signal instead of waiting for an incidental follow-up delta.
    EnteredBattle {
        id: u32,
        own: bool,
    },
    MemberJoined {
        battle_id: u32,
        name: String,
    },
    MemberLeft {
        battle_id: u32,
        name: String,
    },
    MemberStatusChanged {
        battle_id: u32,
        name: String,
    },
    BotChanged {
        battle_id: u32,
        name: String,
    },
    BotRemoved {
        battle_id: u32,
        name: String,
    },
    ChatMessage {
        channel: Option<String>,
        index: usize,
    },
    PrivateMessage {
        from: String,
    },
    ChannelJoined {
        channel: String,
    },
    ChannelLeft {
        channel: String,
    },
    ChannelTopicChanged {
        channel: String,
    },
    /// A channel's founder/operators were (re)learned from a ChanServ `:info`
    /// reply. The snapshot carries the new `founder`/`operators`; this just
    /// signals the UI to re-read them (e.g. to gate moderation controls).
    ChannelOpsChanged {
        channel: String,
    },
    StartRectChanged {
        ally: u8,
    },
    ScriptTagsChanged,
    PlayerWentIngame {
        name: String,
    },
    HostPort {
        port: u16,
    },
    /// The lobby minted a credential for its relay and we are holding it.
    ///
    /// The credential itself is deliberately not here. The password is a secret,
    /// the relay agent is started from Rust, and nothing above this needs to see
    /// it. What is worth carrying is when it runs out, in unix millis, because
    /// that is the moment a relayed game would end.
    TurnCredentials {
        expires_at: u64,
    },
    /// The lobby would not mint one, in its own words. A person about to host
    /// behind a router they cannot forward a port on has to be told this,
    /// because it is the difference between hosting and not.
    TurnCredentialsRefused {
        reason: String,
    },
    /// The lobby would not take the address we said our relayed battle lives at,
    /// in its own words, so the battle we opened a breath later is not going
    /// through the relay.
    ///
    /// Always raised, whenever the line arrives, because a host who is told
    /// nothing finds out from players saying they cannot connect. Whoever is
    /// waiting on that battle's answer acts on it too
    /// (`relay_host::open_answer_in`), but that only covers a refusal that
    /// arrives while somebody is still waiting, and this has to reach the host
    /// either way.
    RelayedHostRefused {
        reason: String,
    },
    /// A battle that is open has moved to a new address on the lobby's relay,
    /// and the copy of it in [`crate::LobbyState`] has moved with it.
    ///
    /// Sent to everybody who asked for relay support at login, so this arrives
    /// for other people's battles as well as for our own. For somebody watching
    /// the battle list it is the only way the address they would dial stops
    /// being a dead one. For the host it is the lobby confirming the move it was
    /// asked for, and the state change is the same one either way.
    BattleHostMoved {
        id: u32,
    },
    /// A battle goes through the lobby's relay, and its copy in
    /// [`crate::LobbyState`] now says so (issue #2133).
    BattleIsRelayed {
        id: u32,
    },
    /// The address of the relay a battle goes through is now held on its copy
    /// in [`crate::LobbyState`] (issue #2869).
    BattleRelayAddress {
        id: u32,
    },
    /// The lobby would not move our battle to the address its relay came back
    /// at, in its own words, so the battle is still advertised where the
    /// allocation used to be.
    ///
    /// Worse than [`Self::RelayedHostRefused`] and separate from it. That one is
    /// a battle that is about to open, with the host waiting on the answer. This
    /// is a battle that is open now, quite possibly with a game in it, and
    /// nobody is waiting on anything: the move was set off by the relay agent
    /// rebuilding an allocation while the host was busy elsewhere. So this delta
    /// is the only way the host finds out that their battle has stopped being
    /// reachable.
    RelayedHostMoveRefused {
        reason: String,
    },
    /// The lobby gave the move neither of its two answers, so our battle is
    /// still advertised where the allocation used to be and nobody can reach it.
    ///
    /// The same outcome as [`Self::RelayedHostMoveRefused`] with none of the
    /// words, because there is nothing worth quoting. A lobby that has never
    /// heard of `MOVERELAYEDHOST` does not refuse it, and until a server ships
    /// the command (ScarylePoo/uberserver#43) that is every lobby there is.
    ///
    /// Two ways to arrive here, and they are one thing to the host. The lobby
    /// says nothing and a wait runs out. Or it says something that is not
    /// `BATTLEHOSTMOVED` and not `MOVERELAYEDHOSTFAILED`: uberserver answers an
    /// unknown command with a `SERVERMSG` naming it, which is addressed to a
    /// person, carries no battle and is not an answer to the command (issue
    /// #2103).
    ///
    /// Nothing on the wire produces this, so nothing in this module raises it.
    /// It is raised by whoever sent the line and waited, which is
    /// `tauri_plugin_coilbox_multiplayer::relay_host`, and it lives here so the
    /// host hears about it down the same channel as its refused twin.
    RelayedHostMoveUnanswered,
    /// The credential our relayed battle is running on has run out, and the
    /// lobby would not mint another before it did.
    ///
    /// The battle and the game in it carry on, because a TURN server works the
    /// credential out once when it creates the session and checks every request
    /// after that against the key it kept. What has gone is the ability to
    /// survive losing the relay: a rebuild opens a new session, the credential
    /// is judged again, and a dead one is refused. So this is a battle that is
    /// fine until the first hiccup and then ends for everybody at once.
    ///
    /// Nothing on the wire produces this, for the same reason as
    /// [`Self::RelayedHostMoveUnanswered`] above. It is raised by whoever was
    /// doing the renewing, which is
    /// `tauri_plugin_coilbox_multiplayer::relay_host`, and it lives here so the
    /// host hears about it down the same channel as everything else about their
    /// battle.
    RelayCredentialExpired,
    /// Somebody joined a battle we are hosting through the relay and the relay
    /// would not let their address through, so nothing that player's game sends
    /// will reach ours.
    ///
    /// Not produced by [`reduce`]: the plugin raises it after the relay agent
    /// has answered, which is long after the line that named the joiner. It is a
    /// [`Delta`] because it is a thing the host has to be shown, and the host is
    /// the only person who can be shown it. The joiner's own client knows
    /// nothing about the relay, and telling them through the lobby is
    /// ScarylePoo/uberserver#29.
    JoinerNotLetThrough {
        username: String,
        reason: String,
    },
    /// Somebody joined a battle we are hosting through the relay and the relay
    /// agent on this computer has stopped, so nobody can get through it. The
    /// player did nothing wrong and their connection was never tested.
    ///
    /// Raised by the plugin, like [`Self::JoinerNotLetThrough`].
    JoinerMetStoppedRelay {
        username: String,
        reason: String,
    },
    /// The relay agent behind the battle we are hosting has stopped for good,
    /// with `reason` saying why. Raised by the plugin. The battle stays listed at
    /// an address nothing answers on until the host opens it again.
    RelayStopped {
        reason: String,
    },
    /// The relay behind the battle we are hosting has failed and the agent is
    /// trying to reopen it. Raised by the plugin, once per outage.
    RelayDown {
        reason: String,
    },
    /// The relay reported by [`Self::RelayDown`] has reopened. Raised by the
    /// plugin.
    RelayBack,
    LoggedIn {
        username: String,
    },
    LoginDenied {
        reason: String,
    },
    RegistrationDenied {
        reason: String,
    },
    /// A recovery code has been emailed. Recovery is the one flow that runs
    /// before there is an account signed in, so none of these touch state.
    RecoveryCodeSent {
        email: String,
    },
    RecoveryDenied {
        reason: String,
    },
    /// The address a server with no in-lobby recovery pointed us at. Emitted by
    /// the connection task from the login machine rather than by the reducer,
    /// because the machine is what recognises the redirect.
    RecoveryUrl {
        url: String,
    },
    /// The server reset the password and emailed it. `username` is the answer to
    /// "I do not know my login" and is the reason this delta carries it.
    PasswordReset {
        email: String,
        username: String,
    },
    ChangeEmailCodeSent,
    ChangeEmailAccepted {
        email: String,
    },
    ChangeEmailDenied {
        reason: String,
    },
    ResendVerificationAccepted,
    ResendVerificationDenied {
        reason: String,
    },
    /// One labelled line of a `GETUSERINFO` answer. Each of the three arrives
    /// separately, so every field is optional and the reader merges them.
    AccountInfo {
        registration_date: Option<String>,
        email: Option<String>,
        ingame_hours: Option<String>,
    },
    /// A `SERVERMSG` (plain announcement) or `SERVERMSGBOX` (the server asked the
    /// client to show it prominently). `boxed` distinguishes the two so the
    /// frontend can render a toast vs. a dismissible dialog.
    ServerMessage {
        text: String,
        boxed: bool,
    },
    /// A staff `BROADCAST` (issue #2775). Kept apart from [`Self::ServerMessage`]
    /// rather than folded in as another flag, because a `ServerMessage` also
    /// answers command waiters (e.g. `CHANGEPASSWORD`) and an unprompted
    /// announcement must not be mistaken for one of those replies.
    Broadcast {
        text: String,
    },
    /// One line of the server's message-of-the-day, sent as a run of `MOTD`
    /// lines right after login. Carries the line verbatim so the frontend can
    /// log the welcome/news the server greets every client with.
    Motd {
        line: String,
    },
    Ring {
        from: String,
    },
    JoinBattleFailed {
        reason: String,
    },
    OpenBattleFailed {
        reason: String,
    },
    /// A `JOINFAILED` for a chat channel: the server refused a `JOIN`, naming the
    /// channel and why (registered/locked, banned, bad name, …).
    JoinChannelFailed {
        channel: String,
        reason: String,
    },
    /// A generic `FAILED`: a command the server rejected, carrying the failed
    /// command name (empty if the server omitted it) and a human-readable reason.
    CommandFailed {
        command: String,
        reason: String,
    },
    /// A generic `OK`: the server's bare acknowledgement of a command,
    /// carrying its `cmd=..` tag. Read by the admin queue (`admin_command.rs`)
    /// to finish a command whose success carries no further information, such
    /// as `SETACCESS` (issue #2786).
    CommandOk {
        command: String,
    },
    ChannelListReceived,
    /// The server confirmed a user is now ignored (its `IGNORE` ack).
    Ignored {
        name: String,
    },
    /// The server confirmed a user is no longer ignored (its `UNIGNORE` ack).
    Unignored {
        name: String,
    },
    /// The server's `IGNORELIST` finished streaming; carries the full confirmed set
    /// so the frontend can reconcile it against the local ignore list in one shot.
    ServerIgnoreList {
        ignores: Vec<String>,
    },
    /// The mutual-friend set changed (`FRIEND`/`UNFRIEND`, or a `FRIENDLIST` rebuild).
    FriendsChanged,
    /// The incoming friend-request set changed (`FRIENDREQUEST`, an accept clearing
    /// one, or a `FRIENDREQUESTLIST` rebuild).
    FriendRequestsChanged,
    /// The party we are in, or the invitations to one, changed. Only ever produced
    /// on a Tachyon connection, which is the only protocol with parties.
    PartyChanged,
    /// The queues on offer, the ones we are searching in, or the match the server
    /// has found changed. Only ever produced on a Tachyon connection, which is the
    /// only protocol with matchmaking.
    MatchmakingChanged,
    /// The vote open in the current battle changed, or there is no longer one.
    ///
    /// Only ever produced on a Zero-K connection, which is the only protocol
    /// that announces a poll rather than leaving it to be read out of chat. A
    /// SPADS vote arrives as a chat line, so the `ChatMessage` for that line is
    /// already the signal, and Tachyon holds its votes on the lobby.
    VoteChanged,
    /// A game we played has finished and the server has said what it did to
    /// everybody's rating. [`crate::LobbyState::debriefing`] carries the result.
    ///
    /// Only ever produced on a Zero-K connection, which is the only protocol
    /// that reports one. Carries the server's number for the game so a repeat of
    /// the same debriefing can be told from the next game's.
    DebriefingReceived {
        battle_id: i32,
    },
}

/// Record a host going in game or coming out of it on the battle they host.
///
/// TASServer never says when a match started, so the moment we see it start is
/// the only start time there is. A status replayed during login is not that, and
/// neither is a call with no clock, so both leave the battle without one.
fn match_started_or_ended(state: &mut LobbyState, host: &str, ingame: bool, now_ms: u64) {
    let seen_live = ingame && state.login_complete;
    let since = (seen_live && now_ms != 0).then_some(now_ms);
    for battle in state.battles.values_mut().filter(|b| b.host == host) {
        battle.running_since = since;
        if !ingame && state.witnessed_start == Some(battle.id) {
            state.witnessed_start = None;
        }
        if seen_live && state.current_battle == Some(battle.id) {
            state.witnessed_start = Some(battle.id);
        }
    }
}

/// Apply a server message to the lobby state, returning the deltas produced.
/// `now_ms` stamps any chat message created (unix millis; pass 0 when no clock).
pub fn reduce_at(state: &mut LobbyState, msg: ServerMessage, now_ms: u64) -> Vec<Delta> {
    match msg {
        ServerMessage::Accepted { username } => {
            state.my_username = Some(username.clone());
            vec![Delta::LoggedIn { username }]
        }
        ServerMessage::Denied { reason } => {
            vec![Delta::LoginDenied { reason }]
        }
        ServerMessage::CompFlags { flags } => {
            state.compflags = flags.into_iter().collect();
            vec![]
        }
        ServerMessage::AddUser {
            username,
            country,
            user_id,
            agent,
        } => {
            state.users.insert(
                username.clone(),
                User {
                    name: username.clone(),
                    country,
                    user_id,
                    agent,
                    status: ClientStatus::default(),
                    // TASServer has no rating anywhere in the protocol, so
                    // nobody on one is ever rated (issue #2002).
                    rating: Rating::default(),
                    current_lobby: None,
                },
            );
            vec![Delta::UserAdded { name: username }]
        }
        ServerMessage::RemoveUser { username } => {
            state.users.remove(&username);
            vec![Delta::UserRemoved { name: username }]
        }
        ServerMessage::ClientStatus { username, status } => {
            let new_status = ClientStatus::from_int(status);
            let mut deltas = Vec::new();
            if let Some(user) = state.users.get_mut(&username) {
                let was_ingame = user.status.ingame;
                user.status = new_status;
                deltas.push(Delta::UserStatusChanged {
                    name: username.clone(),
                });
                if new_status.ingame && !was_ingame {
                    deltas.push(Delta::PlayerWentIngame {
                        name: username.clone(),
                    });
                }
                if new_status.ingame != was_ingame {
                    match_started_or_ended(state, &username, new_status.ingame, now_ms);
                }
            } else {
                deltas.push(Delta::UserStatusChanged {
                    name: username.clone(),
                });
            }
            deltas
        }
        ServerMessage::Join { channel } => {
            state
                .channels
                .entry(channel.clone())
                .or_insert_with(|| ChannelState {
                    name: channel.clone(),
                    ..Default::default()
                });
            vec![Delta::ChannelJoined { channel }]
        }
        ServerMessage::Joined { channel, username } => {
            if let Some(ch) = state.channels.get_mut(&channel) {
                ch.users.insert(username.clone());
            }
            push_chat(
                state,
                &channel,
                ChatMsg {
                    channel: Some(channel.clone()),
                    from: username,
                    text: String::new(),
                    kind: ChatKind::Join,
                    at: now_ms,
                    id: None,
                },
            )
        }
        ServerMessage::Left {
            channel,
            username,
            reason,
        } => {
            // Our own LEFT (the server's echo of our LEAVE) means we're no longer in
            // the channel, so drop it from state entirely rather than just trimming
            // the member list — otherwise it would linger in the channel list.
            if state.my_username.as_deref() == Some(username.as_str()) {
                state.channels.remove(&channel);
                return vec![Delta::ChannelLeft { channel }];
            }
            if let Some(ch) = state.channels.get_mut(&channel) {
                ch.users.remove(&username);
            }
            push_chat(
                state,
                &channel,
                ChatMsg {
                    channel: Some(channel.clone()),
                    from: username,
                    text: reason.unwrap_or_default(),
                    kind: ChatKind::Leave,
                    at: now_ms,
                    id: None,
                },
            )
        }
        ServerMessage::Clients { channel, usernames } => {
            if let Some(ch) = state.channels.get_mut(&channel) {
                ch.users.extend(usernames);
            }
            vec![]
        }
        ServerMessage::ChannelTopic {
            channel,
            author: _,
            topic,
        } => {
            if let Some(ch) = state.channels.get_mut(&channel) {
                ch.topic = Some(topic);
            }
            vec![Delta::ChannelTopicChanged { channel }]
        }
        ServerMessage::ChannelMessage { channel, text } => push_chat(
            state,
            &channel,
            ChatMsg {
                channel: Some(channel.clone()),
                from: String::new(),
                text,
                kind: ChatKind::System,
                at: now_ms,
                id: None,
            },
        ),
        ServerMessage::Said {
            channel,
            username,
            message,
        } => push_chat(
            state,
            &channel,
            ChatMsg {
                channel: Some(channel.clone()),
                from: username,
                text: message,
                kind: ChatKind::Said,
                at: now_ms,
                id: None,
            },
        ),
        ServerMessage::SaidEx {
            channel,
            username,
            message,
        } => push_chat(
            state,
            &channel,
            ChatMsg {
                channel: Some(channel.clone()),
                from: username,
                text: message,
                kind: ChatKind::SaidEx,
                at: now_ms,
                id: None,
            },
        ),
        // Channel backlog replayed by GETCHANNELMESSAGES. Appending is correct
        // without sorting: the server sends the burst oldest-first in answer to
        // our request right after JOIN, so it lands ahead of any live chat.
        // Unlike live chat, `at` is the server's send time, not our receive time.
        ServerMessage::JsonSaid {
            channel,
            username,
            message,
            ex_msg,
            id,
            at_ms,
        } => push_chat(
            state,
            &channel,
            ChatMsg {
                channel: Some(channel.clone()),
                from: username,
                text: message,
                kind: if ex_msg {
                    ChatKind::SaidEx
                } else {
                    ChatKind::Said
                },
                at: at_ms,
                id: Some(id),
            },
        ),
        ServerMessage::SaidPrivate { username, message } => {
            // Some servers echo our own SAYPRIVATE back to us; we already recorded that
            // copy locally when sending, so drop the echo.
            if state.my_username.as_deref() == Some(username.as_str()) {
                return vec![];
            }
            // ChanServ answers our `:info <chan>` query with a one-line channel report.
            // Fold it into the channel's founder/operators (used to gate the moderation
            // controls) and suppress the line — it's machine-directed, not chat.
            if username == "ChanServ" {
                if let Some((channel, founder, operators)) = parse_chanserv_info(&message) {
                    if let Some(ch) = state.channels.get_mut(&channel) {
                        ch.founder = founder;
                        ch.operators = operators;
                        return vec![Delta::ChannelOpsChanged { channel }];
                    }
                    // Reply for a channel we're not tracking — still swallow the noise.
                    return vec![];
                }
            }
            push_dm(
                state,
                &username,
                ChatMsg {
                    channel: None,
                    from: username.clone(),
                    text: message,
                    kind: ChatKind::Private,
                    at: now_ms,
                    id: None,
                },
            )
        }
        ServerMessage::SaidPrivateEx { username, message } => {
            // Private action / `/me`. Same self-echo guard as SaidPrivate: our own
            // outbound action is recorded locally on send.
            if state.my_username.as_deref() == Some(username.as_str()) {
                return vec![];
            }
            push_dm(
                state,
                &username,
                ChatMsg {
                    channel: None,
                    from: username.clone(),
                    text: message,
                    kind: ChatKind::SaidEx,
                    at: now_ms,
                    id: None,
                },
            )
        }
        ServerMessage::SaidBattle { username, message } => {
            reduce_battle_chat(state, username, message, ChatKind::SaidBattle, now_ms)
        }
        ServerMessage::SaidBattleEx { username, message } => {
            reduce_battle_chat(state, username, message, ChatKind::SaidEx, now_ms)
        }
        ServerMessage::BattleOpened {
            id,
            battle_type: _,
            nat_type,
            host,
            ip,
            port,
            max_players,
            passworded,
            rank: _,
            maphash,
            engine,
            version,
            map,
            title,
            modname,
            channel,
        } => {
            // The founder is implicitly a member of their battle, but the server
            // sends no JOINEDBATTLE for them, so seed the member here — for any
            // founder, not just us. Without this a battle's host (typically an
            // autohost bot) never appears in its own roster and its
            // CLIENTBATTLESTATUS is dropped (find_member_battle can't place a
            // member that isn't in any battle yet).
            let mut battle = Battle {
                id,
                host,
                ip,
                port,
                nat_type,
                map,
                maphash,
                modname,
                engine,
                version,
                max_players,
                passworded,
                locked: false,
                spectator_count: 0,
                title,
                channel,
                ..Default::default()
            };
            battle
                .members
                .insert(battle.host.clone(), MemberStatus::default());
            state.battles.insert(id, battle);
            vec![Delta::BattleOpened { id }]
        }
        ServerMessage::UpdateBattleInfo {
            id,
            spectator_count,
            locked,
            maphash,
            map,
        } => {
            // Turn map/lock changes into non-bubble "system" chat notices, derived
            // from the diff against current state before we overwrite it. The server
            // echoes UPDATEBATTLEINFO to every member (the founder included), so all
            // clients synthesize the same notice from the real change.
            let mut notices: Vec<(String, String)> = Vec::new();
            if let Some(b) = state.battles.get_mut(&id) {
                if let Some(chan) = b.channel.clone() {
                    if b.map != map {
                        notices.push((chan.clone(), format!("Host changed the map to {map}")));
                    }
                    if b.locked != locked {
                        let text = if locked {
                            "Host locked the battle"
                        } else {
                            "Host unlocked the battle"
                        };
                        notices.push((chan, text.to_string()));
                    }
                }
                b.spectator_count = spectator_count;
                b.locked = locked;
                b.maphash = maphash;
                b.map = map;
            }
            let mut deltas = vec![Delta::BattleInfoChanged { id }];
            for (chan, text) in notices {
                deltas.extend(push_chat(
                    state,
                    &chan,
                    ChatMsg {
                        channel: Some(chan.clone()),
                        from: String::new(),
                        text,
                        kind: ChatKind::System,
                        at: now_ms,
                        id: None,
                    },
                ));
            }
            deltas
        }
        ServerMessage::BattleClosed { id } => {
            state.battles.remove(&id);
            if state.current_battle == Some(id) {
                state.current_battle = None;
                state.my_intended_battle_status = None;
                state.current_vote = None;
            }
            vec![Delta::BattleClosed { id }]
        }
        ServerMessage::JoinedBattle {
            id,
            username,
            script_password,
        } => {
            if let Some(b) = state.battles.get_mut(&id) {
                let member = b.members.entry(username.clone()).or_insert(MemberStatus {
                    battle_status: BattleStatus::default(),
                    team_color: 0,
                    script_password: None,
                });
                // Each join brings a new one. A line without one says nothing
                // about the one we have.
                if script_password.is_some() {
                    member.script_password = script_password;
                }
            }
            vec![Delta::MemberJoined {
                battle_id: id,
                name: username,
            }]
        }
        ServerMessage::LeftBattle { id, username } => {
            if let Some(b) = state.battles.get_mut(&id) {
                b.members.remove(&username);
            }
            if state.my_username.as_deref() == Some(username.as_str())
                && state.current_battle == Some(id)
            {
                state.current_battle = None;
                state.my_intended_battle_status = None;
                state.current_vote = None;
            }
            vec![Delta::MemberLeft {
                battle_id: id,
                name: username,
            }]
        }
        ServerMessage::JoinBattle {
            id,
            hashcode: _,
            channel: _,
        } => {
            // Own-join acknowledgement: signal the UI to switch into the battle view
            // off this delta rather than waiting for an incidental follow-up message.
            state.current_battle = Some(id);
            state.last_battle = Some(id);
            state.current_vote = None;
            state.witnessed_start = None;
            vec![Delta::EnteredBattle { id, own: false }]
        }
        ServerMessage::JoinBattleFailed { reason } => {
            vec![Delta::JoinBattleFailed { reason }]
        }
        ServerMessage::JoinBattleRequest { .. } => vec![],
        // Nothing about the lobby changed, so there is nothing to mirror and
        // nothing for the frontend to react to. The address has to reach the
        // relay agent ahead of the join it belongs to, so the plugin acts on the
        // message itself rather than waiting for a delta out of here.
        ServerMessage::ClientIp { .. } => vec![],
        ServerMessage::ClientBattleStatus {
            username,
            battle_status,
            team_color,
        } => {
            let bs = BattleStatus::from_int(battle_status);
            let color = team_color as u32;
            // Update in whichever battle the member is currently in (usually the
            // current battle, but keep the global picture correct).
            let mut deltas = Vec::new();
            let target = find_member_battle(state, &username);
            if let Some(bid) = target {
                if let Some(b) = state.battles.get_mut(&bid) {
                    let m = b.members.entry(username.clone()).or_default();
                    m.battle_status = bs;
                    m.team_color = color;
                }
                deltas.push(Delta::MemberStatusChanged {
                    battle_id: bid,
                    name: username,
                });
            }
            deltas
        }
        ServerMessage::AddBot {
            battle_id,
            name,
            owner,
            battle_status,
            team_color,
            ai_dll,
        } => {
            if let Some(b) = state.battles.get_mut(&battle_id) {
                b.bots.insert(
                    name.clone(),
                    Bot {
                        name: name.clone(),
                        owner,
                        ai_dll,
                        battle_status: BattleStatus::from_int(battle_status),
                        team_color: team_color as u32,
                    },
                );
            }
            vec![Delta::BotChanged { battle_id, name }]
        }
        ServerMessage::UpdateBot {
            battle_id,
            name,
            battle_status,
            team_color,
        } => {
            if let Some(b) = state.battles.get_mut(&battle_id) {
                if let Some(bot) = b.bots.get_mut(&name) {
                    bot.battle_status = BattleStatus::from_int(battle_status);
                    bot.team_color = team_color as u32;
                }
            }
            vec![Delta::BotChanged { battle_id, name }]
        }
        ServerMessage::RemoveBot { battle_id, name } => {
            if let Some(b) = state.battles.get_mut(&battle_id) {
                b.bots.remove(&name);
            }
            vec![Delta::BotRemoved { battle_id, name }]
        }
        ServerMessage::AddStartRect {
            ally,
            left,
            top,
            right,
            bottom,
        } => {
            if let Some(bid) = state.current_battle {
                if let Some(b) = state.battles.get_mut(&bid) {
                    b.start_rects.insert(
                        ally,
                        StartRect {
                            left,
                            top,
                            right,
                            bottom,
                        },
                    );
                }
            }
            vec![Delta::StartRectChanged { ally }]
        }
        ServerMessage::RemoveStartRect { ally } => {
            if let Some(bid) = state.current_battle {
                if let Some(b) = state.battles.get_mut(&bid) {
                    b.start_rects.remove(&ally);
                }
            }
            vec![Delta::StartRectChanged { ally }]
        }
        ServerMessage::SetScriptTags { tags } => {
            if let Some(bid) = state.current_battle {
                if let Some(b) = state.battles.get_mut(&bid) {
                    for (k, v) in tags {
                        b.script_tags.insert(k, v);
                    }
                }
            }
            vec![Delta::ScriptTagsChanged]
        }
        ServerMessage::RemoveScriptTags { tags } => {
            if let Some(bid) = state.current_battle {
                if let Some(b) = state.battles.get_mut(&bid) {
                    for k in tags {
                        b.script_tags.remove(&k);
                    }
                }
            }
            vec![Delta::ScriptTagsChanged]
        }
        ServerMessage::OpenBattle { id } => {
            state.current_battle = Some(id);
            state.last_battle = Some(id);
            state.current_vote = None;
            state.witnessed_start = None;
            // A fresh host port arrives via HOSTPORT right after this ack; drop any
            // stale one from a previous host session.
            state.host_port = None;
            vec![Delta::EnteredBattle { id, own: true }]
        }
        ServerMessage::OpenBattleFailed { reason } => {
            vec![Delta::OpenBattleFailed { reason }]
        }
        ServerMessage::HostPort { port } => {
            state.host_port = Some(port);
            vec![Delta::HostPort { port }]
        }
        ServerMessage::TurnCredentials {
            uri,
            username,
            password,
            ttl_seconds,
        } => {
            // The lifetime is counted from now because now is when the answer
            // arrived, and this is the only place with a clock. The relay counts
            // from when it minted the credential, a moment earlier, so ours runs
            // out first: the wrong way round would have us take a dead
            // credential to the relay.
            let expires_at = now_ms.saturating_add(ttl_seconds.saturating_mul(1_000));
            state.turn_credentials = Some(TurnCredentials {
                uri,
                username,
                password,
                expires_at,
            });
            vec![Delta::TurnCredentials { expires_at }]
        }
        ServerMessage::TurnCredentialsFailed { reason } => {
            // The one we were holding is not why this was refused, so it stays:
            // a refusal to mint a second credential does not stop the first one
            // carrying the game it is already carrying.
            vec![Delta::TurnCredentialsRefused {
                reason: refusal_words(reason),
            }]
        }
        ServerMessage::RelayedHostFailed { reason } => {
            // Nothing in the state changes. The credential we hold is still
            // good, the relay agent is still holding its allocation, and what is
            // wrong is that the lobby will not tell anybody about it. All of
            // that is somebody else's to unwind, and none of it is state this
            // reducer keeps.
            vec![Delta::RelayedHostRefused {
                reason: refusal_words(reason),
            }]
        }
        ServerMessage::BattleHostMoved {
            battle_id,
            ip,
            port,
        } => {
            // The pair a joiner dials, and nothing else about the battle. Its
            // room, its players, its chat and its map are all where they were,
            // which is the whole reason the server moves a battle rather than
            // closing it and opening another.
            if let Some(b) = state.battles.get_mut(&battle_id) {
                b.ip = ip;
                b.port = port;
                // A lobby only moves a battle that was opened through its
                // relay, so this proves it is one even where the lobby never
                // said so on its own.
                b.relayed = true;
            }
            // Raised even for a battle this client has never heard of, because
            // a battle we hold nothing for is one the list is about to be told
            // about, and a delta about a battle that is not there costs a
            // refresh of a list that is already refreshing.
            vec![Delta::BattleHostMoved { id: battle_id }]
        }
        ServerMessage::BattleIsRelayed { battle_id } => {
            // Only a battle this client holds. The line follows the battle's
            // BATTLEOPENED, so one it does not hold has already closed.
            if let Some(b) = state.battles.get_mut(&battle_id) {
                b.relayed = true;
            }
            vec![Delta::BattleIsRelayed { id: battle_id }]
        }
        ServerMessage::BattleRelayAddress { battle_id, address } => {
            // Held only for a battle this client holds, like the line it
            // follows, and without marking the battle relayed: the address is
            // what the lobby says about its relay, and `BATTLEISRELAYED` is what
            // says this battle uses it.
            if let Some(b) = state.battles.get_mut(&battle_id) {
                b.relay_address = Some(address);
            }
            vec![Delta::BattleRelayAddress { id: battle_id }]
        }
        ServerMessage::MoveRelayedHostFailed { reason } => {
            // Nothing here changes, and there is nothing here that could be put
            // right. The battle is open, the relay agent is holding its new
            // allocation, and what is wrong is the address the lobby is handing
            // out for it. Only the host can act on that, so the whole of the
            // answer is telling them.
            vec![Delta::RelayedHostMoveRefused {
                reason: refusal_words(reason),
            }]
        }
        ServerMessage::Ring { username } => {
            vec![Delta::Ring { from: username }]
        }
        ServerMessage::ServerMsg { text } => {
            let mut deltas = vec![Delta::ServerMessage {
                text: text.clone(),
                boxed: false,
            }];
            if let Some(info) = account_info_from(&text) {
                deltas.push(info);
            }
            deltas
        }
        ServerMessage::Broadcast { text } => vec![Delta::Broadcast { text }],
        // Client-to-client bookkeeping, not an announcement to show. The raw line
        // is still in the protocol console for anyone who wants it.
        ServerMessage::ProtocolExtensions { .. } => vec![],
        ServerMessage::ServerMsgBox { text } => {
            vec![Delta::ServerMessage { text, boxed: true }]
        }
        ServerMessage::ChannelInfo {
            name,
            user_count,
            topic,
        } => {
            state.channel_directory.push(DirChannel {
                name,
                user_count,
                topic,
            });
            vec![]
        }
        ServerMessage::EndOfChannels => vec![Delta::ChannelListReceived],
        ServerMessage::RegistrationDenied { reason } => {
            vec![Delta::RegistrationDenied { reason }]
        }
        ServerMessage::ResetPasswordRequestAccepted { email } => {
            vec![Delta::RecoveryCodeSent { email }]
        }
        ServerMessage::ResetPasswordRequestDenied { reason }
        | ServerMessage::ResetPasswordDenied { reason } => {
            vec![Delta::RecoveryDenied { reason }]
        }
        ServerMessage::ResetPasswordAccepted { email, username } => {
            vec![Delta::PasswordReset { email, username }]
        }
        ServerMessage::ChangeEmailRequestAccepted => vec![Delta::ChangeEmailCodeSent],
        ServerMessage::ChangeEmailRequestDenied { reason }
        | ServerMessage::ChangeEmailDenied { reason } => {
            vec![Delta::ChangeEmailDenied { reason }]
        }
        ServerMessage::ChangeEmailAccepted { email } => {
            vec![Delta::ChangeEmailAccepted { email }]
        }
        ServerMessage::ResendVerificationAccepted => vec![Delta::ResendVerificationAccepted],
        ServerMessage::ResendVerificationDenied { reason } => {
            vec![Delta::ResendVerificationDenied { reason }]
        }
        ServerMessage::JoinFailed { channel, reason } => {
            vec![Delta::JoinChannelFailed { channel, reason }]
        }
        ServerMessage::Failed { text } => {
            let (command, reason) = parse_failed(&text);
            vec![Delta::CommandFailed { command, reason }]
        }
        ServerMessage::Ok { text } => {
            vec![Delta::CommandOk {
                command: parse_ok(&text),
            }]
        }
        ServerMessage::Motd { line } => {
            vec![Delta::Motd { line }]
        }
        ServerMessage::Ignore { username, .. } => {
            state.server_ignores.insert(username.clone());
            vec![Delta::Ignored { name: username }]
        }
        ServerMessage::Unignore { username } => {
            state.server_ignores.remove(&username);
            vec![Delta::Unignored { name: username }]
        }
        ServerMessage::IgnoreListBegin => {
            // The server is about to (re)send the whole list; clear so removed
            // entries don't linger while the fresh set streams in.
            state.server_ignores.clear();
            vec![]
        }
        ServerMessage::IgnoreListEntry { username, .. } => {
            state.server_ignores.insert(username);
            vec![]
        }
        ServerMessage::IgnoreListEnd => {
            let ignores = state.server_ignores.iter().cloned().collect();
            vec![Delta::ServerIgnoreList { ignores }]
        }
        ServerMessage::Friend { username } => {
            // A friendship established: promote out of any pending request.
            let had_request = state.friend_requests.remove(&username);
            state.friends.insert(username);
            let mut deltas = vec![Delta::FriendsChanged];
            if had_request {
                deltas.push(Delta::FriendRequestsChanged);
            }
            deltas
        }
        ServerMessage::Unfriend { username } => {
            state.friends.remove(&username);
            vec![Delta::FriendsChanged]
        }
        ServerMessage::FriendRequest { username, msg: _ } => {
            state.friend_requests.insert(username);
            vec![Delta::FriendRequestsChanged]
        }
        // FRIENDLIST framing rebuilds the friend set: clear on begin, add each
        // entry live (mirrors the CHANNELS directory rebuild), signal on end.
        ServerMessage::FriendListBegin => {
            state.friends.clear();
            vec![]
        }
        ServerMessage::FriendListEntry { username } => {
            state.friends.insert(username);
            vec![]
        }
        ServerMessage::FriendListEnd => vec![Delta::FriendsChanged],
        ServerMessage::FriendRequestListBegin => {
            state.friend_requests.clear();
            vec![]
        }
        ServerMessage::FriendRequestListEntry { username, msg: _ } => {
            state.friend_requests.insert(username);
            vec![]
        }
        ServerMessage::FriendRequestListEnd => vec![Delta::FriendRequestsChanged],
        ServerMessage::LoginInfoEnd => {
            state.login_complete = true;
            vec![]
        }
        // Messages carrying no state change / handled by the login machine.
        ServerMessage::TasServer { .. }
        | ServerMessage::RequestBattleStatus
        | ServerMessage::Ping { .. }
        | ServerMessage::Pong { .. }
        | ServerMessage::Agreement { .. }
        | ServerMessage::AgreementEnd
        | ServerMessage::Json { .. }
        | ServerMessage::RegistrationAccepted
        | ServerMessage::Unknown { .. } => vec![],
    }
}

/// Clock-free convenience wrapper (timestamps stamped as 0). Used by tests.
pub fn reduce(state: &mut LobbyState, msg: ServerMessage) -> Vec<Delta> {
    reduce_at(state, msg, 0)
}

/// Clear the channel directory ahead of a fresh `CHANNELS` request so stale
/// entries don't linger while the new list streams in.
pub fn begin_channel_list(state: &mut LobbyState) {
    state.channel_directory.clear();
}

/// Parse a `FAILED` payload (`cmd=<command>\tmsg=<message>`, tab-delimited
/// key/values) into its command name and human-readable reason. Servers that
/// send a bare reason (no `cmd=`/`msg=` fields) fall back to the whole payload as
/// the reason with an empty command.
fn parse_failed(text: &str) -> (String, String) {
    let mut command = String::new();
    let mut reason = String::new();
    let mut matched = false;
    for field in text.split('\t') {
        if let Some(v) = field.strip_prefix("cmd=") {
            command = v.to_string();
            matched = true;
        } else if let Some(v) = field.strip_prefix("msg=") {
            reason = v.to_string();
            matched = true;
        }
    }
    if !matched {
        reason = text.to_string();
    }
    (command, reason)
}

/// `OK cmd=..`'s tag, `_dictToTags({'cmd': cmd})` in uberserver's
/// `protocol/Protocol.py`: always exactly one `cmd=` field, unlike `FAILED`'s
/// `cmd=..\tmsg=..`.
fn parse_ok(text: &str) -> String {
    text.strip_prefix("cmd=").unwrap_or(text).to_string()
}

/// What to tell somebody about a refusal the server gave no reason for.
///
/// `TURNCREDENTIALSFAILED`, `RELAYEDHOSTFAILED` and `MOVERELAYEDHOSTFAILED` all
/// carry their reason as the rest of the line, so a server that names none sends
/// an empty one and the host would be told the lobby refused, followed by
/// nothing. Saying that no reason was given is worth more than a sentence that
/// trails off, and it is the same answer the relay agent gives for an error code
/// with no phrase behind it (`reason_for` in `coilbox-relay-agent`).
fn refusal_words(reason: String) -> String {
    if reason.trim().is_empty() {
        return "no reason given".to_string();
    }
    reason
}

/// The three labels both uberserver and teiserver put on their `GETUSERINFO`
/// answer. Neither gives the answer a reply token, so the label is all there is
/// to recognise it by.
///
/// A label with nothing after it becomes `None` rather than `Some("")`.
/// `AccountActions` in `SettingsSection.tsx` treats a non-null email as known
/// enough to enable "Resend verification", so an empty string there would
/// light the button up over an address that was never actually read.
fn account_info_from(text: &str) -> Option<Delta> {
    let field = |label: &str| {
        text.strip_prefix(label)
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_string)
    };
    let registration_date = field("Registration date: ");
    let email = field("Email address: ");
    let ingame_hours = field("Ingame time: ");
    if registration_date.is_none() && email.is_none() && ingame_hours.is_none() {
        return None;
    }
    Some(Delta::AccountInfo {
        registration_date,
        email,
        ingame_hours,
    })
}

/// Append a chat message to a channel (creating it if needed) and emit a delta
/// pointing at its index.
/// Parse a ChanServ `:info` reply into `(channel-without-#, founder, operators)`.
///
/// The reply is one human-readable line in a fixed field order, e.g.
///   `#lobby info: Founder is <alice>. Operator list is [bob carol]. Currently
///    contains 3 users and 0 bridged users. Anti-spam ... . Channel history ... .`
/// Founder may read `No founder is registered`; the operator list `empty`. The
/// server's bracket formatting is buggy for multiple operators (it can emit
/// `[bob] carol]`), so we take the whole clause up to the users count, strip all
/// brackets, and split on whitespace — robust to both the clean and buggy forms.
/// Returns `None` when the text isn't a recognizable info reply.
fn parse_chanserv_info(
    message: &str,
) -> Option<(String, Option<String>, std::collections::HashSet<String>)> {
    let rest = message.strip_prefix('#')?;
    let idx = rest.find(" info:")?;
    let channel = rest[..idx].to_string();
    if channel.is_empty() {
        return None;
    }
    let body = &rest[idx + " info:".len()..];
    // `Founder is <name>` -> Some(name); "No founder is registered" (or anything
    // without the marker) -> None.
    let founder = body.find("Founder is <").and_then(|p| {
        let after = &body[p + "Founder is <".len()..];
        after.find('>').map(|e| after[..e].to_string())
    });
    // The operator clause runs from "Operator list is " to the users count that
    // always follows it. Strip brackets, split, and drop the literal `empty`.
    let operators = body
        .find("Operator list is ")
        .map(|p| {
            let s = &body[p + "Operator list is ".len()..];
            let clause = match s.find(". Currently contains") {
                Some(e) => &s[..e],
                None => s,
            };
            clause
                .replace(['[', ']'], " ")
                .split_whitespace()
                .filter(|t| *t != "empty")
                .map(str::to_string)
                .collect::<std::collections::HashSet<String>>()
        })
        .unwrap_or_default();
    Some((channel, founder, operators))
}

/// Append a message to a channel's log, creating the channel bucket if it is not
/// there, and emit the delta naming where it landed.
///
/// Public because Tachyon has no channels and no `SAID` echo, so
/// `coilbox-tachyon-client` puts lobby chat into the joined battle's synthetic
/// bucket itself rather than through a line.
pub fn push_chat(state: &mut LobbyState, channel: &str, msg: ChatMsg) -> Vec<Delta> {
    let ch = state
        .channels
        .entry(channel.to_string())
        .or_insert_with(|| ChannelState {
            name: channel.to_string(),
            ..Default::default()
        });
    let index = ch.messages.len();
    ch.messages.push(msg);
    vec![Delta::ChatMessage {
        channel: Some(channel.to_string()),
        index,
    }]
}

/// Append a message to a DM thread keyed by `peer` (the other party), emitting a
/// `PrivateMessage` delta naming that thread.
///
/// Public for the same reason as [`push_chat`]: a Tachyon direct message arrives
/// as a `messaging/received` event rather than as a line, so the plugin files it
/// into the thread itself.
pub fn push_dm(state: &mut LobbyState, peer: &str, msg: ChatMsg) -> Vec<Delta> {
    state.dms.entry(peer.to_string()).or_default().push(msg);
    vec![Delta::PrivateMessage {
        from: peer.to_string(),
    }]
}

/// Record a private message WE sent to `peer`. The server does not echo
/// `SAYPRIVATE`/`SAYPRIVATEEX` back to us in a form we parse, so the plugin calls
/// this so the sent line appears in the thread. `kind` is `Private` for a normal
/// message or `SaidEx` for a `/me` action. `from` is our own username (falls back
/// to empty if not yet logged in).
pub fn record_outgoing_private(
    state: &mut LobbyState,
    peer: &str,
    text: &str,
    kind: ChatKind,
    now_ms: u64,
) -> Vec<Delta> {
    let me = state.my_username.clone().unwrap_or_default();
    push_dm(
        state,
        peer,
        ChatMsg {
            channel: None,
            from: me,
            text: text.to_string(),
            kind,
            at: now_ms,
            id: None,
        },
    )
}

/// Route battle chat into the current battle's channel if one is known,
/// otherwise emit a delta with no channel.
fn reduce_battle_chat(
    state: &mut LobbyState,
    username: String,
    message: String,
    kind: ChatKind,
    now_ms: u64,
) -> Vec<Delta> {
    // SPADS runs `!`-command votes as battle chat from the autohost. Recognise
    // those lines while we're in a battle and fold them into `current_vote` so the
    // room can show a one-click vote panel. Accept them from the battle's host (the
    // autohost) or a bot-flagged sender — a human parroting the line still can't
    // spoof a panel. Gating on the host identity (not the bot flag alone) matters
    // because not every lobby server flags its autohost account as a bot, yet the
    // vote lines always come from the host; unrecognised lines leave the vote
    // untouched, so chat is never disturbed.
    if let Some(battle_id) = state.current_battle {
        let is_host = state
            .battles
            .get(&battle_id)
            .is_some_and(|b| b.host == username);
        let from_bot = state.users.get(&username).is_some_and(|u| u.status.bot);
        if is_host || from_bot {
            if let Some(line) = parse_vote_line(&message) {
                apply_vote_line(state, line, now_ms);
            }
        }
    }
    let channel = state
        .current_battle
        .and_then(|id| state.battles.get(&id))
        .and_then(|b| b.channel.clone());
    match channel {
        Some(chan) => push_chat(
            state,
            &chan,
            ChatMsg {
                channel: Some(chan.clone()),
                from: username,
                text: message,
                kind,
                at: now_ms,
                id: None,
            },
        ),
        None => vec![Delta::ChatMessage {
            channel: None,
            index: 0,
        }],
    }
}

/// Fold one recognised SPADS vote line into `state.current_vote`. A start line
/// opens a fresh vote (SPADS seeds the caller's own yes, so yes starts at 1); a
/// progress line updates the tally and deadline (synthesising a vote if we joined
/// mid-vote and missed the start); a terminal line clears it.
fn apply_vote_line(state: &mut LobbyState, line: VoteLine, now_ms: u64) {
    match line {
        VoteLine::Start {
            caller,
            subject,
            allow_abstain,
        } => {
            state.current_vote = Some(Vote {
                subject,
                caller,
                allow_abstain,
                yes: 1,
                no: 0,
                yes_needed: 0,
                no_needed: 0,
                ends_at: 0,
            });
        }
        VoteLine::Progress {
            subject,
            yes,
            yes_needed,
            no,
            no_needed,
            remaining_secs,
        } => {
            // now_ms is 0 when the reducer runs without a clock (tests via `reduce`);
            // leave the deadline unset then rather than inventing one from epoch 0.
            let ends_at = if now_ms > 0 {
                now_ms + remaining_secs * 1000
            } else {
                0
            };
            match state.current_vote.as_mut() {
                Some(v) => {
                    v.subject = subject;
                    v.yes = yes;
                    v.yes_needed = yes_needed;
                    v.no = no;
                    v.no_needed = no_needed;
                    v.ends_at = ends_at;
                }
                None => {
                    state.current_vote = Some(Vote {
                        subject,
                        caller: String::new(),
                        // We missed the start line, so we can't know if abstain was
                        // advertised; assume it was (the SPADS default) rather than
                        // hide a valid option.
                        allow_abstain: true,
                        yes,
                        no,
                        yes_needed,
                        no_needed,
                        ends_at,
                    });
                }
            }
        }
        VoteLine::End { .. } => {
            state.current_vote = None;
        }
    }
}

/// Find which battle a given member currently belongs to. Prefers the current
/// battle when the member is present there.
fn find_member_battle(state: &LobbyState, username: &str) -> Option<u32> {
    if let Some(bid) = state.current_battle {
        if let Some(b) = state.battles.get(&bid) {
            if b.members.contains_key(username) {
                return Some(bid);
            }
        }
    }
    state
        .battles
        .values()
        .find(|b| b.members.contains_key(username))
        .map(|b| b.id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::message::parse_line;

    #[test]
    fn accepted_sets_username() {
        let mut s = LobbyState::new();
        let d = reduce(&mut s, parse_line("ACCEPTED alice"));
        assert_eq!(s.my_username.as_deref(), Some("alice"));
        assert_eq!(
            d,
            vec![Delta::LoggedIn {
                username: "alice".into()
            }]
        );
    }

    #[test]
    fn denied_emits_login_denied_delta() {
        let mut s = LobbyState::new();
        let d = reduce(&mut s, parse_line("DENIED wrong password"));
        assert_eq!(
            d,
            vec![Delta::LoginDenied {
                reason: "wrong password".into()
            }]
        );
    }

    #[test]
    fn registration_denied_emits_delta() {
        let mut s = LobbyState::new();
        let d = reduce(&mut s, parse_line("REGISTRATIONDENIED username taken"));
        assert_eq!(
            d,
            vec![Delta::RegistrationDenied {
                reason: "username taken".into()
            }]
        );
    }

    #[test]
    fn recovery_replies_become_deltas() {
        let mut s = LobbyState::default();
        assert_eq!(
            reduce(&mut s, parse_line("RESETPASSWORDREQUESTACCEPTED a@b.c")),
            vec![Delta::RecoveryCodeSent {
                email: "a@b.c".into()
            }]
        );
        assert_eq!(
            reduce(&mut s, parse_line("RESETPASSWORDACCEPTED a@b.c alice")),
            vec![Delta::PasswordReset {
                email: "a@b.c".into(),
                username: "alice".into()
            }]
        );
        assert_eq!(
            reduce(&mut s, parse_line("RESETPASSWORDDENIED wrong code")),
            vec![Delta::RecoveryDenied {
                reason: "wrong code".into()
            }]
        );
    }

    #[test]
    fn change_email_replies_become_deltas() {
        let mut s = LobbyState::default();
        assert_eq!(
            reduce(&mut s, parse_line("CHANGEEMAILREQUESTACCEPTED")),
            vec![Delta::ChangeEmailCodeSent]
        );
        assert_eq!(
            reduce(&mut s, parse_line("CHANGEEMAILACCEPTED new@b.c")),
            vec![Delta::ChangeEmailAccepted {
                email: "new@b.c".into()
            }]
        );
        assert_eq!(
            reduce(&mut s, parse_line("RESENDVERIFICATIONACCEPTED")),
            vec![Delta::ResendVerificationAccepted]
        );
    }

    /// GETUSERINFO has no reply token on either server, so the three labelled
    /// SERVERMSG lines are the whole answer. Each still reaches the console as
    /// before, because taking it away would remove something already visible.
    #[test]
    fn user_info_lines_produce_account_info_and_still_announce() {
        let mut s = LobbyState::default();
        let d = reduce(&mut s, parse_line("SERVERMSG Email address: a@b.c"));
        assert_eq!(
            d,
            vec![
                Delta::ServerMessage {
                    text: "Email address: a@b.c".into(),
                    boxed: false
                },
                Delta::AccountInfo {
                    registration_date: None,
                    email: Some("a@b.c".into()),
                    ingame_hours: None
                }
            ]
        );
    }

    /// An ordinary announcement must not be mistaken for account info, or every
    /// server broadcast would rewrite the account panel.
    #[test]
    fn an_ordinary_servermsg_is_not_account_info() {
        let mut s = LobbyState::default();
        assert_eq!(
            reduce(
                &mut s,
                parse_line("SERVERMSG Server going down for maintenance")
            ),
            vec![Delta::ServerMessage {
                text: "Server going down for maintenance".into(),
                boxed: false
            }]
        );
    }

    /// A label with nothing after it must become `None`, not `Some("")`. An
    /// empty string is not null, so a naive reader would treat the field as
    /// known and light up a control (e.g. "Resend verification") over an
    /// address that was never actually read. With every field empty there is
    /// nothing recognisable in the line at all, so no `AccountInfo` delta is
    /// produced, the same as an ordinary announcement.
    #[test]
    fn an_empty_labelled_field_is_none_not_an_empty_string() {
        let mut s = LobbyState::default();
        assert_eq!(
            reduce(&mut s, parse_line("SERVERMSG Email address: ")),
            vec![Delta::ServerMessage {
                text: "Email address: ".into(),
                boxed: false
            }]
        );
    }

    /// `rename_all` on an enum only renames variant names, so the fields need
    /// `rename_all_fields` or they reach the frontend in snake_case, which
    /// `bindings.ts` never declares (issue #2771). A Rust-value comparison
    /// cannot catch that, only the JSON string can.
    #[test]
    fn multi_word_delta_fields_serialize_in_camel_case() {
        let name = || "bob".to_string();
        let cases = [
            (
                Delta::MemberJoined {
                    battle_id: 1,
                    name: name(),
                },
                r#"{"kind":"memberJoined","battleId":1,"name":"bob"}"#,
            ),
            (
                Delta::MemberLeft {
                    battle_id: 1,
                    name: name(),
                },
                r#"{"kind":"memberLeft","battleId":1,"name":"bob"}"#,
            ),
            (
                Delta::MemberStatusChanged {
                    battle_id: 1,
                    name: name(),
                },
                r#"{"kind":"memberStatusChanged","battleId":1,"name":"bob"}"#,
            ),
            (
                Delta::BotChanged {
                    battle_id: 1,
                    name: name(),
                },
                r#"{"kind":"botChanged","battleId":1,"name":"bob"}"#,
            ),
            (
                Delta::BotRemoved {
                    battle_id: 1,
                    name: name(),
                },
                r#"{"kind":"botRemoved","battleId":1,"name":"bob"}"#,
            ),
            (
                Delta::TurnCredentials { expires_at: 2 },
                r#"{"kind":"turnCredentials","expiresAt":2}"#,
            ),
            (
                Delta::DebriefingReceived { battle_id: 3 },
                r#"{"kind":"debriefingReceived","battleId":3}"#,
            ),
        ];
        for (delta, json) in cases {
            assert_eq!(serde_json::to_string(&delta).unwrap(), json);
        }
    }

    #[test]
    fn account_info_serializes_its_fields_in_camel_case() {
        let delta = Delta::AccountInfo {
            registration_date: Some("x".into()),
            email: None,
            ingame_hours: None,
        };
        assert_eq!(
            serde_json::to_string(&delta).unwrap(),
            r#"{"kind":"accountInfo","registrationDate":"x","email":null,"ingameHours":null}"#
        );
    }

    #[test]
    fn parses_clean_chanserv_info() {
        let (chan, founder, ops) = parse_chanserv_info(
            "#lobby info: Founder is <alice>. Operator list is [bob carol]. \
             Currently contains 3 users and 0 bridged users. Anti-spam protection is off. \
             Channel history is off. Last used on Jul 12, 2026.",
        )
        .expect("should parse");
        assert_eq!(chan, "lobby");
        assert_eq!(founder.as_deref(), Some("alice"));
        assert_eq!(
            ops,
            ["bob", "carol"].into_iter().map(String::from).collect()
        );
    }

    #[test]
    fn parses_buggy_multi_operator_bracket() {
        // The reference server mis-closes the bracket after the first operator:
        // `[bob] carol]`. We must still recover both names.
        let (_, _, ops) = parse_chanserv_info(
            "#lobby info: Founder is <alice>. Operator list is [bob] carol]. \
             Currently contains 1 users and 0 bridged users. Anti-spam protection is on. \
             Channel history is on. Last used on Jul 12, 2026.",
        )
        .expect("should parse");
        assert_eq!(
            ops,
            ["bob", "carol"].into_iter().map(String::from).collect()
        );
    }

    #[test]
    fn parses_chanserv_info_without_founder_or_ops() {
        let (chan, founder, ops) = parse_chanserv_info(
            "#games info: No founder is registered. Operator list is empty. \
             Currently contains 0 users and 0 bridged users.",
        )
        .expect("should parse");
        assert_eq!(chan, "games");
        assert_eq!(founder, None);
        assert!(ops.is_empty());
    }

    #[test]
    fn ignores_non_info_chanserv_text() {
        assert!(parse_chanserv_info("Channel #foo is not registered").is_none());
        assert!(parse_chanserv_info("hello there").is_none());
    }

    #[test]
    fn chanserv_info_updates_channel_ops_and_is_suppressed() {
        let mut s = LobbyState::new();
        reduce(&mut s, parse_line("ACCEPTED me"));
        reduce(&mut s, parse_line("JOIN lobby"));
        let before = s.channels["lobby"].messages.len();
        let d = reduce(
            &mut s,
            parse_line(
                "SAIDPRIVATE ChanServ #lobby info: Founder is <alice>. \
                 Operator list is [bob]. Currently contains 2 users and 0 bridged users.",
            ),
        );
        assert_eq!(
            d,
            vec![Delta::ChannelOpsChanged {
                channel: "lobby".into()
            }]
        );
        let ch = &s.channels["lobby"];
        assert_eq!(ch.founder.as_deref(), Some("alice"));
        assert!(ch.operators.contains("bob"));
        // The info line must NOT appear as a ChanServ DM.
        assert_eq!(ch.messages.len(), before);
        assert!(!s.dms.contains_key("ChanServ"));
    }

    #[test]
    fn ordinary_chanserv_dm_is_still_recorded() {
        let mut s = LobbyState::new();
        reduce(&mut s, parse_line("ACCEPTED me"));
        let d = reduce(
            &mut s,
            parse_line("SAIDPRIVATE ChanServ Opped bob in #lobby"),
        );
        assert!(matches!(d.as_slice(), [Delta::PrivateMessage { .. }]));
        assert!(s.dms.contains_key("ChanServ"));
    }

    #[test]
    fn join_failed_emits_channel_and_reason() {
        let mut s = LobbyState::new();
        let d = reduce(
            &mut s,
            parse_line("JOINFAILED #moderators You do not have access"),
        );
        assert_eq!(
            d,
            vec![Delta::JoinChannelFailed {
                channel: "#moderators".into(),
                reason: "You do not have access".into()
            }]
        );
    }

    #[test]
    fn failed_parses_cmd_and_msg_fields() {
        let mut s = LobbyState::new();
        let d = reduce(&mut s, parse_line("FAILED cmd=JOIN\tmsg=Channel is locked"));
        assert_eq!(
            d,
            vec![Delta::CommandFailed {
                command: "JOIN".into(),
                reason: "Channel is locked".into()
            }]
        );
    }

    #[test]
    fn failed_without_fields_falls_back_to_reason() {
        let mut s = LobbyState::new();
        let d = reduce(&mut s, parse_line("FAILED something went wrong"));
        assert_eq!(
            d,
            vec![Delta::CommandFailed {
                command: String::new(),
                reason: "something went wrong".into()
            }]
        );
    }

    /// `OK cmd=..`, uberserver's bare acknowledgement, e.g. `SETACCESS`'s
    /// success (issue #2786).
    #[test]
    fn ok_parses_the_cmd_tag() {
        let mut s = LobbyState::new();
        let d = reduce(&mut s, parse_line("OK cmd=SETACCESS"));
        assert_eq!(
            d,
            vec![Delta::CommandOk {
                command: "SETACCESS".into()
            }]
        );
    }

    #[test]
    fn server_message_variants_carry_boxed_flag() {
        let mut s = LobbyState::new();
        let plain = reduce(&mut s, parse_line("SERVERMSG Maintenance in 5 minutes"));
        assert_eq!(
            plain,
            vec![Delta::ServerMessage {
                text: "Maintenance in 5 minutes".into(),
                boxed: false,
            }]
        );
        let boxed = reduce(
            &mut s,
            parse_line("SERVERMSGBOX Read this: https://example.com"),
        );
        assert_eq!(
            boxed,
            vec![Delta::ServerMessage {
                text: "Read this: https://example.com".into(),
                boxed: true,
            }]
        );
    }

    /// A staff `BROADCAST` (issue #2775) must produce its own delta, not fold
    /// into `Delta::ServerMessage`, so it can't be mistaken for the reply a
    /// command like `CHANGEPASSWORD` is waiting on.
    #[test]
    fn broadcast_produces_its_own_delta() {
        let mut s = LobbyState::new();
        let d = reduce(
            &mut s,
            parse_line("BROADCAST Server restarting in 5 minutes"),
        );
        assert_eq!(
            d,
            vec![Delta::Broadcast {
                text: "Server restarting in 5 minutes".into(),
            }]
        );
    }

    #[test]
    fn teiservers_extension_announcement_reaches_nobody() {
        let mut s = LobbyState::new();
        let out = reduce(
            &mut s,
            parse_line("SERVERMSG @PROTOCOL_EXTENSIONS@ {\"ring:originator\":1}"),
        );
        assert!(out.is_empty(), "{out:?}");
    }

    #[test]
    fn motd_line_emits_delta() {
        let mut s = LobbyState::new();
        let d = reduce(&mut s, parse_line("MOTD Welcome to the server"));
        assert_eq!(
            d,
            vec![Delta::Motd {
                line: "Welcome to the server".into(),
            }]
        );
        // A blank MOTD line (servers pad the block with empties) still round-trips
        // so the frontend can preserve the spacing.
        let blank = reduce(&mut s, parse_line("MOTD"));
        assert_eq!(
            blank,
            vec![Delta::Motd {
                line: String::new()
            }]
        );
    }

    #[test]
    fn add_and_remove_user() {
        let mut s = LobbyState::new();
        reduce(&mut s, parse_line("ADDUSER bob GB 5 agent"));
        assert!(s.users.contains_key("bob"));
        reduce(&mut s, parse_line("REMOVEUSER bob"));
        assert!(!s.users.contains_key("bob"));
    }

    #[test]
    fn client_status_edge_triggers_ingame() {
        let mut s = LobbyState::new();
        reduce(&mut s, parse_line("ADDUSER bob GB 5 agent"));
        // ingame bit = 1
        let d = reduce(&mut s, parse_line("CLIENTSTATUS bob 1"));
        assert!(d.contains(&Delta::PlayerWentIngame { name: "bob".into() }));
        // still ingame; no new edge
        let d2 = reduce(&mut s, parse_line("CLIENTSTATUS bob 1"));
        assert!(!d2.contains(&Delta::PlayerWentIngame { name: "bob".into() }));
    }

    /// A logged-in state holding battle 9, hosted by alice, who is not in game.
    fn alice_hosting(login_finished: bool) -> LobbyState {
        let mut s = LobbyState::new();
        reduce(&mut s, parse_line("ADDUSER alice GB 5 agent"));
        reduce(
            &mut s,
            parse_line(
                "BATTLEOPENED 9 0 0 alice 1.2.3.4 8452 12 0 0 -1 spring\t105\tMap\tTitle\tBAR",
            ),
        );
        if login_finished {
            reduce(&mut s, parse_line("LOGININFOEND"));
        }
        s
    }

    #[test]
    fn a_match_that_starts_while_connected_is_stamped() {
        let mut s = alice_hosting(true);
        reduce_at(&mut s, parse_line("CLIENTSTATUS alice 1"), 5_000);
        assert_eq!(s.battles[&9].running_since, Some(5_000));
    }

    #[test]
    fn a_match_already_running_at_login_has_no_start_time() {
        let mut s = alice_hosting(false);
        // The login burst replays alice's status. That is when we heard of the
        // match, not when it started.
        reduce_at(&mut s, parse_line("CLIENTSTATUS alice 1"), 5_000);
        reduce_at(&mut s, parse_line("LOGININFOEND"), 5_001);
        assert_eq!(s.battles[&9].running_since, None);
        // In game and now away as well: no new start, so still no time.
        reduce_at(&mut s, parse_line("CLIENTSTATUS alice 3"), 9_000);
        assert_eq!(s.battles[&9].running_since, None);
    }

    #[test]
    fn the_start_time_goes_when_the_match_ends() {
        let mut s = alice_hosting(true);
        reduce_at(&mut s, parse_line("CLIENTSTATUS alice 1"), 5_000);
        reduce_at(&mut s, parse_line("CLIENTSTATUS alice 0"), 9_000);
        assert_eq!(s.battles[&9].running_since, None);
    }

    #[test]
    fn a_start_seen_from_inside_the_battle_is_remembered() {
        let mut s = alice_hosting(true);
        reduce(&mut s, parse_line("JOINBATTLE 9 12345"));
        reduce_at(&mut s, parse_line("CLIENTSTATUS alice 1"), 5_000);
        assert_eq!(s.witnessed_start, Some(9));
        // The match ending is the end of having been there for it.
        reduce_at(&mut s, parse_line("CLIENTSTATUS alice 0"), 9_000);
        assert_eq!(s.witnessed_start, None);
    }

    #[test]
    fn a_start_seen_from_outside_the_battle_is_not_ours() {
        let mut s = alice_hosting(true);
        reduce_at(&mut s, parse_line("CLIENTSTATUS alice 1"), 5_000);
        assert_eq!(s.witnessed_start, None);
        // Walking in afterwards does not make us somebody who was there.
        reduce(&mut s, parse_line("JOINBATTLE 9 12345"));
        assert_eq!(s.witnessed_start, None);
    }

    #[test]
    fn joining_a_battle_again_forgets_the_start_we_saw() {
        let mut s = alice_hosting(true);
        reduce(&mut s, parse_line("JOINBATTLE 9 12345"));
        reduce_at(&mut s, parse_line("CLIENTSTATUS alice 1"), 5_000);
        reduce(&mut s, parse_line("JOINBATTLE 9 12345"));
        assert_eq!(s.witnessed_start, None);
    }

    #[test]
    fn battle_lifecycle() {
        let mut s = LobbyState::new();
        reduce(
            &mut s,
            parse_line(
                "BATTLEOPENED 9 0 0 alice 1.2.3.4 8452 12 0 0 -1 spring\t105\tMap\tTitle\tBAR",
            ),
        );
        assert_eq!(s.battles.get(&9).unwrap().host, "alice");
        reduce(&mut s, parse_line("UPDATEBATTLEINFO 9 3 1 -1 NewMap"));
        let b = s.battles.get(&9).unwrap();
        assert_eq!(b.spectator_count, 3);
        assert!(b.locked);
        assert_eq!(b.map, "NewMap");
        reduce(&mut s, parse_line("BATTLECLOSED 9"));
        assert!(!s.battles.contains_key(&9));
    }

    #[test]
    fn battle_keeps_the_hosts_declared_nat_type() {
        let mut s = LobbyState::new();
        reduce(
            &mut s,
            parse_line(
                "BATTLEOPENED 9 0 1 alice 1.2.3.4 8452 12 0 0 -1 spring\t105\tMap\tTitle\tBAR",
            ),
        );
        // Field 3, between the battle type and the founder. A joiner needs it to
        // know the host expects hole punching rather than a direct connection.
        assert_eq!(s.battles.get(&9).unwrap().nat_type, "1");
    }

    #[test]
    fn hostport_captured_and_reset_on_open() {
        let mut s = LobbyState::new();
        let d = reduce(&mut s, parse_line("HOSTPORT 8452"));
        assert_eq!(s.host_port, Some(8452));
        assert_eq!(d, vec![Delta::HostPort { port: 8452 }]);
        // Opening a fresh battle drops the stale port ahead of the next HOSTPORT.
        reduce(&mut s, parse_line("OPENBATTLE 3"));
        assert_eq!(s.host_port, None);
        assert_eq!(s.current_battle, Some(3));
    }

    /// Whether there is a relay to host through is read off the server's own
    /// compatibility flags, folded through the real parser, so nothing has to ask
    /// for a credential to find out.
    #[test]
    fn a_server_says_whether_it_has_a_relay_in_its_compatibility_flags() {
        let mut with_relay = LobbyState::new();
        reduce(&mut with_relay, parse_line("COMPFLAGS u sp b r"));
        assert!(with_relay.relay_hosting_available());

        // What every server answers today, and what a server without a relay
        // will keep answering once the flag exists.
        let mut without = LobbyState::new();
        reduce(&mut without, parse_line("COMPFLAGS u sp b"));
        assert!(!without.relay_hosting_available());

        // Before any answer at all, and on a protocol that has no flags.
        assert!(!LobbyState::new().relay_hosting_available());
    }

    /// The whole exchange, from the lobby's answer to a credential a caller can
    /// take to the relay agent.
    #[test]
    fn a_minted_credential_is_held_with_the_moment_it_runs_out() {
        let mut s = LobbyState::new();
        let minted_at = 1_786_000_000_000;
        let d = reduce_at(
            &mut s,
            parse_line("TURNCREDENTIALS turn:relay.example.org:3478 1786086400:alice hmac= 86400"),
            minted_at,
        );

        let held = s.turn_credentials.as_ref().expect("a credential is held");
        assert_eq!(held.uri, "turn:relay.example.org:3478");
        assert_eq!(held.username, "1786086400:alice");
        assert_eq!(held.password, "hmac=");
        // 86400 seconds after the answer arrived, and not a second later: the
        // relay started counting before we did.
        assert_eq!(held.expires_at, minted_at + 86_400_000);
        assert_eq!(
            d,
            vec![Delta::TurnCredentials {
                expires_at: minted_at + 86_400_000
            }]
        );
    }

    /// The load-bearing half of the expiry. The relay checks the credential on
    /// every request, including the refresh that keeps a live allocation open,
    /// so handing an expired one back out would open a game that dies.
    #[test]
    fn a_credential_that_has_run_out_is_not_handed_out_again() {
        let mut s = LobbyState::new();
        let minted_at = 1_786_000_000_000;
        reduce_at(
            &mut s,
            parse_line("TURNCREDENTIALS turn:relay.example.org:3478 alice hmac= 600"),
            minted_at,
        );

        assert!(s.live_turn_credentials(minted_at).is_some());
        // A second before it runs out, and the second it does.
        assert!(s.live_turn_credentials(minted_at + 599_000).is_some());
        assert!(s.live_turn_credentials(minted_at + 600_000).is_none());
        // Still held, so nothing has to be re-read to know there was one.
        assert!(s.turn_credentials.is_some());
    }

    /// A refusal is for the person trying to host, so it carries the lobby's own
    /// words, and says something rather than nothing when the lobby gave none.
    #[test]
    fn a_refusal_reaches_the_host_in_words() {
        let mut s = LobbyState::new();
        assert_eq!(
            reduce(
                &mut s,
                parse_line("TURNCREDENTIALSFAILED you asked too often")
            ),
            vec![Delta::TurnCredentialsRefused {
                reason: "you asked too often".into()
            }]
        );
        assert_eq!(
            reduce(&mut s, parse_line("TURNCREDENTIALSFAILED")),
            vec![Delta::TurnCredentialsRefused {
                reason: "no reason given".into()
            }]
        );
    }

    /// The lobby refusing the address a relayed battle lives at is the one thing
    /// it ever says about `RELAYEDHOST`, and the host has to hear it: the battle
    /// opening a breath later is at the address nobody could reach, which is the
    /// reason the relay was chosen.
    #[test]
    fn a_refused_relay_address_reaches_the_host_in_words() {
        let mut s = LobbyState::new();
        assert_eq!(
            reduce(
                &mut s,
                parse_line("RELAYEDHOSTFAILED 10.0.0.4 is not a public address, so nobody could join a battle there")
            ),
            vec![Delta::RelayedHostRefused {
                reason: "10.0.0.4 is not a public address, so nobody could join a battle there"
                    .into()
            }]
        );
        assert_eq!(
            reduce(&mut s, parse_line("RELAYEDHOSTFAILED")),
            vec![Delta::RelayedHostRefused {
                reason: "no reason given".into()
            }]
        );
    }

    /// The other half of issue #2098, and the half that is about somebody else's
    /// battle. A relayed host's allocation moves, the lobby says so to everybody
    /// watching the battle list, and the address this client would dial moves
    /// with it. Without this the row still looks joinable and the join goes to
    /// an allocation that has gone.
    #[test]
    fn a_battle_that_moved_is_dialled_at_its_new_address() {
        let mut s = LobbyState::new();
        reduce(
            &mut s,
            parse_line(
                "BATTLEOPENED 9 0 0 bob 198.51.100.9 30001 8 0 0 -1 spring\t105\tComet Catcher\tTheirs\tBAR",
            ),
        );

        assert_eq!(
            reduce(&mut s, parse_line("BATTLEHOSTMOVED 9 198.51.100.4 30002")),
            vec![Delta::BattleHostMoved { id: 9 }]
        );
        let moved = s.battles.get(&9).expect("the battle is still open");
        assert_eq!(
            (moved.ip.as_str(), moved.port.as_str()),
            ("198.51.100.4", "30002")
        );
        // And nothing else about the battle moved with it. The room, the people
        // in it and the map are all where they were, which is why the server
        // moves a battle rather than closing it and opening another.
        assert_eq!(moved.host, "bob");
        assert_eq!(moved.map, "Comet Catcher");
        assert!(moved.members.contains_key("bob"));
        assert!(moved.relayed, "only a relayed battle can be moved");
    }

    /// Issue #2133. A battle the lobby says is relayed is held as one, and one
    /// it says nothing about is not.
    #[test]
    fn a_battle_the_lobby_says_is_relayed_is_held_as_one() {
        let mut s = LobbyState::new();
        for line in [
            "BATTLEOPENED 9 0 0 bob 198.51.100.9 30001 8 0 0 -1 spring\t105\tComet Catcher\tTheirs\tBAR",
            "BATTLEOPENED 10 0 0 carol 203.0.113.7 8452 8 0 0 -1 spring\t105\tComet Catcher\tDirect\tBAR",
        ] {
            reduce(&mut s, parse_line(line));
        }

        assert_eq!(
            reduce(&mut s, parse_line("BATTLEISRELAYED 9")),
            vec![Delta::BattleIsRelayed { id: 9 }]
        );
        assert!(s.battles[&9].relayed);
        assert!(!s.battles[&10].relayed);

        // One the client does not hold changes nothing.
        let before = s.clone();
        reduce(&mut s, parse_line("BATTLEISRELAYED 11"));
        assert_eq!(s, before);
    }

    /// Issue #2869. The relay's address is held on the battle it was sent for,
    /// and only there.
    #[test]
    fn the_address_of_a_battles_relay_is_held_on_that_battle() {
        let mut s = LobbyState::new();
        for line in [
            "BATTLEOPENED 9 0 0 bob 198.51.100.9 30001 8 0 0 -1 spring\t105\tComet Catcher\tTheirs\tBAR",
            "BATTLEOPENED 10 0 0 carol 203.0.113.7 8452 8 0 0 -1 spring\t105\tComet Catcher\tDirect\tBAR",
            "BATTLEISRELAYED 9",
        ] {
            reduce(&mut s, parse_line(line));
        }

        assert_eq!(
            reduce(
                &mut s,
                parse_line("BATTLERELAYADDRESS 9 [2606:4700:4700::1111]:3478")
            ),
            vec![Delta::BattleRelayAddress { id: 9 }]
        );
        assert_eq!(
            s.battles[&9].relay_address.as_deref(),
            Some("[2606:4700:4700::1111]:3478")
        );
        assert!(s.battles[&9].relayed);
        assert_eq!(s.battles[&10].relay_address, None);

        // One the client does not hold changes nothing.
        let before = s.clone();
        reduce(
            &mut s,
            parse_line("BATTLERELAYADDRESS 11 relay.example.org:3478"),
        );
        assert_eq!(s, before);
    }

    /// Issue #2869. A lobby that sends only `BATTLEISRELAYED`, as every lobby
    /// did before the address line existed, leaves the battle relayed and with
    /// no address, and a line with no port in it changes nothing.
    #[test]
    fn a_lobby_that_sends_no_relay_address_leaves_none() {
        let mut s = LobbyState::new();
        for line in [
            "BATTLEOPENED 9 0 0 bob 198.51.100.9 30001 8 0 0 -1 spring\t105\tComet Catcher\tTheirs\tBAR",
            "BATTLEISRELAYED 9",
        ] {
            reduce(&mut s, parse_line(line));
        }
        assert!(s.battles[&9].relayed);
        assert_eq!(s.battles[&9].relay_address, None);

        let before = s.clone();
        assert!(reduce(&mut s, parse_line("BATTLERELAYADDRESS 9 relay.example.org")).is_empty());
        assert_eq!(s, before);
    }

    /// A move for a battle this client holds nothing for. The list is about to
    /// be told about that battle, or it has just been closed, and either way
    /// there is nothing here to write the address into.
    #[test]
    fn a_move_for_a_battle_we_do_not_have_changes_nothing() {
        let mut s = LobbyState::new();
        let before = s.clone();
        assert_eq!(
            reduce(&mut s, parse_line("BATTLEHOSTMOVED 9 198.51.100.4 30002")),
            vec![Delta::BattleHostMoved { id: 9 }]
        );
        assert_eq!(s, before);
    }

    /// The refusal that matters most in relay hosting, because the battle it is
    /// about is already open and quite possibly has a game running in it. The
    /// host is the only person who can act on it, and this delta is the only
    /// thing that reaches them.
    #[test]
    fn a_refused_move_reaches_the_host_in_words() {
        let mut s = LobbyState::new();
        assert_eq!(
            reduce(
                &mut s,
                parse_line("MOVERELAYEDHOSTFAILED you are not hosting a battle to move")
            ),
            vec![Delta::RelayedHostMoveRefused {
                reason: "you are not hosting a battle to move".into()
            }]
        );
        assert_eq!(
            reduce(&mut s, parse_line("MOVERELAYEDHOSTFAILED")),
            vec![Delta::RelayedHostMoveRefused {
                reason: "no reason given".into()
            }]
        );
    }

    /// The credential is not what was refused, and the relay agent is still
    /// holding an allocation signed with it. Throwing it away here would take a
    /// second host attempt back to the lobby for a credential it already has.
    #[test]
    fn a_refused_relay_address_leaves_the_credential_alone() {
        let mut s = LobbyState::new();
        reduce_at(
            &mut s,
            parse_line("TURNCREDENTIALS turn:relay.example.org:3478 alice hmac= 600"),
            1_000,
        );
        reduce(
            &mut s,
            parse_line("RELAYEDHOSTFAILED 10.0.0.4 is not a public address"),
        );
        assert!(s.live_turn_credentials(1_000).is_some());
    }

    /// A refusal to mint a second credential must not throw away the first,
    /// which may be carrying a game right now.
    #[test]
    fn a_refusal_leaves_a_credential_we_are_already_using_alone() {
        let mut s = LobbyState::new();
        reduce_at(
            &mut s,
            parse_line("TURNCREDENTIALS turn:relay.example.org:3478 alice hmac= 600"),
            1_000,
        );
        reduce(&mut s, parse_line("TURNCREDENTIALSFAILED rate limited"));
        assert!(s.live_turn_credentials(1_000).is_some());
    }

    /// A lobby that has never heard of the command says nothing at all, which
    /// has to be as harmless as any other line coilbox does not know.
    #[test]
    fn a_server_that_does_not_know_the_command_changes_nothing() {
        let mut s = LobbyState::new();
        let before = s.clone();
        let d = reduce(&mut s, parse_line("TURNCREDENTIALS not a credential"));
        assert!(d.is_empty(), "an unreadable line produces no delta");
        assert_eq!(s, before);
    }

    #[test]
    fn own_join_sets_current_battle() {
        let mut s = LobbyState::new();
        reduce(
            &mut s,
            parse_line(
                "BATTLEOPENED 4 0 0 alice 1.2.3.4 8452 12 0 0 -1 spring\t105\tMap\tTitle\tBAR",
            ),
        );
        let d = reduce(&mut s, parse_line("JOINBATTLE 4 hash"));
        assert_eq!(s.current_battle, Some(4));
        assert_eq!(s.last_battle, Some(4));
        // The ack must emit its own delta so the UI switches into the battle view
        // without depending on an incidental follow-up message.
        assert_eq!(d, vec![Delta::EnteredBattle { id: 4, own: false }]);
    }

    #[test]
    fn own_open_emits_entered_battle_own() {
        let mut s = LobbyState::new();
        let d = reduce(&mut s, parse_line("OPENBATTLE 3"));
        assert_eq!(s.current_battle, Some(3));
        assert_eq!(d, vec![Delta::EnteredBattle { id: 3, own: true }]);
    }

    #[test]
    fn client_battle_status_updates_member() {
        let mut s = LobbyState::new();
        reduce(
            &mut s,
            parse_line(
                "BATTLEOPENED 4 0 0 alice 1.2.3.4 8452 12 0 0 -1 spring\t105\tMap\tTitle\tBAR",
            ),
        );
        reduce(&mut s, parse_line("JOINBATTLE 4 hash"));
        reduce(&mut s, parse_line("JOINEDBATTLE 4 bob"));
        let bs = BattleStatus {
            ready: true,
            ally: 2,
            ..Default::default()
        };
        let line = format!("CLIENTBATTLESTATUS bob {} 255", bs.to_int());
        let d = reduce(&mut s, parse_line(&line));
        assert_eq!(
            d,
            vec![Delta::MemberStatusChanged {
                battle_id: 4,
                name: "bob".into()
            }]
        );
        let m = &s.battles[&4].members["bob"];
        assert_eq!(m.battle_status, bs);
        assert_eq!(m.team_color, 255);
    }

    /// A lobby client sends a new one with every join.
    #[test]
    fn a_member_who_joins_again_has_their_newest_script_password() {
        let mut s = LobbyState::new();
        reduce(
            &mut s,
            parse_line(
                "BATTLEOPENED 4 0 0 alice 1.2.3.4 8452 12 0 0 -1 spring\t105\tMap\tTitle\tBAR",
            ),
        );
        let mut after = |line: &str| {
            reduce(&mut s, parse_line(line));
            s.battles[&4].members["bob"].script_password.clone()
        };
        assert_eq!(after("JOINEDBATTLE 4 bob"), None);
        assert_eq!(after("JOINEDBATTLE 4 bob one"), Some("one".into()));
        assert_eq!(after("JOINEDBATTLE 4 bob two"), Some("two".into()));
        assert_eq!(after("JOINEDBATTLE 4 bob"), Some("two".into()));
    }

    #[test]
    fn own_open_seats_founder_and_accepts_own_status_echo() {
        let mut s = LobbyState::new();
        reduce(&mut s, parse_line("ACCEPTED alice"));
        reduce(
            &mut s,
            parse_line(
                "BATTLEOPENED 7 0 0 alice 1.2.3.4 8452 12 0 0 -1 spring\t105\tMap\tTitle\tBAR",
            ),
        );
        reduce(&mut s, parse_line("JOINBATTLE 7 hash"));
        // The server sends no JOINEDBATTLE for the founder, yet we must appear.
        assert!(s.battles[&7].members.contains_key("alice"));
        // Our own status echo must land (find_member_battle can now place us).
        let bs = BattleStatus {
            mode: true,
            ..Default::default()
        };
        let line = format!("CLIENTBATTLESTATUS alice {} 255", bs.to_int());
        reduce(&mut s, parse_line(&line));
        assert_eq!(s.battles[&7].members["alice"].battle_status, bs);
    }

    #[test]
    fn other_battle_open_seats_its_founder_only() {
        let mut s = LobbyState::new();
        reduce(&mut s, parse_line("ACCEPTED alice"));
        reduce(
            &mut s,
            parse_line(
                "BATTLEOPENED 8 0 0 bob 1.2.3.4 8452 12 0 0 -1 spring\t105\tMap\tTitle\tBAR",
            ),
        );
        assert_eq!(s.battles[&8].members.keys().collect::<Vec<_>>(), ["bob"]);

        // The founder's status echo must land too — an autohost that takes a slot
        // (rather than spectating) has to render correctly.
        let bs = BattleStatus {
            mode: true,
            ..Default::default()
        };
        let line = format!("CLIENTBATTLESTATUS bob {} 255", bs.to_int());
        reduce(&mut s, parse_line(&line));
        assert_eq!(s.battles[&8].members["bob"].battle_status, bs);
    }

    #[test]
    fn joinedbattle_for_a_seated_founder_is_idempotent() {
        let mut s = LobbyState::new();
        reduce(&mut s, parse_line("ACCEPTED alice"));
        reduce(
            &mut s,
            parse_line(
                "BATTLEOPENED 8 0 0 bob 1.2.3.4 8452 12 0 0 -1 spring\t105\tMap\tTitle\tBAR",
            ),
        );
        reduce(&mut s, parse_line("JOINEDBATTLE 8 bob"));
        assert_eq!(s.battles[&8].members.keys().collect::<Vec<_>>(), ["bob"]);
    }

    #[test]
    fn chat_message_stored_and_indexed() {
        let mut s = LobbyState::new();
        reduce(&mut s, parse_line("JOIN main"));
        let d = reduce(&mut s, parse_line("SAID main bob hello there"));
        assert_eq!(
            d,
            vec![Delta::ChatMessage {
                channel: Some("main".into()),
                index: 0
            }]
        );
        assert_eq!(s.channels["main"].messages[0].text, "hello there");
    }

    #[test]
    fn reduce_at_stamps_chat_timestamp() {
        let mut s = LobbyState::new();
        reduce_at(&mut s, parse_line("JOIN main"), 111);
        reduce_at(&mut s, parse_line("SAID main bob hello there"), 12345);
        assert_eq!(s.channels["main"].messages[0].at, 12345);
    }

    #[test]
    fn incoming_private_stored_in_dm_thread() {
        let mut s = LobbyState::new();
        s.my_username = Some("me".into());
        let d = reduce_at(&mut s, parse_line("SAIDPRIVATE bob hi there me"), 500);
        assert_eq!(d, vec![Delta::PrivateMessage { from: "bob".into() }]);
        let thread = &s.dms["bob"];
        assert_eq!(thread.len(), 1);
        assert_eq!(thread[0].from, "bob");
        assert_eq!(thread[0].text, "hi there me");
        assert_eq!(thread[0].kind, ChatKind::Private);
        assert_eq!(thread[0].at, 500);
    }

    #[test]
    fn own_private_echo_is_ignored() {
        let mut s = LobbyState::new();
        s.my_username = Some("me".into());
        // A server that echoes our own SAYPRIVATE back as SAIDPRIVATE me ...
        let d = reduce_at(&mut s, parse_line("SAIDPRIVATE me hello"), 1);
        assert!(d.is_empty());
        assert!(!s.dms.contains_key("me"));
    }

    #[test]
    fn channel_directory_accumulates_then_completes() {
        let mut s = LobbyState::new();
        begin_channel_list(&mut s);
        reduce(&mut s, parse_line("CHANNEL main 42 Welcome to main"));
        reduce(&mut s, parse_line("CHANNEL newbies 7"));
        let d = reduce(&mut s, parse_line("ENDOFCHANNELS"));
        assert_eq!(d, vec![Delta::ChannelListReceived]);
        assert_eq!(s.channel_directory.len(), 2);
        assert_eq!(s.channel_directory[0].name, "main");
        assert_eq!(s.channel_directory[0].user_count, 42);
        assert_eq!(
            s.channel_directory[0].topic.as_deref(),
            Some("Welcome to main")
        );
        assert_eq!(s.channel_directory[1].name, "newbies");
        assert_eq!(s.channel_directory[1].user_count, 7);
        assert_eq!(s.channel_directory[1].topic, None);
    }

    #[test]
    fn friend_request_then_accept_moves_to_friends() {
        let mut s = LobbyState::new();
        let d = reduce(&mut s, parse_line("FRIENDREQUEST userName=bob"));
        assert_eq!(d, vec![Delta::FriendRequestsChanged]);
        assert!(s.friend_requests.contains("bob"));
        // FRIEND establishes the friendship and clears the pending request.
        let d = reduce(&mut s, parse_line("FRIEND userName=bob"));
        assert_eq!(d, vec![Delta::FriendsChanged, Delta::FriendRequestsChanged]);
        assert!(s.friends.contains("bob"));
        assert!(!s.friend_requests.contains("bob"));
    }

    #[test]
    fn unfriend_removes_friend() {
        let mut s = LobbyState::new();
        reduce(&mut s, parse_line("FRIEND userName=bob"));
        assert!(s.friends.contains("bob"));
        let d = reduce(&mut s, parse_line("UNFRIEND userName=bob"));
        assert_eq!(d, vec![Delta::FriendsChanged]);
        assert!(!s.friends.contains("bob"));
    }

    #[test]
    fn friend_list_framing_rebuilds_friends() {
        let mut s = LobbyState::new();
        // A stale friend must be dropped by the rebuild.
        s.friends.insert("stale".into());
        reduce(&mut s, parse_line("FRIENDLISTBEGIN"));
        assert!(s.friends.is_empty());
        reduce(&mut s, parse_line("FRIENDLIST userName=alice"));
        reduce(&mut s, parse_line("FRIENDLIST userName=bob"));
        let d = reduce(&mut s, parse_line("FRIENDLISTEND"));
        assert_eq!(d, vec![Delta::FriendsChanged]);
        assert!(s.friends.contains("alice"));
        assert!(s.friends.contains("bob"));
        assert!(!s.friends.contains("stale"));
    }

    #[test]
    fn friend_request_list_framing_rebuilds_requests() {
        let mut s = LobbyState::new();
        s.friend_requests.insert("stale".into());
        reduce(&mut s, parse_line("FRIENDREQUESTLISTBEGIN"));
        assert!(s.friend_requests.is_empty());
        reduce(&mut s, parse_line("FRIENDREQUESTLIST userName=carol"));
        let d = reduce(&mut s, parse_line("FRIENDREQUESTLISTEND"));
        assert_eq!(d, vec![Delta::FriendRequestsChanged]);
        assert!(s.friend_requests.contains("carol"));
        assert!(!s.friend_requests.contains("stale"));
    }

    #[test]
    fn begin_channel_list_clears_previous() {
        let mut s = LobbyState::new();
        begin_channel_list(&mut s);
        reduce(&mut s, parse_line("CHANNEL a 1"));
        begin_channel_list(&mut s);
        assert!(s.channel_directory.is_empty());
    }

    #[test]
    fn outgoing_private_recorded_under_peer_from_me() {
        let mut s = LobbyState::new();
        s.my_username = Some("me".into());
        let d = record_outgoing_private(&mut s, "bob", "yo bob", ChatKind::Private, 777);
        assert_eq!(d, vec![Delta::PrivateMessage { from: "bob".into() }]);
        let thread = &s.dms["bob"];
        assert_eq!(thread.len(), 1);
        assert_eq!(thread[0].from, "me");
        assert_eq!(thread[0].text, "yo bob");
        assert_eq!(thread[0].kind, ChatKind::Private);
        assert_eq!(thread[0].at, 777);
    }

    #[test]
    fn outgoing_private_action_recorded_as_emote() {
        let mut s = LobbyState::new();
        s.my_username = Some("me".into());
        let d = record_outgoing_private(&mut s, "bob", "waves", ChatKind::SaidEx, 777);
        assert_eq!(d, vec![Delta::PrivateMessage { from: "bob".into() }]);
        let thread = &s.dms["bob"];
        assert_eq!(thread[0].from, "me");
        assert_eq!(thread[0].text, "waves");
        assert_eq!(thread[0].kind, ChatKind::SaidEx);
    }

    #[test]
    fn incoming_private_action_stored_as_emote() {
        let mut s = LobbyState::new();
        s.my_username = Some("me".into());
        let d = reduce_at(&mut s, parse_line("SAIDPRIVATEEX bob waves at you"), 500);
        assert_eq!(d, vec![Delta::PrivateMessage { from: "bob".into() }]);
        let thread = &s.dms["bob"];
        assert_eq!(thread.len(), 1);
        assert_eq!(thread[0].from, "bob");
        assert_eq!(thread[0].text, "waves at you");
        assert_eq!(thread[0].kind, ChatKind::SaidEx);
    }

    #[test]
    fn battle_action_stored_as_emote() {
        let mut s = LobbyState::new();
        s.my_username = Some("me".into());
        s.battles.insert(
            1,
            Battle {
                id: 1,
                channel: Some("battlechan".into()),
                ..Default::default()
            },
        );
        s.current_battle = Some(1);
        reduce_at(&mut s, parse_line("SAIDBATTLEEX bob waves"), 500);
        let msgs = &s.channels["battlechan"].messages;
        assert_eq!(msgs.len(), 1);
        assert_eq!(msgs[0].from, "bob");
        assert_eq!(msgs[0].text, "waves");
        assert_eq!(msgs[0].kind, ChatKind::SaidEx);
    }

    #[test]
    fn own_leave_removes_channel() {
        let mut s = LobbyState::new();
        s.my_username = Some("me".into());
        reduce(&mut s, parse_line("JOIN main"));
        assert!(s.channels.contains_key("main"));
        let d = reduce(&mut s, parse_line("LEFT main me"));
        assert_eq!(
            d,
            vec![Delta::ChannelLeft {
                channel: "main".into()
            }]
        );
        assert!(!s.channels.contains_key("main"));
    }

    #[test]
    fn other_user_leave_keeps_channel() {
        let mut s = LobbyState::new();
        s.my_username = Some("me".into());
        reduce(&mut s, parse_line("JOIN main"));
        reduce(&mut s, parse_line("JOINED main bob"));
        let d = reduce(&mut s, parse_line("LEFT main bob"));
        assert!(s.channels.contains_key("main"));
        assert!(!s.channels["main"].users.contains("bob"));
        assert!(matches!(d.as_slice(), [Delta::ChatMessage { .. }]));
    }

    /// A battle we've joined whose host `bot` is a SPADS autohost, so its battle
    /// chat is recognised as vote traffic.
    fn autohost_battle(bot: &str) -> LobbyState {
        let mut s = LobbyState::new();
        s.my_username = Some("me".into());
        let mut u = User {
            name: bot.into(),
            ..Default::default()
        };
        u.status.bot = true;
        s.users.insert(bot.into(), u);
        s.battles.insert(
            1,
            Battle {
                id: 1,
                host: bot.into(),
                ..Default::default()
            },
        );
        s.current_battle = Some(1);
        s
    }

    #[test]
    fn autohost_vote_start_opens_vote() {
        let mut s = autohost_battle("AutoHost");
        reduce(
            &mut s,
            parse_line(
                "SAIDBATTLE AutoHost Bob called a vote for command \"set map Red Comet\" [!vote y, !vote n, !vote b]",
            ),
        );
        let v = s.current_vote.expect("vote opened");
        assert_eq!(v.subject, "set map Red Comet");
        assert_eq!(v.caller, "Bob");
        assert!(v.allow_abstain);
        assert_eq!(v.yes, 1);
        assert_eq!(v.no, 0);
    }

    #[test]
    fn autohost_vote_progress_updates_tally_and_deadline() {
        let mut s = autohost_battle("AutoHost");
        reduce(
            &mut s,
            parse_line(
                "SAIDBATTLE AutoHost Bob called a vote for command \"set map Red Comet\" [!vote y, !vote n, !vote b]",
            ),
        );
        reduce_at(
            &mut s,
            parse_line(
                "SAIDBATTLE AutoHost Vote in progress: \"set map Red Comet\" [y:2/3, n:1/3] (30s remaining)",
            ),
            10_000,
        );
        let v = s.current_vote.expect("vote still open");
        assert_eq!((v.yes, v.yes_needed, v.no, v.no_needed), (2, 3, 1, 3));
        assert_eq!(v.ends_at, 10_000 + 30_000);
    }

    #[test]
    fn autohost_vote_end_clears_vote() {
        let mut s = autohost_battle("AutoHost");
        reduce(
            &mut s,
            parse_line(
                "SAIDBATTLE AutoHost Bob called a vote for command \"set map Red Comet\" [!vote y, !vote n, !vote b]",
            ),
        );
        assert!(s.current_vote.is_some());
        reduce(
            &mut s,
            parse_line("SAIDBATTLE AutoHost Vote for command \"set map Red Comet\" passed."),
        );
        assert!(s.current_vote.is_none());
    }

    #[test]
    fn non_bot_vote_line_is_ignored() {
        let mut s = autohost_battle("AutoHost");
        // A human parroting the exact line must not spoof a vote panel.
        reduce(
            &mut s,
            parse_line(
                "SAIDBATTLE me Bob called a vote for command \"set map Red Comet\" [!vote y, !vote n, !vote b]",
            ),
        );
        assert!(s.current_vote.is_none());
    }

    #[test]
    fn unflagged_host_vote_line_opens_vote() {
        // Not every lobby server flags its autohost account as a bot, but the vote
        // lines still come from the battle host — recognise them by host identity.
        let mut s = LobbyState::new();
        s.my_username = Some("me".into());
        s.users.insert(
            "AutoHost".into(),
            User {
                name: "AutoHost".into(),
                ..Default::default()
            },
        );
        s.battles.insert(
            1,
            Battle {
                id: 1,
                host: "AutoHost".into(),
                ..Default::default()
            },
        );
        s.current_battle = Some(1);
        reduce(
            &mut s,
            parse_line(
                "SAIDBATTLE AutoHost Bob called a vote for command \"set map Red Comet\" [!vote y, !vote n, !vote b]",
            ),
        );
        let v = s.current_vote.expect("vote opened from unflagged host");
        assert_eq!(v.subject, "set map Red Comet");
        assert_eq!(v.caller, "Bob");
    }

    #[test]
    fn progress_synthesises_vote_when_joined_mid_vote() {
        let mut s = autohost_battle("AutoHost");
        reduce_at(
            &mut s,
            parse_line(
                "SAIDBATTLE AutoHost Vote in progress: \"set map Red Comet\" [y:2/3, n:1/3] (30s remaining)",
            ),
            10_000,
        );
        let v = s.current_vote.expect("vote synthesised from progress");
        assert_eq!(v.subject, "set map Red Comet");
        assert_eq!(v.yes, 2);
        assert!(
            v.allow_abstain,
            "abstain assumed when start line was missed"
        );
    }

    #[test]
    fn ignore_ack_adds_to_server_ignores() {
        let mut s = LobbyState::new();
        let d = reduce(&mut s, parse_line("IGNORE userName=bob"));
        assert!(s.server_ignores.contains("bob"));
        assert_eq!(d, vec![Delta::Ignored { name: "bob".into() }]);
    }

    #[test]
    fn unignore_ack_removes_from_server_ignores() {
        let mut s = LobbyState::new();
        reduce(&mut s, parse_line("IGNORE userName=bob"));
        let d = reduce(&mut s, parse_line("UNIGNORE userName=bob"));
        assert!(!s.server_ignores.contains("bob"));
        assert_eq!(d, vec![Delta::Unignored { name: "bob".into() }]);
    }

    #[test]
    fn ignorelist_rebuilds_server_ignores_and_reports_full_set() {
        let mut s = LobbyState::new();
        // A stale entry present before the list arrives must be cleared by BEGIN.
        s.server_ignores.insert("stale".into());
        reduce(&mut s, parse_line("IGNORELISTBEGIN"));
        assert!(s.server_ignores.is_empty());
        reduce(&mut s, parse_line("IGNORELIST userName=bob\treason=rude"));
        reduce(&mut s, parse_line("IGNORELIST userName=alice"));
        let d = reduce(&mut s, parse_line("IGNORELISTEND"));
        // BTreeSet iterates sorted, so the reported list is deterministic.
        assert_eq!(
            d,
            vec![Delta::ServerIgnoreList {
                ignores: vec!["alice".into(), "bob".into()],
            }]
        );
        assert!(s.server_ignores.contains("bob"));
        assert!(s.server_ignores.contains("alice"));
        assert!(!s.server_ignores.contains("stale"));
    }

    #[test]
    fn leaving_battle_clears_active_vote() {
        let mut s = autohost_battle("AutoHost");
        reduce(
            &mut s,
            parse_line(
                "SAIDBATTLE AutoHost Bob called a vote for command \"set map Red Comet\" [!vote y, !vote n, !vote b]",
            ),
        );
        assert!(s.current_vote.is_some());
        reduce(&mut s, parse_line("LEFTBATTLE 1 me"));
        assert!(s.current_vote.is_none());
    }
}
