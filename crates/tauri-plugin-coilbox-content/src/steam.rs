//! Finding Steam's library folders, so the Zero-K probe can look in all of them.
//!
//! Steam puts a game in `<library>/steamapps/common/<name>`. Only one library is
//! the Steam install folder itself. The user can add more on any drive, and Steam
//! lists them all in `libraryfolders.vdf`, which it keeps under both `steamapps/`
//! and `config/`. On Windows even the install folder is a user choice, recorded in
//! the registry at `HKCU\Software\Valve\Steam\SteamPath`, so the Program Files
//! (x86) default is only a guess (issue #1695). On Linux, a Flatpak or Snap Steam
//! keeps its own copy of Steam's folder under the user's home (issue #1781).
//!
//! Everything here except [`library_dirs`] is pure, so `paths::candidate_roots`
//! stays a pure function: the command layer does the reading and hands the result
//! back in `BaseDirs::steam_libraries`.

use crate::paths::{BaseDirs, Os};
use std::path::PathBuf;

/// The Steam install folders we can name from the environment alone. These are
/// where Steam's own installer puts it by default.
pub fn default_install_dirs(os: Os, b: &BaseDirs) -> Vec<PathBuf> {
    match os {
        Os::Windows => b
            .program_files_x86
            .iter()
            .map(|p| p.join("Steam"))
            .collect(),
        Os::Mac => b
            .home
            .iter()
            .map(|h| h.join("Library").join("Application Support").join("Steam"))
            .collect(),
        Os::Linux => b
            .home
            .iter()
            .flat_map(|h| {
                let flatpak = h.join(".var").join("app").join("com.valvesoftware.Steam");
                [
                    h.join(".steam").join("steam"),
                    h.join(".local").join("share").join("Steam"),
                    // Flatpak Steam: the wrapper keeps Steam in `.local/share`
                    // under the app's folder, and before it moved it there Steam
                    // was in Flatpak's own `data` folder (issue #1781).
                    flatpak.join(".local").join("share").join("Steam"),
                    flatpak.join("data").join("Steam"),
                    // Snap Steam runs with HOME set to the snap's common folder.
                    h.join("snap")
                        .join("steam")
                        .join("common")
                        .join(".local")
                        .join("share")
                        .join("Steam"),
                ]
            })
            .collect(),
    }
}

/// Every Steam library folder on this machine: each install folder we can find,
/// plus every entry in its `libraryfolders.vdf`. Reads the filesystem, and on
/// Windows asks the registry where Steam is.
pub fn library_dirs(os: Os, b: &BaseDirs) -> Vec<PathBuf> {
    let mut installs: Vec<PathBuf> = Vec::new();
    if os == Os::Windows {
        if let Some(dir) = registered_install_dir() {
            push_unique(&mut installs, dir);
        }
    }
    for dir in default_install_dirs(os, b) {
        push_unique(&mut installs, dir);
    }

    let mut out: Vec<PathBuf> = Vec::new();
    for install in installs {
        if !install.is_dir() {
            continue;
        }
        push_unique(&mut out, install.clone());
        // Steam writes the same list in both places and rewrites the `steamapps`
        // copy from the `config` one on startup, so read both and merge.
        for dir in ["steamapps", "config"] {
            let Ok(text) = std::fs::read_to_string(install.join(dir).join("libraryfolders.vdf"))
            else {
                continue;
            };
            for lib in parse_library_folders(&text) {
                push_unique(&mut out, lib);
            }
        }
    }
    out
}

/// The library folder paths in a `libraryfolders.vdf` body.
///
/// Both shapes Steam has shipped are read: the current one, where each numbered
/// entry is a block with a `path` key, and the pre-2021 one, where the numbered
/// key holds the path itself. That is the only value anything here needs, so this
/// is a line scanner rather than a VDF parser: a line is `"key" "value"`, and a
/// numbered key only counts when its value looks like a path (the current format's
/// `apps` block is numbered too, but maps app ids to sizes).
pub fn parse_library_folders(text: &str) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for line in text.lines() {
        let Some((key, value)) = key_value(line) else {
            continue;
        };
        if value.is_empty() {
            continue;
        }
        let numbered = !key.is_empty() && key.chars().all(|c| c.is_ascii_digit());
        if key.eq_ignore_ascii_case("path") || (numbered && looks_like_path(&value)) {
            push_unique(&mut out, PathBuf::from(value));
        }
    }
    out
}

