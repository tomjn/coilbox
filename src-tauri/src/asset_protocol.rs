//! The `coilbox://` asset protocol: streams local files straight to the webview so
//! a distribution can reference images/audio/video/fonts by path instead of inlining
//! them as base64 `data:` URIs. Data URIs are fine for small images but ruinous for
//! audio/video — a large clip would be held in JS memory with no range/seek support.
//! This scheme range-serves the bytes, so `<video>` scrubbing works.
//!
//! It is **multi-root**: the first path segment selects the root, the rest is the
//! file path. Keeping the selector in the path (not the URI host) means it survives
//! the Windows rewrite where custom schemes arrive as `http://coilbox.localhost/...`.
//!
//!   - `coilbox://localhost/portable/<path>`      → `<portable_root>/<path>`
//!     (profile welcome assets + bundled campaigns; only present in portable mode)
//!   - `coilbox://localhost/campaign/<id>/<file>` → `<data_dir>/campaign/media/<id>/<file>`
//!     (user-authored campaign AV; `data_dir` is the OS app-data dir on a normal
//!     install, so this works with no `.coilbox` folder)
//!   - `coilbox://localhost/campaignimage/<id>/<file>` → `<data_dir>/campaign/images/<id>/<file>`
//!     (an image imported into a campaign, so a home page card can show one without
//!     reading the whole file into JS as base64)
//!   - `coilbox://localhost/scenario/<id>/<file>` → `<data_dir>/scenario/media/<id>/<file>`
//!     (a scenario's dialogue portraits and voice clips, so the editor can show a
//!     portrait and play a clip without holding the whole file base64 in JS)
//!   - `coilbox://localhost/conquestmap/<id>/<file>` → `<data_dir>/conquest/maps/<id>/<file>`
//!     (an imported hand-made map's images. A bundled one is under `portable`)
//!   - `coilbox://localhost/conquestmapstaging/<token>/<file>` →
//!     `<data_dir>/conquest/map-staging/<token>/<file>` (a zip being imported,
//!     so the webview can read the map before it is installed)
//!   - `coilbox://localhost/skin/<id>/<path>` → `<data_dir>/skins/<id>/<path>`
//!     (an installed skin's files, or for a skin added from a folder, that
//!     folder's files of the types a skin may use, with no link leading out. A
//!     skin a distribution bundles is served the same way from
//!     `.coilbox/skins/<id>/`)
//!   - `coilbox://localhost/skinstaging/<token>/<path>` →
//!     `<data_dir>/skins/staging/<token>/<path>` (a skin the player has not yet
//!     agreed to install)
//!   - `coilbox://localhost/legopack/<file>`      → `.coilbox/legoparts/<file>` if
//!     present, else `<resource_dir>/legoparts/<file>` (the unit builder's base
//!     parts pack, portable-first so a distribution can ship its own)
//!   - `coilbox://localhost/legopacks/<name>/<file>` → `<data_dir>/lego/packs/<name>/<file>`
//!     (extension parts packs, which add parts to the base pack's atlas)
//!   - `coilbox://localhost/legoshipped/<name>/<file>` →
//!     `<resource_dir>/legoparts/packs/<name>/<file>` (the other parts packs that
//!     ship with coilbox, never a distribution's)
//!   - `coilbox://localhost/lego/<file>`      → `<data_dir>/lego/thumbs/<file>`
//!   - `coilbox://localhost/legogeom/<file>`  → `<data_dir>/lego/geometry/<file>`
//!     (the meshes of a unit imported from somebody else's `.s3o`)
//!   - `coilbox://localhost/legotex/<file>`   → `<data_dir>/lego/textures/<file>`
//!     (the textures those units draw with, keyed by content)
//!   - `coilbox://localhost/unitmodel/<file>` → the unitsync model-texture cache
//!     (raw archive textures for the unit-model viewer)
//!   - `coilbox://localhost/unitsyncthumb/<file>` → the unitsync thumb cache
//!     (rendered minimaps, heightmaps and metalmaps)
//!   - `coilbox://localhost/unitsyncheader/<file>` → the unitsync header cache
//!     (a game's loading-screen art)
//!   - `coilbox://localhost/unitsyncbuildpic/<file>` → the unitsync build-icon
//!     cache (a unit's build pic, several hundred to a game's roster)
//!   - `coilbox://localhost/unitsyncfactionlogo/<file>` → the unitsync faction
//!     emblem cache (a side's `Sidepics` art)
//!   - `coilbox://localhost/hubasset/<file>` → the render cache (a top down
//!     picture coilbox drew of a unit, found again through the index in
//!     `tauri-plugin-coilbox-unitsync`'s `renderindex.rs`)
//!   - `coilbox://localhost/mapconvthumb/<file>` → the mapconv thumbnail cache
//!     (a downscaled preview of a map author's source heightmap or texture)
//!   - `coilbox://localhost/contentbranding/<file>` → the branding-catalog image
//!     cache (a game's banner and logo, fetched over the network)
//!
//! Six of those hold content-keyed names, so the same URL always means the same
//! bytes and they are served `immutable`. `contentbranding` is keyed by source
//! URL rather than by bytes, so it stays `no-cache` along with the editable media.
//!
//! Every segment is percent-decoded and rejected if it contains path syntax, so a
//! request can never escape its root. Path syntax includes a colon, because a
//! Windows drive prefix is a path root the same way a leading slash is. Any miss
//! (no root, unsafe path, absent file) returns 404 rather than leaking why.
//!
//! Note: CSP is `null` today, so the scheme loads unrestricted. If CSP is ever
//! enabled it must allowlist `coilbox:` (and the Windows `http://coilbox.localhost`
//! form) under `img-src`, `media-src` and `font-src`.

use std::borrow::Cow;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use tauri::http::{header, Request, Response, StatusCode};
use tauri::{AppHandle, Runtime};
use tauri_plugin_coilbox_skins::FolderFile;

