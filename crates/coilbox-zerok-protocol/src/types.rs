//! The messages coilbox sends to the Zero-K server and reads from it.
//!
//! This is coilbox's own list. It holds the messages and fields coilbox uses,
//! grouped by what they are for. When the server changes something coilbox
//! needs, or coilbox starts to use something new, edit it here. The macros in
//! `define.rs` say how a line is written.

use std::collections::BTreeMap;

protocol! {
messages {
    // Signing in.

    /// The server's greeting, which is our cue to sign in or register.
    Welcome: Server {}

    /// Sign in with a name and password.
    Login: Client {
        "Name" name?: String,
        "PasswordHash" password_hash?: String,
        /// Which lobby program is asking. See `login_command` in the
        /// multiplayer plugin for what coilbox answers.
        "ClientType" client_type: i32,
        "LobbyVersion" lobby_version?: String,
        "InstallID" install_id?: String,
        /// Coilbox has no number to give here and sends 0.
        "UserID" user_id: i64,
    }

    LoginResponse: Server {
        "ResultCode" result_code: LoginResult,
        /// The account's name as the server writes it.
        "Name" name?: String,
        "BanReason" ban_reason?: String,
    }

    /// Create an account.
    Register: Client {
        "Name" name?: String,
        "PasswordHash" password_hash?: String,
        "Email" email?: String,
        "InstallID" install_id?: String,
        /// Sent as 0, as in [`Login`].
        "UserID" user_id: i64,
    }

    RegisterResponse: Server {
        "ResultCode" result_code: RegisterResult,
        "BanReason" ban_reason?: String,
    }

    /// The headlines shown in the console after connecting.
    NewsList: Server {
        "NewsItems" news_items?: Vec<NewsItem>,
    }

    // People.

    /// Everything about one player who is online. It is sent whole each time,
    /// so a missing field means the player no longer has it.
    User: Server {
        "Name" name?: String,
        "AccountID" account_id: i32,
        "Country" country?: String,
        "LobbyVersion" lobby_version?: String,
        /// The battle they are in.
        "BattleID" battle_id?: i32,
        /// When they went away. Missing when they are not away.
        "AwaySince" away_since?: String,
        /// When their match started. Missing when they are not in one.
        "InGameSince" in_game_since?: String,
        "Rank" rank: i32,
        /// Their rating in ordinary battles, or 0 when they have none.
        "EffectiveElo" effective_elo: i32,
        /// Their rating in matchmaking, or 0 when they have none.
        "EffectiveMmElo" effective_mm_elo: i32,
        "IsAdmin" is_admin: bool,
        "IsBot" is_bot: bool,
    }

    UserDisconnected: Server {
        "Name" name?: String,
    }

    /// Say whether we are away or in a match. A flag left out does not change.
    ChangeUserStatus: Client {
        "IsAfk" is_afk?: bool,
        "IsInGame" is_in_game?: bool,
    }

    /// Mark somebody as a friend, as ignored, or as neither.
    SetAccountRelation: Client {
        "TargetName" target_name?: String,
        "Relation" relation: Relation,
    }

    /// All our friends, sent again whenever one changes.
    FriendList: Server {
        "Friends" friends?: Vec<Friend>,
    }

    /// Everybody we ignore, sent again whenever one changes.
    IgnoreList: Server {
        "Ignores" ignores?: Vec<String>,
    }

    // Chat.

    /// One line of chat. The server sends our own lines back to us.
    Say: Both {
        "Place" place: SayPlace,
        /// The channel or the person it is for.
        "Target" target?: String,
        "User" user?: String,
        "Text" text?: String,
        "IsEmote" is_emote: bool,
        /// Whether to play a sound for whoever reads it.
        "Ring" ring: bool,
    }

    JoinChannel: Client {
        "ChannelName" channel_name?: String,
        "Password" password?: String,
    }

    JoinChannelResponse: Server {
        "Success" success: bool,
        "ChannelName" channel_name?: String,
        "Channel" channel?: ChannelHeader,
        /// Why the join was refused.
        "Reason" reason?: String,
    }

    LeaveChannel: Client {
        "ChannelName" channel_name?: String,
    }

    /// The server putting somebody in a channel.
    ForceJoinChannel: Server {
        "ChannelName" channel_name?: String,
        "UserName" user_name?: String,
    }

    KickFromChannel: Server {
        "ChannelName" channel_name?: String,
        "UserName" user_name?: String,
    }

    /// A channel's topic and members.
    ChannelHeader: Server {
        "ChannelName" channel_name?: String,
        "Topic" topic?: Topic,
        "Users" users?: Vec<String>,
    }

    ChangeTopic: Server {
        "ChannelName" channel_name?: String,
        "Topic" topic?: Topic,
    }

    ChannelUserAdded: Server {
        "ChannelName" channel_name?: String,
        "UserName" user_name?: String,
    }

    ChannelUserRemoved: Server {
        "ChannelName" channel_name?: String,
        "UserName" user_name?: String,
    }

    // The battle list.

    BattleAdded: Server {
        "Header" header?: BattleHeader,
    }

    /// What changed about a battle. A field left out is as it was.
    BattleUpdate: Server {
        "Header" header?: BattleHeader,
    }

    BattleRemoved: Server {
        "BattleID" battle_id: i32,
    }

    // Getting in and out of a battle.

    /// Ask the server to host a battle for us.
    OpenBattle: Client {
        "Header" header?: BattleHeader,
    }

    JoinBattle: Client {
        "BattleID" battle_id: i32,
        "Password" password?: String,
    }

    /// We are in the battle, and this is what is in it.
    JoinBattleSuccess: Server {
        "BattleID" battle_id: i32,
        "Players" players?: Vec<UpdateUserBattleStatus>,
        "Bots" bots?: Vec<UpdateBotStatus>,
        "Options" options?: BTreeMap<String, String>,
        "MapOptions" map_options?: BTreeMap<String, String>,
    }

    LeaveBattle: Client {
        "BattleID" battle_id?: i32,
    }

    /// The server moving somebody to a battle.
    ForceJoinBattle: Server {
        "BattleID" battle_id: i32,
        "Name" name?: String,
    }

    KickFromBattle: Both {
        "BattleID" battle_id?: i32,
        "Name" name?: String,
    }

    // Inside a battle.

    /// Where a player sits, and whether they have the map and game. A field
    /// left out is as it was.
    UpdateUserBattleStatus: Both {
        "Name" name?: String,
        "AllyNumber" ally_number?: i32,
        "IsSpectator" is_spectator?: bool,
        "Sync" sync?: SyncStatus,
    }

    /// The same for an AI. Naming a new one adds it.
    UpdateBotStatus: Both {
        "Name" name?: String,
        "AiLib" ai_lib?: String,
        "AllyNumber" ally_number?: i32,
        "Owner" owner?: String,
    }

    RemoveBot: Both {
        "Name" name?: String,
    }

    /// Replaces every game option, so it always carries all of them.
    SetModOptions: Both {
        "Options" options?: BTreeMap<String, String>,
    }

    /// Replaces every map option, in the same way.
    SetMapOptions: Both {
        "Options" options?: BTreeMap<String, String>,
    }

    /// The vote that is open, or no topic when there is none.
    BattlePoll: Server {
        "Topic" topic?: String,
        "YesNoVote" yes_no_vote: bool,
        "VotesToWin" votes_to_win: i32,
        "Options" options?: Vec<PollChoice>,
    }

    BattlePollOutcome: Server {
        "Message" message?: String,
    }

    // The match.

    /// Where to connect for a match, and what it runs.
    ConnectSpring: Server {
        "Ip" ip?: String,
        /// 0 when the server gave none.
        "Port" port: i32,
        "ScriptPassword" script_password?: String,
        "Engine" engine?: String,
        "Game" game?: String,
        "Map" map?: String,
    }

    /// Ask for a [`ConnectSpring`] for a match that is running.
    RequestConnectSpring: Client {
        "BattleID" battle_id: i32,
    }

    /// The offer to go back to a match we dropped out of.
    RejoinOption: Server {
        "BattleID" battle_id: i32,
    }

    /// How a match ended.
    BattleDebriefing: Server {
        "ServerBattleID" server_battle_id: i32,
        "Url" url?: String,
        "Message" message?: String,
        "ChatChannel" chat_channel?: String,
        "RatingCategory" rating_category?: String,
        /// Each player's result, by name.
        "DebriefingUsers" debriefing_users?: BTreeMap<String, PlayerResult>,
    }
}

objects {
    NewsItem {
        "Header" header?: String,
        "Text" text?: String,
        "Url" url?: String,
    }

    Friend {
        "Name" name?: String,
    }

    Topic {
        "Text" text?: String,
    }

    /// A battle as the list shows it, and as we ask for one to be opened.
    BattleHeader {
        "BattleID" battle_id?: i32,
        "Title" title?: String,
        "Founder" founder?: String,
        "Mode" mode?: BattleMode,
        "Password" password?: String,
        "Engine" engine?: String,
        "Game" game?: String,
        "Map" map?: String,
        "MaxPlayers" max_players?: i32,
        "PlayerCount" player_count?: i32,
        "SpectatorCount" spectator_count?: i32,
        "IsRunning" is_running?: bool,
        "RunningSince" running_since?: String,
    }

    PollChoice {
        "Name" name?: String,
        "Votes" votes: i32,
    }

    /// One player's row in a [`BattleDebriefing`].
    PlayerResult {
        "AllyNumber" ally_number: i32,
        "IsInVictoryTeam" is_in_victory_team: bool,
        "NewElo" new_elo: f32,
        "EloChange" elo_change: f32,
        "NewRank" new_rank: i32,
        "IsRankup" is_rankup: bool,
        "IsRankdown" is_rankdown: bool,
        /// The rating at which they would go up a rank.
        "NextRankElo" next_rank_elo: f32,
        /// The rating at which they would go down a rank.
        "PrevRankElo" prev_rank_elo: f32,
        "NewXp" new_xp: i32,
        "XpChange" xp_change: i32,
        /// A list of objects with a `Key` and a `Description`. It is kept as
        /// JSON so that another shape loses the awards and not the message.
        "Awards" awards?: serde_json::Value,
    }
}
}

