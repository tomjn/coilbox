//! The demo file reader: the header, the start-script and the trailer of a Spring
//! or Recoil replay (`.sdfz`/`.sdf`).
//!
//! A demo is a gzip-compressed (`.sdfz`) or raw (`.sdf`) file laid out (see the
//! engine's `rts/System/LoadSave/demofile.h`) as a fixed `DemoFileHeader`, then a
//! plaintext TDF start-script, then the demo stream, then the trailer: the
//! winning ally-teams and a statistics sample per team every `teamStatPeriod`
//! seconds. The stream itself is walked by [`crate::stream`].
//!
//! Everything here reads a file and nothing here needs an engine.

use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

use flate2::read::GzDecoder;

use crate::model::{DemoTrailer, PlayerStats, TeamStatSample, TeamStatSeries};

// DemoFileHeader field offsets (packed, little-endian). magic[16], i32 version,
// i32 headerSize, char versionString[256], u8 gameID[16], u64 unixTime,
// i32 scriptSize, i32 demoStreamSize, i32 gameTime, i32 wallclockTime, ...
pub const MAGIC: &[u8] = b"spring demofile";
pub const OFF_VERSION: usize = 16;
pub const OFF_HEADER_SIZE: usize = 20;
pub const OFF_VERSION_STRING: usize = 24;
pub const OFF_GAME_ID: usize = 280;
pub const OFF_UNIX_TIME: usize = 296;
pub const OFF_SCRIPT_SIZE: usize = 304;
pub const OFF_DEMO_STREAM_SIZE: usize = 308;
pub const OFF_GAME_TIME: usize = 312;
pub const OFF_WALLCLOCK: usize = 316;
pub const OFF_NUM_PLAYERS: usize = 320;
pub const OFF_PLAYER_STAT_SIZE: usize = 324;
pub const OFF_PLAYER_STAT_ELEM_SIZE: usize = 328;
/// `numTeams`, how many teams the end-of-game statistics block covers. Written
/// only when the game actually ended, see [`RawDemo::game_over`].
pub const OFF_NUM_TEAMS: usize = 332;
pub const OFF_TEAM_STAT_SIZE: usize = 336;
pub const OFF_TEAM_STAT_ELEM_SIZE: usize = 340;
pub const OFF_TEAM_STAT_PERIOD: usize = 344;
pub const OFF_WINNING_ALLY_TEAMS_SIZE: usize = 348;
/// We only need the header up to (and including) the team-count field. The v5
/// header is 352 bytes but reading this prefix is enough to locate the script.
pub const MIN_HEADER: usize = OFF_NUM_TEAMS + 4;

/// The only `DemoFileHeader` version this decoder knows the shape of.
pub const DEMO_VERSION: i32 = 5;
/// That version's header size, and so the position of everything behind it.
pub const HEADER_V5_SIZE: usize = 352;
/// `TeamStatistics`: 20 fields, `i32 frame` + 12 `f32` + 7 `i32`.
pub const TEAM_STAT_ELEM_SIZE: usize = 80;
/// `PlayerStatistics`: 5 `i32`. A different size means a different format.
pub const PLAYER_STAT_ELEM_SIZE: usize = 20;

pub struct RawDemo {
    pub engine_version: String,
    pub game_id: String,
    pub unix_time: u64,
    pub game_time: u32,
    pub wallclock: u32,
    /// The header's team statistics period in seconds, 0 when it names none.
    pub team_stat_period_sec: u32,
    /// Whether the recorded game reached a game over.
    ///
    /// The engine writes the player and team statistics chunks, and the header
    /// counts that describe them, from `CGame::GameEnd` and nowhere else, so a
    /// non-zero `numTeams` means a game over was recorded. A game the player
    /// quit part way through leaves every one of those fields at zero.
    ///
    /// This matters because `demotool` prints an empty `Winning Allyteams:` line
    /// both for a game that never ended and for one that ended with
    /// `Spring.GameOver({})`, which the mission runtime's `defeat` action
    /// produces in a mission with one non-Gaia ally team. Without this flag the
    /// first case reads as a loss for everyone.
    pub game_over: bool,
    pub script: String,
}

/// Read the fixed header + the plaintext start-script that immediately follows
/// it, decompressing `.sdfz` (gzip) transparently. Only the file's prefix is
/// read; the demo stream is never touched.
pub fn read_header_and_script(demo: &Path) -> Result<RawDemo, String> {
    let mut rdr = open_maybe_gzip(demo)?;
    let mut buf: Vec<u8> = Vec::new();
    read_at_least(&mut rdr, &mut buf, MIN_HEADER)?;
    if buf.len() < MAGIC.len() || &buf[..MAGIC.len()] != MAGIC {
        return Err("not a Spring demo file (bad magic)".into());
    }
    let header_size = i32_at(&buf, OFF_HEADER_SIZE)?.max(0) as usize;
    let script_size = i32_at(&buf, OFF_SCRIPT_SIZE)?.max(0) as usize;
    let need = header_size
        .checked_add(script_size)
        .ok_or("demo header reports an invalid script size")?;
    read_at_least(&mut rdr, &mut buf, need)?;
    Ok(RawDemo {
        engine_version: cstr_at(&buf, OFF_VERSION_STRING, 256),
        game_id: hex_at(&buf, OFF_GAME_ID, 16),
        unix_time: u64_at(&buf, OFF_UNIX_TIME)?,
        game_time: i32_at(&buf, OFF_GAME_TIME)?.max(0) as u32,
        wallclock: i32_at(&buf, OFF_WALLCLOCK)?.max(0) as u32,
        team_stat_period_sec: i32_at(&buf, OFF_TEAM_STAT_PERIOD).unwrap_or(0).max(0) as u32,
        game_over: i32_at(&buf, OFF_NUM_TEAMS)? > 0,
        script: String::from_utf8_lossy(&buf[header_size..need]).into_owned(),
    })
}