/// Percent-decode a single path segment (`%20` → space, etc.). Returns `None` on a
/// malformed escape or non-UTF-8 result. Deliberately does NOT treat `+` as space —
/// path components use `+` literally (only query strings use `+`).
fn percent_decode(seg: &str) -> Option<String> {
    let b = seg.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hi = (*b.get(i + 1)? as char).to_digit(16)?;
            let lo = (*b.get(i + 2)? as char).to_digit(16)?;
            out.push((hi * 16 + lo) as u8);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Split a URI path (`/portable/images/my%20art.jpg`) into decoded, safe segments.
/// Empty pieces are skipped; a segment that decodes to `.`/`..` or still contains a
/// separator is rejected outright (returns `None`), so the result can never escape a
/// root when joined. So is one of nothing but dots and spaces, because Windows drops
/// the spaces from `.. `.
///
/// A colon counts as a separator here. On Windows `PathBuf::push` clears the buffer
/// and starts over whenever the pushed component carries a drive prefix, so a
/// segment of `C:` would drop the root entirely and `portable/C:/Windows/x` would
/// resolve to `C:Windows\x`. A colon later in the name (`file.txt:stream`) opens an
/// NTFS alternate data stream, a second fork of the file rather than the file.
///
/// Rejecting the character outright rather than asking `Path::components()` for a
/// single `Normal` keeps the rule the same on every platform. `Path` parses by host
/// rules, so a components check would accept `C:` on Unix and only bite on Windows,
/// which CI never builds. No root this scheme serves can hold a colon in a name:
/// Windows forbids it in a filename, so a cross-platform asset cannot carry one.
fn safe_segments(path: &str) -> Option<Vec<String>> {
    let mut out = Vec::new();
    for raw in path.split('/') {
        if raw.is_empty() {
            continue;
        }
        let dec = percent_decode(raw)?;
        if dec.trim_matches(['.', ' ']).is_empty() || dec.contains(['/', '\\', ':']) {
            return None;
        }
        out.push(dec);
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// Whether `name` has the shape the campaign plugin gives an image it stores, a
/// `<uuid>.<ext>`: letters, digits and hyphens, one dot, and an extension of letters
/// and digits.
///
/// Narrower than [`safe_segments`], which allows spaces and extra dots. Windows
/// strips trailing dots and spaces from a path component, so `.. ` can act as `..`
/// there. CI only runs Linux, so the rule is the same on every platform.
fn is_stored_image_name(name: &str) -> bool {
    name.split_once('.').is_some_and(|(stem, ext)| {
        coilbox_portable::valid_id(stem)
            && !ext.is_empty()
            && ext.chars().all(|c| c.is_ascii_alphanumeric())
    })
}

/// Resolve decoded segments to an on-disk path under the selected root, or `None` if
/// the root is unavailable / the shape is wrong. The bases are injected so this is
/// unit-testable without the real filesystem or app handle. `data_dir` covers every
/// root that lives under the app-data dir (campaign, scenario, and the three lego
/// folders), the plugin-owned ones take their own closure. `plugin_cache_dir` is
/// asked for a plugin's cache folder by root name.
fn resolve_path(
    segments: &[String],
    portable: Option<PathBuf>,
    data_dir: impl FnOnce() -> Option<PathBuf>,
    legopack_base: impl FnOnce() -> Option<PathBuf>,
    extra_packs_base: impl FnOnce() -> Option<PathBuf>,
    shipped_packs_base: impl FnOnce() -> Option<PathBuf>,
    plugin_cache_dir: impl FnOnce(&str) -> Option<PathBuf>,
) -> Option<PathBuf> {
    let (root, rest) = segments.split_first()?;
    match root.as_str() {
        "portable" => {
            if rest.is_empty() {
                return None;
            }
            Some(rest.iter().fold(portable?, |p, s| p.join(s)))
        }
        // Both keep their per-owner media in `<data_dir>/<root>/media/<id>/`, so
        // both are `<root>/<id>/<file...>` with the id charset-guarded and at
        // least one file segment.
        "campaign" | "scenario" => {
            let (id, file) = rest.split_first()?;
            if !coilbox_portable::valid_id(id) || file.is_empty() {
                return None;
            }
            let base = data_dir()?.join(root).join("media").join(id);
            Some(file.iter().fold(base, |p, s| p.join(s)))
        }
        // A campaign's imported images, which the plugin stores flat. Beside the
        // media root rather than in it, since it re-encodes these and copies AV.
        "campaignimage" => {
            let [id, file] = rest else {
                return None;
            };
            if !coilbox_portable::valid_id(id) || !is_stored_image_name(file) {
                return None;
            }
            Some(
                data_dir()?
                    .join("campaign")
                    .join("images")
                    .join(id)
                    .join(file),
            )
        }
        // A hand-made map folder, installed or still being imported. Both are
        // `<root>/<id>/<file...>` under `<data_dir>/conquest/`, guarded the same
        // way as the media roots above.
        "conquestmap" | "conquestmapstaging" => {
            let (id, file) = rest.split_first()?;
            if !coilbox_portable::valid_id(id) || file.is_empty() {
                return None;
            }
            let folder = if root == "conquestmap" {
                "maps"
            } else {
                "map-staging"
            };
            let base = data_dir()?.join("conquest").join(folder).join(id);
            Some(file.iter().fold(base, |p, s| p.join(s)))
        }
        // A skin's folder, installed or still being installed. A stranger wrote
        // these files, so a request must stay inside the one folder it names.
        "skin" | "skinstaging" => {
            let (id, file) = rest.split_first()?;
            // `skins/staging` is not an installed skin. Windows drops trailing
            // dots and spaces from a name, which can turn `.. ` into `..`.
            if !coilbox_portable::valid_id(id)
                || (root == "skin" && id.eq_ignore_ascii_case("staging"))
                || file.is_empty()
                || file.iter().any(|s| s.ends_with(['.', ' ']))
            {
                return None;
            }
            let mut base = data_dir()?.join("skins");
            if root == "skinstaging" {
                base.push("staging");
            }
            base.push(id);
            Some(file.iter().fold(base, |p, s| p.join(s)))
        }
        "legopack" => {
            // legopack/<file...>: the unit builder's base parts pack.
            if rest.is_empty() {
                return None;
            }
            Some(rest.iter().fold(legopack_base()?, |p, s| p.join(s)))
        }
        "legopacks" | "legoshipped" => {
            // <root>/<name>/<file...>: one pack a player added, or one that
            // ships with coilbox beside the base pack.
            let (name, file) = rest.split_first()?;
            if file.is_empty() {
                return None;
            }
            let packs = if root == "legopacks" {
                extra_packs_base()
            } else {
                shipped_packs_base()
            };
            let base = packs?.join(name);
            Some(file.iter().fold(base, |p, s| p.join(s)))
        }
        // The unit builder's three flat folders under `<data_dir>/lego`, each
        // its own root so a request for one can never reach another: thumbnails,
        // an imported unit's geometry, and the textures those units draw with.
        "lego" | "legogeom" | "legotex" => {
            let folder = match root.as_str() {
                "legogeom" => "geometry",
                "legotex" => "textures",
                _ => "thumbs",
            };
            let [file] = rest else {
                return None;
            };
            Some(data_dir()?.join("lego").join(folder).join(file))
        }
        // Plugin-owned flat cache folders, all `<root>/<file>`: textures copied
        // raw out of a game archive for the unit-model viewer (the shared
        // atlases are compressed DDS measured in tens of megabytes, and the
        // webview uploads them as-is), rendered minimap/heightmap/metalmap PNGs,
        // a game's loading-screen art, a unit's build icon, a side's faction
        // emblem, a top down render coilbox drew of a unit, and a map author's
        // source image downscaled for preview. Several sit beside the JSON
        // records that name them, which nothing ever asks this for.
        "unitmodel"
        | "unitsyncthumb"
        | "unitsyncheader"
        | "unitsyncbuildpic"
        | "unitsyncfactionlogo"
        | "hubasset"
        | "mapconvthumb"
        | "contentbranding" => {
            let [file] = rest else {
                return None;
            };
            Some(plugin_cache_dir(root)?.join(file))
        }
        _ => None,
    }
}

/// Parse a single-range `Range: bytes=…` header against a known length, returning the
/// inclusive `(start, end)` to serve. `None` (serve the whole file) for an absent,
/// malformed, multi-range, or unsatisfiable header — the caller then returns 200.
fn parse_range(header: Option<&str>, len: u64) -> Option<(u64, u64)> {
    let spec = header?.strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None; // multi-range unsupported → fall back to full body
    }
    let (a, b) = spec.split_once('-')?;
    let (start, end) = if a.is_empty() {
        // suffix range: the last N bytes
        let n: u64 = b.parse().ok()?;
        if n == 0 {
            return None;
        }
        let n = n.min(len);
        (len - n, len - 1)
    } else {
        let start: u64 = a.parse().ok()?;
        let end = if b.is_empty() {
            len.checked_sub(1)?
        } else {
            b.parse::<u64>().ok()?.min(len.saturating_sub(1))
        };
        (start, end)
    };
    if len == 0 || start > end || start >= len {
        return None;
    }
    Some((start, end))
}

fn not_found() -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(Cow::Owned(Vec::new()))
        .expect("static 404 response is valid")
}

/// The script that runs first in every skin HTML file and deletes WebRTC, which
/// a CSP cannot stop. The same list as `RTC_DELETE_SCRIPT` in
/// `src/skins/panelDocument.ts`, which adds it to a `srcdoc` panel.
const RTC_DELETE_SCRIPT: &str = "for (const k of ['RTCPeerConnection','webkitRTCPeerConnection',\
'RTCSessionDescription','RTCIceCandidate','RTCDataChannel','RTCRtpSender','RTCRtpReceiver',\
'RTCRtpTransceiver','RTCCertificate','RTCDtlsTransport','RTCIceTransport','RTCSctpTransport']) \
{ try { delete window[k] } catch (_) {} }";

/// The policy a skin's panel runs under, letting it load only from `folder`, its
/// skin's own folder. The same policy as `panelCsp` in `src/skins/panelDocument.ts`.
fn skin_panel_csp(folder: &str) -> String {
    format!(
        "default-src 'none'; script-src 'unsafe-inline' {folder}; style-src 'unsafe-inline' {folder}; \
         img-src data: blob: {folder}; font-src {folder}; media-src blob: {folder}; connect-src {folder}; \
         frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri {folder}"
    )
}

/// `html` with `<script>{script}</script>` as the first thing in its head, so it
/// runs before any of the file's own scripts. Without a `<head>` tag it goes
/// after the doctype, and without that at the very start.
fn with_first_script(html: &str, script: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let after_tag = |start: usize| lower[start..].find('>').map(|end| start + end + 1);
    let head = lower.match_indices("<head").find(|(i, _)| {
        matches!(
            lower.as_bytes().get(i + 5),
            Some(b'>' | b' ' | b'\t' | b'\n' | b'\r' | b'/')
        )
    });
    let at = match head {
        Some((i, _)) => after_tag(i),
        None if lower.trim_start().starts_with("<!doctype") => {
            after_tag(lower.find('<').unwrap_or(0))
        }
        None => None,
    }
    .unwrap_or(0);
    format!("{}<script>{script}</script>{}", &html[..at], &html[at..])
}

/// A skin's HTML file, served so that it runs as a panel however it is reached:
/// the panel policy as a header and the WebRTC deletion first in its head. Windows
/// loads a panel this way, and on every platform a panel that navigates to another
/// HTML file in its folder lands on a page held the same way (issue #5798). Always
/// the whole file, since a range of a rewritten page means nothing.
fn serve_skin_html(full: &Path, folder: &str) -> Response<Cow<'static, [u8]>> {
    let Ok(bytes) = std::fs::read(full) else {
        return not_found();
    };
    let body = with_first_script(&String::from_utf8_lossy(&bytes), RTC_DELETE_SCRIPT).into_bytes();
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, coilbox_portable::mime_for(full))
        .header(header::CONTENT_LENGTH, body.len().to_string())
        .header(header::CACHE_CONTROL, "no-cache")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header("Content-Security-Policy", skin_panel_csp(folder))
        .body(Cow::Owned(body))
        .expect("skin html response builder inputs are valid")
}

