//! The runner's answer to [`GameLookup`]: it has no unitsync, so it finds the
//! installed game by reading each archive's `modinfo.lua` itself.
//!
//! A game is a rapid package (`packages/<md5>.sdp` with its files in `pool/`),
//! a `.sdz` zip or `.sd7` 7-zip under `games/`, or a loose `.sdd` folder there.
//! The reading of each mirrors `read_member` in
//! `tauri-plugin-coilbox-scenario/src/archive.rs`.

use std::io::Read as _;
use std::path::{Path, PathBuf};

use coilbox_replay::playback::{adapter, BaseGame, GameLookup};
use serde::Deserialize;

use crate::rapid;

/// An installed game archive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Archive {
    Package(PathBuf),
    Zip(PathBuf),
    SevenZip(PathBuf),
    Folder(PathBuf),
}

impl Archive {
    pub fn path(&self) -> &Path {
        match self {
            Self::Package(p) | Self::Zip(p) | Self::SevenZip(p) | Self::Folder(p) => p,
        }
    }

    /// One file from the archive, found without regard to case as the engine
    /// finds it. `Ok(None)` when the archive does not hold it.
    pub fn read(&self, member: &str) -> Result<Option<Vec<u8>>, String> {
        let want = member.to_ascii_lowercase();
        let unreadable = |e: &dyn std::fmt::Display| {
            format!(
                "could not read {member} from {}: {e}",
                self.path().display()
            )
        };
        match self {
            Self::Folder(root) => {
                let mut path = root.clone();
                for part in member.split('/') {
                    let Ok(dir) = std::fs::read_dir(&path) else {
                        return Ok(None);
                    };
                    let found = dir.flatten().find(|e| {
                        e.file_name().to_string_lossy().to_ascii_lowercase()
                            == part.to_ascii_lowercase()
                    });
                    let Some(found) = found else {
                        return Ok(None);
                    };
                    path = found.path();
                }
                std::fs::read(&path).map(Some).map_err(|e| unreadable(&e))
            }
            Self::Zip(path) => {
                let file = std::fs::File::open(path).map_err(|e| unreadable(&e))?;
                let mut zip = zip::ZipArchive::new(file).map_err(|e| unreadable(&e))?;
                let index = (0..zip.len()).find(|&i| {
                    zip.by_index(i).ok().is_some_and(|e| {
                        e.name()
                            .is_ok_and(|n| n.replace('\\', "/").to_ascii_lowercase() == want)
                    })
                });
                let Some(index) = index else {
                    return Ok(None);
                };
                let mut entry = zip.by_index(index).map_err(|e| unreadable(&e))?;
                let mut bytes = Vec::new();
                entry.read_to_end(&mut bytes).map_err(|e| unreadable(&e))?;
                Ok(Some(bytes))
            }
            Self::SevenZip(path) => {
                let mut archive =
                    sevenz_rust2::ArchiveReader::open(path, sevenz_rust2::Password::empty())
                        .map_err(|e| unreadable(&e))?;
                let name = archive
                    .archive()
                    .files
                    .iter()
                    .filter(|f| !f.is_directory)
                    .map(|f| f.name().to_string())
                    .find(|n| n.replace('\\', "/").to_ascii_lowercase() == want);
                let Some(name) = name else {
                    return Ok(None);
                };
                archive
                    .read_file(&name)
                    .map(Some)
                    .map_err(|e| unreadable(&e))
            }
            Self::Package(sdp) => {
                let bytes = std::fs::read(sdp).map_err(|e| unreadable(&e))?;
                let entries = rapid::parse_sdp(&bytes).map_err(|e| unreadable(&e))?;
                let Some(entry) = entries
                    .into_iter()
                    .find(|e| e.name.to_ascii_lowercase() == want)
                else {
                    return Ok(None);
                };
                let content = sdp
                    .parent()
                    .and_then(Path::parent)
                    .ok_or_else(|| format!("{} is not in a packages folder", sdp.display()))?;
                let pool = content.join(rapid::pool_path(&entry.md5));
                let gz = std::fs::read(&pool).map_err(|e| unreadable(&e))?;
                let mut bytes = Vec::new();
                flate2::read::GzDecoder::new(gz.as_slice())
                    .read_to_end(&mut bytes)
                    .map_err(|e| unreadable(&e))?;
                Ok(Some(bytes))
            }
        }
    }
}

