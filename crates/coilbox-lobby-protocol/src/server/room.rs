//! The authoritative model behind a room the host runs itself.
//!
//! [`RoomState::apply`] is the mirror of [`crate::reduce`]: a command in, a list
//! of lines out, no IO and no clock. The plugin owns the sockets and decides what
//! a peer id means. This decides what every peer is told.
//!
//! What it holds that [`crate::LobbyState`] does not: which socket is which
//! player, the script password each member arrived with, and the joins waiting on
//! the host's approval. A client only ever sees its own view of a room, so none of
//! those have anywhere to live on the client side.
//!
//! # Ordering
//!
//! `SETSCRIPTTAGS`, `REMOVESCRIPTTAGS`, `ADDSTARTRECT` and `REMOVESTARTRECT` carry
//! no battle id, so a client files them under whatever battle it is currently in.
//! Everything this module sends a joiner in reply to their `JOINBATTLE` therefore
//! goes out after their `JOINBATTLE` acknowledgement, never before: sent first
//! they are dropped in silence and the joiner sits in a room with no start boxes
//! and no game options.
//!
//! # Starting the match
//!
//! There is no start message in the protocol. A joiner's battle room launches when
//! the host's `ingame` bit goes up, so the host's client sends `MYSTATUS` and the
//! room broadcasts `CLIENTSTATUS`. That is the whole trigger.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use super::client::ClientCommand;
use super::line::{self, BattleOpened};
use crate::state::{Battle, Bot, MemberStatus, StartRect};
use crate::status::{default_battle_status, BattleStatus, ClientStatus};

/// A connected socket, named by whatever the driving plugin counts with.
pub type PeerId = u64;

/// The protocol version in the greeting. Every client we care about checks only
/// that the greeting has four fields, but this is the version the room speaks.
const PROTOCOL_VERSION: &str = "0.38";

/// The greeting's NAT-help port. A room does no hole punching, so nothing ever
/// dials it. It is here because the field is not optional.
const NAT_HELP_PORT: u16 = 8452;

/// The compatibility flags a room supports: `u` for names rather than session ids
/// in battle-status lines, `sp` for script passwords. Our own client asks for
/// exactly these two.
const COMP_FLAGS: [&str; 2] = ["u", "sp"];

/// What a kicked player is told, both as they go and every time they try to come
/// back. One sentence rather than two, so somebody who reads it twice is not left
/// wondering whether the second is about something else. Named the way
/// `roomStopReason` in `src/direct/room.ts` names a closed room, so a kick and a
/// closed room read the same way rather than a kick alone being anonymous.
fn kick_reason(host: &str) -> String {
    format!("{host} removed you from this room")
}

/// What somebody turned away is told when they ask a second time.
///
/// A refusal answers a person, not one press of a button. Left to answer only
/// the one join, a name the host has turned away is back in their prompt a
/// second later and there is nothing they can press to end it, because kick
/// lives in the roster and reaches only people already in the battle (issue
/// #1599).
///
/// Deliberately weaker than a kick. A kick ends the connection and refuses the
/// name at its next login. This refuses the battle and leaves the person where
/// they are, because being turned away from a game is not being thrown off the
/// machine, and a host who meant the stronger thing still has it.
const REFUSED_REASON: &str = "the host has already turned you away from this battle";

/// A name as it is compared with the host's: without case, and without the marks
/// that [`has_unseen_character`] allows.
///
/// Upper case first, because that is where letters with two lower case forms
/// meet, such as the Greek sigma.
fn folded(name: &str) -> String {
    name.chars()
        .filter(|c| !is_joiner(*c) && !is_variant_mark(*c))
        .collect::<String>()
        .to_uppercase()
        .to_lowercase()
}

/// Whether a name holds a control character or one that shows nothing.
///
/// A joiner between two characters and a variant mark after one are allowed
/// outside ASCII, where they are how some names and emoji are written: a Persian
/// compound name, or a Japanese name with an older form of a character.
fn has_unseen_character(name: &str) -> bool {
    let chars: Vec<char> = name.chars().collect();
    let shown = |c: Option<&char>| c.is_some_and(|c| !c.is_ascii() && !is_unseen(*c));
    chars.iter().enumerate().any(|(i, &c)| {
        let before = i.checked_sub(1).and_then(|i| chars.get(i));
        if is_variant_mark(c) {
            !shown(before)
        } else if is_joiner(c) {
            let joins = shown(before) || before.is_some_and(|c| is_variant_mark(*c));
            !(joins && shown(chars.get(i + 1)))
        } else {
            is_unseen(c)
        }
    })
}

/// The zero width non-joiner and joiner.
fn is_joiner(c: char) -> bool {
    matches!(c, '\u{200c}' | '\u{200d}')
}

/// Unicode's variation selectors, which choose between forms of the character
/// before them.
fn is_variant_mark(c: char) -> bool {
    matches!(c, '\u{180b}'..='\u{180d}' | '\u{180f}' | '\u{fe00}'..='\u{fe0f}' | '\u{e0100}'..='\u{e01ef}')
}

/// Control characters, Unicode's `Default_Ignorable_Code_Point` and the other
/// format characters that show nothing, and the blank Braille pattern.
fn is_unseen(c: char) -> bool {
    c.is_control()
        || matches!(
            c,
            '\u{ad}'
                | '\u{34f}'
                | '\u{61c}'
                | '\u{115f}'..='\u{1160}'
                | '\u{17b4}'..='\u{17b5}'
                | '\u{180b}'..='\u{180f}'
                | '\u{200b}'..='\u{200f}'
                | '\u{202a}'..='\u{202e}'
                | '\u{2060}'..='\u{206f}'
                | '\u{2800}'
                | '\u{3164}'
                | '\u{fe00}'..='\u{fe0f}'
                | '\u{feff}'
                | '\u{ffa0}'
                | '\u{fff0}'..='\u{fffb}'
                | '\u{1bca0}'..='\u{1bca3}'
                | '\u{1d173}'..='\u{1d17a}'
                | '\u{e0000}'..='\u{e0fff}'
        )
}

/// How many script passwords a room keeps.
///
/// The most players one game can have, which is the engine's `MAX_PLAYERS`
/// (`rts/Sim/Misc/GlobalConstants.h`).
const MAX_SCRIPT_PASSWORDS: usize = 251;

/// The longest script password a room takes: a UUID in text, which is what
/// coilbox sends with every join.
const MAX_SCRIPT_PASSWORD: usize = 36;

/// Whether a script password can be written into a start script and read back as
/// it was. Narrower than the engine's parser needs, so that no password can stop
/// the host's game from starting.
fn fits_start_script(password: &str) -> bool {
    (1..=MAX_SCRIPT_PASSWORD).contains(&password.len())
        && password
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

/// Where a line goes.
///
/// `All` includes the peer whose command produced it, because that is how a real
/// server behaves and the client relies on the echo: chat it sent appears when the
/// room says it back, not when it types it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outbound {
    /// One line to one peer.
    To { peer: PeerId, line: String },
    /// One line to every logged-in peer.
    All { line: String },
    /// One line to every logged-in peer except this one, which has already been
    /// told in another way: somebody logging in reads their own `ADDUSER` in the
    /// roster.
    AllExcept { peer: PeerId, line: String },
    /// Drop this connection once the lines already queued for it have gone out.
    /// A refusal the peer cannot recover from, so the room stops talking to it.
    Close { peer: PeerId },
}

impl Outbound {
    /// The line this peer is due, if any.
    ///
    /// The addressing half of delivery, which is the half that does not need to
    /// know who is logged in. [`Outbound::Close`] carries no line, so it answers
    /// `None` for everybody, the peer it closes included.
    pub fn line_for(&self, peer: PeerId) -> Option<&str> {
        match self {
            Outbound::To { peer: to, line } if *to == peer => Some(line),
            Outbound::All { line } => Some(line),
            Outbound::AllExcept { peer: except, line } if *except != peer => Some(line),
            _ => None,
        }
    }
}

/// What the room needs to know that no client command carries.
#[derive(Clone, Debug)]
pub struct RoomConfig {
    /// The name of the player with host powers. The host's own client connects
    /// over loopback like any other, so this and [`RoomConfig::host_key_hash`]
    /// are what tell them apart.
    pub host: String,
    /// What the host's own client sends in the password slot of its `LOGIN`, as
    /// [`crate::password_hash`] of the key made when the room started. A room has
    /// no accounts and reads that slot for no other name.
    pub host_key_hash: String,
    /// The address a joining engine dials, announced in `BATTLEOPENED`.
    ///
    /// One address for the whole room, and in practice always this machine's
    /// address on the network it is on. The plugin will take one the host names
    /// instead, but nothing does: the LAN hosting form starts a room without an
    /// address and the room works its own out.
    ///
    /// So a joiner from outside is sent somewhere they cannot dial, and telling
    /// them apart from a joiner on the network means an address per peer rather
    /// than an address per room. That was weighed and turned down (issue #2127).
    /// The reasoning is on `accept_loop` in `tauri-plugin-coilbox-direct`, beside
    /// the peer address it would be read from.
    pub ip: String,
    /// Whether a join waits for the host to answer it.
    ///
    /// Approval is deliberately invisible on the wire. Sending the host
    /// `JOINBATTLEREQUEST` would be the protocol's way to ask, but our own client
    /// answers that with an automatic `JOINBATTLEACCEPT` (see `conn.rs`), which
    /// would approve every join before the host saw it. The plugin reads
    /// [`RoomState::pending_joins`] and answers for the host instead.
    pub approve_joins: bool,
}

/// A join the host has not answered yet.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PendingJoin {
    pub peer: PeerId,
    pub name: String,
    pub script_password: Option<String>,
}

/// One connection, logged in or not.
#[derive(Clone, Debug, Default)]
struct Peer {
    /// `None` until `LOGIN` is accepted. A peer with no name is not announced, is
    /// not broadcast to, and can do nothing but log in.
    name: Option<String>,
    agent: String,
    status: ClientStatus,
    /// `Some` while this peer is in the battle.
    member: Option<MemberStatus>,
}

/// The battle the host opened, of which a room has at most one.
#[derive(Clone, Debug)]
struct RoomBattle {
    id: u32,
    founder: String,
    channel: String,
    /// The room password, from the host's `OPENBATTLE` key slot.
    key: Option<String>,
    port: u16,
    max_players: u32,
    modhash: i32,
    maphash: i32,
    engine: String,
    version: String,
    map: String,
    title: String,
    modname: String,
    locked: bool,
    spectator_count: u32,
    script_tags: BTreeMap<String, String>,
    start_rects: BTreeMap<u8, StartRect>,
    bots: BTreeMap<String, Bot>,
}

/// See [`RoomState::script_passwords`].
#[derive(Clone, Debug)]
struct ScriptPassword {
    password: String,
    /// The connection that last joined under the name.
    peer: PeerId,
    /// Whether the player left the battle rather than lost their connection.
    /// The name is then free for anybody, and once no game is running the next
    /// to have it on another connection brings a password of their own.
    left: bool,
}

/// The authoritative state of a host-run room.
#[derive(Clone, Debug)]
pub struct RoomState {
    config: RoomConfig,
    peers: BTreeMap<PeerId, Peer>,
    battle: Option<RoomBattle>,
    pending: Vec<PendingJoin>,
    /// Names the host has kicked. Blocked for the life of the room, which is what
    /// makes a kick worth anything when anyone can reconnect in a second.
    kicked: BTreeSet<String>,
    /// Names the host has turned away from this battle. Refused at the door for
    /// as long as the battle is open rather than queued again, or a reject is
    /// only an invitation to ask once more (issue #1599).
    ///
    /// Scoped to the battle, like [`RoomState::seats`], and for the same reason:
    /// the next battle the host opens is a different game, and carrying a
    /// refusal into it would be a decision nobody took. It is also the only
    /// undo a host who pressed the wrong button has.
    refused: BTreeSet<String>,
    /// The seat each name held when their connection died under them, so a
    /// player who drops gets their team, ally and colour back rather than
    /// rebuilding them in front of everybody.
    ///
    /// Keyed by name and held outside the peer table on purpose. The plugin frees
    /// a name after 90 seconds of silence, so the socket a seat was left on is
    /// often long gone by the time its owner is back. Nothing about a seat
    /// depends on that socket, so the sweep and the reclaim cannot race: whether
    /// the returning player beats the sweep or arrives an hour later, the same
    /// seat is here for them.
    ///
    /// A deliberate `LEAVEBATTLE` leaves nothing behind. Somebody who chose to
    /// leave the battle is choosing their seat again when they come back, which
    /// is what a real server does too.
    seats: BTreeMap<String, MemberStatus>,
    /// The script password of each player, by the exact name they were admitted
    /// under.
    ///
    /// The host's engine is started with these and lets a player in only with
    /// the one it has. So a name keeps its first one, whatever its client sends
    /// when it comes back, and a restarted coilbox still gets into a game that
    /// is running. Held for the life of the room and not of the battle, because
    /// the game goes on when the host's connection to the room breaks and the
    /// battle closes.
    script_passwords: BTreeMap<String, ScriptPassword>,
    next_battle_id: u32,
}

impl RoomState {
    /// A room with no peers and no battle.
    pub fn new(config: RoomConfig) -> Self {
        RoomState {
            config,
            peers: BTreeMap::new(),
            battle: None,
            pending: Vec::new(),
            kicked: BTreeSet::new(),
            refused: BTreeSet::new(),
            seats: BTreeMap::new(),
            script_passwords: BTreeMap::new(),
            next_battle_id: 1,
        }
    }

