//! Runs the engine in a window that stays out of the way of the person at the Mac (issue #7488).
//! `scripts/indoor-spike/README.md` says how and why. This is a spike: it stays on its branch.

use crate::demo::fixture_match::{root, Setup};
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::Command;

const INFO_PLIST: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleExecutable</key>
	<string>EngineWindow</string>
	<key>CFBundleIdentifier</key>
	<string>org.coilbox.engine-window</string>
	<key>CFBundleName</key>
	<string>EngineWindow</string>
	<key>CFBundlePackageType</key>
	<string>APPL</string>
	<key>CFBundleVersion</key>
	<string>1</string>
	<key>NSHighResolutionCapable</key>
	<true/>
</dict>
</plist>
"#;

/// Plays a match in a window. Gives whether the engine wrote the probe's last line, and its
/// output. The guard's own output goes to `docs/reports/indoor-spike/window-guard.log`.
pub(crate) fn in_window(
    setup: &Setup,
    data: &Path,
    write: &Path,
    script: &Path,
    log: &Path,
) -> (bool, String) {
    let folder = write.parent().unwrap();
    // An app of its own, so that macOS gives the window to the desktop and not to the space of a
    // full screen app. LaunchServices reads what kind of app it is before the engine runs.
    let app = folder.join("EngineWindow.app");
    let program = app.join("Contents/MacOS/EngineWindow");
    std::fs::create_dir_all(program.parent().unwrap()).unwrap();
    std::fs::write(app.join("Contents/Info.plist"), INFO_PLIST).unwrap();
    let engine = setup.engine_dir().join("spring");
    std::fs::write(
        &program,
        format!("#!/bin/sh\nexec \"{}\" \"$@\"\n", engine.display()),
    )
    .unwrap();
    std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();

    let guard = folder.join("window-guard");
    let built = Command::new("swiftc")
        .arg("-o")
        .arg(&guard)
        .arg(root().join("scripts/indoor-spike/window/guard.swift"))
        .status();
    assert!(
        built.is_ok_and(|status| status.success()),
        "the guard did not build"
    );
    // It watches before there is anything to see.
    let said = root().join("docs/reports/indoor-spike/window-guard.log");
    let mut guard = Command::new(&guard)
        .arg(data)
        .stdout(std::fs::File::create(said).unwrap())
        .spawn()
        .unwrap();

    // `-g` leaves the app in front where it is, `-n` starts a new one, `-W` waits for its end.
    let mut open = Command::new("open")
        .args(["-g", "-n", "-W", "-a"])
        .arg(&app)
        .arg("--stdout")
        .arg(log)
        .arg("--stderr")
        .arg(log)
        // SDL does not bring its app to the front by itself then.
        .args(["--env", "SDL_MAC_BACKGROUND_APP=1"])
        .args(["--env", "SDL_WINDOW_ACTIVATE_WHEN_SHOWN=0"])
        .args(["--env", "SDL_WINDOW_ACTIVATE_WHEN_RAISED=0"])
        .args(["--args", "--isolation", "--isolation-dir"])
        .arg(data)
        .arg("--write-dir")
        .arg(write)
        .arg("--only-local")
        .arg("--config")
        .arg(write.join("springsettings.cfg"))
        .arg("--background-window")
        .arg(script)
        .spawn()
        .unwrap();
    let ended = guard.wait().unwrap().success();
    let _ = open.wait();
    let text = String::from_utf8_lossy(&std::fs::read(log).unwrap_or_default()).into_owned();
    (ended && text.contains("FIXTURE done"), text)
}
