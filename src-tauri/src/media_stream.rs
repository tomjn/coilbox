//! Where `<audio>` and `<video>` load local media from on Linux (issue #5814).
//!
//! WebKitGTK cannot play media from the `coilbox://` scheme, so on Linux the
//! page swaps a media element's `coilbox://localhost/<path>` address for this
//! server's `<base>/<path>`. The server reads files through the same lookup as
//! the scheme. macOS and Windows keep streaming over `coilbox://`.

use tauri::{AppHandle, Runtime};

/// The loopback server's base address, or `None` where media plays from
/// `coilbox://` or the server failed to start.
pub struct MediaStreamBase(Option<String>);

/// Start the server on Linux. Anywhere else this does nothing.
pub fn start<R: Runtime>(app: &AppHandle<R>) -> MediaStreamBase {
    if !cfg!(target_os = "linux") {
        return MediaStreamBase(None);
    }
    let app = app.clone();
    match coilbox_media_loopback::start(move |path| crate::asset_protocol::media_file(&app, path)) {
        Ok(server) => MediaStreamBase(Some(server.base().to_string())),
        Err(e) => {
            eprintln!("coilbox: could not start the media server, so local audio and video will not play: {e}");
            MediaStreamBase(None)
        }
    }
}

/// The base address the page rewrites media addresses onto, or `None` to keep
/// them on `coilbox://`.
#[tauri::command]
pub fn media_stream_base(state: tauri::State<'_, MediaStreamBase>) -> Option<String> {
    state.0.clone()
}