/// What a game's `modinfo.lua` says about it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModInfo {
    pub name: String,
    pub short_name: String,
    pub version: Option<String>,
}

impl ModInfo {
    /// The name the engine and a replay know the game by: the name, then the
    /// version when the name does not already end with it.
    pub fn full_name(&self) -> String {
        match self.version.as_deref().map(str::trim) {
            Some(v) if !v.is_empty() && !self.name.ends_with(v) => format!("{} {v}", self.name),
            _ => self.name.clone(),
        }
    }
}

#[derive(Deserialize)]
struct RawModInfo {
    name: Option<String>,
    shortname: Option<String>,
    version: Option<String>,
}

/// Read an archive's `modinfo.lua` with the sandboxed Spring Lua evaluator, as
/// the mapconv plugin reads `mapinfo.lua`. Keys are lowercased, so `shortName`
/// and `shortname` both read.
pub fn modinfo(archive: &Archive) -> Result<ModInfo, String> {
    let bytes = archive
        .read("modinfo.lua")?
        .ok_or_else(|| format!("{} has no modinfo.lua", archive.path().display()))?;
    let text = String::from_utf8_lossy(&bytes);
    // The VFS root is only for a modinfo that includes another file, which
    // only a loose folder can answer.
    let root = match archive {
        Archive::Folder(dir) => dir.clone(),
        _ => PathBuf::from("coilbox-runner-no-vfs"),
    };
    let lua = coilbox_springlua::SpringLua::new(root).map_err(|e| e.to_string())?;
    let raw: RawModInfo = lua.eval_to(&text, "modinfo.lua").map_err(|e| {
        format!(
            "could not read modinfo.lua in {}: {e}",
            archive.path().display()
        )
    })?;
    let name = raw
        .name
        .filter(|n| !n.trim().is_empty())
        .ok_or_else(|| format!("modinfo.lua in {} has no name", archive.path().display()))?;
    Ok(ModInfo {
        short_name: raw.shortname.unwrap_or_default(),
        version: raw.version,
        name,
    })
}

/// Every game archive in the content folders.
pub fn archives_in(content: &Path) -> Vec<Archive> {
    let mut found = Vec::new();
    if let Ok(dir) = std::fs::read_dir(content.join("packages")) {
        for entry in dir.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("sdp") {
                found.push(Archive::Package(path));
            }
        }
    }
    if let Ok(dir) = std::fs::read_dir(content.join("games")) {
        for entry in dir.flatten() {
            let path = entry.path();
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(str::to_ascii_lowercase);
            match ext.as_deref() {
                Some("sdz") => found.push(Archive::Zip(path)),
                Some("sd7") => found.push(Archive::SevenZip(path)),
                Some("sdd") if path.is_dir() => found.push(Archive::Folder(path)),
                _ => {}
            }
        }
    }
    found.sort_by(|a, b| a.path().cmp(b.path()));
    found
}

/// The installed archive of the game the engine and replays call `game`, and
/// what its modinfo says.
pub fn find_game(contents: &[PathBuf], game: &str) -> Option<(Archive, ModInfo)> {
    contents
        .iter()
        .flat_map(|c| archives_in(c))
        .find_map(|archive| {
            let info = modinfo(&archive).ok()?;
            (info.full_name() == game).then_some((archive, info))
        })
}

/// The runner's [`GameLookup`].
pub struct ArchiveLookup;

impl ArchiveLookup {
    fn found(datadirs: &str, game: &str) -> Result<(Archive, ModInfo), String> {
        let contents: Vec<PathBuf> = datadirs
            .split(coilbox_proc::DATADIR_SEP)
            .filter(|d| !d.is_empty())
            .map(PathBuf::from)
            .collect();
        find_game(&contents, game).ok_or_else(|| format!("{game} is not installed"))
    }
}