/// Open `demo`, wrapping it in a gzip decoder when the file starts with the gzip
/// magic (`1f 8b`) — `.sdfz` is gzip, `.sdf` is raw, but we sniff rather than
/// trust the extension.
pub fn open_maybe_gzip(demo: &Path) -> Result<Box<dyn Read>, String> {
    let mut probe = std::fs::File::open(demo).map_err(|e| format!("open demo: {e}"))?;
    let mut magic = [0u8; 2];
    let n = probe
        .read(&mut magic)
        .map_err(|e| format!("read demo: {e}"))?;
    let gzip = n == 2 && magic == [0x1f, 0x8b];
    let file = std::fs::File::open(demo).map_err(|e| format!("open demo: {e}"))?;
    Ok(if gzip {
        Box::new(GzDecoder::new(file))
    } else {
        Box::new(file)
    })
}

/// Read from `rdr` until `buf` holds at least `n` bytes (or the stream ends,
/// which for a valid demo means truncation).
pub fn read_at_least(rdr: &mut dyn Read, buf: &mut Vec<u8>, n: usize) -> Result<(), String> {
    let mut chunk = [0u8; 8192];
    while buf.len() < n {
        let got = rdr
            .read(&mut chunk)
            .map_err(|e| format!("read demo: {e}"))?;
        if got == 0 {
            return Err(format!(
                "demo file is truncated (have {} bytes, need {n})",
                buf.len()
            ));
        }
        buf.extend_from_slice(&chunk[..got]);
    }
    Ok(())
}

