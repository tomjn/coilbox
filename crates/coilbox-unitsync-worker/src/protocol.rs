//! How the plugin talks to a worker that stays running (issue #3722).
//!
//! A worker started with [`SERVE_FLAG`] reads one request per line on its
//! standard input and answers each on its standard output. Both ends are in
//! this file so they cannot drift apart.
//!
//! A request is one line of JSON: an id and the argument list a one-shot worker
//! would have been started with.
//!
//! A reply is a frame:
//!
//! ```text
//! <newline>
//! @coilbox-unitsync <token> {"id":7,"code":0,"len":1234}<newline>
//! <1234 bytes><newline>
//! ```
//!
//! The engine's library shares the worker's standard output, and nothing stops
//! it printing there. So a reply is never "whatever came out". The reader skips
//! every line that does not start with the marker and the token, and takes the
//! reply's bytes by length. The token is made up by the plugin for each worker
//! it starts and handed over in [`TOKEN_ENV`], so text an archive manages to get
//! printed cannot pass for a frame. The id says which request the reply answers.
//!
//! A frame whose header says `"progress":true` is not the reply. It is one line
//! of progress on the request with that id, which still has its reply to come.

use coilbox_assimp::Notes;
use serde::{Deserialize, Serialize};
use std::io::{self, BufRead, Read, Write};
use std::path::PathBuf;

/// The first argument of a worker that stays running.
pub const SERVE_FLAG: &str = "--serve";

/// The environment variable the plugin puts a new worker's token in.
pub const TOKEN_ENV: &str = "COILBOX_UNITSYNC_SERVE_TOKEN";

/// The environment variable naming the only engine settings file a worker may
/// read, set while a content folder is read only (issue #5896). Unitsync would
/// otherwise read, and rewrite, the one in every data folder.
pub const SETTINGS_FILE_ENV: &str = "COILBOX_UNITSYNC_SETTINGS_FILE";

/// The only argument of a request that is not a read: nothing is waiting for
/// this worker, so it lets go of the game it kept mounted for the next read
/// (issue #3728). It gets no reply.
pub const RELEASE_FLAG: &str = "--release";

/// The only argument of a worker that reads one model file for the unit builder
/// (issue #7310). It loads no engine. A [`ReadModel`] goes in on its standard
/// input, and what comes back is either one frame with code 1 that says why the
/// file could not be read, or two with code 0: a [`ReadModelSummary`] and the
/// model as an `.s3o` that names no textures.
pub const READ_MODEL_FLAG: &str = "--read-model";

/// The largest `.s3o` [`READ_MODEL_FLAG`] answers with.
pub const MAX_MODEL_BYTES: usize = coilbox_assimp::MAX_UNIT_BYTES;

/// What every frame's header line starts with.
pub const MARKER: &str = "@coilbox-unitsync";

/// How long a worker waits for another process's `Init` or `UnInit` before going
/// ahead without the engine's init lock. `initlock.rs` in the worker says where
/// the figure comes from. It lives here so the plugin, which waits for a
/// worker's `UnInit` on the way out, reads the same value.
pub const INIT_LOCK_WAIT: std::time::Duration = std::time::Duration::from_secs(60);

/// One read asked of a running worker.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Request {
    pub id: u64,
    /// The arguments a one-shot worker would be started with for this read.
    pub args: Vec<String>,
}

/// A model file for [`READ_MODEL_FLAG`] to read.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReadModel {
    pub path: PathBuf,
    /// The file's extension in lower case, which says what format it is in.
    pub format: String,
    /// The file is the game maker's own, so what its materials name is kept.
    pub own: bool,
    /// The table the Lua file beside the model returned, and null without one.
    pub metafile: serde_json::Value,
}

/// What a model file says that an `.s3o` cannot hold.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ReadModelSummary {
    /// The file name of the texture the materials name.
    pub texture: Option<String>,
    /// How many metres long the file says its unit is.
    pub unit: Option<f32>,
    pub notes: Notes,
}

/// How long one `Init` took, for the plugin's dev log.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct InitTiming {
    /// Time spent queued behind another process's `Init`.
    pub lock_wait_ms: u64,
    pub call_ms: u64,
}