impl GameLookup for ArchiveLookup {
    fn short_name(&self, _engine_dir: &str, datadirs: &str, game: &str) -> Result<String, String> {
        Ok(Self::found(datadirs, game)?.1.short_name)
    }

    fn installed_game(
        &self,
        _engine_dir: &str,
        datadirs: &str,
        game: &str,
    ) -> Result<BaseGame, String> {
        let (archive, info) = Self::found(datadirs, game)?;
        let own_adapter = archive
            .read(adapter::PATH)
            .map(|bytes| bytes.map(|b| String::from_utf8_lossy(&b).into_owned()));
        Ok(BaseGame {
            short_name: info.short_name,
            version: info.version,
            own_adapter,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write as _;

    const MODINFO: &str = r#"
local modinfo = {
    name = "Test Game",
    shortName = "TG",
    version = "1.2",
    game = "Test Game",
}
return modinfo
"#;
    const ADAPTER: &str = "return { short_name = 'TG' }";

    fn zip_game(path: &Path, files: &[(&str, &str)]) {
        let mut zip = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
        for (name, text) in files {
            zip.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }

    fn datadirs(dirs: &[&Path]) -> String {
        dirs.iter()
            .map(|d| d.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join(&coilbox_proc::DATADIR_SEP.to_string())
    }

    #[test]
    fn a_zipped_game_is_found_by_its_name_and_version() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("games")).unwrap();
        zip_game(
            &dir.path().join("games/test.sdz"),
            &[("ModInfo.lua", MODINFO), (adapter::PATH, ADAPTER)],
        );
        let dirs = datadirs(&[dir.path()]);

        let game = ArchiveLookup
            .installed_game("", &dirs, "Test Game 1.2")
            .unwrap();
        assert_eq!(game.short_name, "TG");
        assert_eq!(game.version.as_deref(), Some("1.2"));
        assert_eq!(game.own_adapter, Ok(Some(ADAPTER.to_string())));
        assert_eq!(
            ArchiveLookup.short_name("", &dirs, "Test Game 1.2"),
            Ok("TG".into())
        );
        assert!(ArchiveLookup
            .short_name("", &dirs, "Test Game 1.3")
            .is_err());
    }

    #[test]
    fn a_loose_folder_game_reads_and_has_no_adapter() {
        let dir = tempfile::tempdir().unwrap();
        let sdd = dir.path().join("games/test.sdd");
        std::fs::create_dir_all(&sdd).unwrap();
        std::fs::write(sdd.join("modinfo.lua"), MODINFO).unwrap();
        let empty = tempfile::tempdir().unwrap();

        let game = ArchiveLookup
            .installed_game("", &datadirs(&[empty.path(), dir.path()]), "Test Game 1.2")
            .unwrap();
        assert_eq!(game.short_name, "TG");
        assert_eq!(game.own_adapter, Ok(None));
    }

    #[test]
    fn a_rapid_package_reads_through_the_pool() {
        let dir = tempfile::tempdir().unwrap();
        let rapid_modinfo = MODINFO.replace("\"1.2\"", "\"test-1-abc\"");
        rapid::tests::install_fake(
            dir.path(),
            &[
                ("modinfo.lua", rapid_modinfo.as_bytes()),
                (adapter::PATH, ADAPTER.as_bytes()),
            ],
        );

        let game = ArchiveLookup
            .installed_game("", &datadirs(&[dir.path()]), "Test Game test-1-abc")
            .unwrap();
        assert_eq!(game.version.as_deref(), Some("test-1-abc"));
        assert_eq!(game.own_adapter, Ok(Some(ADAPTER.to_string())));
    }

    #[test]
    fn a_name_that_holds_its_version_is_not_given_it_twice() {
        let info = ModInfo {
            name: "Game v2".into(),
            short_name: "G".into(),
            version: Some("v2".into()),
        };
        assert_eq!(info.full_name(), "Game v2");
        let info = ModInfo {
            version: None,
            ..info
        };
        assert_eq!(info.full_name(), "Game v2");
    }
}