pub fn i32_at(buf: &[u8], off: usize) -> Result<i32, String> {
    buf.get(off..off + 4)
        .map(|b| i32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .ok_or_else(|| "demo header truncated".into())
}

pub fn u64_at(buf: &[u8], off: usize) -> Result<u64, String> {
    buf.get(off..off + 8)
        .map(|b| u64::from_le_bytes(b.try_into().unwrap()))
        .ok_or_else(|| "demo header truncated".into())
}

/// A fixed-width, NUL-terminated C string field.
pub fn cstr_at(buf: &[u8], off: usize, len: usize) -> String {
    let end = (off + len).min(buf.len());
    let slice = &buf[off.min(buf.len())..end];
    let trimmed = slice.split(|&b| b == 0).next().unwrap_or(&[]);
    String::from_utf8_lossy(trimmed).into_owned()
}

/// A fixed-width byte field rendered as lowercase hex (the gameID).
pub fn hex_at(buf: &[u8], off: usize, len: usize) -> String {
    let end = (off + len).min(buf.len());
    buf[off.min(buf.len())..end]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

// ---- trailer (winners + per-team statistics) -------------------------------

/// The `DemoFileHeader`'s size and count fields, which is everything needed to
/// seek to the records the engine wrote after the demo stream.
pub struct DemoHeader {
    pub version: i32,
    pub header_size: usize,
    pub script_size: usize,
    pub demo_stream_size: usize,
    pub num_players: usize,
    pub player_stat_size: usize,
    pub player_stat_elem_size: usize,
    pub num_teams: usize,
    pub team_stat_size: usize,
    pub team_stat_elem_size: usize,
    pub team_stat_period: i32,
    pub winning_ally_teams_size: usize,
}

impl DemoHeader {
    pub fn parse(buf: &[u8]) -> Result<Self, String> {
        Ok(DemoHeader {
            version: i32_at(buf, OFF_VERSION)?,
            header_size: size_at(buf, OFF_HEADER_SIZE, "header size")?,
            script_size: size_at(buf, OFF_SCRIPT_SIZE, "start-script size")?,
            demo_stream_size: size_at(buf, OFF_DEMO_STREAM_SIZE, "demo stream size")?,
            num_players: size_at(buf, OFF_NUM_PLAYERS, "player count")?,
            player_stat_size: size_at(buf, OFF_PLAYER_STAT_SIZE, "player statistics size")?,
            player_stat_elem_size: size_at(
                buf,
                OFF_PLAYER_STAT_ELEM_SIZE,
                "player statistics element size",
            )?,
            num_teams: size_at(buf, OFF_NUM_TEAMS, "team count")?,
            team_stat_size: size_at(buf, OFF_TEAM_STAT_SIZE, "team statistics size")?,
            team_stat_elem_size: size_at(
                buf,
                OFF_TEAM_STAT_ELEM_SIZE,
                "team statistics element size",
            )?,
            team_stat_period: i32_at(buf, OFF_TEAM_STAT_PERIOD)?,
            winning_ally_teams_size: size_at(
                buf,
                OFF_WINNING_ALLY_TEAMS_SIZE,
                "winning ally-teams size",
            )?,
        })
    }

    /// Refuse a trailer whose shape this decoder does not know, naming the field
    /// that disagreed.
    ///
    /// A packed-struct file read at the wrong offset does not fail. It returns
    /// numbers, they look exactly like the right ones, and a chart of them is the
    /// worst outcome available here. So the header is made to state its own shape
    /// before any offset behind it is trusted.
    ///
    /// `version` and `headerSize` are the format's identity and have to match
    /// exactly, because a different one moves the offsets themselves. The two
    /// element sizes are minimums: a struct that grew at the end still decodes
    /// for the fields we understand, as long as the read strides by the declared
    /// size (see [`decode_team_stats`]). One that shrank does not, because our
    /// read would run into whatever follows it.
    ///
    /// This is the trailer's problem alone. The header and the start script keep
    /// decoding either way, so a future engine's replay still lists its players.
    pub fn require_known_layout(&self) -> Result<(), String> {
        if self.version != DEMO_VERSION {
            return Err(unknown_layout("version", self.version, DEMO_VERSION));
        }
        if self.header_size != HEADER_V5_SIZE {
            return Err(unknown_layout(
                "headerSize",
                self.header_size,
                HEADER_V5_SIZE,
            ));
        }
        if self.team_stat_elem_size < TEAM_STAT_ELEM_SIZE {
            return Err(unknown_layout(
                "teamStatElemSize",
                self.team_stat_elem_size,
                TEAM_STAT_ELEM_SIZE,
            ));
        }
        if self.player_stat_elem_size < PLAYER_STAT_ELEM_SIZE {
            return Err(unknown_layout(
                "playerStatElemSize",
                self.player_stat_elem_size,
                PLAYER_STAT_ELEM_SIZE,
            ));
        }
        Ok(())
    }

    /// The offset the trailer starts at: past the header, the start script and
    /// the demo stream.
    pub fn trailer_start(&self) -> Result<usize, String> {
        self.header_size
            .checked_add(self.script_size)
            .and_then(|n| n.checked_add(self.demo_stream_size))
            .ok_or_else(|| "demo header reports an impossible file layout".into())
    }
}

/// The one sentence every layout refusal says, so the reader learns which field
/// disagreed and that the rest of the replay is unaffected.
pub fn unknown_layout(
    field: &str,
    got: impl std::fmt::Display,
    want: impl std::fmt::Display,
) -> String {
    format!(
        "this replay's statistics are in a format coilbox does not read: the header's {field} is {got}, not {want}. The map and the players still decode."
    )
}

/// A header count/size field. It is an `i32` on disk and can never sensibly be
/// negative, so a negative one is a refusal rather than a cast.
pub fn size_at(buf: &[u8], off: usize, what: &str) -> Result<usize, String> {
    let v = i32_at(buf, off)?;
    usize::try_from(v).map_err(|_| format!("demo header reports a negative {what} ({v})"))
}

/// Read a replay's trailer: the winning ally-teams and every team's statistics
/// samples, with no engine folder and no subprocess.
///
/// The whole file is read because the trailer is at the end of it. That is the
/// cost of the data, and it is paid on demand for one replay rather than during
/// listing.
pub fn read_trailer(demo: &Path) -> Result<DemoTrailer, String> {
    let (bytes, _) = read_all_maybe_gzip(demo)?;
    decode_trailer(&bytes)
}

/// The trailer's layout, verified by hand-decoding the replays in `~/.spring/demos`
/// rather than read off a header file:
///
/// ```text
/// [winningAllyTeamsSize bytes]      one byte per winning ally-team
/// [playerStatSize bytes]            numPlayers * playerStatElemSize
/// [numTeams * i32]                  every team's sample count, all of them first
/// [the samples]                     team by team, teamStatElemSize each
/// ```
///
/// The sample counts come as one run *before* any samples, not interleaved with
/// them. Read interleaved, they either overrun the file or stop short of it on
/// every real replay measured, and put the next team's count where the first
/// sample's frame belongs.
///
/// `teamStatSize` covers the counts and the samples together, so on a 3 team 490
/// second game it is `12 + 3*34*80 = 8172`, which matched to the byte.
pub fn decode_trailer(bytes: &[u8]) -> Result<DemoTrailer, String> {
    if bytes.len() < MIN_HEADER || &bytes[..MAGIC.len()] != MAGIC {
        return Err("not a Spring demo file (bad magic)".into());
    }
    let h = DemoHeader::parse(bytes)?;
    h.require_known_layout()?;
    let mut at = h.trailer_start()?;

    let winning_ally_teams = take(
        bytes,
        &mut at,
        h.winning_ally_teams_size,
        "winning ally-teams",
    )?
    .iter()
    .map(|&b| b as u32)
    .collect();

    // The player statistics block's declared size has to agree with its own
    // element size, or the team statistics behind it are not where we think
    // they are.
    let players_expect = h
        .num_players
        .checked_mul(h.player_stat_elem_size)
        .ok_or("demo header reports an impossible player statistics size")?;
    if h.player_stat_size != players_expect {
        return Err(format!(
            "demo header disagrees with itself: playerStatSize is {} but {} players of {} bytes is {players_expect}",
            h.player_stat_size, h.num_players, h.player_stat_elem_size
        ));
    }
    let player_block = take(bytes, &mut at, h.player_stat_size, "player statistics")?;
    // Strided by the declared element size, not by our own 20, so a struct that
    // grew at the end still decodes (`require_known_layout` has already refused
    // one that shrank).
    let players: Vec<PlayerStats> = player_block
        .chunks_exact(h.player_stat_elem_size)
        .map(read_player_stats)
        .collect();

    let block = take(bytes, &mut at, h.team_stat_size, "team statistics")?;
    let teams = decode_team_stats(block, h.num_teams, h.team_stat_elem_size)?;

    Ok(DemoTrailer {
        winning_ally_teams,
        team_stat_period_sec: h.team_stat_period.max(0) as u32,
        // A match the engine recorded nothing for says so by giving every team
        // zero samples, and the player statistics beside them are then whatever
        // was in that memory rather than a measurement (issue #1190). The check
        // is here, at the only place the bytes are turned into a value, because
        // a caller that has the numbers in hand has already lost the argument.
        players: teams
            .iter()
            .any(|t| !t.samples.is_empty())
            .then_some(players),
        teams,
    })
}

/// One `PlayerStatistics` row from the first 20 bytes of `raw` (which may be
/// longer, the same way a team sample may be).
///
/// The order is the on-disk one, `numCommands` first. See [`PlayerStats`] for
/// why that is not the order the engine's header declares.
pub fn read_player_stats(raw: &[u8]) -> PlayerStats {
    let i =
        |n: usize| i32::from_le_bytes([raw[n * 4], raw[n * 4 + 1], raw[n * 4 + 2], raw[n * 4 + 3]]);
    PlayerStats {
        num_commands: i(0),
        unit_commands: i(1),
        mouse_pixels: i(2),
        mouse_clicks: i(3),
        key_presses: i(4),
    }
}

/// Advance `at` past `n` bytes and hand them back, or refuse naming what ran out.
/// A trailer shorter than the header says is the one thing a packed-struct read
/// cannot recover from, because every later field would then be read from
/// whatever happens to be there.
pub fn take<'a>(bytes: &'a [u8], at: &mut usize, n: usize, what: &str) -> Result<&'a [u8], String> {
    let end = at
        .checked_add(n)
        .ok_or_else(|| format!("demo header reports an impossible {what} size"))?;
    let slice = bytes.get(*at..end).ok_or_else(|| {
        format!(
            "demo file is truncated: {what} needs {n} bytes at offset {at}, the file ends at {}",
            bytes.len()
        )
    })?;
    *at = end;
    Ok(slice)
}

