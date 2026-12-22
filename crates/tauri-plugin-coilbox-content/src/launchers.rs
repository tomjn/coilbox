//! Finding and starting the Beyond All Reason and Zero-K launchers the player
//! has installed, for the Launchers cards on the welcome page.
//!
//! These are the games' own programs, not their content. `paths` finds the
//! folders their maps and engines are in, which can outlive the program or be
//! there without it.

use crate::paths::{BaseDirs, Os};
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Zero-K's Steam app id, from its store page.
const ZEROK_APP_ID: &str = "334920";

/// The id BAR is published under on Flathub.
const BAR_FLATPAK_ID: &str = "info.beyondallreason.bar";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Launcher {
    Bar,
    Zerok,
}

/// What to run to start a launcher.
#[derive(Debug, PartialEq)]
pub struct Start {
    program: OsString,
    args: Vec<String>,
    /// The folder to run it in, when it has one of its own.
    folder: Option<PathBuf>,
}

/// The launchers installed on this machine.
pub fn installed(os: Os, b: &BaseDirs) -> Vec<Launcher> {
    [Launcher::Bar, Launcher::Zerok]
        .into_iter()
        .filter(|l| find(*l, os, b).is_some())
        .collect()
}

/// How to start `launcher`, or `None` when it is not installed.
pub fn find(launcher: Launcher, os: Os, b: &BaseDirs) -> Option<Start> {
    match launcher {
        Launcher::Bar => bar(os, b),
        Launcher::Zerok => zerok(os, b),
    }
}

/// BAR's Windows installers and its Flathub package. Its AppImage has no fixed
/// place, so one is not found. BAR ships no macOS build.
fn bar(os: Os, b: &BaseDirs) -> Option<Start> {
    match os {
        Os::Windows => bar_programs(b)
            .into_iter()
            .find(|p| p.is_file())
            .map(|program| Start {
                folder: program.parent().map(Path::to_path_buf),
                program: program.into(),
                args: Vec::new(),
            }),
        Os::Linux => {
            let user = b.data_home().map(|d| d.join("flatpak"));
            [Some(PathBuf::from("/var/lib/flatpak")), user]
                .into_iter()
                .flatten()
                .any(|d| d.join("app").join(BAR_FLATPAK_ID).is_dir())
                .then(|| Start {
                    program: "flatpak".into(),
                    args: vec!["run".into(), BAR_FLATPAK_ID.into()],
                    folder: None,
                })
        }
        Os::Mac => None,
    }
}

/// Where BAR's Windows installers put the program, the current launcher before
/// the new client that is to replace it. electron-builder names the program
/// after the product, which is `Beyond-All-Reason` for the first
/// (`build/make_package_json.js` in BYAR-Chobby) and `BeyondAllReason` for the
/// second (`electron-builder.ts` in bar-lobby).
fn bar_programs(b: &BaseDirs) -> Vec<PathBuf> {
    let programs = b.local_data.as_ref().map(|l| l.join("Programs"));
    let current = b.bar_install_dirs.iter().cloned().chain(
        [&programs, &b.program_files]
            .into_iter()
            .flatten()
            .map(|p| p.join("Beyond-All-Reason")),
    );
    let new_client = programs.iter().map(|p| p.join("BeyondAllReason"));
    current
        .map(|d| d.join("Beyond-All-Reason.exe"))
        .chain(new_client.map(|d| d.join("BeyondAllReason.exe")))
        .collect()
}

/// Zero-K from Steam, which keeps a manifest in the library for as long as the
/// game is installed. Steam starts it, so its overlay and updates still work.
fn zerok(os: Os, b: &BaseDirs) -> Option<Start> {
    let manifest = format!("appmanifest_{ZEROK_APP_ID}.acf");
    b.steam_libraries
        .iter()
        .any(|l| l.join("steamapps").join(&manifest).is_file())
        .then(|| Start {
            program: match os {
                Os::Windows => "explorer",
                Os::Mac => "open",
                Os::Linux => "xdg-open",
            }
            .into(),
            args: vec![format!("steam://rungameid/{ZEROK_APP_ID}")],
            folder: None,
        })
}

