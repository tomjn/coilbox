use std::io::{Read as _, Write as _};
use std::net::TcpListener;
use std::path::{Path, PathBuf};

use tauri::async_runtime::block_on;

use super::*;
use crate::widget_check::client;

const URL: &str = "https://example.com/a.lua";
const FILE: &str = "LuaUI/Widgets/a.lua";
const ORDERS: &str = "Spring.GiveOrder(1, {}, 0)\n";

/// A widget file naming `url`, with `body` after it.
fn widget(url: &str, body: &str) -> String {
    format!("-- @updateURL {url}\nfunction widget:GetInfo() return {{ name = \"A\" }} end\n{body}")
}

/// A content root holding a widget, as it was recorded.
struct Fixture {
    tmp: tempfile::TempDir,
}

impl Fixture {
    fn new() -> Self {
        Fixture {
            tmp: tempfile::tempdir().unwrap(),
        }
    }

    fn root(&self, name: &str) -> PathBuf {
        self.tmp.path().join(name)
    }

    fn backups(&self) -> PathBuf {
        self.tmp.path().join("backups")
    }

    /// Put `on_disk` at `path` under the root `name`, recorded as `recorded`.
    fn copy(&self, name: &str, path: &str, recorded: &str, on_disk: &str) -> Copy {
        let at = self.root(name).join(path);
        std::fs::create_dir_all(at.parent().unwrap()).unwrap();
        std::fs::write(at, on_disk).unwrap();
        self.record(name, path, recorded)
    }

    fn record(&self, name: &str, path: &str, recorded: &str) -> Copy {
        Copy {
            root: self.root(name).to_string_lossy().into_owned(),
            path: path.to_string(),
            sha256: sha256_hex(recorded.as_bytes()),
        }
    }

    fn apply(&self, new: &str, copies: &[Copy], accept: Accept) -> Result<Outcome, String> {
        apply(
            new.as_bytes(),
            Some("\"v2\"".to_string()),
            copies,
            accept,
            &self.backups(),
        )
    }

    fn read(&self, name: &str, path: &str) -> String {
        std::fs::read_to_string(self.root(name).join(path)).unwrap()
    }
}

fn at(copy: &Copy) -> CopyRef {
    CopyRef {
        root: copy.root.clone(),
        path: copy.path.clone(),
    }
}

fn updated(outcome: Outcome) -> (Vec<CopyRef>, Vec<String>) {
    match outcome {
        Outcome::Updated {
            copies, backups, ..
        } => (copies, backups),
        other => panic!("not updated: {other:?}"),
    }
}

fn kept(backup: &str, path: &str) -> String {
    std::fs::read_to_string(Path::new(backup).join("files").join(path)).unwrap()
}

#[test]
fn an_unedited_file_is_backed_up_and_overwritten() {
    let f = Fixture::new();
    let (old, new) = (widget(URL, "-- one\n"), widget(URL, "-- two\n"));
    let copy = f.copy("data", FILE, &old, &old);
    let out = f.apply(&new, std::slice::from_ref(&copy), Accept::default());
    let Ok(Outcome::Updated {
        sha256,
        etag,
        update_url,
        copies,
        backups,
    }) = out
    else {
        panic!("not updated: {out:?}");
    };
    assert_eq!(sha256, sha256_hex(new.as_bytes()));
    assert_eq!(etag.as_deref(), Some("\"v2\""));
    assert_eq!(update_url, URL);
    assert_eq!(copies, vec![at(&copy)]);
    assert_eq!(f.read("data", FILE), new);
    assert_eq!(backups.len(), 1);
    assert!(Path::new(&backups[0]).starts_with(f.backups()));
    assert_eq!(kept(&backups[0], FILE), old);
}

#[test]
fn every_copy_is_written_with_a_backup_for_each_root() {
    let f = Fixture::new();
    let (old, new) = (widget(URL, "-- one\n"), widget(URL, "-- two\n"));
    let other = "LuaUI/Addons/renamed.lua";
    let copies = [
        f.copy("data", FILE, &old, &old),
        f.copy("data", other, &old, &old),
        f.copy("second", FILE, &old, &old),
    ];
    let (done, backups) = updated(f.apply(&new, &copies, Accept::default()).unwrap());
    assert_eq!(done, copies.iter().map(at).collect::<Vec<_>>());
    assert_eq!(f.read("data", FILE), new);
    assert_eq!(f.read("data", other), new);
    assert_eq!(f.read("second", FILE), new);
    assert_eq!(backups.len(), 2);
    assert_eq!(kept(&backups[0], other), old);
    assert_eq!(kept(&backups[1], FILE), old);
}