/// Split the team statistics block into one series per team.
///
/// `elem` is the header's declared element size and is what the read strides by,
/// which is not necessarily the 80 bytes we know how to read: a struct that grew
/// at the end still decodes correctly for the fields we understand. It may not be
/// *smaller* than that, because then our own read would run into the next sample.
pub fn decode_team_stats(
    block: &[u8],
    num_teams: usize,
    elem: usize,
) -> Result<Vec<TeamStatSeries>, String> {
    if elem < TEAM_STAT_ELEM_SIZE {
        return Err(unknown_layout(
            "teamStatElemSize",
            elem,
            TEAM_STAT_ELEM_SIZE,
        ));
    }
    let counts_len = num_teams
        .checked_mul(4)
        .ok_or("demo header reports an impossible team count")?;
    let counts = block
        .get(..counts_len)
        .ok_or("demo file is truncated: the team statistics block has no room for its counts")?;

    let mut at = counts_len;
    let mut teams = Vec::with_capacity(num_teams);
    for team in 0..num_teams {
        let n = size_at(counts, team * 4, "team sample count")?;
        // Sized before it is allocated, so a count the file does not back cannot
        // ask for the memory first and fail afterwards.
        let need = n
            .checked_mul(elem)
            .ok_or("demo header reports an impossible sample count")?;
        let raw = block.get(at..at + need).ok_or_else(|| {
            format!(
                "demo file is truncated: team {team} claims {n} statistics samples, the file holds {}",
                (block.len() - at) / elem
            )
        })?;
        at += need;
        teams.push(TeamStatSeries {
            team: team as i32,
            samples: raw.chunks_exact(elem).map(read_team_stat_sample).collect(),
        });
    }
    if at != block.len() {
        return Err(format!(
            "demo header disagrees with itself: teamStatSize is {} but its counts add up to {at}",
            block.len()
        ));
    }
    Ok(teams)
}