    /// Register a fresh connection and greet it.
    ///
    /// The greeting is the half of the handshake the client cannot start without,
    /// and it has to have exactly four fields.
    pub fn connect(&mut self, peer: PeerId) -> Vec<Outbound> {
        self.peers.insert(peer, Peer::default());
        vec![Outbound::To {
            peer,
            line: line::tas_server(PROTOCOL_VERSION, "*", NAT_HELP_PORT, 0),
        }]
    }

    /// Forget a connection and tell the room, whether it left politely or the
    /// socket simply died.
    pub fn disconnect(&mut self, peer: PeerId) -> Vec<Outbound> {
        // Out of the battle first, while the peer is still in the room: leaving is
        // what closes the battle when it is the host who has gone.
        let name = self.name_of(peer);
        // A connection ending while it still holds a seat is not a decision to
        // give that seat up, so it is kept under the name that held it. This is
        // the only place that remembers one: a peer who sent `LEAVEBATTLE` has no
        // seat left by the time they get here, which is how choosing to leave
        // stays different from being cut off.
        if let (Some(name), Some(member)) = (
            name.clone(),
            self.peers.get(&peer).and_then(|p| p.member.clone()),
        ) {
            self.seats.insert(name, member);
        }
        let mut out = match &name {
            Some(name) => self.leave_battle(peer, name),
            None => vec![],
        };
        self.peers.remove(&peer);
        self.pending.retain(|p| p.peer != peer);
        if let Some(name) = name {
            out.push(Outbound::All {
                line: line::remove_user(&name),
            });
        }
        out
    }

    /// The joins waiting on the host, oldest first.
    pub fn pending_joins(&self) -> &[PendingJoin] {
        &self.pending
    }

    /// The address a joining engine is currently told to dial.
    pub fn ip(&self) -> &str {
        &self.config.ip
    }

    /// Move the room to a new address, and tell everybody who is already in it.
    ///
    /// The address is worked out once, when the room starts, and it is only true
    /// for as long as the host stays on the network they started on. A VPN
    /// coming up, a DHCP lease landing somewhere else, or a second network card
    /// appearing all move it, and the address the room hands out has to move
    /// with it or nobody who joins afterwards can reach the game.
    ///
    /// Two audiences, one field. Somebody who logs in later reads the new
    /// address off [`RoomState::announcement`] like any other joiner and needs
    /// no telling. Somebody already here was told the old one and holds it until
    /// they launch, so they are sent `BATTLEHOSTMOVED`, which is the one line
    /// that corrects an address without disturbing the battle around it (see
    /// [`line::battle_host_moved`]).
    ///
    /// Silent when the address has not changed, so this can be called on a
    /// timer, and silent before a battle is open, because there is no battle to
    /// move and the address is read fresh when one opens.
    pub fn set_ip(&mut self, ip: String) -> Vec<Outbound> {
        if ip == self.config.ip {
            return vec![];
        }
        self.config.ip = ip;
        let Some(b) = self.battle.as_ref() else {
            return vec![];
        };
        vec![Outbound::All {
            line: line::battle_host_moved(b.id, &self.config.ip, b.port),
        }]
    }

    /// The connection the host is logged in on, if they are here yet.
    ///
    /// Approval never reaches the wire (see [`RoomConfig::approve_joins`]), so the
    /// answer to a queued join has to be applied as though the host had typed it.
    /// This is the peer to apply it as.
    pub fn host_peer(&self) -> Option<PeerId> {
        self.peer_named(&self.config.host)
    }

    /// The battle as the room believes it, in the shape a client folds it into.
    ///
    /// Script passwords are included: this is the room's own view, and the host is
    /// the only one it is ever shown to.
    pub fn battle_view(&self) -> Option<Battle> {
        let b = self.battle.as_ref()?;
        Some(Battle {
            id: b.id,
            host: b.founder.clone(),
            ip: self.config.ip.clone(),
            port: b.port.to_string(),
            nat_type: "0".to_string(),
            map: b.map.clone(),
            maphash: b.maphash.to_string(),
            modname: b.modname.clone(),
            engine: b.engine.clone(),
            version: b.version.clone(),
            max_players: b.max_players,
            passworded: b.key.is_some(),
            locked: b.locked,
            spectator_count: b.spectator_count,
            title: b.title.clone(),
            channel: Some(b.channel.clone()),
            members: self.members(),
            bots: b.bots.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
            script_tags: b.script_tags.clone(),
            start_rects: b.start_rects.iter().map(|(k, v)| (*k, *v)).collect(),
            ..Default::default()
        })
    }

    /// Apply one client command, returning the lines it produces.
    pub fn apply(&mut self, peer: PeerId, cmd: ClientCommand) -> Vec<Outbound> {
        // Nothing at all is possible from a socket the room has not been told
        // about, and nothing but the handshake is possible before a login.
        if !self.peers.contains_key(&peer) {
            return vec![];
        }
        match cmd {
            ClientCommand::ListCompFlags => vec![Outbound::To {
                peer,
                line: line::comp_flags(&COMP_FLAGS),
            }],
            ClientCommand::Login {
                username,
                password_hash,
                agent,
                ..
            } => self.login(peer, username, &password_hash, agent),
            ClientCommand::Ping { token } => vec![Outbound::To {
                peer,
                line: line::pong(token.as_deref()),
            }],
            ClientCommand::Exit { .. } => {
                let mut out = self.disconnect(peer);
                out.push(Outbound::Close { peer });
                out
            }
            // The two battle commands are answered rather than dropped, because
            // a client that sends one before its login has landed is left with a
            // room that has its socket, no battle, and nothing said about either
            // (issue #1587). Every other command is a client talking to itself
            // and costs nothing to ignore.
            ClientCommand::OpenBattle { .. } if self.name_of(peer).is_none() => {
                vec![Outbound::To {
                    peer,
                    line: line::open_battle_failed("you are not logged in yet"),
                }]
            }
            ClientCommand::JoinBattle { .. } if self.name_of(peer).is_none() => {
                vec![Outbound::To {
                    peer,
                    line: line::join_battle_failed("you are not logged in yet"),
                }]
            }
            _ if self.name_of(peer).is_none() => vec![],
            ClientCommand::OpenBattle {
                key,
                port,
                max_players,
                modhash,
                maphash,
                engine,
                version,
                map,
                title,
                modname,
                ..
            } => self.open_battle(
                peer,
                OpenedBy {
                    key,
                    port,
                    max_players,
                    modhash: modhash as i32,
                    maphash: maphash as i32,
                    engine,
                    version,
                    map,
                    title,
                    modname,
                },
            ),
            ClientCommand::JoinBattle {
                id,
                key,
                script_password,
            } => self.join_battle(peer, id, key, script_password),
            ClientCommand::LeaveBattle => {
                let name = self.name_of(peer).unwrap_or_default();
                // The host leaving closes the battle for everybody in it.
                let closes = self.is_host(peer);
                for (player, stored) in &mut self.script_passwords {
                    stored.left |= closes || *player == name;
                }
                self.leave_battle(peer, &name)
            }
            ClientCommand::JoinBattleAccept { username } => self.approve_join(peer, &username),
            ClientCommand::JoinBattleDeny { username, reason } => {
                self.refuse_join(peer, &username, reason)
            }
            ClientCommand::MyStatus { status } => self.my_status(peer, status),
            ClientCommand::MyBattleStatus {
                battle_status,
                team_color,
            } => self.my_battle_status(peer, battle_status, team_color),
            ClientCommand::UpdateBattleInfo {
                spectator_count,
                locked,
                maphash,
                map,
            } => self.update_battle_info(peer, spectator_count, locked, maphash as i32, map),
            ClientCommand::AddBot {
                name,
                battle_status,
                team_color,
                ai_dll,
            } => self.add_bot(peer, name, battle_status, team_color as u32, ai_dll),
            ClientCommand::UpdateBot {
                name,
                battle_status,
                team_color,
            } => self.update_bot(peer, name, battle_status, team_color as u32),
            ClientCommand::RemoveBot { name } => self.remove_bot(peer, name),
            ClientCommand::AddStartRect {
                ally,
                left,
                top,
                right,
                bottom,
            } => self.host_only(peer, |room| {
                let rect = StartRect {
                    left,
                    top,
                    right,
                    bottom,
                };
                room.battle.as_mut()?.start_rects.insert(ally, rect);
                Some(vec![Outbound::All {
                    line: line::add_start_rect(ally, left, top, right, bottom),
                }])
            }),
            ClientCommand::RemoveStartRect { ally } => self.host_only(peer, |room| {
                room.battle.as_mut()?.start_rects.remove(&ally);
                Some(vec![Outbound::All {
                    line: line::remove_start_rect(ally),
                }])
            }),
            ClientCommand::SetScriptTags { tags } => self.host_only(peer, |room| {
                let battle = room.battle.as_mut()?;
                let changed: BTreeMap<String, String> = tags.into_iter().collect();
                if changed.is_empty() {
                    return None;
                }
                battle.script_tags.extend(changed.clone());
                Some(
                    line::set_script_tags(&changed)
                        .into_iter()
                        .map(|line| Outbound::All { line })
                        .collect(),
                )
            }),
            ClientCommand::RemoveScriptTags { tags } => self.host_only(peer, |room| {
                let battle = room.battle.as_mut()?;
                if tags.is_empty() {
                    return None;
                }
                for k in &tags {
                    battle.script_tags.remove(k);
                }
                let refs: Vec<&str> = tags.iter().map(String::as_str).collect();
                Some(
                    line::remove_script_tags(&refs)
                        .into_iter()
                        .map(|line| Outbound::All { line })
                        .collect(),
                )
            }),
            ClientCommand::SayBattle { message } => self.say_battle(peer, &message, false),
            ClientCommand::SayBattleEx { message } => self.say_battle(peer, &message, true),
            ClientCommand::ForceTeamNo { username, team } => {
                self.force(peer, &username, |m| m.battle_status.team_id = team)
            }
            ClientCommand::ForceAllyNo { username, ally } => {
                self.force(peer, &username, |m| m.battle_status.ally = ally)
            }
            ClientCommand::ForceSpectatorMode { username } => {
                self.force(peer, &username, |m| m.battle_status.mode = false)
            }
            ClientCommand::ForceTeamColor {
                username,
                team_color,
            } => self.force(peer, &username, |m| m.team_color = team_color as u32),
            ClientCommand::KickFromBattle { username } => self.kick(peer, &username),
            ClientCommand::Ring { username } => self.ring(peer, &username),
            // Everything else is a command a room has no answer for: the friend
            // and ignore lists our own client fires on login, the channel
            // directory, a registration attempt. Silence is the right answer.
            // `FAILED` would pop a toast on a client that did nothing wrong.
            _ => vec![],
        }
    }

    /// Accept or refuse a login, and on acceptance stream the room's state.
    ///
    /// A room has no accounts, so the name a client presents is the whole of its
    /// identity. Two peers under one name would have one member entry between
    /// them, so the second is refused. The refusal carries a name that is free, so
    /// the person reading it has something to do about it rather than a dead end.
    /// The host's name is the exception, and also needs the room's own key: see
    /// [`RoomConfig::host_key_hash`].
    ///
    /// A name is never taken off a live connection. Letting a second login evict
    /// the first would hand anybody a way to throw anybody else out by typing
    /// their name. A player whose socket died instead of closing waits for the
    /// idle sweep, and their seat is waiting for them when they get back in: see
    /// [`RoomState::seats`].
    fn login(
        &mut self,
        peer: PeerId,
        username: String,
        password_hash: &str,
        agent: String,
    ) -> Vec<Outbound> {
        if self.name_of(peer).is_some() {
            return vec![];
        }
        // A space splits it across two fields of ADDUSER, a tab splits the
        // BATTLEOPENED sentence it hosts. Neither survives the trip.
        if username.is_empty() || username.chars().any(char::is_whitespace) {
            return self.deny(peer, "that name has whitespace in it");
        }
        let is_host = username == self.config.host && password_hash == self.config.host_key_hash;
        if !is_host {
            if has_unseen_character(&username) {
                return self.deny(peer, "that name has a character in it that cannot be seen");
            }
            // The host's name is the host's for as long as the room is up, so it
            // is in use for everybody else whether or not the host is connected.
            if self.is_hosts_name(&username) {
                return self.deny_name_in_use(peer, &username);
            }
        }
        if let Some(holder) = self.peer_named(&username) {
            // Any other name would be a new player's, which a locked battle
            // turns away.
            if self.peers[&holder].member.is_some()
                && self.battle.as_ref().is_some_and(|b| b.locked)
            {
                return self.deny(
                    peer,
                    "that name is still in this room. If it is yours, try again in two minutes",
                );
            }
            return self.deny_name_in_use(peer, &username);
        }
        if self.kicked.contains(&username) {
            return self.deny(peer, &kick_reason(&self.config.host));
        }

        let entry = self.peers.get_mut(&peer).expect("peer checked by caller");
        entry.name = Some(username.clone());
        entry.agent = agent.clone();

        let mut out = vec![Outbound::To {
            peer,
            line: line::accepted(&username),
        }];
        // The whole roster, this peer included, then any status that is not the
        // default: somebody arriving after the host went ingame has to see that.
        for (id, p) in &self.peers {
            let Some(name) = &p.name else { continue };
            out.push(Outbound::To {
                peer,
                line: line::add_user(name, "??", &id.to_string(), &p.agent),
            });
            if p.status != ClientStatus::default() {
                out.push(Outbound::To {
                    peer,
                    line: line::client_status(name, p.status),
                });
            }
        }
        if let Some(b) = &self.battle {
            out.push(Outbound::To {
                peer,
                line: line::battle_opened(&self.announcement(b)),
            });
        }
        // Nothing else marks the client ready, and it has no timeout to fall back
        // on: omit this and the joiner hangs with no error.
        out.push(Outbound::To {
            peer,
            line: line::login_info_end(),
        });
        out.push(Outbound::AllExcept {
            peer,
            line: line::add_user(&username, "??", &peer.to_string(), &agent),
        });
        out
    }