/// The address of a skin's folder as the webview spells it, from the raw id
/// segment of the request. wry serves custom schemes over http on Windows.
fn skin_folder_url(raw_id: &str) -> String {
    let base = if cfg!(windows) {
        "http://coilbox.localhost"
    } else {
        "coilbox://localhost"
    };
    format!("{base}/skin/{raw_id}/")
}

/// Build the file response for `full`, honouring a `Range` request with a 206 that
/// reads only the requested window (so large video never loads fully into memory).
///
/// Responses carry `Access-Control-Allow-Origin: *`, which the `<img>` and
/// `<video>` uses never needed but `fetch()` does. Without it WKWebView rejects
/// a custom-scheme fetch before it ever reaches a status code. The scheme only
/// ever serves files under its own roots, and the webview is its only client.
///
/// `cache_control` is the caller's, because only it knows whether the root's
/// names are content-keyed and therefore safe to cache forever.
fn serve_file(
    full: &PathBuf,
    range: Option<&str>,
    cache_control: &'static str,
) -> Response<Cow<'static, [u8]>> {
    let Ok(meta) = std::fs::metadata(full) else {
        return not_found();
    };
    if !meta.is_file() {
        return not_found();
    }
    let len = meta.len();
    let mime = coilbox_portable::mime_for(full);

    match parse_range(range, len) {
        Some((start, end)) => {
            let count = end - start + 1;
            let mut buf = vec![0u8; count as usize];
            let read = File::open(full)
                .and_then(|mut f| {
                    f.seek(SeekFrom::Start(start))?;
                    f.read_exact(&mut buf)?;
                    Ok(())
                })
                .is_ok();
            if !read {
                return not_found();
            }
            Response::builder()
                .status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_TYPE, mime)
                .header(header::ACCEPT_RANGES, "bytes")
                .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}"))
                .header(header::CONTENT_LENGTH, count.to_string())
                .header(header::CACHE_CONTROL, cache_control)
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(Cow::Owned(buf))
                .expect("range response builder inputs are valid")
        }
        None => match std::fs::read(full) {
            Ok(bytes) => Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime)
                .header(header::ACCEPT_RANGES, "bytes")
                .header(header::CONTENT_LENGTH, bytes.len().to_string())
                .header(header::CACHE_CONTROL, cache_control)
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(Cow::Owned(bytes))
                .expect("full response builder inputs are valid"),
            Err(_) => not_found(),
        },
    }
}