/// One `TeamStatistics` sample from the first 80 bytes of `raw` (which may be
/// longer, see [`decode_team_stats`]): `i32 frame`, 12 `f32`, 7 `i32`.
pub fn read_team_stat_sample(raw: &[u8]) -> TeamStatSample {
    let word = |n: usize| [raw[n * 4], raw[n * 4 + 1], raw[n * 4 + 2], raw[n * 4 + 3]];
    let i = |n: usize| i32::from_le_bytes(word(n));
    let f = |n: usize| f32::from_le_bytes(word(n));
    TeamStatSample {
        frame: i(0),
        metal_used: f(1),
        energy_used: f(2),
        metal_produced: f(3),
        energy_produced: f(4),
        metal_excess: f(5),
        energy_excess: f(6),
        metal_received: f(7),
        energy_received: f(8),
        metal_sent: f(9),
        energy_sent: f(10),
        damage_dealt: f(11),
        damage_received: f(12),
        units_produced: i(13),
        units_died: i(14),
        units_received: i(15),
        units_sent: i(16),
        units_captured: i(17),
        units_out_captured: i(18),
        units_killed: i(19),
    }
}

/// The marker section coilbox stamps into a remixed replay's start-script. The
/// engine ignores unknown sections at playback, so it's inert there; the Replays
/// UI reads it to flag the file as a coilbox remix (not an engine-recorded demo).
pub const REMIX_SECTION: &str = "coilbox";

/// The game a replay's messages came from: the start script's `gametype`, or
/// for a remix the one its marker says it was recorded on. Empty when the script
/// names none.
pub fn recorded_game(script: &[u8]) -> String {
    let game = find_game(&parse_tdf(&String::from_utf8_lossy(script)));
    read_remix_marker(&game)
        .source
        .unwrap_or_else(|| game.get("gametype").unwrap_or("").to_string())
}

/// The `[coilbox]` remix marker read back from a start-script.
#[derive(Default, PartialEq, Debug)]
pub struct RemixMarker {
    pub remixed: bool,
    /// The gametype the replay was originally recorded on.
    pub source: Option<String>,
    /// The original replay's filename.
    pub origin: Option<String>,
}

/// Read the `[coilbox]` remix marker from a parsed `[game]` section.
pub fn read_remix_marker(game: &Section) -> RemixMarker {
    let Some(marker) = game.child(REMIX_SECTION) else {
        return RemixMarker::default();
    };
    let non_empty = |k: &str| marker.get(k).filter(|s| !s.is_empty()).map(str::to_string);
    RemixMarker {
        remixed: marker.get("remix") == Some("1"),
        source: non_empty("source"),
        origin: non_empty("origin"),
    }
}

/// Read the whole demo into memory, gunzipping when it starts with the gzip magic
/// (`1f 8b`). Returns the decompressed bytes and whether the source was gzipped
/// (so the rewrite re-emits the same container).
pub fn read_all_maybe_gzip(demo: &Path) -> Result<(Vec<u8>, bool), String> {
    let raw = std::fs::read(demo).map_err(|e| format!("read demo: {e}"))?;
    if raw.len() >= 2 && raw[0] == 0x1f && raw[1] == 0x8b {
        let mut out = Vec::new();
        GzDecoder::new(&raw[..])
            .read_to_end(&mut out)
            .map_err(|e| format!("gunzip demo: {e}"))?;
        Ok((out, true))
    } else {
        Ok((raw, false))
    }
}

pub fn put_i32_at(buf: &mut [u8], off: usize, v: i32) {
    buf[off..off + 4].copy_from_slice(&v.to_le_bytes());
}

/// Overwrite a fixed-width, NUL-terminated C-string field in place (truncating to
/// keep a terminator; no length shift, so no header offsets move).
pub fn put_cstr_at(buf: &mut [u8], off: usize, len: usize, s: &str) {
    let field = &mut buf[off..off + len];
    field.fill(0);
    let src = s.as_bytes();
    let n = src.len().min(len - 1);
    field[..n].copy_from_slice(&src[..n]);
}

/// Replace the value of the (case-insensitive) `gametype` key in a start-script,
/// keeping everything else byte-for-byte. Errors if no `gametype` key is present.
pub fn replace_gametype(script: &str, new_value: &str) -> Result<String, String> {
    let lower = script.to_ascii_lowercase();
    let bytes = script.as_bytes();
    let mut from = 0usize;
    while let Some(rel) = lower[from..].find("gametype") {
        let k = from + rel;
        // Only a real key: the previous non-space char is a separator (or start).
        let at_key_start = script[..k]
            .rfind(|c: char| !c.is_whitespace())
            .map(|p| matches!(bytes[p], b';' | b'{' | b'}'))
            .unwrap_or(true);
        let mut j = k + "gametype".len();
        while j < bytes.len() && bytes[j].is_ascii_whitespace() {
            j += 1;
        }
        if at_key_start && j < bytes.len() && bytes[j] == b'=' {
            let val_start = j + 1;
            let val_end = script[val_start..]
                .find(';')
                .map(|p| val_start + p)
                .unwrap_or(script.len());
            let mut out = String::with_capacity(script.len() + new_value.len());
            out.push_str(&script[..val_start]);
            out.push_str(new_value);
            out.push_str(&script[val_end..]);
            return Ok(out);
        }
        from = k + "gametype".len();
    }
    Err("start-script has no gametype key to rewrite".into())
}

