//! Where Beyond All Reason's Windows installer recorded it was put.
//!
//! The player can install BAR into any folder (issue #5882). electron-builder's
//! NSIS installer records that folder as `InstallLocation` under
//! `Software\<guid>`, in `HKCU` for "just me" and `HKLM` for "all users"
//! (`templates/nsis/multiUser.nsh` and `include/installer.nsh`). The guid is a
//! UUIDv5 of the app id, `com.springrts.launcher.beyond-all-reason.BYAR-Chobby`
//! (`src/targets/nsis/NsisTarget.ts`). Not yet confirmed on a real install.

use std::path::PathBuf;

const INSTALL_KEY: &str = r"Software\a5671b31-085d-5fba-830a-66a891c6a4a4";

/// The install folders `read` finds recorded, given a registry key and value
/// name.
pub fn install_dirs(read: impl Fn(&str, &str) -> Option<PathBuf>) -> Vec<PathBuf> {
    ["HKCU", "HKLM"]
        .iter()
        .filter_map(|hive| read(&format!(r"{hive}\{INSTALL_KEY}"), "InstallLocation"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_install_modes_are_read() {
        let found = install_dirs(|key, name| {
            assert_eq!(name, "InstallLocation");
            let (hive, rest) = key.split_once('\\')?;
            assert_eq!(rest, INSTALL_KEY);
            Some(PathBuf::from(hive))
        });
        assert_eq!(found, vec![PathBuf::from("HKCU"), PathBuf::from("HKLM")]);
    }

    #[test]
    fn nothing_recorded_is_no_folder() {
        assert!(install_dirs(|_, _| None).is_empty());
    }
}