/// Handle one `coilbox://` request: resolve the root + path, then stream the file
/// (with range support). Blocking file IO — the registration runs this off-thread.
pub fn handle<R: Runtime>(
    app: &AppHandle<R>,
    request: &Request<Vec<u8>>,
) -> Response<Cow<'static, [u8]>> {
    let Some((segments, full)) = resolve_request(app, request.uri().path()) else {
        return not_found();
    };
    if segments[0] == "skin" && coilbox_portable::mime_for(&full).starts_with("text/html") {
        // The id as the request spelled it, so the policy names the folder the
        // way the webview compares it.
        let raw_id = request.uri().path().split('/').nth(2).unwrap_or_default();
        return serve_skin_html(&full, &skin_folder_url(raw_id));
    }
    let range = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok());
    serve_file(&full, range, cache_control(&segments[0]))
}

/// The file a `coilbox://` path names, which the loopback media server streams
/// on Linux (issue #5814). That server refuses anything but audio and video.
pub fn media_file<R: Runtime>(
    app: &AppHandle<R>,
    path: &str,
) -> Option<coilbox_media_loopback::MediaFile> {
    let (_, path) = resolve_request(app, path)?;
    Some(coilbox_media_loopback::MediaFile {
        mime: coilbox_portable::mime_for(&path),
        path,
    })
}

/// The root's segments and the file a `coilbox://` path names, after a skin
/// added from a folder is looked up in that folder.
fn resolve_request<R: Runtime>(app: &AppHandle<R>, path: &str) -> Option<(Vec<String>, PathBuf)> {
    let segments = safe_segments(path)?;
    let full = resolve_path(
        &segments,
        coilbox_portable::portable_root(),
        || coilbox_portable::data_dir(app).ok(),
        || tauri_plugin_coilbox_lego::legopack_dir(app),
        || tauri_plugin_coilbox_lego::extra_packs_dir(app),
        || tauri_plugin_coilbox_lego::shipped_packs_dir(app),
        |root| match root {
            "unitsyncthumb" => tauri_plugin_coilbox_unitsync::thumb_cache_dir(app),
            "unitsyncheader" => tauri_plugin_coilbox_unitsync::header_cache_dir(app),
            "unitsyncbuildpic" => tauri_plugin_coilbox_unitsync::buildpic_cache_dir(app),
            "unitsyncfactionlogo" => tauri_plugin_coilbox_unitsync::faction_logo_cache_dir(app),
            "hubasset" => tauri_plugin_coilbox_unitsync::hub_asset_dir(app),
            "mapconvthumb" => tauri_plugin_coilbox_mapconv::thumb_cache_dir(app),
            "contentbranding" => tauri_plugin_coilbox_content::branding_image_dir(app),
            _ => tauri_plugin_coilbox_unitsync::model_texture_dir(app),
        },
    );
    let mut full = full?;
    if segments[0] == "skin" {
        // A skin added from a folder, or bundled by a distribution, is served
        // from its own folder.
        let skins = coilbox_portable::data_dir(app).map(|d| d.join("skins"));
        if let Ok(skins) = skins {
            let bundled = tauri_plugin_coilbox_skins::bundled_dir();
            match tauri_plugin_coilbox_skins::folder_file(
                &skins,
                bundled.as_deref(),
                &segments[1],
                &segments[2..],
            ) {
                FolderFile::NotAFolderSkin => {}
                FolderFile::Refused => return None,
                FolderFile::Found(path) => full = path,
            }
        }
    }
    Some((segments, full))
}