numbers! {
    LoginResult {
        Accepted = 0,
        BadName = 2,
        WrongPassword = 3,
        Banned = 4,
        SteamNotVerified = 5,
        TooManyAttempts = 6,
        SteamNotLinked = 7,
        SteamLinkedElsewhere = 8,
        ServerFull = 9,
        BadSignature = 10,
        SignatureKeyUnknown = 11,
    }

    /// The same numbers as [`LoginResult`] with other meanings.
    RegisterResult {
        Accepted = 0,
        AlreadySignedIn = 1,
        NameTaken = 2,
        BadPassword = 3,
        Banned = 4,
        BadNameCharacters = 5,
        SteamNotVerified = 6,
        SteamHasAccount = 7,
        NoPasswordOrSteam = 8,
        TooManyAttempts = 9,
        SameSteamAccount = 10,
        SameNameAndPassword = 11,
    }

    Relation {
        None = 0,
        Friend = 1,
        Ignore = 2,
    }

    SayPlace {
        Channel = 0,
        Battle = 1,
        /// To one person.
        Person = 2,
        /// The server to one person in a battle.
        BattleWhisper = 3,
        /// From inside a running match.
        Match = 4,
        /// A notice to show in a box.
        Notice = 5,
    }

    /// What kind of battle a room is for.
    BattleMode {
        Custom = 0,
        PlanetWars = 2,
        OneVsOne = 3,
        FreeForAll = 4,
        Coop = 5,
        Teams = 6,
    }

    /// Whether a player has what the battle needs.
    SyncStatus {
        Unknown = 0,
        Synced = 1,
        Unsynced = 2,
    }
}