/// Whether two paths refer to the same file, preferring canonical comparison (so
/// symlinks / `..` spellings can't slip past) and falling back to raw equality
/// when a path doesn't yet exist.
pub fn same_path(a: &Path, b: &Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => a == b,
    }
}

/// Write `bytes` to `dst` atomically: a temp file in the same directory, then a
/// rename over the (non-existent) destination.
pub fn atomic_write(dst: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = dst.parent().unwrap_or_else(|| Path::new("."));
    let fname = dst.file_name().and_then(|n| n.to_str()).unwrap_or("demo");
    let tmp = dir.join(format!(".{fname}.tmp"));
    std::fs::write(&tmp, bytes).map_err(|e| format!("write demo: {e}"))?;
    std::fs::rename(&tmp, dst).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("finalize demo: {e}")
    })
}

// ---- TDF start-script parsing ----------------------------------------------

/// A TDF section: scalar `key=value;` pairs plus nested `[name]{...}` children.
#[derive(Default)]
pub struct Section {
    pub keys: HashMap<String, String>,
    pub children: Vec<(String, Section)>,
}

impl Section {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.keys.get(key).map(String::as_str)
    }
    pub fn child(&self, name: &str) -> Option<&Section> {
        self.children
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, s)| s)
    }
}

/// Parse a Spring start-script (TDF). Section names are lowercased; keys are
/// lowercased, values kept verbatim.
pub fn parse_tdf(src: &str) -> Section {
    let bytes = src.as_bytes();
    let mut i = 0usize;
    parse_body(bytes, &mut i)
}

pub fn parse_body(bytes: &[u8], i: &mut usize) -> Section {
    let mut sec = Section::default();
    loop {
        skip_ws(bytes, i);
        if *i >= bytes.len() {
            break;
        }
        match bytes[*i] {
            b'}' => {
                *i += 1;
                break;
            }
            b'[' => {
                *i += 1;
                let name = read_until(bytes, i, b"]").trim().to_lowercase();
                if *i < bytes.len() && bytes[*i] == b']' {
                    *i += 1;
                }
                skip_ws(bytes, i);
                if *i < bytes.len() && bytes[*i] == b'{' {
                    *i += 1;
                    let child = parse_body(bytes, i);
                    sec.children.push((name, child));
                }
            }
            _ => {
                let key = read_until(bytes, i, b"=;\n{}").trim().to_lowercase();
                if *i < bytes.len() && bytes[*i] == b'=' {
                    *i += 1;
                    let val = read_until(bytes, i, b";\n").trim().to_string();
                    if *i < bytes.len() && bytes[*i] == b';' {
                        *i += 1;
                    }
                    if !key.is_empty() {
                        sec.keys.insert(key, val);
                    }
                } else if *i < bytes.len() {
                    // Stray token (e.g. a `;` after a `}`); advance to avoid a stall.
                    *i += 1;
                }
            }
        }
    }
    sec
}

/// Skip whitespace and `//` line comments.
pub fn skip_ws(bytes: &[u8], i: &mut usize) {
    loop {
        while *i < bytes.len() && bytes[*i].is_ascii_whitespace() {
            *i += 1;
        }
        if *i + 1 < bytes.len() && bytes[*i] == b'/' && bytes[*i + 1] == b'/' {
            while *i < bytes.len() && bytes[*i] != b'\n' {
                *i += 1;
            }
        } else {
            break;
        }
    }
}

pub fn read_until(bytes: &[u8], i: &mut usize, stops: &[u8]) -> String {
    let start = *i;
    while *i < bytes.len() && !stops.contains(&bytes[*i]) {
        *i += 1;
    }
    String::from_utf8_lossy(&bytes[start..*i]).into_owned()
}

/// The top-level start-script wraps everything in `[game]{...}`; return it (or a
/// degenerate empty section if the script is unparseable).
/// Extract `(mapName, gameType)` from a start-script's `[GAME]` block — shared by
/// the replay decode and the savegame reader (saves embed the same start-script).
/// Empty fields become `None`.
pub fn script_map_and_game(script: &str) -> (Option<String>, Option<String>) {
    let game = find_game(&parse_tdf(script));
    let non_empty = |s: &str| (!s.is_empty()).then(|| s.to_string());
    (
        game.get("mapname").and_then(non_empty),
        game.get("gametype").and_then(non_empty),
    )
}

pub fn find_game(root: &Section) -> Section {
    // Reparse path is awkward with borrows; just clone the child's contents we
    // need by returning the root when no [game] wrapper is present (some scripts
    // are emitted without it).
    if root.child("game").is_some() {
        // Move the matching child out.
        // (children is small; linear find is fine.)
        for (name, sec) in &root.children {
            if name == "game" {
                return clone_section(sec);
            }
        }
    }
    clone_section(root)
}