#[test]
fn an_edited_file_is_left_until_the_player_accepts() {
    let f = Fixture::new();
    let old = widget(URL, "-- one\n");
    let mine = widget(URL, "-- mine\n");
    let new = widget(URL, "-- two\n");
    let copies = [
        f.copy("data", FILE, &old, &mine),
        f.copy("second", FILE, &old, &old),
    ];
    assert_eq!(
        f.apply(&new, &copies, Accept::default()),
        Ok(Outcome::Confirm {
            edited: vec![at(&copies[0])],
            starts_orders: vec![],
        })
    );
    // Nothing is written, the unedited copy included.
    assert_eq!(f.read("data", FILE), mine);
    assert_eq!(f.read("second", FILE), old);
    assert!(!f.backups().exists());

    let accept = Accept {
        edited: true,
        orders: false,
    };
    let (_, backups) = updated(f.apply(&new, &copies, accept).unwrap());
    assert_eq!(f.read("data", FILE), new);
    assert_eq!(kept(&backups[0], FILE), mine);
}

#[test]
fn a_file_that_starts_giving_orders_waits_for_the_player() {
    let f = Fixture::new();
    let (old, new) = (widget(URL, "-- one\n"), widget(URL, ORDERS));
    let copy = f.copy("data", FILE, &old, &old);
    // Accepting an edit is not accepting orders.
    let accept = Accept {
        edited: true,
        orders: false,
    };
    assert_eq!(
        f.apply(&new, std::slice::from_ref(&copy), accept),
        Ok(Outcome::Confirm {
            edited: vec![],
            starts_orders: vec![at(&copy)],
        })
    );
    assert_eq!(f.read("data", FILE), old);

    let accept = Accept {
        edited: false,
        orders: true,
    };
    updated(f.apply(&new, &[copy], accept).unwrap());
    assert_eq!(f.read("data", FILE), new);
}

#[test]
fn an_edited_file_that_starts_giving_orders_says_both() {
    let f = Fixture::new();
    let old = widget(URL, "-- one\n");
    let copy = f.copy("data", FILE, &old, &widget(URL, "-- mine\n"));
    assert_eq!(
        f.apply(
            &widget(URL, ORDERS),
            std::slice::from_ref(&copy),
            Accept::default()
        ),
        Ok(Outcome::Confirm {
            edited: vec![at(&copy)],
            starts_orders: vec![at(&copy)],
        })
    );
}

#[test]
fn a_file_that_already_gave_orders_needs_no_confirming() {
    let f = Fixture::new();
    let old = widget(URL, ORDERS);
    let new = widget(URL, &format!("{ORDERS}-- two\n"));
    let copy = f.copy("data", FILE, &old, &old);
    updated(f.apply(&new, &[copy], Accept::default()).unwrap());
    assert_eq!(f.read("data", FILE), new);
}

#[test]
fn a_moved_address_comes_back_as_the_new_one() {
    let f = Fixture::new();
    let moved = "https://example.org/moved.lua";
    let old = widget(URL, "");
    let copy = f.copy("data", FILE, &old, &old);
    let out = f.apply(&widget(moved, ""), &[copy], Accept::default());
    assert!(
        matches!(&out, Ok(Outcome::Updated { update_url, .. }) if update_url == moved),
        "{out:?}"
    );
    assert_eq!(f.read("data", FILE), widget(moved, ""));
}

#[test]
fn a_file_already_holding_the_new_bytes_is_recorded_and_not_rewritten() {
    let f = Fixture::new();
    let (old, new) = (widget(URL, "-- one\n"), widget(URL, "-- two\n"));
    let copy = f.copy("data", FILE, &old, &new);
    let (done, backups) = updated(
        f.apply(&new, std::slice::from_ref(&copy), Accept::default())
            .unwrap(),
    );
    assert_eq!(done, vec![at(&copy)]);
    assert!(backups.is_empty());
}

#[test]
fn an_edited_copy_already_recorded_at_the_new_file_is_left_alone() {
    let f = Fixture::new();
    let (old, new) = (widget(URL, "-- one\n"), widget(URL, "-- two\n"));
    let mine = widget(URL, "-- mine\n");
    let copies = [
        f.copy("data", FILE, &old, &old),
        f.copy("second", FILE, &new, &mine),
    ];
    let (done, _) = updated(f.apply(&new, &copies, Accept::default()).unwrap());
    assert_eq!(done, vec![at(&copies[0])]);
    assert_eq!(f.read("second", FILE), mine);
}