    /// Whether a name reads the same as the host's.
    fn is_hosts_name(&self, name: &str) -> bool {
        folded(name) == folded(&self.config.host)
    }

    /// Refuse a name that is in use, and offer one that is free.
    fn deny_name_in_use(&mut self, peer: PeerId, username: &str) -> Vec<Outbound> {
        let free = self.suggest_name(username);
        self.deny(
            peer,
            &format!("that name is already in this room, try {free}"),
        )
    }

    /// A free name near the one somebody asked for: the same name with a number
    /// on the end, counting up until one nobody holds.
    ///
    /// Trailing digits are stripped first, so a second attempt by `alice2` offers
    /// `alice3` rather than `alice22`. Kicked names and the host's are skipped,
    /// because suggesting one would send the reader straight into a second
    /// refusal.
    fn suggest_name(&self, taken: &str) -> String {
        let stem = taken.trim_end_matches(|c: char| c.is_ascii_digit());
        let stem = if stem.is_empty() { taken } else { stem };
        // Terminates: every step rules out one name, and the room holds a finite
        // number of them.
        let mut n = 2u32;
        loop {
            let candidate = format!("{stem}{n}");
            if self.peer_named(&candidate).is_none()
                && !self.kicked.contains(&candidate)
                && !self.is_hosts_name(&candidate)
            {
                return candidate;
            }
            n += 1;
        }
    }

    fn deny(&mut self, peer: PeerId, reason: &str) -> Vec<Outbound> {
        vec![
            Outbound::To {
                peer,
                line: line::denied(reason),
            },
            Outbound::Close { peer },
        ]
    }

    /// Open the host's battle. One room, one battle, one founder.
    fn open_battle(&mut self, peer: PeerId, opened: OpenedBy) -> Vec<Outbound> {
        let name = self.name_of(peer).unwrap_or_default();
        if name != self.config.host {
            return vec![Outbound::To {
                peer,
                line: line::open_battle_failed("only the host can open a battle here"),
            }];
        }
        if self.battle.is_some() {
            return vec![Outbound::To {
                peer,
                line: line::open_battle_failed("this room already has a battle"),
            }];
        }
        let id = self.next_battle_id;
        self.next_battle_id += 1;
        let battle = RoomBattle {
            id,
            founder: name,
            channel: format!("__battle__{id}"),
            key: opened.key,
            port: opened.port,
            max_players: opened.max_players,
            modhash: opened.modhash,
            maphash: opened.maphash,
            engine: opened.engine,
            version: opened.version,
            map: opened.map,
            title: opened.title,
            modname: opened.modname,
            locked: false,
            spectator_count: 0,
            script_tags: BTreeMap::new(),
            start_rects: BTreeMap::new(),
            bots: BTreeMap::new(),
        };
        // A client seeds the founder as a member off BATTLEOPENED alone, so the
        // host is in their own battle without a JOINEDBATTLE.
        if let Some(p) = self.peers.get_mut(&peer) {
            p.member = Some(MemberStatus::default());
        }
        let announcement = self.announcement(&battle);
        let port = battle.port;
        self.battle = Some(battle);
        vec![
            // The battle has to exist on the client before its own acknowledgement
            // names it, so the broadcast goes first.
            Outbound::All {
                line: line::battle_opened(&announcement),
            },
            Outbound::To {
                peer,
                line: line::open_battle(id),
            },
            Outbound::To {
                peer,
                line: line::host_port(port),
            },
            Outbound::To {
                peer,
                line: line::request_battle_status(),
            },
        ]
    }

    /// Let a peer into the battle, or say why not.
    fn join_battle(
        &mut self,
        peer: PeerId,
        id: u32,
        key: Option<String>,
        script_password: Option<String>,
    ) -> Vec<Outbound> {
        let refuse = |reason: &str| {
            vec![Outbound::To {
                peer,
                line: line::join_battle_failed(reason),
            }]
        };
        let name = self.name_of(peer).unwrap_or_default();
        let seats = self.members().len() as u32;
        let Some(battle) = &self.battle else {
            return refuse("this room has no battle open");
        };
        if battle.id != id {
            return refuse("this room has no battle with that id");
        }
        if self.peers[&peer].member.is_some() {
            return refuse("you are already in this battle");
        }
        if self.kicked.contains(&name) {
            return refuse(&kick_reason(&self.config.host));
        }
        // Answered once, answered for good. Queueing this again would put the
        // same name back in front of a host who has already said no, with
        // nothing on that prompt able to end it.
        if self.refused.contains(&name) {
            return refuse(REFUSED_REASON);
        }
        // Two refusals rather than one, because they ask for different things: a
        // joiner who sent nothing has to be told there is a password at all, and
        // a joiner who sent one has to be told to try again. An open room takes
        // whatever it is handed, including a password nobody asked for.
        match (battle.key.as_deref(), key.as_deref()) {
            (Some(_), None) => return refuse("this room needs a password"),
            (Some(want), Some(got)) if want != got => return refuse("wrong room password"),
            _ => {}
        }
        // Already waiting for the host, so there is one request to answer and not
        // two. The new script password replaces the old, as it does for a player
        // who reconnects.
        if let Some(waiting) = self.pending.iter_mut().find(|p| p.peer == peer) {
            waiting.script_password = script_password;
            return vec![];
        }
        // The lock is for new players. A name with a saved seat was playing here
        // when its connection dropped, so it is let back in.
        if battle.locked && !self.seats.contains_key(&name) {
            return refuse("this room is locked");
        }
        if seats >= battle.max_players {
            return refuse("this room is full");
        }
        if self.config.approve_joins && name != battle.founder {
            self.pending.push(PendingJoin {
                peer,
                name,
                script_password,
            });
            return vec![];
        }
        self.admit(peer, script_password)
    }

    /// The host approves a queued join.
    fn approve_join(&mut self, peer: PeerId, username: &str) -> Vec<Outbound> {
        let Some(waiting) = self.take_pending(peer, username) else {
            return vec![];
        };
        // Seats may have filled while this one waited. The name is not added to
        // `refused`, because the host said yes and a seat may come free.
        let seats = self.members().len() as u32;
        if self.battle.as_ref().is_some_and(|b| seats >= b.max_players) {
            return vec![Outbound::To {
                peer: waiting.peer,
                line: line::join_battle_failed("this room is full"),
            }];
        }
        self.admit(waiting.peer, waiting.script_password)
    }

    /// The host turns a queued join away, with a reason they see verbatim.
    ///
    /// The name is refused for as long as the battle is open, so the answer is
    /// to the person rather than to the one join they happened to send. They
    /// keep their connection: see [`REFUSED_REASON`].
    fn refuse_join(
        &mut self,
        peer: PeerId,
        username: &str,
        reason: Option<String>,
    ) -> Vec<Outbound> {
        let Some(waiting) = self.take_pending(peer, username) else {
            return vec![];
        };
        self.refused.insert(waiting.name.clone());
        vec![Outbound::To {
            peer: waiting.peer,
            line: line::join_battle_failed(
                &reason.unwrap_or_else(|| "the host turned you away".to_string()),
            ),
        }]
    }

    /// Pull a queued join off the list, if the asker is the host.
    fn take_pending(&mut self, peer: PeerId, username: &str) -> Option<PendingJoin> {
        if !self.is_host(peer) {
            return None;
        }
        let idx = self.pending.iter().position(|p| p.name == username)?;
        Some(self.pending.remove(idx))
    }

    /// Put a peer in the battle and bring them up to date.
    ///
    /// Every line after the first depends on the first: they either carry no
    /// battle id, or they name a member the joiner has not been told about yet.
    ///
    /// # Reclaiming a seat
    ///
    /// A name with a seat waiting for it (see [`RoomState::seats`]) gets that
    /// seat back, announced to the room, and is *not* asked for one. The two are
    /// alternatives, not a sequence.
    ///
    /// # Seating a fresh joiner
    ///
    /// Nobody reclaiming a seat is put on the next free team and the next free
    /// ally, the way a SPADS host seats a newcomer, so a two-player game is
    /// playable without either person touching the seat controls (issue #2735).
    /// Picked here, inside the one command that admits them, so two joins
    /// arriving together cannot both land on the same free seat.
    ///
    /// Skipped while the host is already in-game: that join is "watch live"
    /// (`BattleRow.tsx`), not a fresh player, and a battle already running takes
    /// no more of them.
    ///
    /// `REQUESTBATTLESTATUS` is answered by the client's connection task out of
    /// whatever it has folded so far, and a client that has just reconnected, or
    /// just joined, has folded nothing of its own. Ask it before telling it and
    /// the answer is the spectator default, which comes back as a
    /// `MYBATTLESTATUS` that overwrites the seat we had just handed back or
    /// assigned. Ask it after and the answer happens to be right. Measured on
    /// the wire, both ways round. Not asking is the version that does not depend
    /// on which line the client reads first.
    fn admit(&mut self, peer: PeerId, script_password: Option<String>) -> Vec<Outbound> {
        let (Some(name), Some(battle)) = (self.name_of(peer), self.battle.as_ref()) else {
            return vec![];
        };
        let (id, channel, modhash) = (battle.id, battle.channel.clone(), battle.modhash);
        let existing = self.members();

        let mut out = vec![Outbound::To {
            peer,
            line: line::join_battle(id, modhash, Some(&channel)),
        }];
        // Who is already here. A status line naming somebody the joiner has never
        // been told about is filed under no battle at all and lost.
        for (member, status) in &existing {
            out.push(Outbound::To {
                peer,
                line: line::joined_battle(id, member, None),
            });
            out.push(Outbound::To {
                peer,
                line: line::client_battle_status(member, status.battle_status, status.team_color),
            });
        }
        let battle = self.battle.as_ref().expect("battle checked above");
        for line in line::set_script_tags(&battle.script_tags) {
            out.push(Outbound::To { peer, line });
        }
        for (ally, rect) in &battle.start_rects {
            out.push(Outbound::To {
                peer,
                line: line::add_start_rect(*ally, rect.left, rect.top, rect.right, rect.bottom),
            });
        }
        for bot in battle.bots.values() {
            out.push(Outbound::To {
                peer,
                line: line::add_bot(
                    id,
                    &bot.name,
                    &bot.owner,
                    bot.battle_status,
                    bot.team_color,
                    &bot.ai_dll,
                ),
            });
        }
        out.push(Outbound::To {
            peer,
            line: line::update_battle_info(
                id,
                battle.spectator_count,
                battle.locked,
                battle.maphash,
                &battle.map,
            ),
        });

        let reclaimed = self.seats.remove(&name);
        let host_ingame = self
            .peer_named(&self.config.host)
            .and_then(|p| self.peers.get(&p))
            .is_some_and(|p| p.status.ingame);
        let script_password = self.script_password_for(peer, &name, script_password, host_ingame);
        let assigned =
            (reclaimed.is_none() && !host_ingame).then(|| self.next_free_seat(&existing));
        let (battle_status, team_color) = match (&reclaimed, &assigned) {
            (Some(seat), _) => (seat.battle_status, seat.team_color),
            (None, Some(seat)) => (*seat, 0),
            (None, None) => (BattleStatus::default(), 0),
        };
        self.peers.get_mut(&peer).expect("peer exists").member = Some(MemberStatus {
            battle_status,
            team_color,
            script_password: script_password.clone(),
        });

        // The room learns of the newcomer. The host is told their script password,
        // because the start script it writes holds it, and so is the newcomer,
        // because their engine has to send the same one. A client reads its own
        // off this line alone and not off the join it sent. Nobody else is told.
        let host = self.peer_named(&self.config.host);
        for (to, _) in self.peers.iter().filter(|(_, p)| p.name.is_some()) {
            let told = *to == peer || Some(*to) == host;
            out.push(Outbound::To {
                peer: *to,
                line: line::joined_battle(id, &name, script_password.as_deref().filter(|_| told)),
            });
        }
        if reclaimed.is_some() || assigned.is_some() {
            // The seat they dropped with, or the seat just assigned, given back
            // and said out loud, so their own room and everybody else's agree
            // without anybody being asked.
            out.push(Outbound::All {
                line: line::client_battle_status(&name, battle_status, team_color),
            });
        } else {
            // Their team, ally and colour come back as MYBATTLESTATUS, which the
            // room then broadcasts. Without the prompt they sit at the default:
            // the "watch live" path this is, and a spectator is the right
            // starting point for it.
            out.push(Outbound::To {
                peer,
                line: line::request_battle_status(),
            });
        }
        out
    }

    /// The script password `name` plays under: the one the room has for them, or
    /// else the one they sent, which it keeps. See
    /// [`RoomState::script_passwords`].
    ///
    /// The host counts as in game only once the engine is up, which is after the
    /// script was written. So a player who leaves and joins again on the same
    /// connection keeps their password even when no game seems to be running.
    ///
    /// `None` when they sent none the start script can hold, or when
    /// [`MAX_SCRIPT_PASSWORDS`] are kept already. The host's engine then lets
    /// them in without one.
    fn script_password_for(
        &mut self,
        peer: PeerId,
        name: &str,
        sent: Option<String>,
        host_ingame: bool,
    ) -> Option<String> {
        if !host_ingame {
            let kept = &mut self.script_passwords;
            if kept.get(name).is_some_and(|s| s.left && s.peer != peer) {
                kept.remove(name);
            }
            if kept.len() >= MAX_SCRIPT_PASSWORDS {
                kept.retain(|_, s| !s.left || self.peers.contains_key(&s.peer));
            }
        }
        if let Some(stored) = self.script_passwords.get_mut(name) {
            stored.left = false;
            stored.peer = peer;
            return Some(stored.password.clone());
        }
        let password = sent.filter(|sent| fits_start_script(sent))?;
        if self.script_passwords.len() >= MAX_SCRIPT_PASSWORDS {
            return None;
        }
        self.script_passwords.insert(
            name.to_string(),
            ScriptPassword {
                password: password.clone(),
                peer,
                left: false,
            },
        );
        Some(password)
    }