/// A reply's header: which request it answers and how it went.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReplyHead {
    pub id: u64,
    /// The exit code a one-shot worker would have ended with.
    pub code: i32,
    /// Set when answering this request ran `Init`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub init: Option<InitTiming>,
    /// How long each mount of an archive set took while answering this request,
    /// in milliseconds. One entry per `AddAllArchives` call, for the plugin's
    /// dev log (issue #3728).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mount_ms: Vec<u64>,
    /// This frame is a line of progress, and the reply is still to come.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub progress: bool,
}

/// The header as it is written, with the length of the bytes that follow.
#[derive(Serialize, Deserialize)]
struct WireHead {
    #[serde(flatten)]
    head: ReplyHead,
    len: usize,
}

/// Write one request and flush it, so the worker sees it now.
pub fn write_request(out: &mut impl Write, request: &Request) -> io::Result<()> {
    let line = serde_json::to_string(request).map_err(io::Error::other)?;
    out.write_all(line.as_bytes())?;
    out.write_all(b"\n")?;
    out.flush()
}

/// Read the next request. `Ok(None)` when the input has closed, which is how a
/// worker learns the plugin has gone.
pub fn read_request(input: &mut impl BufRead) -> io::Result<Option<Request>> {
    loop {
        let mut line = String::new();
        if input.read_line(&mut line)? == 0 {
            return Ok(None);
        }
        if line.trim().is_empty() {
            continue;
        }
        return serde_json::from_str(&line)
            .map(Some)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e));
    }
}

/// Write one reply frame and flush it.
///
/// The frame opens with a newline so its header starts a line even when the
/// engine left half a line behind it.
pub fn write_reply(
    out: &mut impl Write,
    token: &str,
    head: &ReplyHead,
    payload: &[u8],
) -> io::Result<()> {
    let wire = WireHead {
        head: head.clone(),
        len: payload.len(),
    };
    let header = serde_json::to_string(&wire).map_err(io::Error::other)?;
    let mut frame = Vec::with_capacity(payload.len() + header.len() + token.len() + 32);
    frame.push(b'\n');
    frame.extend_from_slice(MARKER.as_bytes());
    frame.push(b' ');
    frame.extend_from_slice(token.as_bytes());
    frame.push(b' ');
    frame.extend_from_slice(header.as_bytes());
    frame.push(b'\n');
    frame.extend_from_slice(payload);
    frame.push(b'\n');
    out.write_all(&frame)?;
    out.flush()
}

/// Read the next reply frame, skipping everything that is not one.
///
/// `Ok(None)` when the output closed between frames, which is a worker that has
/// exited. An `Err` is a frame that started and did not finish as one: a header
/// that does not parse, or fewer bytes than it promised. The caller cannot trust
/// anything after either, so both end the worker.
pub fn read_reply(
    input: &mut impl BufRead,
    token: &str,
) -> io::Result<Option<(ReplyHead, Vec<u8>)>> {
    read_reply_with(input, token, usize::MAX, u64::MAX)
}

/// The longest header line [`read_reply_within`] reads, with its newline. The
/// longest a `--read-model` worker writes is under 40 bytes.
const MAX_HEADER_BYTES: u64 = 1024;

/// [`read_reply`] that refuses a reply longer than `most` bytes, or with a header
/// longer than [`MAX_HEADER_BYTES`].
pub fn read_reply_within(
    input: &mut impl BufRead,
    token: &str,
    most: usize,
) -> io::Result<Option<(ReplyHead, Vec<u8>)>> {
    read_reply_with(input, token, most, MAX_HEADER_BYTES)
}