/// The `Cache-Control` for a root. The unitsync and mapconv caches name their
/// files after a hash of the source file's path, size and mtime, so a URL there
/// can never come to mean different bytes and the webview may keep it. `hubasset`
/// is named after a hash of the bytes themselves, which is the same promise made
/// more strongly.
///
/// `contentbranding` is not one of them: it is keyed by the source URL, and the
/// picture a catalog serves at one URL can change. It revalidates along with the
/// roots serving media the user can edit in place under a stable name.
fn cache_control(root: &str) -> &'static str {
    match root {
        "unitsyncthumb"
        | "unitsyncheader"
        | "unitsyncbuildpic"
        | "unitsyncfactionlogo"
        | "hubasset"
        | "mapconvthumb" => "max-age=31536000, immutable",
        _ => "no-cache",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The header must match the body actually sent, not an earlier `metadata`
    /// call, so a reader landing mid-rewrite of the file never gets a length
    /// that disagrees with what it received.
    #[test]
    fn serve_file_content_length_matches_the_bytes_read() {
        let dir =
            std::env::temp_dir().join(format!("coilbox-asset-protocol-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("model.json");
        std::fs::write(&path, b"hello world").unwrap();

        let response = serve_file(&path, None, "no-cache");

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response
                .headers()
                .get(header::CONTENT_LENGTH)
                .and_then(|v| v.to_str().ok()),
            Some(response.body().len().to_string()).as_deref()
        );
        assert_eq!(response.body().as_ref(), b"hello world");
    }

    #[test]
    fn percent_decode_handles_escapes() {
        assert_eq!(
            percent_decode("my%20art.jpg").as_deref(),
            Some("my art.jpg")
        );
        assert_eq!(percent_decode("plain").as_deref(), Some("plain"));
        assert_eq!(percent_decode("a+b").as_deref(), Some("a+b")); // + is literal
        assert_eq!(percent_decode("bad%2"), None);
    }

    #[test]
    fn safe_segments_rejects_traversal() {
        assert_eq!(
            safe_segments("/portable/images/x.jpg"),
            Some(vec!["portable".into(), "images".into(), "x.jpg".into()])
        );
        assert_eq!(safe_segments("/portable/../etc"), None);
        assert_eq!(safe_segments("/"), None);
        assert_eq!(safe_segments(""), None);
    }

    /// A colon is path syntax on Windows and must never reach `resolve_path`.
    /// `PathBuf::push` replaces the whole path when the pushed component carries
    /// a drive prefix, so `portable/C:/Windows/x` would resolve to `C:Windows\x`
    /// and leave the portable root. `file.txt:stream` names an NTFS alternate
    /// data stream, a second fork of a real file rather than the file itself.
    ///
    /// The guard is unconditional, not `cfg(windows)`: the same URL has to mean
    /// the same thing on every platform, and CI only runs Linux, so a
    /// Windows-only guard would go untested.
    #[test]
    fn safe_segments_rejects_colons() {
        assert_eq!(safe_segments("/portable/C:/Windows/x"), None);
        assert_eq!(safe_segments("/portable/C%3A/Windows/x"), None);
        assert_eq!(safe_segments("/portable/file.txt:stream"), None);
        // The roots that never guarded their own segments are covered too: the
        // pack name in `legopacks/<name>/<file>` is used verbatim.
        assert_eq!(safe_segments("/legopacks/C:/x"), None);
        assert_eq!(safe_segments("/unitsyncthumb/file.png:stream"), None);
        // A colon-free name is untouched.
        assert_eq!(
            safe_segments("/portable/file.txt"),
            Some(vec!["portable".into(), "file.txt".into()])
        );
    }

    /// The app-data roots under one `data_dir`, which is how the real handler
    /// injects them.
    fn under_data(segments: &[String]) -> Option<PathBuf> {
        resolve_path(
            segments,
            None,
            || Some(PathBuf::from("/data")),
            || None,
            || None,
            || None,
            |_| None,
        )
    }

    fn segs(parts: &[&str]) -> Vec<String> {
        parts.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn resolve_portable_joins_under_root() {
        let s = segs(&["portable", "images", "x.jpg"]);
        let got = resolve_path(
            &s,
            Some(PathBuf::from("/pkg/.coilbox")),
            || None,
            || None,
            || None,
            || None,
            |_| None,
        );
        assert_eq!(got, Some(PathBuf::from("/pkg/.coilbox/images/x.jpg")));
    }

    #[test]
    fn resolve_portable_none_without_root() {
        let s = segs(&["portable", "x.jpg"]);
        assert_eq!(
            resolve_path(&s, None, || None, || None, || None, || None, |_| None),
            None
        );
    }

    #[test]
    fn resolve_campaign_guards_id_and_shape() {
        assert_eq!(
            under_data(&segs(&["campaign", "camp-1", "intro.mp4"])),
            Some(PathBuf::from("/data/campaign/media/camp-1/intro.mp4"))
        );
        // missing file segment
        assert_eq!(under_data(&segs(&["campaign", "camp-1"])), None);
        // bad id
        assert_eq!(under_data(&segs(&["campaign", "../x", "intro.mp4"])), None);
    }

    #[test]
    fn resolve_campaign_image_serves_a_stored_image() {
        assert_eq!(
            under_data(&segs(&["campaignimage", "camp-1", "ab-12.jpg"])),
            Some(PathBuf::from("/data/campaign/images/camp-1/ab-12.jpg"))
        );
        // Flat, because the plugin stores flat. Missing or extra segments are not
        // one of its files.
        assert_eq!(under_data(&segs(&["campaignimage", "camp-1"])), None);
        assert_eq!(
            under_data(&segs(&["campaignimage", "camp-1", "sub", "a.jpg"])),
            None
        );
        // Nothing resolves without an app-data dir.
        let s = segs(&["campaignimage", "camp-1", "a.jpg"]);
        assert_eq!(
            resolve_path(&s, None, || None, || None, || None, || None, |_| None),
            None
        );
    }

    /// Every crafted URL goes through the same two functions the handler uses,
    /// against real files, so a URL can only ever read a stored image of the
    /// campaign it names. Files sit next to the image and above it to be reached for.
    #[test]
    fn crafted_campaign_image_urls_stay_in_the_images_folder() {
        let tmp =
            std::env::temp_dir().join(format!("coilbox-campaignimage-{}", std::process::id()));
        let images = tmp.join("campaign").join("images");
        std::fs::create_dir_all(images.join("c1")).unwrap();
        std::fs::create_dir_all(images.join("c2")).unwrap();
        std::fs::write(images.join("c1").join("a.jpg"), b"art").unwrap();
        std::fs::write(images.join("c2").join("b.jpg"), b"other").unwrap();
        std::fs::write(images.join("c1").join(".hidden"), b"no").unwrap();
        std::fs::write(images.join("top.jpg"), b"no").unwrap();
        std::fs::write(tmp.join("campaign").join("progress.json"), b"no").unwrap();

        let fetch = |url: &str| {
            let segments = safe_segments(url)?;
            let path = resolve_path(
                &segments,
                None,
                || Some(tmp.clone()),
                || None,
                || None,
                || None,
                |_| None,
            )?;
            let response = serve_file(&path, None, "no-cache");
            (response.status() == StatusCode::OK).then(|| response.body().to_vec())
        };

        assert_eq!(fetch("/campaignimage/c1/a.jpg"), Some(b"art".to_vec()));
        // The same image with its dot percent-encoded is the same request.
        assert_eq!(fetch("/campaignimage/c1/a%2Ejpg"), Some(b"art".to_vec()));

        for crafted in [
            // Plain and encoded parent segments, from every position.
            "/campaignimage/c1/../../progress.json",
            "/campaignimage/c1/%2e%2e/%2e%2e/progress.json",
            "/campaignimage/c1/%2E%2E%2F%2E%2E%2Fprogress.json",
            "/campaignimage/c1/..%2f..%2fprogress.json",
            "/campaignimage/c1/..%5c..%5cprogress.json",
            "/campaignimage/../images/c1/a.jpg",
            "/campaignimage/%2e%2e/progress.json",
            "/campaignimage/..%2fc2/b.jpg",
            // Reaching another campaign's folder or the folder above it.
            "/campaignimage/c1/../c2/b.jpg",
            "/campaignimage/c1%2f..%2fc2/b.jpg",
            "/campaignimage/top.jpg",
            // Double encoding decodes once, to a name no stored image has.
            "/campaignimage/c1/%252e%252e%252fprogress.json",
            // What Windows would read as a parent, a drive or a second stream.
            "/campaignimage/c1/..%20",
            "/campaignimage/c1/..%20/..%20/progress.json",
            "/campaignimage/c1/.",
            "/campaignimage/c1/a.jpg.",
            "/campaignimage/c1/a.jpg%20",
            "/campaignimage/c1/C%3A/x.jpg",
            "/campaignimage/c1/a.jpg%3Astream",
            "/campaignimage/C%3A/a.jpg",
            // Names no stored image has.
            "/campaignimage/c1/.hidden",
            "/campaignimage/c1/a.b.jpg",
            "/campaignimage/c1/a%00.jpg",
            // A bad malformed escape.
            "/campaignimage/c1/a%2.jpg",
        ] {
            assert_eq!(fetch(crafted), None, "{crafted} must not be served");
        }

        // A name of the right shape with nothing behind it is a miss, not an error.
        assert_eq!(fetch("/campaignimage/c1/missing.jpg"), None);

        std::fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn resolve_scenario_serves_dialogue_media_per_scenario() {
        assert_eq!(
            under_data(&segs(&["scenario", "sc-1", "abc.ogg"])),
            Some(PathBuf::from("/data/scenario/media/sc-1/abc.ogg"))
        );
        // missing file segment
        assert_eq!(under_data(&segs(&["scenario", "sc-1"])), None);
        // bad id
        assert_eq!(under_data(&segs(&["scenario", "../x", "abc.ogg"])), None);
        // and nothing resolves without an app-data dir
        let s = segs(&["scenario", "sc-1", "abc.ogg"]);
        assert_eq!(
            resolve_path(&s, None, || None, || None, || None, || None, |_| None),
            None
        );
    }

    #[test]
    fn resolve_conquest_map_roots_serve_one_folder_per_map() {
        assert_eq!(
            under_data(&segs(&["conquestmap", "two-shores", "picture.png"])),
            Some(PathBuf::from("/data/conquest/maps/two-shores/picture.png"))
        );
        assert_eq!(
            under_data(&segs(&["conquestmap", "two-shores", "models", "a.glb"])),
            Some(PathBuf::from("/data/conquest/maps/two-shores/models/a.glb"))
        );
        assert_eq!(
            under_data(&segs(&["conquestmapstaging", "abc-1", "picture.png"])),
            Some(PathBuf::from(
                "/data/conquest/map-staging/abc-1/picture.png"
            ))
        );
        // missing file segment
        assert_eq!(under_data(&segs(&["conquestmap", "two-shores"])), None);
        // bad id
        assert_eq!(under_data(&segs(&["conquestmap", "../x", "a.png"])), None);
    }

    #[test]
    fn resolve_skin_roots_serve_one_folder_per_skin() {
        assert_eq!(
            under_data(&segs(&["skin", "ab-1", "art", "my logo.png"])),
            Some(PathBuf::from("/data/skins/ab-1/art/my logo.png"))
        );
        assert_eq!(
            under_data(&segs(&["skinstaging", "ab-1", "skin.json"])),
            Some(PathBuf::from("/data/skins/staging/ab-1/skin.json"))
        );
        // missing file segment
        assert_eq!(under_data(&segs(&["skin", "ab-1"])), None);
        // bad id
        assert_eq!(under_data(&segs(&["skin", "../x", "a.png"])), None);
    }

    /// Crafted URLs go through the same functions the handler uses, against
    /// real files, so a URL can only read inside the skin it names.
    #[test]
    fn crafted_skin_urls_stay_in_the_skin_folder() {
        let tmp = std::env::temp_dir().join(format!("coilbox-skin-{}", std::process::id()));
        let skins = tmp.join("skins");
        std::fs::create_dir_all(skins.join("s1")).unwrap();
        std::fs::create_dir_all(skins.join("s2")).unwrap();
        std::fs::create_dir_all(skins.join("staging").join("t1")).unwrap();
        std::fs::write(skins.join("s1").join("a.png"), b"art").unwrap();
        std::fs::write(skins.join("s2").join("b.png"), b"other").unwrap();
        std::fs::write(skins.join("staging").join("t1").join("c.png"), b"new").unwrap();
        std::fs::write(skins.join("index.json"), b"no").unwrap();
        std::fs::write(tmp.join("settings.json"), b"no").unwrap();

        let fetch = |url: &str| {
            let segments = safe_segments(url)?;
            let path = resolve_path(
                &segments,
                None,
                || Some(tmp.clone()),
                || None,
                || None,
                || None,
                |_| None,
            )?;
            let response = serve_file(&path, None, "no-cache");
            (response.status() == StatusCode::OK).then(|| response.body().to_vec())
        };

        assert_eq!(fetch("/skin/s1/a.png"), Some(b"art".to_vec()));
        assert_eq!(fetch("/skinstaging/t1/c.png"), Some(b"new".to_vec()));

        for crafted in [
            "/skin/s1/../index.json",
            "/skin/s1/%2e%2e/index.json",
            "/skin/s1/..%2f..%2fsettings.json",
            "/skin/s1/..%5c..%5csettings.json",
            "/skin/s1/../s2/b.png",
            "/skin/%2e%2e/settings.json",
            "/skin/index.json",
            "/skin/s1/..%20/index.json",
            "/skin/s1/a.png%20",
            "/skin/s1/a.png.",
            "/skin/s1/C%3A/x.png",
            // Staged skins are served from their own root only.
            "/skin/staging/t1/c.png",
            "/skin/Staging/t1/c.png",
            "/skinstaging/t1/../../s1/a.png",
            "/skinstaging/%2e%2e/index.json",
        ] {
            assert_eq!(fetch(crafted), None, "{crafted} must not be served");
        }

        std::fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn the_deletion_script_goes_first_in_the_head() {
        let s = |html: &str| with_first_script(html, "X");
        assert_eq!(
            s("<!doctype html><html><head><title>t</title><script>own()</script></head></html>"),
            "<!doctype html><html><head><script>X</script><title>t</title><script>own()</script></head></html>"
        );
        assert_eq!(
            s("<HEAD lang=\"en\"><script>own()</script>"),
            "<HEAD lang=\"en\"><script>X</script><script>own()</script>"
        );
        // A `<header>` is not the head.
        assert_eq!(
            s("<!DOCTYPE html><header>h</header><script>own()</script>"),
            "<!DOCTYPE html><script>X</script><header>h</header><script>own()</script>"
        );
        assert_eq!(
            s("<script>own()</script>"),
            "<script>X</script><script>own()</script>"
        );
    }

    #[test]
    fn a_skin_html_file_is_served_as_a_held_panel() {
        let tmp = std::env::temp_dir().join(format!("coilbox-skin-html-{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        let file = tmp.join("index.html");
        std::fs::write(&file, "<!doctype html><head></head><body>hi</body>").unwrap();

        let folder = skin_folder_url("s1");
        let response = serve_skin_html(&file, &folder);
        assert_eq!(response.status(), StatusCode::OK);
        let csp = response.headers()["Content-Security-Policy"]
            .to_str()
            .unwrap();
        assert!(csp.starts_with("default-src 'none'; "), "{csp}");
        assert!(csp.contains(&format!("connect-src {folder};")), "{csp}");
        assert!(csp.contains(&format!("media-src blob: {folder};")), "{csp}");
        assert!(csp.contains("frame-src 'none'"), "{csp}");
        assert!(csp.contains("form-action 'none'"), "{csp}");
        assert_eq!(
            response.headers()[header::CONTENT_TYPE],
            "text/html;charset=utf-8"
        );
        let body = String::from_utf8(response.body().to_vec()).unwrap();
        assert!(
            body.starts_with(&format!(
                "<!doctype html><head><script>{RTC_DELETE_SCRIPT}</script>"
            )),
            "{body}"
        );
        assert_eq!(
            response.headers()[header::CONTENT_LENGTH],
            body.len().to_string()
        );
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn resolve_legopack_joins_under_its_base() {
        let base = || Some(PathBuf::from("/res/legoparts"));
        let s = segs(&["legopack", "parts.bin.gz"]);
        assert_eq!(
            resolve_path(&s, None, || None, base, || None, || None, |_| None),
            Some(PathBuf::from("/res/legoparts/parts.bin.gz"))
        );
        // no file segment, and no pack installed
        let bare = segs(&["legopack"]);
        assert_eq!(
            resolve_path(&bare, None, || None, base, || None, || None, |_| None),
            None
        );
        assert_eq!(
            resolve_path(&s, None, || None, || None, || None, || None, |_| None),
            None
        );
    }

    #[test]
    fn resolve_pack_roots_serve_one_folder_per_pack() {
        let fetch = |url: &str| {
            resolve_path(
                &safe_segments(url)?,
                None,
                || Some(PathBuf::from("/data")),
                || Some(PathBuf::from("/dist/legoparts")),
                || Some(PathBuf::from("/data/lego/packs")),
                || Some(PathBuf::from("/res/legoparts/packs")),
                |_| None,
            )
        };
        // A shipped pack and a player's with the same folder name.
        assert_eq!(
            fetch("/legoshipped/indoor/pack.json"),
            Some(PathBuf::from("/res/legoparts/packs/indoor/pack.json"))
        );
        assert_eq!(
            fetch("/legopacks/indoor/pack.json"),
            Some(PathBuf::from("/data/lego/packs/indoor/pack.json"))
        );
        for root in ["legoshipped", "legopacks"] {
            for crafted in [
                "",
                "/indoor",
                "/../pack.json",
                "/indoor/../../pack.json",
                "/%2e%2e/pack.json",
                "/indoor/..%2fpack.json",
                "/indoor/..%5cpack.json",
                "/..%20/pack.json",
                "/indoor/..%20/..%20/pack.json",
                "/%20/pack.json",
                "/C%3A/pack.json",
                "/C%3Aindoor/pack.json",
                "/indoor/pack.json%3Astream",
            ] {
                let url = format!("/{root}{crafted}");
                assert_eq!(fetch(&url), None, "{url} must not be served");
            }
        }
        // Without a shipped folder there is nothing to serve.
        let s = segs(&["legoshipped", "indoor", "pack.json"]);
        assert_eq!(under_data(&s), None);
    }

    #[test]
    fn resolve_lego_serves_one_flat_folder_per_root() {
        assert_eq!(
            under_data(&segs(&["lego", "abc.png"])),
            Some(PathBuf::from("/data/lego/thumbs/abc.png"))
        );
        assert_eq!(
            under_data(&segs(&["legogeom", "abc.bin.gz"])),
            Some(PathBuf::from("/data/lego/geometry/abc.bin.gz"))
        );
        assert_eq!(
            under_data(&segs(&["legotex", "ff00.dds"])),
            Some(PathBuf::from("/data/lego/textures/ff00.dds"))
        );
        // None of the three is nested, so a deeper path is not one of its files.
        assert_eq!(under_data(&segs(&["lego", "sub", "abc.png"])), None);
    }

    #[test]
    fn resolve_unknown_root_is_none() {
        let s = segs(&["secret", "x"]);
        assert_eq!(
            resolve_path(
                &s,
                Some(PathBuf::from("/pkg")),
                || Some(PathBuf::from("/data")),
                || None,
                || None,
                || None,
                |_| None
            ),
            None
        );
    }

    /// The unitsync caches, keyed by the root the request asked for.
    fn under_unitsync(segments: &[String]) -> Option<PathBuf> {
        resolve_path(
            segments,
            None,
            || None,
            || None,
            || None,
            || None,
            |root| Some(PathBuf::from("/cache").join(root)),
        )
    }

    #[test]
    fn resolve_unitsync_roots_each_serve_one_flat_folder() {
        assert_eq!(
            under_unitsync(&segs(&["unitmodel", "abc_atlas_dds.dds"])),
            Some(PathBuf::from("/cache/unitmodel/abc_atlas_dds.dds"))
        );
        assert_eq!(
            under_unitsync(&segs(&["unitsyncthumb", "abc-0.png"])),
            Some(PathBuf::from("/cache/unitsyncthumb/abc-0.png"))
        );
        assert_eq!(
            under_unitsync(&segs(&["unitsyncheader", "abc.jpg"])),
            Some(PathBuf::from("/cache/unitsyncheader/abc.jpg"))
        );
        assert_eq!(
            under_unitsync(&segs(&["unitsyncbuildpic", "abc_armcom.png"])),
            Some(PathBuf::from("/cache/unitsyncbuildpic/abc_armcom.png"))
        );
        assert_eq!(
            under_unitsync(&segs(&["unitsyncfactionlogo", "abc_Aven.png"])),
            Some(PathBuf::from("/cache/unitsyncfactionlogo/abc_Aven.png"))
        );
        assert_eq!(
            under_unitsync(&segs(&["mapconvthumb", "abc.png"])),
            Some(PathBuf::from("/cache/mapconvthumb/abc.png"))
        );
        assert_eq!(
            under_unitsync(&segs(&["contentbranding", "abc.v3.photo.jpg"])),
            Some(PathBuf::from("/cache/contentbranding/abc.v3.photo.jpg"))
        );
        // Each cache is flat, so a nested path is not one of its files.
        assert_eq!(under_unitsync(&segs(&["unitmodel", "sub", "a.dds"])), None);
        assert_eq!(
            under_unitsync(&segs(&["unitsyncthumb", "s", "a.png"])),
            None
        );
        // And nothing resolves without the plugin's cache dir.
        let s = segs(&["unitsyncthumb", "abc-0.png"]);
        assert_eq!(
            resolve_path(&s, None, || None, || None, || None, || None, |_| None),
            None
        );
    }

    #[test]
    fn content_keyed_roots_are_cached_forever() {
        assert_eq!(
            cache_control("unitsyncthumb"),
            "max-age=31536000, immutable"
        );
        assert_eq!(
            cache_control("unitsyncheader"),
            "max-age=31536000, immutable"
        );
        assert_eq!(
            cache_control("unitsyncbuildpic"),
            "max-age=31536000, immutable"
        );
        assert_eq!(
            cache_control("unitsyncfactionlogo"),
            "max-age=31536000, immutable"
        );
        assert_eq!(cache_control("mapconvthumb"), "max-age=31536000, immutable");
        // Keyed by source URL, not by bytes, so it has to keep asking.
        assert_eq!(cache_control("contentbranding"), "no-cache");
        // Editable media keeps revalidating, including the raw model textures,
        // which are named after the archive member rather than its bytes.
        assert_eq!(cache_control("unitmodel"), "no-cache");
        assert_eq!(cache_control("campaign"), "no-cache");
        assert_eq!(cache_control("campaignimage"), "no-cache");
    }

    #[test]
    fn parse_range_variants() {
        assert_eq!(parse_range(Some("bytes=0-99"), 1000), Some((0, 99)));
        assert_eq!(parse_range(Some("bytes=100-"), 1000), Some((100, 999)));
        assert_eq!(parse_range(Some("bytes=-100"), 1000), Some((900, 999)));
        assert_eq!(parse_range(Some("bytes=990-5000"), 1000), Some((990, 999)));
        assert_eq!(parse_range(None, 1000), None);
        assert_eq!(parse_range(Some("bytes=0-0,5-6"), 1000), None); // multi-range
        assert_eq!(parse_range(Some("bytes=2000-3000"), 1000), None); // unsatisfiable
    }
}