/// Steam's own record of where it is installed, from the registry. The installer
/// lets you put Steam anywhere, and plenty of people move it off the C: drive.
fn registered_install_dir() -> Option<PathBuf> {
    registry_string(r"HKCU\Software\Valve\Steam", "SteamPath")
}

/// One string value from the Windows registry, for a key that starts `HKCU\` or
/// `HKLM\`. Always `None` elsewhere.
///
/// This asks the registry itself for UTF-16. `reg query` writes in the console
/// code page, which loses characters a folder name can hold (issue #5902).
#[cfg(windows)]
pub(crate) fn registry_string(key: &str, name: &str) -> Option<PathBuf> {
    use std::ffi::{c_void, OsString};
    use std::os::windows::ffi::OsStringExt;
    use std::ptr::{null, null_mut};

    // The predefined keys are 32-bit values, sign-extended to pointer width.
    const HKEY_CURRENT_USER: isize = 0x8000_0001_u32 as i32 as isize;
    const HKEY_LOCAL_MACHINE: isize = 0x8000_0002_u32 as i32 as isize;
    const RRF_RT_REG_SZ: u32 = 0x0000_0002;

    #[link(name = "advapi32")]
    extern "system" {
        fn RegGetValueW(
            hkey: isize,
            subkey: *const u16,
            value: *const u16,
            flags: u32,
            value_type: *mut u32,
            data: *mut c_void,
            data_bytes: *mut u32,
        ) -> i32;
    }

    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (hive, subkey) = key.split_once('\\')?;
    let hive = match hive {
        "HKCU" => HKEY_CURRENT_USER,
        "HKLM" => HKEY_LOCAL_MACHINE,
        _ => return None,
    };
    let (subkey, name) = (wide(subkey), wide(name));
    let read = |data: *mut c_void, bytes: &mut u32| {
        // SAFETY: `subkey` and `name` are NUL-terminated and outlive the call,
        // and `data` is null or points to at least `bytes` writable bytes.
        let status = unsafe {
            RegGetValueW(
                hive,
                subkey.as_ptr(),
                name.as_ptr(),
                RRF_RT_REG_SZ,
                null_mut(),
                data,
                bytes,
            )
        };
        status == 0
    };

    // The first call asks how big the value is, the second reads it.
    let mut bytes = 0;
    if !read(null::<c_void>().cast_mut(), &mut bytes) {
        return None;
    }
    let mut value = vec![0_u16; (bytes as usize).div_ceil(2)];
    if !read(value.as_mut_ptr().cast(), &mut bytes) {
        return None;
    }
    let value = value.split(|&unit| unit == 0).next()?;
    (!value.is_empty()).then(|| PathBuf::from(OsString::from_wide(value)))
}

#[cfg(not(windows))]
pub(crate) fn registry_string(_key: &str, _name: &str) -> Option<PathBuf> {
    None
}

/// The first two quoted strings on a VDF line, as key and value.
fn key_value(line: &str) -> Option<(String, String)> {
    let mut quoted = quoted_strings(line).into_iter();
    Some((quoted.next()?, quoted.next()?))
}

/// The quoted strings on a line, with backslash escapes resolved. Windows paths
/// are stored with each separator doubled.
fn quoted_strings(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut buf = String::new();
    let mut inside = false;
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' if inside => {
                if let Some(escaped) = chars.next() {
                    buf.push(escaped);
                }
            }
            '"' if inside => {
                out.push(std::mem::take(&mut buf));
                inside = false;
            }
            '"' => inside = true,
            _ if inside => buf.push(c),
            _ => {}
        }
    }
    out
}

fn looks_like_path(value: &str) -> bool {
    value.contains('/') || value.contains('\\') || value.contains(':')
}

