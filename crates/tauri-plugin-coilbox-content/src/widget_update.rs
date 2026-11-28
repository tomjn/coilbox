//! Writing the file at a widget's address over the copies coilbox recorded
//! (issue #5549).
//!
//! This is not [`widget_add`](crate::widget_add): an add names files after what
//! was picked and removes other widgets of the same name, and an update must
//! change the recorded files and nothing else.
//!
//! The address is fetched here, so what is written is what was just read. A copy
//! the player has edited, and a new file that starts giving orders, each need
//! the caller to accept them. Without that nothing is written and the answer
//! says which copies need it. Every file is copied to the widget backups before
//! it is overwritten.

use picoframe_core::CliResult;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Runtime};

use crate::player_widgets::sha256_hex;
use crate::widget_add::{back_up_files, copy_file, BACKUPS};
use crate::widget_check::{client, fetch, problem, Problem, Response};
use crate::widget_remove::checked;

/// A recorded widget file.
#[derive(Clone, Debug, Deserialize)]
pub struct Copy {
    /// The content root, and the path under it.
    pub root: String,
    pub path: String,
    /// The hash on its record.
    pub sha256: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct CopyRef {
    pub root: String,
    pub path: String,
}

/// What the player has agreed to.
#[derive(Clone, Debug, Default)]
pub struct Accept {
    /// Replacing files they have changed.
    pub edited: bool,
    /// A new file that gives orders where the old one did not.
    pub orders: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Outcome {
    /// The address gave nothing coilbox can use. Nothing was written.
    Failed { problem: Problem },
    /// Nothing was written. Every copy each reason applies to is listed,
    /// accepted or not.
    #[serde(rename_all = "camelCase")]
    Confirm {
        edited: Vec<CopyRef>,
        starts_orders: Vec<CopyRef>,
    },
    #[serde(rename_all = "camelCase")]
    Updated {
        /// Of the new file, whose ETag and header these are.
        sha256: String,
        etag: Option<String>,
        update_url: String,
        /// The copies that now hold the new file.
        copies: Vec<CopyRef>,
        /// One backup folder for each content root written to.
        backups: Vec<String>,
    },
}

/// A copy whose file has to change.
struct Write<'a> {
    copy: &'a Copy,
    at: PathBuf,
    edited: bool,
    starts_orders: bool,
}

fn reference(copy: &Copy) -> CopyRef {
    CopyRef {
        root: copy.root.clone(),
        path: copy.path.clone(),
    }
}

/// Write the fetched `bytes` over each copy that does not have them yet. A copy
/// whose record already has their hash is up to date, whatever the player has
/// done to it since, and one that is no longer on disk stays gone.
fn apply(
    bytes: &[u8],
    etag: Option<String>,
    copies: &[Copy],
    accept: Accept,
    backup_root: &Path,
) -> Result<Outcome, String> {
    if let Some(problem) = problem(bytes) {
        return Ok(Outcome::Failed { problem });
    }
    let src = String::from_utf8_lossy(bytes);
    let Some(update_url) = coilbox_springlua::update_url(&src) else {
        return Ok(Outcome::Failed {
            problem: Problem::NoHeader,
        });
    };
    let sha256 = sha256_hex(bytes);
    let orders = coilbox_springlua::gives_orders(&src);

    let mut holding = Vec::new();
    let mut writes = Vec::new();
    let mut missing = Vec::new();
    for copy in copies {
        let rel = checked(&copy.path, 3)?;
        if !rel
            .extension()
            .is_some_and(|e| e.to_string_lossy().eq_ignore_ascii_case("lua"))
        {
            return Err(format!("{} is not a .lua file", copy.path));
        }
        let at = Path::new(&copy.root).join(rel);
        let old = match std::fs::read(&at) {
            Ok(old) => old,
            Err(e) if e.kind() == ErrorKind::NotFound => {
                missing.push(copy.path.as_str());
                continue;
            }
            Err(e) => return Err(format!("could not read {}: {e}", at.display())),
        };
        if copy.sha256 == sha256 {
            continue;
        }
        holding.push(reference(copy));
        let on_disk = sha256_hex(&old);
        if on_disk == sha256 {
            continue;
        }
        coilbox_portable::refuse_read_only(Path::new(&copy.root))?;
        writes.push(Write {
            copy,
            at,
            edited: on_disk != copy.sha256,
            starts_orders: orders
                && !coilbox_springlua::gives_orders(&String::from_utf8_lossy(&old)),
        });
    }
    if !copies.is_empty() && missing.len() == copies.len() {
        return Err(format!("{} is no longer there", missing.join(", ")));
    }

    let needing = |needs: fn(&Write) -> bool| -> Vec<CopyRef> {
        writes
            .iter()
            .filter(|w| needs(w))
            .map(|w| reference(w.copy))
            .collect()
    };
    let edited = needing(|w| w.edited);
    let starts_orders = needing(|w| w.starts_orders);
    if (!edited.is_empty() && !accept.edited) || (!starts_orders.is_empty() && !accept.orders) {
        return Ok(Outcome::Confirm {
            edited,
            starts_orders,
        });
    }

    let backups = write_all(bytes, &writes, backup_root)?;
    Ok(Outcome::Updated {
        sha256,
        etag,
        update_url,
        copies: holding,
        backups,
    })
}

/// Back up every file, then overwrite them, answering with the backup folders.
/// When one cannot be written, those already written are put back.
fn write_all(bytes: &[u8], writes: &[Write], backup_root: &Path) -> Result<Vec<String>, String> {
    let mut roots: Vec<&str> = Vec::new();
    for w in writes {
        if !roots.contains(&w.copy.root.as_str()) {
            roots.push(&w.copy.root);
        }
    }
    let mut backups: Vec<(&str, PathBuf)> = Vec::new();
    for root in roots {
        let paths: Vec<&str> = writes
            .iter()
            .filter(|w| w.copy.root == root)
            .map(|w| w.copy.path.as_str())
            .collect();
        let label = Path::new(paths[0])
            .file_stem()
            .map(|n| n.to_string_lossy().into_owned());
        let dir = back_up_files(
            Path::new(root),
            backup_root,
            label.as_deref(),
            "updated",
            &paths,
        )?;
        backups.push((root, dir));
    }
    for (i, w) in writes.iter().enumerate() {
        let Err(e) = std::fs::write(&w.at, bytes) else {
            continue;
        };
        let mut message = format!("could not write {}: {e}", w.at.display());
        // The one that failed may be half written, so it goes back too.
        for done in &writes[..=i] {
            let kept = backups
                .iter()
                .find(|(root, _)| *root == done.copy.root)
                .map(|(_, dir)| dir.join("files").join(&done.copy.path));
            let Some(kept) = kept else { continue };
            let same = std::fs::read(&done.at)
                .is_ok_and(|now| std::fs::read(&kept).is_ok_and(|then| now == then));
            if !same {
                if let Err(e) = copy_file(&kept, &done.at) {
                    message = format!("{message}. {e}");
                }
            }
        }
        return Err(message);
    }
    Ok(backups
        .into_iter()
        .map(|(_, dir)| dir.to_string_lossy().into_owned())
        .collect())
}

async fn update(
    client: &reqwest::Client,
    url: &str,
    copies: Vec<Copy>,
    accept: Accept,
    backup_root: PathBuf,
) -> Result<Outcome, String> {
    let (bytes, etag) = match fetch(client, url, None).await {
        Ok(Response::Body { bytes, etag }) => (bytes, etag),
        // Only an `If-None-Match` is answered like this, and none is sent.
        Ok(Response::NotModified) => {
            return Ok(Outcome::Failed {
                problem: Problem::Status { status: 304 },
            })
        }
        Err(problem) => return Ok(Outcome::Failed { problem }),
    };
    tauri::async_runtime::spawn_blocking(move || apply(&bytes, etag, &copies, accept, &backup_root))
        .await
        .map_err(|e| format!("widget update task failed: {e}"))?
}

/// `content_widget_update`, write what `url` holds over `copies`.
#[tauri::command]
pub(crate) async fn content_widget_update<R: Runtime>(
    app: AppHandle<R>,
    url: String,
    copies: Vec<Copy>,
    accept_edited: bool,
    accept_orders: bool,
) -> CliResult {
    let backups = match coilbox_portable::data_dir(&app) {
        Ok(d) => d.join(BACKUPS),
        Err(e) => return CliResult::err(e),
    };
    let client = match client(true) {
        Ok(client) => client,
        Err(e) => return CliResult::err(format!("could not start the widget update: {e}")),
    };
    let accept = Accept {
        edited: accept_edited,
        orders: accept_orders,
    };
    match update(&client, &url, copies, accept, backups).await {
        Ok(outcome) => CliResult::ok(json!(outcome)),
        Err(e) => CliResult::err(e),
    }
}

#[cfg(test)]
mod tests;