impl LoginResult {
    /// What to tell a player whose login was refused, or `None` when there is
    /// nothing to say.
    ///
    /// `isPasswordRefusal` in `src/multiplayer/loginRefused.ts` reads these: the
    /// word "password" offers a new password, and "banned" never does.
    pub fn reason(self) -> Option<&'static str> {
        Some(match self {
            Self::Accepted | Self::Other(_) => return None,
            Self::BadName => "the server does not accept that name",
            Self::WrongPassword => "wrong password",
            Self::Banned => "banned",
            Self::SteamNotVerified => "the server could not verify the Steam sign-in",
            Self::TooManyAttempts => "banned for connecting too many times",
            Self::SteamNotLinked => "no Zero-K account uses that Steam account",
            Self::SteamLinkedElsewhere => "another Zero-K account uses that Steam account",
            Self::ServerFull => "the server is full, try again later",
            Self::BadSignature => "the server rejected the login's signature",
            Self::SignatureKeyUnknown => "the server has no key to check the login's signature",
        })
    }
}

impl RegisterResult {
    /// What to tell a player whose registration was refused, or `None` when
    /// there is nothing to say.
    pub fn reason(self) -> Option<&'static str> {
        Some(match self {
            Self::Accepted | Self::Other(_) => return None,
            Self::AlreadySignedIn => "that account is already signed in",
            Self::NameTaken => "that name is taken",
            Self::BadPassword => "the server does not accept that password",
            Self::Banned => "banned",
            Self::BadNameCharacters => "that name has characters the server does not accept",
            Self::SteamNotVerified => "the server could not verify the Steam sign-in",
            Self::SteamHasAccount => "that Steam account already has a Zero-K account",
            Self::NoPasswordOrSteam => "the server needs a password or a Steam sign-in",
            Self::TooManyAttempts => "banned for trying too many times",
            Self::SameSteamAccount => {
                "you already have an account with that Steam account, so sign in"
            }
            Self::SameNameAndPassword => "you already have that account, so sign in",
        })
    }
}