pub fn clone_section(s: &Section) -> Section {
    Section {
        keys: s.keys.clone(),
        children: s
            .children
            .iter()
            .map(|(n, c)| (n.clone(), clone_section(c)))
            .collect(),
    }
}

/// Index suffix of a section name like `player10` / `team6` / `allyteam1`.
pub fn index_suffix(name: &str, prefix: &str) -> Option<i32> {
    name.strip_prefix(prefix)?.parse::<i32>().ok()
}

/// A synthetic replay builder for the tests of this crate and, behind the
/// `test-support` feature, the tests of the crates that use it.
#[cfg(any(test, feature = "test-support"))]
pub mod fixture {
    use super::*;
    use std::io::Write;

    pub const SCRIPT: &str = "[game]\n{\n\
        mapname=Valles Marineris 2.6.1;\n\
        gametype=Beyond All Reason test-30018;\n\
        startpostype=2;\n\
        [player0]\n{\nname=Alice;\nteam=0;\nspectator=0;\ncountrycode=GB;\nskill=[25.0];\n}\n\
        [player1]\n{\nname=Bob;\nteam=1;\nspectator=0;\n}\n\
        [player2]\n{\nname=Specs;\nspectator=1;\n}\n\
        [team0]\n{\nallyteam=0;\nteamleader=0;\nside=Armada;\nrgbcolor=0.1 0.2 0.3;\n}\n\
        [team1]\n{\nallyteam=1;\nteamleader=1;\nside=Cortex;\nrgbcolor=0.5 0.6 0.7;\n}\n\
        [allyteam0]\n{\nstartrectleft=0;\nstartrecttop=0;\nstartrectright=0.3;\nstartrectbottom=1;\nnumallies=0;\n}\n\
        [allyteam1]\n{\nstartrectleft=0.7;\nstartrecttop=0;\nstartrectright=1;\nstartrectbottom=1;\nnumallies=0;\n}\n\
        [modoptions]\n{\nzombies=disabled;\nemptyval=;\n}\n}\n";

    pub fn put_i32(b: &mut [u8], off: usize, v: i32) {
        b[off..off + 4].copy_from_slice(&v.to_le_bytes());
    }
    pub fn put_u64(b: &mut [u8], off: usize, v: u64) {
        b[off..off + 8].copy_from_slice(&v.to_le_bytes());
    }

    /// A synthetic replay, built byte by byte.
    ///
    /// A packed-struct file read at the wrong offset does not fail. It returns
    /// numbers, and they look exactly like the right ones, so the only thing that
    /// proves an offset is a file whose every byte a test chose. A real replay
    /// proves one engine version and hides which byte mattered.
    ///
    /// The default is the smallest valid v5 file: a header, a start script, and
    /// an empty trailer, which is what the engine leaves behind when a recording
    /// is aborted. Every other case sets one field and changes nothing else.
    pub struct DemoFixture {
        pub version: i32,
        /// Also where the start script begins, so a header that grew moves every
        /// offset behind it.
        pub header_size: usize,
        pub engine_version: String,
        pub script: String,
        /// Stands in for the recorded packet stream, which nothing here decodes.
        pub stream: Vec<u8>,
        /// One ally-team id per byte.
        pub winning_ally_teams: Vec<u8>,
        /// Per player, the five `i32` in their true on-disk order: `numCommands`,
        /// `unitCommands`, `mousePixels`, `mouseClicks`, `keyPresses`.
        /// `PlayerStatistics` derives from `TeamControllerStatistics`, so the base
        /// members come first and this is not the order the header file declares.
        pub player_stats: Vec<[i32; 5]>,
        pub player_stat_elem_size: usize,
        /// Per team, its samples in recording order.
        pub team_samples: Vec<Vec<TeamStatSample>>,
        pub team_stat_elem_size: usize,
        pub team_stat_period: i32,
        pub game_time: i32,
        pub wallclock: i32,
        /// The 16 bytes of the header's game id.
        pub game_id: [u8; 16],
        /// Bytes chopped off the end once everything is written, for a file that
        /// stops before the trailer the header promised.
        pub truncate_by: usize,
    }

    impl Default for DemoFixture {
        fn default() -> Self {
            DemoFixture {
                version: 5,
                header_size: 352,
                engine_version: "105.1.2 TEST".into(),
                script: SCRIPT.into(),
                stream: Vec::new(),
                winning_ally_teams: Vec::new(),
                player_stats: Vec::new(),
                player_stat_elem_size: 20,
                team_samples: Vec::new(),
                team_stat_elem_size: 80,
                team_stat_period: 15,
                game_time: 2356,
                wallclock: 2531,
                game_id: std::array::from_fn(|k| 0xA0 + k as u8),
                truncate_by: 0,
            }
        }
    }

    /// Filler written into the part of a sample past the 80 bytes we know how to
    /// read, so a decoder that strides by its own idea of the size reads this
    /// rather than the next sample and is caught rather than plausible.
    const SAMPLE_PADDING: u8 = 0xEE;

