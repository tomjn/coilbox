//! A loopback HTTP address that streams local audio and video to the webview.
//!
//! On Linux, WebKitGTK hands `<audio>` and `<video>` to GStreamer, and WebKit
//! only lets GStreamer load `blob:`, `data:`, `file:`, `http:` and `https:`
//! addresses. Registering `coilbox://` with WebKit does not change that, so a
//! clip served over it fails with `MEDIA_ERR_SRC_NOT_SUPPORTED` while a `fetch`
//! of the same address works (issue #5814). This server gives those clips an
//! `http://127.0.0.1` address instead, with range requests, so a long video
//! streams and seeks rather than being read whole into memory.
//!
//! Every address starts with a random secret, so another program on the machine
//! cannot read files through the server without it. It only ever serves the
//! files the caller's resolver names, and only audio and video.

use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::Arc;

/// A file the resolver found for a request, and the type to serve it as.
pub struct MediaFile {
    pub path: PathBuf,
    pub mime: &'static str,
}

/// A running server. It lives as long as the process.
pub struct MediaServer {
    base: String,
}

impl MediaServer {
    /// `http://127.0.0.1:<port>/<secret>`, with no trailing slash. A
    /// `coilbox://localhost/<path>` address becomes `<base>/<path>`.
    pub fn base(&self) -> &str {
        &self.base
    }
}

/// Start serving on an unused loopback port. `resolve` gets the request's path
/// after the secret, still percent-encoded and with its leading slash, the form
/// `coilbox://localhost/<path>` has as its URI path. A file whose type is not
/// audio or video is refused.
pub fn start<F>(resolve: F) -> io::Result<MediaServer>
where
    F: Fn(&str) -> Option<MediaFile> + Send + Sync + 'static,
{
    let mut secret = [0u8; 16];
    getrandom::fill(&mut secret).map_err(|e| io::Error::other(e.to_string()))?;
    let secret: String = secret.iter().map(|b| format!("{b:02x}")).collect();
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let base = format!("http://{}/{secret}", listener.local_addr()?);
    let prefix = format!("/{secret}/");
    let resolve = Arc::new(resolve);
    std::thread::Builder::new()
        .name("media-loopback".into())
        .spawn(move || {
            for stream in listener.incoming().flatten() {
                let resolve = resolve.clone();
                let prefix = prefix.clone();
                std::thread::spawn(move || {
                    // A player that seeks closes the connection mid-body, which
                    // is a write error here and nothing to report.
                    let _ = serve(stream, &prefix, &*resolve);
                });
            }
        })?;
    Ok(MediaServer { base })
}

fn serve(
    stream: TcpStream,
    prefix: &str,
    resolve: &dyn Fn(&str) -> Option<MediaFile>,
) -> io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or_default().to_string();
    let target = parts.next().unwrap_or_default().to_string();
    let mut range = None;
    loop {
        line.clear();
        if reader.read_line(&mut line)? == 0 || line.trim().is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("range") {
                range = Some(value.trim().to_string());
            }
        }
    }
    let mut out = stream;
    if method != "GET" && method != "HEAD" {
        return status_only(&mut out, "405 Method Not Allowed");
    }
    let Some(path) = target.strip_prefix(prefix) else {
        return status_only(&mut out, "404 Not Found");
    };
    let path = format!("/{}", path.split(['?', '#']).next().unwrap_or_default());
    let Some(media) = resolve(&path).filter(|m| is_media(m.mime)) else {
        return status_only(&mut out, "404 Not Found");
    };
    let Ok(mut file) = File::open(&media.path) else {
        return status_only(&mut out, "404 Not Found");
    };
    let len = file.metadata()?.len();
    let (status, start, count, content_range) = match parse_range(range.as_deref(), len) {
        Range::Whole => ("200 OK", 0, len, None),
        Range::Part(start, end) => (
            "206 Partial Content",
            start,
            end - start + 1,
            Some(format!("bytes {start}-{end}/{len}")),
        ),
        Range::Unsatisfiable => {
            let head = format!(
                "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            return out.write_all(head.as_bytes());
        }
    };
    let mut head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {}\r\nContent-Length: {count}\r\nAccept-Ranges: bytes\r\nCache-Control: no-cache\r\nConnection: close\r\n",
        media.mime
    );
    if let Some(content_range) = content_range {
        head.push_str(&format!("Content-Range: {content_range}\r\n"));
    }
    head.push_str("\r\n");
    out.write_all(head.as_bytes())?;
    if method == "HEAD" {
        return Ok(());
    }
    file.seek(SeekFrom::Start(start))?;
    io::copy(&mut file.take(count), &mut out)?;
    out.flush()
}

fn is_media(mime: &str) -> bool {
    mime.starts_with("audio/") || mime.starts_with("video/")
}

fn status_only(out: &mut TcpStream, status: &str) -> io::Result<()> {
    let head = format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    out.write_all(head.as_bytes())
}