fn read_reply_with(
    input: &mut impl BufRead,
    token: &str,
    most: usize,
    most_header: u64,
) -> io::Result<Option<(ReplyHead, Vec<u8>)>> {
    let prefix = format!("{MARKER} {token} ");
    loop {
        match line_start(input, prefix.as_bytes())? {
            LineStart::Closed => return Ok(None),
            LineStart::Other { ended: true } => continue,
            LineStart::Other { ended: false } => {
                if input.skip_until(b'\n')? == 0 {
                    return Ok(None);
                }
                continue;
            }
            LineStart::Frame => {}
        }
        let mut header = Vec::new();
        let mut line = Read::take(&mut *input, most_header);
        line.read_until(b'\n', &mut header)?;
        if !header.ends_with(b"\n") && header.len() as u64 == most_header {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                format!("a reply's header is longer than {most_header} bytes"),
            ));
        }
        if header.pop() != Some(b'\n') {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "the output closed in the middle of a reply's header",
            ));
        }
        let wire: WireHead = serde_json::from_slice(&header).map_err(|e| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("a reply's header does not parse: {e}"),
            )
        })?;
        if wire.len > most {
            return Err(io::Error::new(
                io::ErrorKind::FileTooLarge,
                format!("a reply is {} bytes, and may be {most}", wire.len),
            ));
        }
        let mut payload = vec![0u8; wire.len];
        input.read_exact(&mut payload).map_err(|e| {
            io::Error::new(
                e.kind(),
                format!("the output closed in the middle of a reply: {e}"),
            )
        })?;
        let mut end = [0u8; 1];
        input.read_exact(&mut end)?;
        if end[0] != b'\n' {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "a reply is longer than its header said",
            ));
        }
        return Ok(Some((wire.head, payload)));
    }
}

/// What the line the reader is at the start of turned out to be.
enum LineStart {
    /// The input closed.
    Closed,
    /// It starts with the marker and the token, both now consumed.
    Frame,
    /// Something else. `ended` when the byte that gave it away was the newline.
    Other { ended: bool },
}