    /// The next free team and the next free ally for a fresh joiner, picked
    /// independently so team 2 does not imply ally B. `existing` is the roster
    /// before this join, so the newcomer is never counted as their own
    /// competition for a seat.
    ///
    /// The exception is a room set up as the host against bots, which is a
    /// player on one ally and a bot on another. The joiner is there to help, so
    /// they take the host's ally on a team of their own (issue #3413).
    ///
    /// A bot occupies a seat as surely as a player does, so both feed the same
    /// used sets: a two-player game with a bot already on team 2 must not seat
    /// the second joiner on top of it.
    ///
    /// Team and ally are 4-bit wire fields (0-15, see [`BattleStatus`]), so the
    /// search is bounded rather than run over all of `u8`. A room this full
    /// falls back to seat 15, which collides rather than panics: a real host
    /// caps `max_players` long before every slot is spoken for.
    fn next_free_seat(&self, existing: &HashMap<String, MemberStatus>) -> BattleStatus {
        let mut used_teams = BTreeSet::new();
        let mut used_allies = BTreeSet::new();
        for member in existing.values() {
            used_teams.insert(member.battle_status.team_id);
            used_allies.insert(member.battle_status.ally);
        }
        for bot in self.battle.iter().flat_map(|b| b.bots.values()) {
            used_teams.insert(bot.battle_status.team_id);
            used_allies.insert(bot.battle_status.ally);
        }
        let first_free = |used: &BTreeSet<u8>| (0..=15u8).find(|i| !used.contains(i)).unwrap_or(15);
        let host_ally = existing
            .get(&self.config.host)
            .filter(|m| m.battle_status.mode)
            .map(|m| m.battle_status.ally);
        let bot_against_host = host_ally.is_some_and(|ally| {
            self.battle
                .iter()
                .flat_map(|b| b.bots.values())
                .any(|bot| bot.battle_status.ally != ally)
        });
        BattleStatus {
            mode: true,
            team_id: first_free(&used_teams),
            ally: host_ally
                .filter(|_| bot_against_host)
                .unwrap_or_else(|| first_free(&used_allies)),
            ..default_battle_status()
        }
    }

    /// Take a peer out of the battle, closing it if they founded it.
    fn leave_battle(&mut self, peer: PeerId, name: &str) -> Vec<Outbound> {
        self.pending.retain(|p| p.peer != peer);
        let was_member = self
            .peers
            .get_mut(&peer)
            .is_some_and(|p| p.member.take().is_some());
        if !was_member {
            return vec![];
        }
        let Some(battle) = &self.battle else {
            return vec![];
        };
        let id = battle.id;
        if battle.founder == name {
            // The founder left, so the battle goes with them. A client clears its
            // current battle off BATTLECLOSED, so nobody needs a LEFTBATTLE too.
            self.battle = None;
            self.pending.clear();
            // Seats belong to a battle, not to the room. The next battle the host
            // opens has its own map and its own teams, so an old seat in it would
            // be a team nobody picked. A refusal is scoped the same way: it was
            // an answer about this game.
            self.seats.clear();
            self.refused.clear();
            for p in self.peers.values_mut() {
                p.member = None;
            }
            return vec![Outbound::All {
                line: line::battle_closed(id),
            }];
        }
        let owned: Vec<String> = battle
            .bots
            .values()
            .filter(|b| b.owner == name)
            .map(|b| b.name.clone())
            .collect();
        let battle = self.battle.as_mut().expect("battle checked above");
        for bot in &owned {
            battle.bots.remove(bot);
        }
        let mut out: Vec<Outbound> = owned
            .iter()
            .map(|bot| Outbound::All {
                line: line::remove_bot(id, bot),
            })
            .collect();
        out.push(Outbound::All {
            line: line::left_battle(id, name),
        });
        out
    }

    /// A client status push. The host's is how a match starts: every joiner's
    /// battle room launches the engine when the host's ingame bit goes up.
    fn my_status(&mut self, peer: PeerId, status: i32) -> Vec<Outbound> {
        let status = ClientStatus::from_int(status);
        let Some(p) = self.peers.get_mut(&peer) else {
            return vec![];
        };
        // The rest of the field is the server's to give, and a room gives none
        // of it.
        p.status.ingame = status.ingame;
        p.status.away = status.away;
        let status = p.status;
        let Some(name) = p.name.clone() else {
            return vec![];
        };
        vec![Outbound::All {
            line: line::client_status(&name, status),
        }]
    }

    fn my_battle_status(&mut self, peer: PeerId, status: i32, color: i64) -> Vec<Outbound> {
        let status = BattleStatus::from_int(status);
        let color = color as u32;
        let Some(p) = self.peers.get_mut(&peer) else {
            return vec![];
        };
        let (Some(name), Some(member)) = (p.name.clone(), p.member.as_mut()) else {
            return vec![];
        };
        member.battle_status = status;
        member.team_color = color;
        vec![Outbound::All {
            line: line::client_battle_status(&name, status, color),
        }]
    }

    fn update_battle_info(
        &mut self,
        peer: PeerId,
        spectator_count: u32,
        locked: bool,
        maphash: i32,
        map: String,
    ) -> Vec<Outbound> {
        self.host_only(peer, |room| {
            let battle = room.battle.as_mut()?;
            battle.spectator_count = spectator_count;
            battle.locked = locked;
            battle.maphash = maphash;
            battle.map = map.clone();
            Some(vec![Outbound::All {
                line: line::update_battle_info(battle.id, spectator_count, locked, maphash, &map),
            }])
        })
    }

    fn add_bot(
        &mut self,
        peer: PeerId,
        name: String,
        battle_status: i32,
        team_color: u32,
        ai_dll: String,
    ) -> Vec<Outbound> {
        let Some(owner) = self.name_of(peer) else {
            return vec![];
        };
        if self.peers[&peer].member.is_none() || name.chars().any(char::is_whitespace) {
            return vec![];
        }
        let Some(battle) = self.battle.as_mut() else {
            return vec![];
        };
        if battle.bots.contains_key(&name) {
            return vec![];
        }
        let bot = Bot {
            name: name.clone(),
            owner,
            ai_dll,
            battle_status: BattleStatus::from_int(battle_status),
            team_color,
        };
        let line = line::add_bot(
            battle.id,
            &bot.name,
            &bot.owner,
            bot.battle_status,
            bot.team_color,
            &bot.ai_dll,
        );
        battle.bots.insert(name, bot);
        vec![Outbound::All { line }]
    }

    fn update_bot(
        &mut self,
        peer: PeerId,
        name: String,
        battle_status: i32,
        team_color: u32,
    ) -> Vec<Outbound> {
        let (Some(who), is_host) = (self.name_of(peer), self.is_host(peer)) else {
            return vec![];
        };
        let Some(battle) = self.battle.as_mut() else {
            return vec![];
        };
        let Some(bot) = battle.bots.get_mut(&name) else {
            return vec![];
        };
        if bot.owner != who && !is_host {
            return vec![];
        }
        bot.battle_status = BattleStatus::from_int(battle_status);
        bot.team_color = team_color;
        vec![Outbound::All {
            line: line::update_bot(battle.id, &name, bot.battle_status, bot.team_color),
        }]
    }

    fn remove_bot(&mut self, peer: PeerId, name: String) -> Vec<Outbound> {
        let (Some(who), is_host) = (self.name_of(peer), self.is_host(peer)) else {
            return vec![];
        };
        let Some(battle) = self.battle.as_mut() else {
            return vec![];
        };
        let Some(bot) = battle.bots.get(&name) else {
            return vec![];
        };
        if bot.owner != who && !is_host {
            return vec![];
        }
        battle.bots.remove(&name);
        vec![Outbound::All {
            line: line::remove_bot(battle.id, &name),
        }]
    }

    fn say_battle(&mut self, peer: PeerId, message: &str, action: bool) -> Vec<Outbound> {
        let Some(name) = self.name_of(peer) else {
            return vec![];
        };
        if self.peers[&peer].member.is_none() {
            return vec![];
        }
        let line = if action {
            line::said_battle_ex(&name, message)
        } else {
            line::said_battle(&name, message)
        };
        vec![Outbound::All { line }]
    }

    /// A host power over somebody else's seat: their team, ally, colour, or being
    /// put back in the stands.
    fn force(
        &mut self,
        peer: PeerId,
        username: &str,
        change: impl FnOnce(&mut MemberStatus),
    ) -> Vec<Outbound> {
        if !self.is_host(peer) {
            return vec![];
        }
        let Some(target) = self.peer_named(username) else {
            return vec![];
        };
        let Some(member) = self.peers.get_mut(&target).and_then(|p| p.member.as_mut()) else {
            return vec![];
        };
        change(member);
        let (status, color) = (member.battle_status, member.team_color);
        vec![Outbound::All {
            line: line::client_battle_status(username, status, color),
        }]
    }

    /// Throw somebody out of the battle and keep them out for the rest of the
    /// room's life. A kick anyone can undo by reconnecting is not a kick.
    ///
    /// The name is blocked whether or not anybody is here under it, so a host who
    /// kicks somebody in the second between their socket dying and their reconnect
    /// still gets a kick rather than nothing.
    ///
    /// The person kicked is told before their socket goes. A window that empties
    /// itself and then disconnects with nothing said is indistinguishable from the
    /// host's machine going down, and the reason they read here is the same one
    /// their next login attempt is refused with.
    fn kick(&mut self, peer: PeerId, username: &str) -> Vec<Outbound> {
        if !self.is_host(peer) || username == self.config.host {
            return vec![];
        }
        self.kicked.insert(username.to_string());
        self.script_passwords.remove(username);
        let Some(target) = self.peer_named(username) else {
            return vec![];
        };
        let mut out = self.leave_battle(target, username);
        out.push(Outbound::To {
            peer: target,
            line: line::server_msg(&kick_reason(&self.config.host)),
        });
        out.push(Outbound::Close { peer: target });
        out
    }

    /// Ring somebody in the battle. The host may ring any member and a member
    /// may ring the host, which is the rule uberserver holds a `RING` to.
    fn ring(&mut self, peer: PeerId, username: &str) -> Vec<Outbound> {
        let Some(name) = self.name_of(peer) else {
            return vec![];
        };
        if self.peers[&peer].member.is_none() {
            return vec![];
        }
        if !self.is_host(peer) && username != self.config.host {
            return vec![];
        }
        let Some(target) = self.peer_named(username) else {
            return vec![];
        };
        if self.peers[&target].member.is_none() {
            return vec![];
        }
        vec![Outbound::To {
            peer: target,
            line: line::ring(&name),
        }]
    }

    /// Run a change only the host may make.
    fn host_only(
        &mut self,
        peer: PeerId,
        change: impl FnOnce(&mut Self) -> Option<Vec<Outbound>>,
    ) -> Vec<Outbound> {
        if !self.is_host(peer) {
            return vec![];
        }
        change(self).unwrap_or_default()
    }

    fn is_host(&self, peer: PeerId) -> bool {
        self.name_of(peer).as_deref() == Some(self.config.host.as_str())
    }

    fn name_of(&self, peer: PeerId) -> Option<String> {
        self.peers.get(&peer).and_then(|p| p.name.clone())
    }

    fn peer_named(&self, name: &str) -> Option<PeerId> {
        self.peers
            .iter()
            .find(|(_, p)| p.name.as_deref() == Some(name))
            .map(|(id, _)| *id)
    }

    /// The battle's members, by the name the roster shows them under.
    fn members(&self) -> HashMap<String, MemberStatus> {
        self.peers
            .values()
            .filter_map(|p| Some((p.name.clone()?, p.member.clone()?)))
            .collect()
    }

    fn announcement(&self, b: &RoomBattle) -> BattleOpened {
        BattleOpened {
            id: b.id,
            battle_type: 0,
            nat_type: 0,
            host: b.founder.clone(),
            ip: self.config.ip.clone(),
            port: b.port,
            max_players: b.max_players,
            passworded: b.key.is_some(),
            rank: 0,
            maphash: b.maphash,
            engine: b.engine.clone(),
            version: b.version.clone(),
            map: b.map.clone(),
            title: b.title.clone(),
            modname: b.modname.clone(),
            channel: Some(b.channel.clone()),
        }
    }
}

/// The parts of a host's `OPENBATTLE` the room keeps. A struct because ten
/// positional arguments is a field-order accident waiting to happen.
struct OpenedBy {
    key: Option<String>,
    port: u16,
    max_players: u32,
    modhash: i32,
    maphash: i32,
    engine: String,
    version: String,
    map: String,
    title: String,
    modname: String,
}

#[cfg(test)]
mod tests {
    use super::super::client::parse_client_line;
    use super::*;
    use crate::command;
    use crate::status::default_battle_status;

    const ALICE: PeerId = 1;
    const BOB: PeerId = 2;
    const HOST_KEY_HASH: &str = "aGFzaA==";

    fn room(approve_joins: bool) -> RoomState {
        RoomState::new(RoomConfig {
            host: "alice".into(),
            host_key_hash: HOST_KEY_HASH.into(),
            ip: "192.168.0.5".into(),
            approve_joins,
        })
    }

    /// Feed one client line in, as the plugin would after reading a socket.
    fn send(room: &mut RoomState, peer: PeerId, line: &str) -> Vec<Outbound> {
        room.apply(peer, parse_client_line(line))
    }