/// Run `start` and leave it running, whatever happens to coilbox.
pub fn run(start: Start) -> std::io::Result<()> {
    let mut command: Command = if cfg!(windows) {
        coilbox_proc::command_that_outlives_us(&start.program)
    } else {
        coilbox_proc::host_command(&start.program)
    };
    command.args(&start.args);
    if let Some(folder) = &start.folder {
        command.current_dir(folder);
    }
    let mut child = command.spawn()?;
    // Unix keeps an ended child around until its parent waits for it.
    std::thread::spawn(move || child.wait());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A folder for one test, removed on drop.
    struct Dir(PathBuf);

    impl Dir {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("coilbox-launchers-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Dir(dir)
        }

        /// An empty file at `parts` under the folder.
        fn file(&self, parts: &[&str]) -> PathBuf {
            let path = parts.iter().fold(self.0.clone(), |p, part| p.join(part));
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, "").unwrap();
            path
        }
    }

    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn windows(dir: &Dir) -> BaseDirs {
        BaseDirs {
            local_data: Some(dir.0.join("Local")),
            program_files: Some(dir.0.join("Program Files")),
            bar_install_dirs: vec![dir.0.join("Games").join("BAR")],
            ..BaseDirs::default()
        }
    }

    #[test]
    fn bar_is_found_in_each_place_its_windows_installers_use() {
        for parts in [
            &["Games", "BAR", "Beyond-All-Reason.exe"][..],
            &[
                "Local",
                "Programs",
                "Beyond-All-Reason",
                "Beyond-All-Reason.exe",
            ],
            &[
                "Program Files",
                "Beyond-All-Reason",
                "Beyond-All-Reason.exe",
            ],
            &[
                "Local",
                "Programs",
                "BeyondAllReason",
                "BeyondAllReason.exe",
            ],
        ] {
            let dir = Dir::new("bar-windows");
            let program = dir.file(parts);
            let start = find(Launcher::Bar, Os::Windows, &windows(&dir)).expect("installed");
            assert_eq!(start.folder.as_deref(), program.parent());
            assert_eq!(start.program, program);
        }
    }

    #[test]
    fn the_current_bar_launcher_is_preferred_to_the_new_client() {
        let dir = Dir::new("bar-both");
        dir.file(&[
            "Local",
            "Programs",
            "BeyondAllReason",
            "BeyondAllReason.exe",
        ]);
        let current = dir.file(&[
            "Local",
            "Programs",
            "Beyond-All-Reason",
            "Beyond-All-Reason.exe",
        ]);
        let start = find(Launcher::Bar, Os::Windows, &windows(&dir)).unwrap();
        assert_eq!(start.program, current);
    }

    #[test]
    fn bar_content_without_its_program_is_not_an_install() {
        let dir = Dir::new("bar-content");
        dir.file(&["Local", "Programs", "Beyond-All-Reason", "data", "a.sdz"]);
        assert!(installed(Os::Windows, &windows(&dir)).is_empty());
    }

    #[test]
    fn bar_from_flathub_is_run_through_flatpak() {
        let dir = Dir::new("bar-flatpak");
        dir.file(&["share", "flatpak", "app", BAR_FLATPAK_ID, "current"]);
        let b = BaseDirs {
            xdg_data_home: Some(dir.0.join("share")),
            ..BaseDirs::default()
        };
        let start = find(Launcher::Bar, Os::Linux, &b).expect("installed");
        assert_eq!(start.program, "flatpak");
        assert_eq!(start.args, ["run", BAR_FLATPAK_ID]);
    }

    #[test]
    fn zerok_is_found_in_any_steam_library_and_started_by_steam() {
        let dir = Dir::new("zerok");
        dir.file(&["second", "steamapps", "appmanifest_334920.acf"]);
        let b = BaseDirs {
            steam_libraries: vec![dir.0.join("first"), dir.0.join("second")],
            ..BaseDirs::default()
        };
        assert_eq!(installed(Os::Windows, &b), [Launcher::Zerok]);
        let start = find(Launcher::Zerok, Os::Linux, &b).unwrap();
        assert_eq!(start.program, "xdg-open");
        assert_eq!(start.args, ["steam://rungameid/334920"]);
    }

    #[test]
    fn a_steam_library_without_zerok_has_no_launcher() {
        let dir = Dir::new("zerok-absent");
        dir.file(&["steamapps", "appmanifest_440.acf"]);
        let b = BaseDirs {
            steam_libraries: vec![dir.0.clone()],
            ..BaseDirs::default()
        };
        assert!(find(Launcher::Zerok, Os::Windows, &b).is_none());
    }
}