/// Consume the start of a line for as long as it matches `prefix`.
///
/// A byte at a time and keeping none of them, so a line of any length that is
/// not a frame costs no memory.
fn line_start(input: &mut impl BufRead, prefix: &[u8]) -> io::Result<LineStart> {
    for &want in prefix {
        let got = match input.fill_buf()?.first() {
            Some(&byte) => byte,
            None => return Ok(LineStart::Closed),
        };
        input.consume(1);
        if got != want {
            return Ok(LineStart::Other {
                ended: got == b'\n',
            });
        }
    }
    Ok(LineStart::Frame)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    const TOKEN: &str = "0123456789abcdef";

    fn head(id: u64) -> ReplyHead {
        ReplyHead {
            id,
            code: 0,
            init: None,
            mount_ms: Vec::new(),
            progress: false,
        }
    }

    fn frame(token: &str, head: &ReplyHead, payload: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        write_reply(&mut out, token, head, payload).unwrap();
        out
    }

    #[test]
    fn a_request_survives_the_trip() {
        let request = Request {
            id: 42,
            args: vec!["--map".into(), "a map\nwith a newline".into()],
        };
        let mut wire = Vec::new();
        write_request(&mut wire, &request).unwrap();
        assert_eq!(
            wire.iter().filter(|&&b| b == b'\n').count(),
            1,
            "one request is one line, whatever its arguments hold"
        );
        let mut input = Cursor::new(wire);
        assert_eq!(read_request(&mut input).unwrap(), Some(request));
        assert_eq!(read_request(&mut input).unwrap(), None);
    }

    #[test]
    fn a_request_that_is_not_json_is_an_error() {
        let mut input = Cursor::new(b"--map foo\n".to_vec());
        assert!(read_request(&mut input).is_err());
    }

    #[test]
    fn a_reply_survives_the_trip() {
        let sent = ReplyHead {
            id: 7,
            code: 1,
            init: Some(InitTiming {
                lock_wait_ms: 3,
                call_ms: 190,
            }),
            mount_ms: vec![41, 3],
            progress: false,
        };
        let payload = b"{\"errors\":[]}\n";
        let mut input = Cursor::new(frame(TOKEN, &sent, payload));
        let (got, bytes) = read_reply(&mut input, TOKEN).unwrap().unwrap();
        assert_eq!(got, sent);
        assert_eq!(bytes, payload);
        assert!(read_reply(&mut input, TOKEN).unwrap().is_none());
    }

    #[test]
    fn replies_are_read_one_at_a_time_in_order() {
        let mut wire = frame(TOKEN, &head(1), b"first");
        wire.extend(frame(TOKEN, &head(2), b""));
        wire.extend(frame(TOKEN, &head(3), b"third"));
        let mut input = Cursor::new(wire);
        let mut seen = Vec::new();
        while let Some((head, bytes)) = read_reply(&mut input, TOKEN).unwrap() {
            seen.push((head.id, String::from_utf8(bytes).unwrap()));
        }
        assert_eq!(
            seen,
            vec![
                (1, "first".to_string()),
                (2, String::new()),
                (3, "third".to_string())
            ]
        );
    }

    #[test]
    fn what_the_engine_prints_is_not_a_reply() {
        let mut wire = b"Scanning: /maps\n[f=0] a line with no end".to_vec();
        wire.extend(frame(TOKEN, &head(5), b"the answer"));
        wire.extend_from_slice(b"\n\ntrailing noise\n");
        let mut input = Cursor::new(wire);
        let (got, bytes) = read_reply(&mut input, TOKEN).unwrap().unwrap();
        assert_eq!(got.id, 5);
        assert_eq!(bytes, b"the answer");
        assert!(read_reply(&mut input, TOKEN).unwrap().is_none());
    }

    #[test]
    fn a_frame_under_another_token_is_not_a_reply() {
        // What a hostile archive could get printed: a whole, well formed frame.
        // It does not know this worker's token.
        let mut wire = frame("ffffffffffffffff", &head(5), b"forged");
        wire.extend(frame(TOKEN, &head(5), b"real"));
        let mut input = Cursor::new(wire);
        let (_, bytes) = read_reply(&mut input, TOKEN).unwrap().unwrap();
        assert_eq!(bytes, b"real");
    }

    #[test]
    fn a_payload_that_looks_like_a_frame_is_still_payload() {
        let inner = frame(TOKEN, &head(99), b"nested");
        let mut input = Cursor::new(frame(TOKEN, &head(1), &inner));
        let (got, bytes) = read_reply(&mut input, TOKEN).unwrap().unwrap();
        assert_eq!(got.id, 1);
        assert_eq!(bytes, inner);
        assert!(read_reply(&mut input, TOKEN).unwrap().is_none());
    }

    #[test]
    fn a_reply_cut_short_is_an_error() {
        let whole = frame(TOKEN, &head(1), b"a reply that is cut off");
        let mut input = Cursor::new(whole[..whole.len() - 8].to_vec());
        assert!(read_reply(&mut input, TOKEN).is_err());
    }

    #[test]
    fn a_header_that_does_not_parse_is_an_error() {
        let wire = format!("\n{MARKER} {TOKEN} not json at all\n").into_bytes();
        let mut input = Cursor::new(wire);
        let err = read_reply(&mut input, TOKEN).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
    }

    #[test]
    fn a_reply_larger_than_it_may_be_is_refused_by_its_header() {
        let wire = frame(TOKEN, &head(1), b"twelve bytes");
        let (_, bytes) = read_reply_within(&mut Cursor::new(&wire), TOKEN, 12)
            .unwrap()
            .unwrap();
        assert_eq!(bytes, b"twelve bytes");
        let err = read_reply_within(&mut Cursor::new(&wire), TOKEN, 11).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::FileTooLarge);

        let len = u64::MAX;
        let wire = format!("\n{MARKER} {TOKEN} {{\"id\":1,\"code\":0,\"len\":{len}}}\n");
        let err = read_reply_within(&mut Cursor::new(wire), TOKEN, 11).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::FileTooLarge);
    }

    #[test]
    fn a_header_that_is_too_long_is_refused() {
        let with_mounts = |count: usize| {
            let sent = ReplyHead {
                mount_ms: vec![7; count],
                ..head(1)
            };
            (frame(TOKEN, &sent, b"answer"), sent)
        };
        let (short, _) = with_mounts(100);
        assert!(read_reply_within(&mut Cursor::new(&short), TOKEN, 6).is_ok());
        let (long, sent) = with_mounts(1000);
        let err = read_reply_within(&mut Cursor::new(&long), TOKEN, 6).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
        assert!(err.to_string().contains("longer than 1024"), "{err}");
        // A worker that keeps running can have mounted that many.
        let (got, _) = read_reply(&mut Cursor::new(&long), TOKEN).unwrap().unwrap();
        assert_eq!(got, sent);
    }

    #[test]
    fn a_reply_longer_than_its_header_says_is_an_error() {
        let wire = format!("\n{MARKER} {TOKEN} {{\"id\":1,\"code\":0,\"len\":2}}\nabcdef\n");
        let mut input = Cursor::new(wire.into_bytes());
        let err = read_reply(&mut input, TOKEN).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
    }
}