    /// The lines one peer is due out of a batch.
    fn due(out: &[Outbound], peer: PeerId) -> Vec<&str> {
        out.iter().filter_map(|o| o.line_for(peer)).collect()
    }

    fn open_battle_line() -> String {
        open_battle_line_for(16)
    }

    fn open_battle_line_for(max_players: u32) -> String {
        command::open_battle(
            0,
            0,
            "*",
            8452,
            max_players,
            -1,
            0,
            -1,
            "spring",
            "105.1.1",
            "Red Comet",
            "Tom's LAN game",
            "Beyond All Reason test-1234",
        )
    }

    /// Get a peer through the handshake.
    fn log_in(room: &mut RoomState, peer: PeerId, name: &str) -> Vec<Outbound> {
        log_in_with(room, peer, name, HOST_KEY_HASH)
    }

    fn log_in_with(
        room: &mut RoomState,
        peer: PeerId,
        name: &str,
        password_hash: &str,
    ) -> Vec<Outbound> {
        room.connect(peer);
        send(room, peer, "LISTCOMPFLAGS");
        send(
            room,
            peer,
            &command::login(
                name,
                password_hash,
                "127.0.0.1",
                "Coilbox 0.1",
                "1",
                &["u", "sp"],
            ),
        )
    }

    /// A room with alice hosting a battle and bob in it.
    fn started(approve_joins: bool) -> RoomState {
        let mut room = room(approve_joins);
        log_in(&mut room, ALICE, "alice");
        send(&mut room, ALICE, &open_battle_line());
        log_in(&mut room, BOB, "bob");
        room
    }

    #[test]
    fn the_greeting_and_compflags_are_the_two_lines_a_client_hangs_without() {
        let mut room = room(false);
        let greeting = room.connect(ALICE);
        assert_eq!(due(&greeting, ALICE), ["TASSERVER 0.38 * 8452 0"]);
        let flags = send(&mut room, ALICE, "LISTCOMPFLAGS");
        assert_eq!(due(&flags, ALICE), ["COMPFLAGS u sp"]);
    }

    #[test]
    fn a_login_ends_with_logininfoend() {
        let mut room = room(false);
        let out = log_in(&mut room, ALICE, "alice");
        let lines = due(&out, ALICE);
        assert_eq!(lines.first(), Some(&"ACCEPTED alice"));
        assert_eq!(lines.last(), Some(&"LOGININFOEND"));
        assert!(lines.contains(&"ADDUSER alice ?? 1 Coilbox 0.1"));
    }

    /// A battle command that arrives before the login has landed is answered,
    /// not swallowed. Swallowed, it leaves a host with a room holding their
    /// socket, no battle in it, and nothing said about either (issue #1587).
    #[test]
    fn a_battle_command_before_the_login_is_told_why_it_did_nothing() {
        let mut room = room(false);
        room.connect(ALICE);

        let out = send(&mut room, ALICE, &open_battle_line());
        assert_eq!(
            due(&out, ALICE),
            ["OPENBATTLEFAILED you are not logged in yet"]
        );
        assert!(room.battle_view().is_none());

        let out = send(&mut room, ALICE, "JOINBATTLE 1 * s3cret");
        assert_eq!(
            due(&out, ALICE),
            ["JOINBATTLEFAILED you are not logged in yet"]
        );
    }

    /// Everything else a client fires unprompted is it talking to itself, and a
    /// refusal would pop an error at somebody who did nothing wrong.
    #[test]
    fn other_commands_before_the_login_stay_silent() {
        let mut room = room(false);
        room.connect(ALICE);
        assert!(send(&mut room, ALICE, "MYSTATUS 0").is_empty());
        assert!(send(&mut room, ALICE, "SAYBATTLE hello").is_empty());
    }

    /// The second peer is told about the first, and the first about the second.
    #[test]
    fn the_roster_reaches_both_ways() {
        let mut room = room(false);
        log_in(&mut room, ALICE, "alice");
        let out = log_in(&mut room, BOB, "bob");
        assert!(due(&out, BOB).contains(&"ADDUSER alice ?? 1 Coilbox 0.1"));
        assert_eq!(due(&out, ALICE), ["ADDUSER bob ?? 2 Coilbox 0.1"]);
    }

    /// Two peers under one name would share one member entry, so the room cannot
    /// let both in. The refusal carries a free name, because a room has no
    /// accounts and "pick another" with no suggestion is a dead end.
    #[test]
    fn a_name_already_in_the_room_is_refused_with_one_that_is_free() {
        let mut room = room(false);
        log_in(&mut room, ALICE, "alice");
        let out = log_in(&mut room, BOB, "alice");
        assert_eq!(
            due(&out, BOB),
            ["DENIED that name is already in this room, try alice2"]
        );
        assert!(out.contains(&Outbound::Close { peer: BOB }));
    }

    /// The suggestion has to be free itself, or the reader walks into a second
    /// refusal. Trailing digits are the counter, not part of the name.
    #[test]
    fn the_suggested_name_counts_past_everyone_already_here() {
        let mut room = room(false);
        log_in(&mut room, ALICE, "alice");
        log_in(&mut room, BOB, "alice2");
        log_in(&mut room, 3, "alice3");

        // Somebody typing the original name, and somebody typing a suggestion
        // that has since been taken, both land past the lot of them.
        for typed in ["alice", "alice2", "alice3"] {
            let out = log_in(&mut room, 4, typed);
            assert_eq!(
                due(&out, 4),
                ["DENIED that name is already in this room, try alice4"]
            );
        }

        // A kicked name is not a suggestion: it would be refused in turn.
        send(&mut room, ALICE, &open_battle_line());
        send(&mut room, ALICE, "KICKFROMBATTLE alice4");
        let out = log_in(&mut room, 5, "alice");
        assert_eq!(
            due(&out, 5),
            ["DENIED that name is already in this room, try alice5"]
        );
    }

    /// A space in a name is impossible to send, since the parser splits the login
    /// line on it. A tab is not: it survives parsing and then breaks the tab
    /// block of the BATTLEOPENED this player might go on to host.
    /// The room can hold a dropped player's name until their old connection
    /// times out. In a locked room only that name leads back to their seat, so
    /// they are told to wait for it. A name with no seat to go back to is
    /// answered with a free one as usual.
    #[test]
    fn a_member_returning_early_to_a_locked_room_is_told_to_try_again() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        log_in(&mut room, 3, "carol");
        send(&mut room, ALICE, "UPDATEBATTLEINFO 0 1 -1 Red Comet");
        let out = log_in(&mut room, 4, "bob");
        assert_eq!(
            due(&out, 4),
            ["DENIED that name is still in this room. If it is yours, try again in two minutes"]
        );
        let out = log_in(&mut room, 5, "carol");
        assert_eq!(
            due(&out, 5),
            ["DENIED that name is already in this room, try carol2"]
        );