#[derive(Debug, PartialEq)]
enum Range {
    Whole,
    Part(u64, u64),
    Unsatisfiable,
}

/// A single `bytes=` range against the file's length. A missing, malformed or
/// multiple range gets the whole file, as `coilbox://` does.
fn parse_range(header: Option<&str>, len: u64) -> Range {
    let Some(spec) = header.and_then(|h| h.strip_prefix("bytes=")) else {
        return Range::Whole;
    };
    if spec.contains(',') {
        return Range::Whole;
    }
    let Some((a, b)) = spec.split_once('-') else {
        return Range::Whole;
    };
    let (start, end) = if a.is_empty() {
        let Ok(n) = b.parse::<u64>() else {
            return Range::Whole;
        };
        if n == 0 || len == 0 {
            return Range::Unsatisfiable;
        }
        (len - n.min(len), len - 1)
    } else {
        let Ok(start) = a.parse::<u64>() else {
            return Range::Whole;
        };
        let end = if b.is_empty() {
            len.saturating_sub(1)
        } else {
            match b.parse::<u64>() {
                Ok(end) => end.min(len.saturating_sub(1)),
                Err(_) => return Range::Whole,
            }
        };
        (start, end)
    };
    if start >= len || start > end {
        return Range::Unsatisfiable;
    }
    Range::Part(start, end)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (MediaServer, PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-media-loopback-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let clip = dir.join("clip.ogg");
        std::fs::write(&clip, b"0123456789").unwrap();
        std::fs::write(dir.join("page.html"), b"<p>").unwrap();
        let root = dir.clone();
        let server = start(move |path| {
            let name = path.strip_prefix("/campaign/")?;
            let mime = if name.ends_with(".ogg") {
                "audio/ogg"
            } else {
                "text/html"
            };
            Some(MediaFile {
                path: root.join(name),
                mime,
            })
        })
        .unwrap();
        (server, dir)
    }

    fn get(base: &str, target: &str, extra: &str) -> String {
        let host = base
            .trim_start_matches("http://")
            .split('/')
            .next()
            .unwrap();
        let mut s = TcpStream::connect(host).unwrap();
        write!(s, "GET {target} HTTP/1.1\r\nHost: {host}\r\n{extra}\r\n").unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).unwrap();
        out
    }

    #[test]
    fn serves_a_clip_whole() {
        let (server, dir) = fixture();
        let secret = server.base().rsplit('/').next().unwrap().to_string();
        let out = get(server.base(), &format!("/{secret}/campaign/clip.ogg"), "");
        assert!(out.starts_with("HTTP/1.1 200 OK\r\n"), "{out}");
        assert!(out.contains("Content-Type: audio/ogg\r\n"));
        assert!(out.contains("Accept-Ranges: bytes\r\n"));
        assert!(out.ends_with("\r\n\r\n0123456789"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn serves_a_range() {
        let (server, dir) = fixture();
        let secret = server.base().rsplit('/').next().unwrap().to_string();
        let out = get(
            server.base(),
            &format!("/{secret}/campaign/clip.ogg?x=1"),
            "Range: bytes=2-5\r\n",
        );
        assert!(out.starts_with("HTTP/1.1 206 Partial Content\r\n"), "{out}");
        assert!(out.contains("Content-Range: bytes 2-5/10\r\n"));
        assert!(out.contains("Content-Length: 4\r\n"));
        assert!(out.ends_with("\r\n\r\n2345"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn refuses_without_the_secret() {
        let (server, dir) = fixture();
        let out = get(server.base(), "/campaign/clip.ogg", "");
        assert!(out.starts_with("HTTP/1.1 404 Not Found\r\n"), "{out}");
        let out = get(server.base(), "/0000/campaign/clip.ogg", "");
        assert!(out.starts_with("HTTP/1.1 404 Not Found\r\n"), "{out}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn refuses_a_file_that_is_not_audio_or_video() {
        let (server, dir) = fixture();
        let secret = server.base().rsplit('/').next().unwrap().to_string();
        let out = get(server.base(), &format!("/{secret}/campaign/page.html"), "");
        assert!(out.starts_with("HTTP/1.1 404 Not Found\r\n"), "{out}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn ranges() {
        assert_eq!(parse_range(None, 10), Range::Whole);
        assert_eq!(parse_range(Some("bytes=0-"), 10), Range::Part(0, 9));
        assert_eq!(parse_range(Some("bytes=-3"), 10), Range::Part(7, 9));
        assert_eq!(parse_range(Some("bytes=4-100"), 10), Range::Part(4, 9));
        assert_eq!(parse_range(Some("bytes=10-"), 10), Range::Unsatisfiable);
        assert_eq!(parse_range(Some("bytes=0-1,3-4"), 10), Range::Whole);
        assert_eq!(parse_range(Some("items=0-1"), 10), Range::Whole);
    }
}