    impl DemoFixture {
        pub fn bytes(&self) -> Vec<u8> {
            let mut h = vec![0u8; self.header_size];
            h[..MAGIC.len()].copy_from_slice(MAGIC);
            put_i32(&mut h, 16, self.version);
            put_i32(&mut h, OFF_HEADER_SIZE, self.header_size as i32);
            let ver = self.engine_version.as_bytes();
            h[OFF_VERSION_STRING..OFF_VERSION_STRING + ver.len()].copy_from_slice(ver);
            h[OFF_GAME_ID..OFF_GAME_ID + 16].copy_from_slice(&self.game_id);
            put_u64(&mut h, OFF_UNIX_TIME, 1_777_320_845);
            put_i32(&mut h, OFF_SCRIPT_SIZE, self.script.len() as i32);
            put_i32(&mut h, OFF_DEMO_STREAM_SIZE, self.stream.len() as i32);
            put_i32(&mut h, OFF_GAME_TIME, self.game_time);
            put_i32(&mut h, OFF_WALLCLOCK, self.wallclock);
            put_i32(&mut h, OFF_NUM_PLAYERS, self.player_stats.len() as i32);
            put_i32(
                &mut h,
                OFF_PLAYER_STAT_SIZE,
                (self.player_stats.len() * self.player_stat_elem_size) as i32,
            );
            put_i32(
                &mut h,
                OFF_PLAYER_STAT_ELEM_SIZE,
                self.player_stat_elem_size as i32,
            );
            put_i32(&mut h, OFF_NUM_TEAMS, self.team_samples.len() as i32);
            let total: usize = self.team_samples.iter().map(Vec::len).sum();
            put_i32(
                &mut h,
                OFF_TEAM_STAT_SIZE,
                (self.team_samples.len() * 4 + total * self.team_stat_elem_size) as i32,
            );
            put_i32(
                &mut h,
                OFF_TEAM_STAT_ELEM_SIZE,
                self.team_stat_elem_size as i32,
            );
            put_i32(&mut h, OFF_TEAM_STAT_PERIOD, self.team_stat_period);
            put_i32(
                &mut h,
                OFF_WINNING_ALLY_TEAMS_SIZE,
                self.winning_ally_teams.len() as i32,
            );

            h.extend_from_slice(self.script.as_bytes());
            h.extend_from_slice(&self.stream);
            h.extend_from_slice(&self.winning_ally_teams);
            for p in &self.player_stats {
                // As with a sample, a field past the declared size is dropped
                // rather than written, so a shrunk element is a struct with its
                // tail missing.
                let mut elem = vec![0u8; self.player_stat_elem_size];
                for (k, v) in p.iter().enumerate() {
                    if k * 4 + 4 <= self.player_stat_elem_size {
                        put_i32(&mut elem, k * 4, *v);
                    }
                }
                h.extend_from_slice(&elem);
            }
            // Every team's sample count first, as one run, then every team's
            // samples behind them. Measured on real replays, not inferred.
            for team in &self.team_samples {
                let mut n = [0u8; 4];
                put_i32(&mut n, 0, team.len() as i32);
                h.extend_from_slice(&n);
            }
            for team in &self.team_samples {
                for s in team {
                    h.extend_from_slice(&self.sample_bytes(s));
                }
            }
            h.truncate(h.len() - self.truncate_by.min(h.len()));
            h
        }

        /// One sample: `i32 frame`, 12 `f32`, 7 `i32`, then padding out to the
        /// declared element size.
        ///
        /// A field past the declared size is dropped rather than written, so an
        /// element smaller than 80 bytes is a struct with its tail missing, which
        /// is what a shrunk `TeamStatistics` would look like.
        fn sample_bytes(&self, s: &TeamStatSample) -> Vec<u8> {
            let mut b = vec![SAMPLE_PADDING; self.team_stat_elem_size];
            let fits = |n: usize| n * 4 + 4 <= self.team_stat_elem_size;
            let ints = [
                (0, s.frame),
                (13, s.units_produced),
                (14, s.units_died),
                (15, s.units_received),
                (16, s.units_sent),
                (17, s.units_captured),
                (18, s.units_out_captured),
                (19, s.units_killed),
            ];
            for (n, v) in ints.into_iter().filter(|(n, _)| fits(*n)) {
                put_i32(&mut b, n * 4, v);
            }
            let floats = [
                (1, s.metal_used),
                (2, s.energy_used),
                (3, s.metal_produced),
                (4, s.energy_produced),
                (5, s.metal_excess),
                (6, s.energy_excess),
                (7, s.metal_received),
                (8, s.energy_received),
                (9, s.metal_sent),
                (10, s.energy_sent),
                (11, s.damage_dealt),
                (12, s.damage_received),
            ];
            for (n, v) in floats.into_iter().filter(|(n, _)| fits(*n)) {
                b[n * 4..n * 4 + 4].copy_from_slice(&v.to_le_bytes());
            }
            b
        }

        pub fn gzipped(&self) -> Vec<u8> {
            let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
            enc.write_all(&self.bytes()).unwrap();
            enc.finish().unwrap()
        }
    }
}