        send(&mut room, ALICE, "UPDATEBATTLEINFO 0 0 -1 Red Comet");
        let out = log_in(&mut room, 6, "bob");
        assert_eq!(
            due(&out, 6),
            ["DENIED that name is already in this room, try bob2"]
        );
    }

    /// The host's name is in use for as long as the room is up, whether or not
    /// their connection is.
    #[test]
    fn the_hosts_name_is_kept_for_the_hosts_own_client() {
        let guest = crate::password_hash("*");
        let refusal = ["DENIED that name is already in this room, try alice2"];
        let mut room = room(false);

        let out = log_in_with(&mut room, 10, "alice", &guest);
        assert_eq!(due(&out, 10), refusal, "before the host is in");
        assert!(out.contains(&Outbound::Close { peer: 10 }));

        log_in(&mut room, ALICE, "alice");
        send(&mut room, ALICE, &open_battle_line());
        send(&mut room, ALICE, "UPDATEBATTLEINFO 0 1 -1 Red Comet");
        let out = log_in_with(&mut room, 11, "alice", &guest);
        assert_eq!(due(&out, 11), refusal, "while the host is in");

        room.disconnect(ALICE);
        let out = log_in_with(&mut room, 12, "alice", &guest);
        assert_eq!(due(&out, 12), refusal, "while the host is away");
        assert_eq!(room.host_peer(), None);

        // The host's own client gets back in and can host again.
        let out = log_in(&mut room, 13, "alice");
        assert_eq!(due(&out, 13)[0], "ACCEPTED alice");
        send(&mut room, 13, &open_battle_line());
        assert!(room.battle_view().is_some());
    }

    /// Guests have no key, and an older coilbox sends what it always sent.
    #[test]
    fn a_guest_joins_whatever_their_password_slot_holds() {
        let mut room = started(false);
        let older = crate::password_hash("*");
        for (peer, name, hash) in [(3, "carol", older.as_str()), (4, "dave", "anything")] {
            let out = log_in_with(&mut room, peer, name, hash);
            assert_eq!(due(&out, peer)[0], format!("ACCEPTED {name}"));
            let out = send(&mut room, peer, "JOINBATTLE 1 * s3cret");
            assert_eq!(due(&out, peer)[0], "JOINBATTLE 1 -1 __battle__1");
        }
    }

    #[test]
    fn the_suggested_name_is_never_the_hosts() {
        let mut room = RoomState::new(RoomConfig {
            host: "alice2".into(),
            host_key_hash: HOST_KEY_HASH.into(),
            ip: "192.168.0.5".into(),
            approve_joins: false,
        });
        for (peer, asked, offered) in [(3, "alice2", "alice3"), (4, "Alice2", "Alice3")] {
            let out = log_in_with(&mut room, peer, asked, "guest");
            assert_eq!(
                due(&out, peer),
                [format!(
                    "DENIED that name is already in this room, try {offered}"
                )]
            );
        }
    }

    /// Two names that read the same are one name when one of them is the host's.
    #[test]
    fn the_hosts_name_is_in_use_however_its_letters_are_written() {
        for (host, asked) in [
            ("alice", "ALICE"),
            ("[ABC]Zoë", "[abc]ZOË"),
            ("ΑΛΕΞΗΣ", "αλεξης"),
            ("علیرضا", "علی\u{200c}رضا"),
        ] {
            let mut room = RoomState::new(RoomConfig {
                host: host.into(),
                host_key_hash: HOST_KEY_HASH.into(),
                ip: "192.168.0.5".into(),
                approve_joins: false,
            });
            // The key goes with the exact name only.
            let out = log_in(&mut room, 3, asked);
            assert_eq!(
                due(&out, 3),
                [format!(
                    "DENIED that name is already in this room, try {asked}2"
                )]
            );
            let out = log_in(&mut room, ALICE, host);
            assert_eq!(due(&out, ALICE)[0], format!("ACCEPTED {host}"));
        }
    }

    #[test]
    fn a_name_with_a_character_nobody_can_see_is_refused() {
        for name in [
            "bob\u{1}",
            "bob\u{7f}",
            "bob\u{200b}",
            "\u{202e}bob",
            "b\u{200d}ob",
            "bob\u{fe0f}",
            "bob\u{ad}",
            "\u{3164}",
            "علی\u{200c}",
            "علی\u{200c}\u{200c}رضا",
        ] {
            let mut room = room(false);
            let out = log_in(&mut room, BOB, name);
            assert_eq!(
                due(&out, BOB),
                ["DENIED that name has a character in it that cannot be seen"],
                "{name:?}"
            );
        }
    }

    /// Joiners and variant marks are spelling in some languages, and part of
    /// some emoji.
    #[test]
    fn an_ordinary_name_in_any_language_is_let_in() {
        for name in [
            "[ABC]Bob_1",
            "Zoë",
            "Zoe\u{308}",
            "Дмитрий",
            "李小龍",
            "علی\u{200c}رضا",
            "क्\u{200d}षत्रिय",
            "葛\u{e0100}城",
            "Bob❤\u{fe0f}",
            "❤\u{fe0f}\u{200d}🔥",
        ] {
            let mut room = started(false);
            let out = log_in_with(&mut room, 3, name, "guest");
            assert_eq!(due(&out, 3)[0], format!("ACCEPTED {name}"), "{name:?}");
        }
    }

    /// In-game and away are a client's own to say. The room gives nobody a rank,
    /// a moderator's mark or a bot's.
    #[test]
    fn a_status_push_sets_in_game_and_away_and_nothing_else() {
        let mut room = started(false);
        let everything = ClientStatus {
            ingame: true,
            away: true,
            rank: 7,
            access: true,
            bot: true,
        };
        let out = send(&mut room, BOB, &command::my_status(everything));
        assert_eq!(due(&out, ALICE), ["CLIENTSTATUS bob 3"]);

        // Somebody who logs in later hears the same.
        let out = log_in(&mut room, 3, "carol");
        assert!(due(&out, 3).contains(&"CLIENTSTATUS bob 3"));

        let out = send(&mut room, BOB, &command::my_status(ClientStatus::default()));
        assert_eq!(due(&out, ALICE), ["CLIENTSTATUS bob 0"]);
    }

    #[test]
    fn a_name_with_whitespace_in_it_is_refused() {
        let mut room = room(false);
        room.connect(ALICE);
        let out = send(
            &mut room,
            ALICE,
            "LOGIN two\twords aGFzaA== 0 127.0.0.1 Coilbox 0.1",
        );
        assert_eq!(due(&out, ALICE), ["DENIED that name has whitespace in it"]);
    }

    #[test]
    fn only_the_host_opens_the_battle() {
        let mut room = room(false);
        log_in(&mut room, ALICE, "alice");
        log_in(&mut room, BOB, "bob");

        let refused = send(&mut room, BOB, &open_battle_line());
        assert_eq!(
            due(&refused, BOB),
            ["OPENBATTLEFAILED only the host can open a battle here"]
        );
        assert!(room.battle_view().is_none());

        let out = send(&mut room, ALICE, &open_battle_line());
        assert_eq!(
            due(&out, ALICE),
            [
                "BATTLEOPENED 1 0 0 alice 192.168.0.5 8452 16 0 0 -1 spring\t105.1.1\tRed Comet\tTom's LAN game\tBeyond All Reason test-1234\t__battle__1",
                "OPENBATTLE 1",
                "HOSTPORT 8452",
                "REQUESTBATTLESTATUS",
            ]
        );
        // Everybody in the room hears about it, not just the host.
        assert_eq!(due(&out, BOB).len(), 1);

        let second = send(&mut room, ALICE, &open_battle_line());
        assert_eq!(
            due(&second, ALICE),
            ["OPENBATTLEFAILED this room already has a battle"]
        );
    }

    /// A host whose address moves has two audiences, and both have to end up
    /// dialling the same place.
    ///
    /// Bob is already here and was told the old address at login, so he is sent
    /// `BATTLEHOSTMOVED` and nothing else. Carol arrives afterwards and reads
    /// the new address off her own `BATTLEOPENED`, which is the ordinary path
    /// and needs no help. The move is silent when there is nothing to say,
    /// because a room calls this on a timer (issue #2116).
    #[test]
    fn a_room_that_moves_tells_the_people_in_it_and_the_people_who_come_later() {
        const CAROL: PeerId = 3;
        let mut room = started(false);
        assert_eq!(room.ip(), "192.168.0.5");

        let moved = room.set_ip("10.1.2.3".into());
        assert_eq!(due(&moved, BOB), ["BATTLEHOSTMOVED 1 10.1.2.3 8452"]);
        assert_eq!(due(&moved, ALICE), ["BATTLEHOSTMOVED 1 10.1.2.3 8452"]);
        assert_eq!(room.ip(), "10.1.2.3");

        let arriving = log_in(&mut room, CAROL, "carol");
        let opened: Vec<&str> = due(&arriving, CAROL)
            .into_iter()
            .filter(|l| l.starts_with("BATTLEOPENED "))
            .collect();
        assert_eq!(
            opened,
            ["BATTLEOPENED 1 0 0 alice 10.1.2.3 8452 16 0 0 -1 spring\t105.1.1\tRed Comet\tTom's LAN game\tBeyond All Reason test-1234\t__battle__1"]
        );

        assert!(
            room.set_ip("10.1.2.3".into()).is_empty(),
            "a move to the address the room is already on is not a move"
        );
    }

    /// Cutting a unit-restriction list back removes `game/restrict/unit<N>` and
    /// `.../limit<N>` for every unit that goes (#1867), so clearing a hundred is
    /// 200 keys and about 4 KB. A host that hands that over as one line gets it
    /// relayed as lines a lobby server would take, rather than one nobody
    /// promises to read.
    #[test]
    fn a_long_tag_removal_reaches_the_room_in_budgeted_lines() {
        let mut room = started(false);

        let mut keys = Vec::new();
        for i in 0..100 {
            keys.push(format!("game/restrict/unit{i}"));
            keys.push(format!("game/restrict/limit{i}"));
        }
        let one_long_line = format!("REMOVESCRIPTTAGS {}", keys.join(" "));
        assert!(one_long_line.len() > command::SCRIPT_TAG_LINE_BUDGET);

        let out = send(&mut room, ALICE, &one_long_line);
        let lines = due(&out, BOB);
        assert!(lines.len() > 1, "200 keys should not go out as one line");
        for line in &lines {
            let body = line.strip_prefix("REMOVESCRIPTTAGS ").expect("line prefix");
            assert!(
                body.len() <= command::SCRIPT_TAG_LINE_BUDGET,
                "line body of {} exceeds the budget",
                body.len()
            );
        }
        // A key left off the relay stays set on every client but the host, so a
        // restriction the host thinks it cleared still binds the match.
        let relayed: Vec<&str> = lines
            .iter()
            .flat_map(|l| {
                l.strip_prefix("REMOVESCRIPTTAGS ")
                    .expect("line prefix")
                    .split(' ')
            })
            .collect();
        assert_eq!(relayed, keys);
    }

    /// The ordering constraint, checked on the lines a joiner actually receives:
    /// the acknowledgement is what gives them a current battle, and everything
    /// that carries no battle id is dropped in silence without it.
    #[test]
    fn nothing_current_battle_scoped_precedes_the_join_ack() {
        let mut room = started(false);
        send(&mut room, ALICE, "SETSCRIPTTAGS game/startpostype=2");
        send(&mut room, ALICE, "ADDSTARTRECT 0 0 0 50 200");
        send(
            &mut room,
            ALICE,
            &command::add_bot("Barb", BattleStatus::default(), 255, "BARb"),
        );

        let out = send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let lines = due(&out, BOB);
        assert_eq!(lines[0], "JOINBATTLE 1 -1 __battle__1");
        for scoped in ["SETSCRIPTTAGS", "ADDSTARTRECT", "REMOVESTARTRECT"] {
            let first = lines.iter().position(|l| l.starts_with(scoped));
            assert!(
                first.is_none_or(|i| i > 0),
                "{scoped} arrived before the join ack: {lines:?}"
            );
        }
        // The joiner is caught up on what the room already holds, and seated on
        // the next free team and ally rather than asked to pick one: alice and
        // Barb both hold team 0/ally 0, so bob lands on team 1/ally 1.
        assert!(lines.contains(&"SETSCRIPTTAGS game/startpostype=2"));
        assert!(lines.contains(&"ADDSTARTRECT 0 0 0 50 200"));
        assert!(lines.contains(&"ADDBOT 1 Barb alice 0 255 BARb"));
        assert!(lines.contains(&"JOINEDBATTLE 1 alice"));
        let seat = BattleStatus {
            mode: true,
            team_id: 1,
            ally: 1,
            ..default_battle_status()
        };
        assert_eq!(
            lines.last(),
            Some(&format!("CLIENTBATTLESTATUS bob {} 0", seat.to_int()).as_str())
        );
    }

    /// Every fresh joiner lands past the one before, so a third person does not
    /// double up with the second (issue #2735).
    #[test]
    fn successive_joiners_each_land_on_the_next_team_and_ally() {
        let mut room = started(false);

        let bob_seat = BattleStatus {
            mode: true,
            team_id: 1,
            ally: 1,
            ..default_battle_status()
        };
        let out = send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        assert_eq!(
            due(&out, BOB).last(),
            Some(&format!("CLIENTBATTLESTATUS bob {} 0", bob_seat.to_int()).as_str())
        );

        let carol_seat = BattleStatus {
            mode: true,
            team_id: 2,
            ally: 2,
            ..default_battle_status()
        };
        log_in(&mut room, 3, "carol");
        let out = send(&mut room, 3, "JOINBATTLE 1 * s3cret");
        assert_eq!(
            due(&out, 3).last(),
            Some(&format!("CLIENTBATTLESTATUS carol {} 0", carol_seat.to_int()).as_str())
        );
    }

    /// A bot occupies a seat as surely as a player, so a joiner is not seated on
    /// top of one (issue #2735: "Bots added through the room's Add AI control
    /// should follow the same rule").
    #[test]
    fn a_joiner_does_not_land_on_a_bots_seat() {
        let mut room = started(false);
        let bot_seat = BattleStatus {
            mode: true,
            team_id: 1,
            ally: 1,
            ..default_battle_status()
        };
        send(
            &mut room,
            ALICE,
            &command::add_bot("Barb", bot_seat, 255, "BARb"),
        );

        let out = send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let bob_seat = BattleStatus {
            mode: true,
            team_id: 2,
            ally: 2,
            ..default_battle_status()
        };
        assert_eq!(
            due(&out, BOB).last(),
            Some(&format!("CLIENTBATTLESTATUS bob {} 0", bob_seat.to_int()).as_str())
        );
    }

    fn player_seat(team_id: u8, ally: u8) -> BattleStatus {
        BattleStatus {
            mode: true,
            team_id,
            ally,
            ..default_battle_status()
        }
    }

    /// A room hosted from "me against the bots" has the host on one ally and bots
    /// on another. A friend who joins is there to help, so they take the host's
    /// ally on a team of their own (issue #3413).
    #[test]
    fn a_joiner_is_seated_with_the_host_when_bots_are_on_another_ally() {
        let mut room = started(false);
        send(
            &mut room,
            ALICE,
            &command::my_battle_status(player_seat(0, 0), 0),
        );
        for (i, name) in ["Barb1", "Barb2"].into_iter().enumerate() {
            let seat = player_seat(1 + i as u8, 1);
            send(&mut room, ALICE, &command::add_bot(name, seat, 255, "BARb"));
        }

        let out = send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let seat = player_seat(3, 0);
        assert_eq!(
            due(&out, BOB).last(),
            Some(&format!("CLIENTBATTLESTATUS bob {} 0", seat.to_int()).as_str())
        );
    }

    /// With no bot against the host there is no setup to side with, so each joiner
    /// is an opponent as before.
    #[test]
    fn a_joiner_still_takes_the_next_ally_when_no_bot_is_against_the_host() {
        let mut room = started(false);
        send(
            &mut room,
            ALICE,
            &command::my_battle_status(player_seat(0, 0), 0),
        );
        send(
            &mut room,
            ALICE,
            &command::add_bot("Barb", player_seat(1, 0), 255, "BARb"),
        );

        let out = send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let seat = player_seat(2, 1);
        assert_eq!(
            due(&out, BOB).last(),
            Some(&format!("CLIENTBATTLESTATUS bob {} 0", seat.to_int()).as_str())
        );
    }

    /// Joining a battle that is already running is "watch live"
    /// (`BattleRow.tsx`), not a fresh player claiming a seat, so it keeps the
    /// ordinary spectator default and the `REQUESTBATTLESTATUS` round trip.
    #[test]
    fn a_join_while_the_host_is_ingame_is_not_auto_seated() {
        let mut room = started(false);
        send(
            &mut room,
            ALICE,
            &command::my_status(ClientStatus {
                ingame: true,
                ..Default::default()
            }),
        );

        let out = send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        assert_eq!(due(&out, BOB).last(), Some(&"REQUESTBATTLESTATUS"));
        assert_eq!(
            room.battle_view().unwrap().members["bob"].battle_status,
            BattleStatus::default()
        );
    }

    /// The host's start script checks a joiner by their script password, and the
    /// joiner's own script sends it. Everybody else gets the two-field form.
    #[test]
    fn the_host_and_the_joiner_are_told_the_joiners_script_password() {
        const CAROL: PeerId = 3;
        let mut room = started(false);
        log_in(&mut room, CAROL, "carol");
        let out = send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        assert!(due(&out, ALICE).contains(&"JOINEDBATTLE 1 bob s3cret"));
        assert!(due(&out, BOB).contains(&"JOINEDBATTLE 1 bob s3cret"));
        assert!(due(&out, CAROL).contains(&"JOINEDBATTLE 1 bob"));
        assert!(!due(&out, CAROL).iter().any(|line| line.contains("s3cret")));

        // Nor is somebody who comes later told it.
        let out = send(&mut room, CAROL, "JOINBATTLE 1 * hers");
        assert!(due(&out, CAROL).contains(&"JOINEDBATTLE 1 bob"));
        assert!(!due(&out, CAROL).iter().any(|line| line.contains("s3cret")));
        assert!(!due(&out, BOB).iter().any(|line| line.contains("hers")));
        assert_eq!(password_of(&room, "bob").as_deref(), Some("s3cret"));
    }

    fn password_of(room: &RoomState, name: &str) -> Option<String> {
        room.battle_view().unwrap().members[name]
            .script_password
            .clone()
    }

    fn set_ingame(room: &mut RoomState, peer: PeerId, ingame: bool) {
        let status = ClientStatus {
            ingame,
            ..ClientStatus::default()
        };
        send(room, peer, &command::my_status(status));
    }

    /// A coilbox that restarts makes a new password and a running engine still
    /// has the first one, so the first one is what the player is given back.
    #[test]
    fn a_player_who_comes_back_keeps_their_first_script_password() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * first");
        room.disconnect(BOB);
        log_in(&mut room, 3, "bob");
        let out = send(&mut room, 3, "JOINBATTLE 1 * second");
        assert!(due(&out, 3).contains(&"JOINEDBATTLE 1 bob first"));
        assert!(due(&out, ALICE).contains(&"JOINEDBATTLE 1 bob first"));

        // The host's connection breaks during a game, which closes the battle,
        // and the host opens another.
        set_ingame(&mut room, ALICE, true);
        room.disconnect(ALICE);
        log_in(&mut room, 4, "alice");
        send(&mut room, 4, &open_battle_line());
        for (peer, line) in [(3, "JOINBATTLE 2 * third"), (3, "JOINBATTLE 2")] {
            let out = send(&mut room, peer, line);
            assert!(due(&out, 3).contains(&"JOINEDBATTLE 2 bob first"));
            assert!(due(&out, 4).contains(&"JOINEDBATTLE 2 bob first"));
            room.disconnect(3);
            log_in(&mut room, 3, "bob");
        }
    }

    /// Leaving the battle frees the name for the next person, who gets the
    /// password they brought. During a game it stays with the player in the
    /// game, who may be on their way back.
    #[test]
    fn a_name_freed_between_games_takes_a_new_script_password() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * first");
        set_ingame(&mut room, ALICE, true);
        send(&mut room, BOB, "LEAVEBATTLE");
        send(&mut room, BOB, "JOINBATTLE 1 * second");
        assert_eq!(password_of(&room, "bob").as_deref(), Some("first"));

        // Left during the game, and somebody else has the name after it.
        send(&mut room, BOB, "LEAVEBATTLE");
        room.disconnect(BOB);
        set_ingame(&mut room, ALICE, false);
        log_in(&mut room, 3, "bob");
        send(&mut room, 3, "JOINBATTLE 1 * third");
        assert_eq!(password_of(&room, "bob").as_deref(), Some("third"));

        // Left between games, and somebody else has the name again.
        send(&mut room, 3, "LEAVEBATTLE");
        room.disconnect(3);
        log_in(&mut room, 4, "bob");
        send(&mut room, 4, "JOINBATTLE 1 * fourth");
        assert_eq!(password_of(&room, "bob").as_deref(), Some("fourth"));

        // Coming back is not leaving again.
        room.disconnect(4);
        log_in(&mut room, 5, "bob");
        send(&mut room, 5, "JOINBATTLE 1 * fifth");
        assert_eq!(password_of(&room, "bob").as_deref(), Some("fourth"));
    }

    /// The host's script may be written already while the room still has the host
    /// down as not in game, so a player who leaves and joins again on the same
    /// connection keeps what that script has for them.
    #[test]
    fn a_player_who_leaves_and_joins_again_keeps_their_script_password() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * first");
        for sent in ["second", "third"] {
            send(&mut room, BOB, "LEAVEBATTLE");
            send(&mut room, BOB, &format!("JOINBATTLE 1 * {sent}"));
            assert_eq!(password_of(&room, "bob").as_deref(), Some("first"));
        }

        // The same after coming back on another connection.
        room.disconnect(BOB);
        log_in(&mut room, 3, "bob");
        send(&mut room, 3, "JOINBATTLE 1 * fourth");
        send(&mut room, 3, "LEAVEBATTLE");
        // A full room drops what it has for names that are free, and this one is
        // not while its player is still connected.
        for n in 1..MAX_SCRIPT_PASSWORDS {
            let (peer, name) = (100 + n as PeerId, format!("guest{n}"));
            log_in(&mut room, peer, &name);
            send(&mut room, peer, "JOINBATTLE 1 * pw");
            room.disconnect(peer);
        }
        log_in(&mut room, 4, "carol");
        send(&mut room, 4, "JOINBATTLE 1 * hers");
        send(&mut room, 3, "JOINBATTLE 1 * fifth");
        assert_eq!(password_of(&room, "bob").as_deref(), Some("first"));
    }

    /// A host who closes the battle frees every name in it.
    #[test]
    fn a_closed_battle_frees_its_players_names() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * first");
        send(&mut room, ALICE, "LEAVEBATTLE");
        room.disconnect(BOB);
        send(&mut room, ALICE, &open_battle_line());
        log_in(&mut room, 3, "bob");
        send(&mut room, 3, "JOINBATTLE 2 * second");
        assert_eq!(password_of(&room, "bob").as_deref(), Some("second"));
    }

    /// The name cannot come back, so the room keeps nothing for it.
    #[test]
    fn a_kicked_players_script_password_goes_with_them() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * first");
        send(&mut room, ALICE, "KICKFROMBATTLE bob");
        room.disconnect(BOB);
        assert!(room.script_passwords.is_empty());
        let out = log_in(&mut room, 3, "bob");
        assert_eq!(due(&out, 3), ["DENIED alice removed you from this room"]);
    }

    /// The name is matched as it was admitted, so two players never share one.
    #[test]
    fn a_script_password_belongs_to_one_exact_name() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * first");
        log_in(&mut room, 3, "Bob");
        send(&mut room, 3, "JOINBATTLE 1 * hers");
        assert_eq!(password_of(&room, "bob").as_deref(), Some("first"));
        assert_eq!(password_of(&room, "Bob").as_deref(), Some("hers"));
    }

    /// The host's start script has to hold it, so one it could not hold is the
    /// same as none and the player joins without.
    #[test]
    fn a_script_password_the_start_script_cannot_hold_counts_as_none() {
        let long = "a".repeat(MAX_SCRIPT_PASSWORD + 1);
        for unusable in ["a;b", "a\"b", "a{b", "päss", long.as_str()] {
            let mut room = started(false);
            let out = send(&mut room, BOB, &format!("JOINBATTLE 1 * {unusable}"));
            assert_eq!(due(&out, BOB)[0], "JOINBATTLE 1 -1 __battle__1");
            assert!(
                due(&out, ALICE).contains(&"JOINEDBATTLE 1 bob"),
                "{unusable}"
            );
            assert!(due(&out, BOB).contains(&"JOINEDBATTLE 1 bob"), "{unusable}");
            assert_eq!(password_of(&room, "bob"), None);
        }
        let own = "0f8fad5b-d9cb-469f-a165-70867728950e";
        let mut room = started(false);
        send(&mut room, BOB, &format!("JOINBATTLE 1 * {own}"));
        assert_eq!(password_of(&room, "bob").as_deref(), Some(own));
    }

    /// Past the limit a player joins without one, and nobody loses theirs.
    #[test]
    fn a_room_keeps_a_limited_number_of_script_passwords() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * first");
        room.disconnect(BOB);
        let visit = |room: &mut RoomState, n: usize, leaves: bool| {
            let peer = 100 + n as PeerId;
            let name = format!("guest{n}");
            log_in(room, peer, &name);
            send(room, peer, &format!("JOINBATTLE 1 * pw{n}"));
            let password = password_of(room, &name);
            if leaves {
                send(room, peer, "LEAVEBATTLE");
            }
            room.disconnect(peer);
            password
        };
        for n in 1..MAX_SCRIPT_PASSWORDS {
            assert_eq!(visit(&mut room, n, n == 1), Some(format!("pw{n}")));
        }
        // The one who left made space for one more.
        let more = MAX_SCRIPT_PASSWORDS;
        assert_eq!(visit(&mut room, more, false), Some(format!("pw{more}")));
        assert_eq!(visit(&mut room, more + 1, false), None);

        log_in(&mut room, 3, "bob");
        send(&mut room, 3, "JOINBATTLE 1 * second");
        assert_eq!(password_of(&room, "bob").as_deref(), Some("first"));
    }

    /// There is no start message in the protocol. The host going ingame is it.
    #[test]
    fn the_match_starts_when_the_host_goes_ingame() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");

        let ingame = ClientStatus {
            ingame: true,
            ..Default::default()
        };
        let out = send(&mut room, ALICE, &command::my_status(ingame));
        assert_eq!(
            out,
            vec![Outbound::All {
                line: "CLIENTSTATUS alice 1".to_string()
            }]
        );
        assert_eq!(due(&out, BOB), ["CLIENTSTATUS alice 1"]);
    }

    /// Somebody who connects after the match has started still has to see that it
    /// has, or their battle room sits waiting for a launch that already happened.
    #[test]
    fn a_late_arrival_is_told_the_host_is_ingame() {
        let mut room = started(false);
        let ingame = ClientStatus {
            ingame: true,
            ..Default::default()
        };
        send(&mut room, ALICE, &command::my_status(ingame));

        let out = log_in(&mut room, 3, "carol");
        assert!(due(&out, 3).contains(&"CLIENTSTATUS alice 1"));
    }

    /// The plugin has to answer a queued join as the host, and this is the only
    /// thing that tells it which socket that is.
    #[test]
    fn the_host_peer_is_named_once_the_host_has_logged_in() {
        let mut room = room(false);
        assert_eq!(room.host_peer(), None);
        log_in(&mut room, BOB, "bob");
        assert_eq!(room.host_peer(), None, "bob is not the host");
        log_in(&mut room, ALICE, "alice");
        assert_eq!(room.host_peer(), Some(ALICE));
        room.disconnect(ALICE);
        assert_eq!(room.host_peer(), None);
    }

    #[test]
    fn an_approved_join_waits_for_the_host() {
        let mut room = started(true);
        let queued = send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        assert!(queued.is_empty(), "nothing goes out until the host answers");
        assert_eq!(
            room.pending_joins(),
            [PendingJoin {
                peer: BOB,
                name: "bob".into(),
                script_password: Some("s3cret".into()),
            }]
        );

        let out = send(&mut room, ALICE, &command::join_battle_accept("bob"));
        assert_eq!(due(&out, BOB)[0], "JOINBATTLE 1 -1 __battle__1");
        assert!(room.pending_joins().is_empty());
    }

    /// Asking twice is still one person waiting for one answer, and the script
    /// password is the one they asked with last.
    #[test]
    fn a_player_who_asks_twice_waits_once() {
        let mut room = started(true);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let again = send(&mut room, BOB, "JOINBATTLE 1 * fresh-sp");
        assert!(again.is_empty(), "nothing goes out until the host answers");
        assert_eq!(
            room.pending_joins(),
            [PendingJoin {
                peer: BOB,
                name: "bob".into(),
                script_password: Some("fresh-sp".into()),
            }]
        );

        send(&mut room, ALICE, &command::join_battle_accept("bob"));
        assert!(room.pending_joins().is_empty());
        let members = room.battle_view().unwrap().members;
        assert_eq!(members["bob"].script_password.as_deref(), Some("fresh-sp"));
    }

    /// Approving fills a seat like any other join, so it stops at the limit. The
    /// player who did not fit was not turned away by the host, so they may ask
    /// again once there is a seat.
    #[test]
    fn approving_more_players_than_fit_stops_at_the_limit() {
        const CAROL: PeerId = 3;
        let mut room = room(true);
        log_in(&mut room, ALICE, "alice");
        send(&mut room, ALICE, &open_battle_line_for(2));
        log_in(&mut room, BOB, "bob");
        log_in(&mut room, CAROL, "carol");
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        send(&mut room, CAROL, "JOINBATTLE 1 * s3cret");

        send(&mut room, ALICE, &command::join_battle_accept("bob"));
        let out = send(&mut room, ALICE, &command::join_battle_accept("carol"));
        assert_eq!(due(&out, CAROL), ["JOINBATTLEFAILED this room is full"]);
        assert_eq!(room.battle_view().unwrap().members.len(), 2);
        assert!(room.pending_joins().is_empty());

        send(&mut room, BOB, "LEAVEBATTLE");
        send(&mut room, CAROL, "JOINBATTLE 1 * s3cret");
        let out = send(&mut room, ALICE, &command::join_battle_accept("carol"));
        assert_eq!(due(&out, CAROL)[0], "JOINBATTLE 1 -1 __battle__1");
    }

    /// Locking stops new players. Unlocking lets them in again.
    #[test]
    fn a_locked_room_takes_no_new_players() {
        let mut room = started(false);
        send(&mut room, ALICE, "UPDATEBATTLEINFO 0 1 -1 Red Comet");
        let out = send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        assert_eq!(due(&out, BOB), ["JOINBATTLEFAILED this room is locked"]);
        assert_eq!(room.battle_view().unwrap().members.len(), 1);

        send(&mut room, ALICE, "UPDATEBATTLEINFO 0 0 -1 Red Comet");
        let out = send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        assert_eq!(due(&out, BOB)[0], "JOINBATTLE 1 -1 __battle__1");
    }

    /// Somebody whose connection dropped is not a new player, so a lock does not
    /// keep them from their seat. Somebody who left the battle gave theirs up.
    #[test]
    fn a_dropped_player_gets_their_seat_back_in_a_locked_room() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let seat = BattleStatus {
            mode: true,
            ally: 2,
            team_id: 3,
            ..default_battle_status()
        };
        send(&mut room, BOB, &command::my_battle_status(seat, 16_711_680));
        send(&mut room, ALICE, "UPDATEBATTLEINFO 0 1 -1 Red Comet");
        room.disconnect(BOB);

        log_in(&mut room, 3, "bob");
        let out = send(&mut room, 3, "JOINBATTLE 1 * fresh-sp");
        assert_eq!(due(&out, 3)[0], "JOINBATTLE 1 -1 __battle__1");
        let members = room.battle_view().unwrap().members;
        assert_eq!(members["bob"].battle_status, seat);
        assert_eq!(members["bob"].team_color, 16_711_680);

        send(&mut room, 3, "LEAVEBATTLE");
        let out = send(&mut room, 3, "JOINBATTLE 1 * fresh-sp");
        assert_eq!(due(&out, 3), ["JOINBATTLEFAILED this room is locked"]);
    }

    /// Locking the room leaves the host's answer to those already waiting, and
    /// asking again while they wait does not change where they stand.
    #[test]
    fn a_player_already_waiting_when_the_room_locks_still_gets_an_answer() {
        let mut room = started(true);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        send(&mut room, ALICE, "UPDATEBATTLEINFO 0 1 -1 Red Comet");
        assert!(send(&mut room, BOB, "JOINBATTLE 1 * s3cret").is_empty());
        assert_eq!(room.pending_joins().len(), 1);

        let out = send(&mut room, ALICE, &command::join_battle_accept("bob"));
        assert_eq!(due(&out, BOB)[0], "JOINBATTLE 1 -1 __battle__1");
    }

    #[test]
    fn a_refused_join_is_told_why() {
        let mut room = started(true);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let out = send(
            &mut room,
            ALICE,
            "JOINBATTLEDENY bob this is a private game",
        );
        assert_eq!(due(&out, BOB), ["JOINBATTLEFAILED this is a private game"]);
        assert!(room.pending_joins().is_empty());

        // A join nobody but the host can answer. A fresh room, because bob has
        // now been turned away from this one and cannot ask again.
        let mut room = started(true);
        log_in(&mut room, 3, "carol");
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        assert!(send(&mut room, 3, "JOINBATTLEACCEPT bob").is_empty());
        assert_eq!(room.pending_joins().len(), 1);
    }

    /// A refusal a second `JOINBATTLE` undoes is not a refusal. The name stays
    /// out of the battle rather than going back in front of the host, who has
    /// nothing on that prompt to end it with (issue #1599).
    #[test]
    fn a_refused_joiner_cannot_ask_again() {
        let mut room = started(true);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        send(&mut room, ALICE, &command::join_battle_deny("bob", None));

        let out = send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        assert_eq!(
            due(&out, BOB),
            ["JOINBATTLEFAILED the host has already turned you away from this battle"]
        );
        assert!(
            room.pending_joins().is_empty(),
            "asking again must not put them back in the host's prompt"
        );
    }

    /// Weaker than a kick on purpose. Being turned away from a game is not being
    /// thrown off the machine, so the connection, the roster entry and the room
    /// chat all survive it, and the host still has a kick for the other case.
    #[test]
    fn a_refusal_leaves_the_person_in_the_room() {
        let mut room = started(true);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let out = send(&mut room, ALICE, &command::join_battle_deny("bob", None));
        assert!(
            !out.iter().any(|o| matches!(o, Outbound::Close { .. })),
            "a refusal may not take the connection down: {out:?}"
        );

        // Still here, still known to everybody, and free to reconnect under the
        // same name, which is exactly what a kick refuses.
        assert!(room.peer_named("bob").is_some());
        room.disconnect(BOB);
        let out = log_in(&mut room, 3, "bob");
        assert_eq!(due(&out, 3).first(), Some(&"ACCEPTED bob"));
    }

    /// A refusal is an answer about this game. The next battle the host opens is
    /// another one, and it is the only undo a misplaced press has.
    #[test]
    fn a_refusal_does_not_outlive_the_battle_it_was_about() {
        let mut room = started(true);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        send(&mut room, ALICE, &command::join_battle_deny("bob", None));

        send(&mut room, ALICE, "LEAVEBATTLE");
        send(&mut room, ALICE, &open_battle_line());

        assert!(send(&mut room, BOB, "JOINBATTLE 2 * s3cret").is_empty());
        assert_eq!(room.pending_joins().len(), 1);
    }

    /// The two ways a password goes wrong ask the joiner for different things:
    /// one to find a password at all, the other to check the one they typed.
    #[test]
    fn a_room_password_is_refused_in_the_words_that_fit_what_happened() {
        let mut room = room(false);
        log_in(&mut room, ALICE, "alice");
        let opened = command::open_battle(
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
            "Private",
            "BAR",
        );
        send(&mut room, ALICE, &opened);
        log_in(&mut room, BOB, "bob");

        let out = send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        assert_eq!(
            due(&out, BOB),
            ["JOINBATTLEFAILED this room needs a password"]
        );
        let out = send(&mut room, BOB, "JOINBATTLE 1 wrong s3cret");
        assert_eq!(due(&out, BOB), ["JOINBATTLEFAILED wrong room password"]);
        let out = send(&mut room, BOB, "JOINBATTLE 1 letmein s3cret");
        assert_eq!(due(&out, BOB)[0], "JOINBATTLE 1 -1 __battle__1");
        // And the joiner is told there is one to ask for before they try.
        assert!(room.battle_view().unwrap().passworded);
    }

    /// A room with no password takes anybody, including somebody who brought one.
    #[test]
    fn a_room_with_no_password_lets_anyone_in() {
        let mut room = started(false);
        let out = send(&mut room, BOB, "JOINBATTLE 1 unnecessary s3cret");
        assert_eq!(due(&out, BOB)[0], "JOINBATTLE 1 -1 __battle__1");
        assert!(!room.battle_view().unwrap().passworded);
    }

    /// A dropped player comes back to the seat they had, and is not asked to
    /// pick one: the client answers that question out of a state it rebuilt from
    /// nothing, so the answer would be the spectator default and would throw the
    /// seat away again.
    #[test]
    fn a_dropped_player_gets_their_seat_back_without_being_asked_for_it() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let seat = BattleStatus {
            mode: true,
            ally: 2,
            team_id: 3,
            ..default_battle_status()
        };
        send(&mut room, BOB, &command::my_battle_status(seat, 16_711_680));
        room.disconnect(BOB);

        log_in(&mut room, 3, "bob");
        let out = send(&mut room, 3, "JOINBATTLE 1 * fresh-sp");
        let lines = due(&out, 3);
        assert_eq!(
            lines.last(),
            Some(&format!("CLIENTBATTLESTATUS bob {} 16711680", seat.to_int()).as_str())
        );
        assert!(
            !lines.contains(&"REQUESTBATTLESTATUS"),
            "asking would get the default back and undo the reclaim: {lines:?}"
        );
        // The rest of the room hears it too, so nobody is left drawing bob in the
        // seat he had before he picked this one.
        assert!(due(&out, ALICE)
            .contains(&format!("CLIENTBATTLESTATUS bob {} 16711680", seat.to_int()).as_str()));

        let members = room.battle_view().unwrap().members;
        assert_eq!(members["bob"].battle_status, seat);
        assert_eq!(members["bob"].team_color, 16_711_680);
        // The script password is the first one, which an engine already running
        // was started with.
        assert_eq!(members["bob"].script_password.as_deref(), Some("s3cret"));
    }

    /// Leaving the battle is a decision. Coming back after one starts fresh, the
    /// same as it would on a real server: seated on the next free team and
    /// ally again, not on the seat given up.
    #[test]
    fn leaving_the_battle_gives_the_seat_up() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let seat = BattleStatus {
            ally: 2,
            team_id: 3,
            ..default_battle_status()
        };
        send(&mut room, BOB, &command::my_battle_status(seat, 16_711_680));
        send(&mut room, BOB, "LEAVEBATTLE");

        let out = send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let fresh_seat = BattleStatus {
            mode: true,
            team_id: 1,
            ally: 1,
            ..default_battle_status()
        };
        assert_eq!(
            due(&out, BOB).last(),
            Some(&format!("CLIENTBATTLESTATUS bob {} 0", fresh_seat.to_int()).as_str())
        );
        let members = room.battle_view().unwrap().members;
        assert_eq!(members["bob"].battle_status, fresh_seat);
        assert_eq!(members["bob"].team_color, 0);
    }

    /// Seats belong to a battle. The next one the host opens has its own map and
    /// its own teams, so an old seat in it would be a team nobody picked.
    #[test]
    fn a_seat_does_not_outlive_the_battle_it_was_in() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let seat = BattleStatus {
            ally: 2,
            team_id: 3,
            ..default_battle_status()
        };
        send(&mut room, BOB, &command::my_battle_status(seat, 16_711_680));

        // The host leaves, which closes the battle, then opens another.
        send(&mut room, ALICE, "LEAVEBATTLE");
        send(&mut room, ALICE, &open_battle_line());

        let out = send(&mut room, BOB, "JOINBATTLE 2 * s3cret");
        let fresh_seat = BattleStatus {
            mode: true,
            team_id: 1,
            ally: 1,
            ..default_battle_status()
        };
        assert_eq!(
            due(&out, BOB).last(),
            Some(&format!("CLIENTBATTLESTATUS bob {} 0", fresh_seat.to_int()).as_str())
        );
        assert_eq!(
            room.battle_view().unwrap().members["bob"].battle_status,
            fresh_seat
        );
    }

    /// A kick that a reconnect undoes is not a kick, so the name stays out for the
    /// life of the room.
    #[test]
    fn a_kick_holds_across_a_reconnect() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");

        let out = send(&mut room, ALICE, "KICKFROMBATTLE bob");
        assert!(due(&out, ALICE).contains(&"LEFTBATTLE 1 bob"));
        // Told before the socket goes, or the kick is indistinguishable from the
        // host's machine falling over.
        assert!(
            due(&out, BOB).contains(&"SERVERMSG alice removed you from this room"),
            "the kicked player has to be told, and told who by: {:?}",
            due(&out, BOB)
        );
        assert!(out.contains(&Outbound::Close { peer: BOB }));
        room.disconnect(BOB);

        let out = log_in(&mut room, 3, "bob");
        assert_eq!(due(&out, 3), ["DENIED alice removed you from this room"]);
    }

    /// The host rings a member and a member rings the host. A member ringing
    /// another member, or somebody outside the battle ringing in, reaches nobody.
    #[test]
    fn a_ring_passes_between_the_host_and_a_member_only() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        log_in(&mut room, 3, "carol");

        let out = send(&mut room, ALICE, "RING bob");
        assert_eq!(due(&out, BOB), ["RING alice"]);
        assert!(due(&out, ALICE).is_empty());

        let out = send(&mut room, BOB, "RING alice");
        assert_eq!(due(&out, ALICE), ["RING bob"]);

        assert!(send(&mut room, 3, "RING alice").is_empty());
        assert!(send(&mut room, ALICE, "RING carol").is_empty());
        send(&mut room, 3, "JOINBATTLE 1 * s3cret");
        assert!(send(&mut room, BOB, "RING carol").is_empty());
    }

    /// The host is the battle. When they go, it goes, and the joiners' clients
    /// clear their current battle off BATTLECLOSED alone.
    #[test]
    fn the_battle_closes_with_its_founder() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");

        let out = room.disconnect(ALICE);
        assert_eq!(due(&out, BOB), ["BATTLECLOSED 1", "REMOVEUSER alice"]);
        assert!(room.battle_view().is_none());
    }

    /// A member leaving takes their bots with them, which nothing else would
    /// clean up: a bot with no owner still gets a team in the start script.
    #[test]
    fn leaving_the_battle_takes_your_bots() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        send(
            &mut room,
            BOB,
            &command::add_bot("Barb", BattleStatus::default(), 255, "BARb"),
        );
        assert!(room.battle_view().unwrap().bots.contains_key("Barb"));

        let out = send(&mut room, BOB, "LEAVEBATTLE");
        assert_eq!(due(&out, ALICE), ["REMOVEBOT 1 Barb", "LEFTBATTLE 1 bob"]);
        assert!(room.battle_view().unwrap().bots.is_empty());
    }

    #[test]
    fn host_powers_are_the_hosts_alone() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");

        for line in [
            "SETSCRIPTTAGS game/startpostype=2",
            "ADDSTARTRECT 0 0 0 50 200",
            "REMOVESTARTRECT 0",
            "UPDATEBATTLEINFO 0 0 -1 Supreme Isthmus",
            "FORCEALLYNO alice 3",
            "KICKFROMBATTLE alice",
        ] {
            assert!(
                send(&mut room, BOB, line).is_empty(),
                "a joiner got away with: {line}"
            );
        }
        let view = room.battle_view().unwrap();
        assert!(view.script_tags.is_empty());
        assert!(view.start_rects.is_empty());
        assert_eq!(view.map, "Red Comet");

        // The host's own force lands, and reaches the whole room. Bob was seated
        // on the next free team and ally when he joined (alice already holds
        // team 0/ally 0), so the force only moves the ally on top of that.
        let out = send(&mut room, ALICE, "FORCEALLYNO bob 3");
        let expected = BattleStatus {
            mode: true,
            team_id: 1,
            ally: 3,
            ..default_battle_status()
        };
        assert_eq!(
            due(&out, BOB),
            [format!("CLIENTBATTLESTATUS bob {} 0", expected.to_int())]
        );
    }

    /// A room with no battle, or a peer with no seat in it, has nothing to say
    /// back. None of it may take the connection down.
    #[test]
    fn commands_out_of_turn_are_ignored_rather_than_answered() {
        let mut room = room(false);
        // Before a login, only the handshake works. The two battle commands are
        // the exception and are refused out loud: see
        // `a_battle_command_before_the_login_is_told_why_it_did_nothing`.
        room.connect(ALICE);
        assert!(send(&mut room, ALICE, "SAYBATTLE hello").is_empty());
        // From a socket the room has never seen, nothing works at all.
        assert!(send(&mut room, 99, "LISTCOMPFLAGS").is_empty());

        log_in(&mut room, ALICE, "alice");
        for line in [
            "SAYBATTLE hello",
            "MYBATTLESTATUS 0 255",
            "LEAVEBATTLE",
            &command::add_bot("Barb", BattleStatus::default(), 255, "BARb"),
            "FRIENDLIST",
            "FROBNICATE the gizmo",
        ] {
            assert!(
                send(&mut room, ALICE, line).is_empty(),
                "should have been ignored: {line}"
            );
        }
    }

    #[test]
    fn a_ping_is_answered_and_an_exit_is_final() {
        let mut room = room(false);
        log_in(&mut room, ALICE, "alice");
        assert_eq!(due(&send(&mut room, ALICE, "PING 42"), ALICE), ["PONG 42"]);

        log_in(&mut room, BOB, "bob");
        let out = send(&mut room, BOB, "EXIT quitting");
        assert_eq!(due(&out, ALICE), ["REMOVEUSER bob"]);
        assert!(out.contains(&Outbound::Close { peer: BOB }));
        assert!(send(&mut room, BOB, "SAYBATTLE anyone there").is_empty());
    }

    /// Battle chat is echoed to its sender as well, which is how the client's own
    /// message reaches its own chat log.
    #[test]
    fn battle_chat_is_echoed_to_everyone_in_the_battle() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let out = send(&mut room, BOB, "SAYBATTLE hello   there");
        assert_eq!(due(&out, BOB), ["SAIDBATTLE bob hello   there"]);
        assert_eq!(due(&out, ALICE), ["SAIDBATTLE bob hello   there"]);
    }

    #[test]
    fn a_battle_status_push_is_kept_and_broadcast() {
        let mut room = started(false);
        send(&mut room, BOB, "JOINBATTLE 1 * s3cret");
        let seat = BattleStatus {
            mode: true,
            ally: 1,
            team_id: 1,
            ..default_battle_status()
        };
        let out = send(&mut room, BOB, &command::my_battle_status(seat, 16_711_680));
        assert_eq!(
            due(&out, ALICE),
            [format!("CLIENTBATTLESTATUS bob {} 16711680", seat.to_int())]
        );
        let members = room.battle_view().unwrap().members;
        assert_eq!(members["bob"].battle_status, seat);
        assert_eq!(members["bob"].team_color, 16_711_680);
    }
}