#[test]
fn a_copy_the_player_deleted_is_not_brought_back() {
    let f = Fixture::new();
    let (old, new) = (widget(URL, "-- one\n"), widget(URL, "-- two\n"));
    let gone = f.record("second", FILE, &old);
    let copies = [f.copy("data", FILE, &old, &old), gone.clone()];
    let (done, _) = updated(f.apply(&new, &copies, Accept::default()).unwrap());
    assert_eq!(done, vec![at(&copies[0])]);
    assert!(!f.root("second").join(FILE).exists());
    assert!(f
        .apply(&new, &[gone], Accept::default())
        .unwrap_err()
        .contains("no longer there"));
}

#[test]
fn a_body_that_is_not_a_widget_writes_nothing() {
    let f = Fixture::new();
    let old = widget(URL, "");
    let copy = f.copy("data", FILE, &old, &old);
    assert_eq!(
        f.apply("<html>", &[copy], Accept::default())
            .map(|o| matches!(o, Outcome::Failed { .. })),
        Ok(true)
    );
    assert_eq!(f.read("data", FILE), old);
}

#[test]
fn a_path_outside_a_widget_folder_is_refused() {
    let f = Fixture::new();
    let (old, new) = (widget(URL, "-- one\n"), widget(URL, "-- two\n"));
    for path in [
        "LuaUI/Config/a.lua",
        "LuaUI/Widgets/../../a.lua",
        "LuaUI/Widgets/a.txt",
        "LuaUI/Widgets/coilbox_blueprints.lua",
    ] {
        let copy = f.record("data", path, &old);
        assert!(f.apply(&new, &[copy], Accept::default()).is_err(), "{path}");
    }
}

#[cfg(unix)]
#[test]
fn a_copy_that_cannot_be_written_puts_the_others_back() {
    use std::os::unix::fs::PermissionsExt;
    let f = Fixture::new();
    let (old, new) = (widget(URL, "-- one\n"), widget(URL, "-- two\n"));
    let copies = [
        f.copy("data", FILE, &old, &old),
        f.copy("second", FILE, &old, &old),
    ];
    let locked = f.root("second").join(FILE);
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o400)).unwrap();
    let err = f.apply(&new, &copies, Accept::default()).unwrap_err();
    assert!(err.contains("could not write"), "{err}");
    assert_eq!(f.read("data", FILE), old);
    assert_eq!(f.read("second", FILE), old);
}

/// One answer from a loopback port.
fn serve(body: String) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/a.lua", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let Ok((mut socket, _)) = listener.accept() else {
            return;
        };
        // Read first: closing with the request unread resets the connection.
        let mut request = Vec::new();
        let mut chunk = [0u8; 1024];
        while !request.windows(4).any(|w| w == b"\r\n\r\n") {
            match socket.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => request.extend_from_slice(&chunk[..n]),
            }
        }
        let head = format!(
            "HTTP/1.1 200 X\r\nETag: \"v3\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        let _ = socket.write_all(head.as_bytes());
        let _ = socket.write_all(body.as_bytes());
    });
    url
}

#[test]
fn the_file_is_fetched_from_the_address_and_written() {
    let f = Fixture::new();
    let (old, new) = (widget(URL, "-- one\n"), widget(URL, "-- two\n"));
    let copy = f.copy("data", FILE, &old, &old);
    let url = serve(new.clone());
    let out = block_on(update(
        &client(false).unwrap(),
        &url,
        vec![copy],
        Accept::default(),
        f.backups(),
    ));
    assert!(
        matches!(&out, Ok(Outcome::Updated { etag: Some(e), .. }) if e == "\"v3\""),
        "{out:?}"
    );
    assert_eq!(f.read("data", FILE), new);
}

#[test]
fn an_outcome_is_spelled_as_the_frontend_reads_it() {
    let copy = CopyRef {
        root: "/r".into(),
        path: "p".into(),
    };
    assert_eq!(
        serde_json::to_value(Outcome::Confirm {
            edited: vec![],
            starts_orders: vec![copy],
        })
        .unwrap(),
        serde_json::json!({
            "kind": "confirm",
            "edited": [],
            "startsOrders": [{ "root": "/r", "path": "p" }],
        })
    );
    assert_eq!(
        serde_json::to_value(Outcome::Updated {
            sha256: "aa".into(),
            etag: None,
            update_url: URL.into(),
            copies: vec![],
            backups: vec![],
        })
        .unwrap(),
        serde_json::json!({
            "kind": "updated",
            "sha256": "aa",
            "etag": null,
            "updateUrl": URL,
            "copies": [],
            "backups": [],
        })
    );
}