fn push_unique(out: &mut Vec<PathBuf>, path: PathBuf) {
    if !out.contains(&path) {
        out.push(path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    /// The shape Steam writes today, with a second library on another drive. The
    /// `apps` block is included because its numbered keys must not be read as
    /// paths.
    const MODERN: &str = r#"
"libraryfolders"
{
	"contentstatsid"		"-1234567890123456789"
	"0"
	{
		"path"		"C:\\Program Files (x86)\\Steam"
		"label"		""
		"contentid"		"1234567890123456789"
		"totalsize"		"0"
		"apps"
		{
			"228980"		"345678901"
			"334920"		"2345678901"
		}
	}
	"1"
	{
		"path"		"D:\\SteamLibrary"
		"label"		"games"
		"totalsize"		"1000202039296"
		"apps"
		{
			"334920"		"2345678901"
		}
	}
}
"#;

    /// The pre-2021 shape, where the numbered key is the path.
    const LEGACY: &str = r#"
"LibraryFolders"
{
	"TimeNextStatsReport"		"1600000000"
	"ContentStatsID"		"-1234567890123456789"
	"1"		"D:\\SteamLibrary"
	"2"		"E:\\Games\\Steam"
}
"#;

    #[test]
    fn modern_vdf_gives_every_library() {
        assert_eq!(
            parse_library_folders(MODERN),
            vec![
                PathBuf::from(r"C:\Program Files (x86)\Steam"),
                PathBuf::from(r"D:\SteamLibrary"),
            ]
        );
    }

    #[test]
    fn legacy_vdf_gives_every_library() {
        assert_eq!(
            parse_library_folders(LEGACY),
            vec![
                PathBuf::from(r"D:\SteamLibrary"),
                PathBuf::from(r"E:\Games\Steam"),
            ]
        );
    }

    #[test]
    fn a_linux_library_path_survives() {
        let text = "\t\t\t\"path\"\t\t\"/mnt/games/SteamLibrary\"\n";
        assert_eq!(
            parse_library_folders(text),
            vec![PathBuf::from("/mnt/games/SteamLibrary")]
        );
    }

    #[test]
    fn the_same_library_is_only_listed_once() {
        let text = "\"path\"\t\"D:\\\\SteamLibrary\"\n\"path\"\t\"D:\\\\SteamLibrary\"\n";
        assert_eq!(parse_library_folders(text).len(), 1);
    }

    /// CI's `windows-content` job runs only the tests in modules of this name.
    #[cfg(windows)]
    mod windows_only {
        use super::*;

        /// The folder names are in no single console code page, so a read that goes
        /// through one cannot return them all (issue #5902).
        #[test]
        fn a_non_ascii_registry_value_survives_a_read() {
            let key = format!(r"HKCU\Software\coilbox-test-{}", std::process::id());
            let value = r"C:\Jeux été\Игры\游戏\Beyond All Reason";
            let reg = |args: &[&str]| {
                let status = coilbox_proc::command("reg").args(args).status().unwrap();
                assert!(status.success(), "reg {args:?}");
            };
            reg(&["add", &key, "/v", "InstallLocation", "/d", value, "/f"]);
            let read = registry_string(&key, "InstallLocation");
            let absent = registry_string(&key, "NoSuchValue");
            reg(&["delete", &key, "/f"]);
            assert_eq!(read, Some(PathBuf::from(value)));
            assert_eq!(absent, None);
        }
    }

    #[test]
    fn libraries_come_from_the_install_folder_and_its_vdf() {
        let tmp = std::env::temp_dir().join("content_steam_test_libraries");
        let _ = std::fs::remove_dir_all(&tmp);
        let steam = tmp
            .join("Library")
            .join("Application Support")
            .join("Steam");
        std::fs::create_dir_all(steam.join("config")).unwrap();
        std::fs::write(
            steam.join("config").join("libraryfolders.vdf"),
            "\t\"path\"\t\"/mnt/games/SteamLibrary\"\n",
        )
        .unwrap();
        let b = BaseDirs {
            home: Some(tmp.clone()),
            ..BaseDirs::default()
        };
        assert_eq!(
            library_dirs(Os::Mac, &b),
            vec![steam, PathBuf::from("/mnt/games/SteamLibrary")]
        );
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn a_machine_without_steam_has_no_libraries() {
        let b = BaseDirs {
            home: Some(std::env::temp_dir().join("content_steam_test_absent")),
            ..BaseDirs::default()
        };
        assert!(library_dirs(Os::Mac, &b).is_empty());
    }

    /// A fresh home under the temp folder, so a test builds only the layout it
    /// is about.
    fn fake_home(name: &str) -> (PathBuf, BaseDirs) {
        let home = std::env::temp_dir().join(name);
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(&home).unwrap();
        let b = BaseDirs {
            home: Some(home.clone()),
            ..BaseDirs::default()
        };
        (home, b)
    }

    fn flatpak_steam(home: &Path) -> PathBuf {
        home.join(".var")
            .join("app")
            .join("com.valvesoftware.Steam")
    }

    fn write_vdf(install: &Path, library: &str) {
        std::fs::create_dir_all(install.join("config")).unwrap();
        std::fs::write(
            install.join("config").join("libraryfolders.vdf"),
            format!("\t\"path\"\t\"{library}\"\n"),
        )
        .unwrap();
    }

    #[test]
    fn a_flatpak_steam_is_found() {
        let (home, b) = fake_home("content_steam_test_flatpak");
        let install = flatpak_steam(&home)
            .join(".local")
            .join("share")
            .join("Steam");
        std::fs::create_dir_all(&install).unwrap();
        assert_eq!(library_dirs(Os::Linux, &b), vec![install]);
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_flatpak_steam_from_before_the_wrapper_moved_its_data_is_found() {
        // Flatpak's own XDG data folder, where Steam lived until the wrapper
        // moved it to `.local/share`.
        let (home, b) = fake_home("content_steam_test_flatpak_legacy");
        let install = flatpak_steam(&home).join("data").join("Steam");
        std::fs::create_dir_all(&install).unwrap();
        assert_eq!(library_dirs(Os::Linux, &b), vec![install]);
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_library_listed_by_a_flatpak_steam_is_followed() {
        let (home, b) = fake_home("content_steam_test_flatpak_library");
        let install = flatpak_steam(&home)
            .join(".local")
            .join("share")
            .join("Steam");
        write_vdf(&install, "/mnt/games/SteamLibrary");
        assert_eq!(
            library_dirs(Os::Linux, &b),
            vec![install, PathBuf::from("/mnt/games/SteamLibrary")]
        );
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_snap_steam_is_found() {
        let (home, b) = fake_home("content_steam_test_snap");
        let install = home
            .join("snap")
            .join("steam")
            .join("common")
            .join(".local")
            .join("share")
            .join("Steam");
        std::fs::create_dir_all(&install).unwrap();
        assert_eq!(library_dirs(Os::Linux, &b), vec![install]);
        let _ = std::fs::remove_dir_all(&home);
    }

    #[cfg(unix)]
    #[test]
    fn a_library_list_the_snap_links_in_is_followed() {
        // The snap's launcher links the vdf of an existing Steam into its own
        // config folder instead of writing one. The target sits outside every
        // folder probed, so only the link can lead to the library.
        let (home, b) = fake_home("content_steam_test_snap_library");
        let target = home.join("existing-steam");
        write_vdf(&target, "/mnt/games/SteamLibrary");
        let install = home
            .join("snap")
            .join("steam")
            .join("common")
            .join(".local")
            .join("share")
            .join("Steam");
        std::fs::create_dir_all(install.join("config")).unwrap();
        std::os::unix::fs::symlink(
            target.join("config").join("libraryfolders.vdf"),
            install.join("config").join("libraryfolders.vdf"),
        )
        .unwrap();
        assert_eq!(
            library_dirs(Os::Linux, &b),
            vec![install, PathBuf::from("/mnt/games/SteamLibrary")]
        );
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_linux_home_without_steam_has_no_libraries() {
        let (home, b) = fake_home("content_steam_test_linux_absent");
        assert!(library_dirs(Os::Linux, &b).is_empty());
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_plain_linux_steam_is_still_found_first() {
        let (home, b) = fake_home("content_steam_test_linux_plain");
        let plain = home.join(".local").join("share").join("Steam");
        let flatpak = flatpak_steam(&home)
            .join(".local")
            .join("share")
            .join("Steam");
        std::fs::create_dir_all(&plain).unwrap();
        std::fs::create_dir_all(&flatpak).unwrap();
        assert_eq!(library_dirs(Os::Linux, &b), vec![plain, flatpak]);
        let _ = std::fs::remove_dir_all(&home);
    }
}
