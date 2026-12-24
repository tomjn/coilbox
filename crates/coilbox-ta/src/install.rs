//! A game folder, read the way the game reads it.

use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::archive::{check_size, key, MAX_FILE};
use crate::{Archive, Error, Version};

/// The one `.gp3` TA 3.1 loads.
const TA_PATCH: &str = "rev31.gp3";

/// The archive extensions in the order TA looks through them.
const TA_ORDER: [&str; 4] = ["gp3", "ccx", "ufo", "hpi"];

/// The same for TA:K, which kbot-io's `filesystem/discovery.go` gives.
const KINGDOMS_ORDER: [&str; 4] = ["ufo", "gp3", "ccx", "hpi"];

/// Which game a folder holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Game {
    TotalAnnihilation,
    Kingdoms,
}

/// An archive in the game folder that the game would not load.
#[derive(Debug)]
pub struct Skipped {
    /// The archive's file name.
    pub name: String,
    pub reason: Error,
}

/// A game folder: its archives, and the loose files beside them.
///
/// A loose file wins over every archive. Then, in TA, come `rev31.gp3`, each
/// `.ccx`, each `.ufo` and each `.hpi`, by name within a kind. In TA:K a later
/// name wins over an earlier one, so that `IPData.hpi` replaces parts of
/// `data.hpi`. Only archives at the top of the folder count.
///
/// The folder is TA:K's if its TA:K archives have more bytes than its TA ones.
/// Archives of the other game are skipped.
///
/// A map kept in a folder of its own can be read over the game, with
/// [`Install::over`].
#[derive(Debug)]
pub struct Install {
    root: PathBuf,
    game: Game,
    /// The one that wins comes first.
    archives: Vec<(String, Archive)>,
    skipped: Vec<Skipped>,
    /// Whether links on disk are followed.
    links: bool,
    /// The game that has what this folder does not.
    base: Option<Box<Install>>,
}

impl Install {
    /// Opens every archive in the game folder `root`.
    ///
    /// An archive that cannot be read does not stop the others. It is in
    /// [`Install::skipped`]. A folder with no archives opens too, and has only
    /// its loose files.
    ///
    /// # Errors
    ///
    /// Fails if the folder itself cannot be read.
    pub fn open(root: impl Into<PathBuf>) -> Result<Self, Error> {
        Self::open_with(root.into(), true)
    }

    /// Opens a downloaded map's folder `root`, with each file it does not have
    /// taken from the game `base`. No link in `root` is followed, because one
    /// could lead out of it.
    ///
    /// # Errors
    ///
    /// Fails if the folder itself cannot be read.
    pub fn over(root: impl Into<PathBuf>, base: Install) -> Result<Self, Error> {
        let opened = Self::open_with(root.into(), false)?;
        Ok(Self {
            game: base.game,
            base: Some(Box::new(base)),
            ..opened
        })
    }

    fn open_with(root: PathBuf, links: bool) -> Result<Self, Error> {
        let mut archives = Vec::new();
        let mut skipped = Vec::new();
        for (name, path) in list(&root, links).map_err(|source| io_error(&root, source))? {
            if !TA_ORDER.contains(&extension(&name).as_str()) || !path.is_file() {
                continue;
            }
            match Archive::open(&path) {
                Ok(archive) => archives.push((name, archive)),
                Err(reason) => skipped.push(Skipped { name, reason }),
            }
        }

        // Each game loads only its own version. Go by which has the most bytes,
        // so a stray archive from the other game does not shut out the game's
        // own, even in the TA:K demo, which has a single archive.
        let bytes = |version| -> u64 {
            archives
                .iter()
                .filter(|(_, archive)| archive.version() == version)
                .map(|(_, archive)| archive.disk_size())
                .sum()
        };
        let (game, order) = if bytes(Version::Kingdoms) > bytes(Version::Ta) {
            (Game::Kingdoms, KINGDOMS_ORDER)
        } else {
            (Game::TotalAnnihilation, TA_ORDER)
        };
        let mut loaded = Vec::new();
        for (name, archive) in archives {
            match refuses(game, &name, &archive) {
                Some(reason) => skipped.push(Skipped { name, reason }),
                None => loaded.push((name, archive)),
            }
        }
        let mut archives = loaded;
        if game == Game::Kingdoms {
            archives.reverse();
        }
        archives.sort_by_key(|(name, _)| {
            let extension = extension(name);
            order.iter().position(|&kind| kind == extension)
        });
        Ok(Self {
            root,
            game,
            archives,
            skipped,
            links,
            base: None,
        })
    }

    /// Whether the folder has the game's own colours, which no map can be drawn
    /// without. A folder that holds only a downloaded map does not.
    ///
    /// # Errors
    ///
    /// Fails if a folder on disk cannot be read.
    pub fn has_colours(&self) -> Result<bool, Error> {
        let files = self.files("palettes")?;
        Ok(match self.game {
            Game::TotalAnnihilation => files
                .iter()
                .any(|path| path.eq_ignore_ascii_case("palettes/palette.pal")),
            Game::Kingdoms => !files.is_empty(),
        })
    }

    pub fn game(&self) -> Game {
        self.game
    }

    /// Each archive with its file name, in the order they are looked through.
    /// This, [`Install::skipped`] and [`Install::mission_archives`] leave out
    /// the archives of a game under this folder.
    pub fn archives(&self) -> impl Iterator<Item = (&str, &Archive)> {
        self.archives
            .iter()
            .map(|(name, archive)| (name.as_str(), archive))
    }

    /// The archives the game would not load.
    pub fn skipped(&self) -> &[Skipped] {
        &self.skipped
    }

    /// TA:K's `.kmp` mission archives, at the top of the folder and in `maps`.
    ///
    /// [`Install::read`] does not look in these, because each belongs to one
    /// mission and two may hold different files at one path. Open the one you
    /// want with [`Archive::open`].
    ///
    /// # Errors
    ///
    /// Fails if a folder cannot be read.
    pub fn mission_archives(&self) -> Result<Vec<PathBuf>, Error> {
        let mut folders = vec![self.root.clone()];
        folders.extend(self.loose("maps")?.into_iter().filter(|path| path.is_dir()));
        let mut found = Vec::new();
        for folder in folders {
            let files = list(&folder, self.links).map_err(|source| io_error(&folder, source))?;
            found.extend(
                files
                    .into_iter()
                    .filter(|(name, path)| extension(name) == "kmp" && path.is_file())
                    .map(|(_, path)| path),
            );
        }
        Ok(found)
    }

    /// The contents of the file the game would read at `path`, or `None` if it
    /// has no such file. Letter case does not matter, and `\` is a `/`.
    ///
    /// # Errors
    ///
    /// Fails if the file that wins is damaged, is over 128 MiB, or the disk
    /// cannot be read. It does not fall back to a file that loses.
    pub fn read(&self, path: &str) -> Result<Option<Vec<u8>>, Error> {
        if let Some(path) = self.loose(path)?.into_iter().find(|path| path.is_file()) {
            let size = fs::metadata(&path)
                .map_err(|source| io_error(&path, source))?
                .len();
            check_size("file", size, MAX_FILE)?;
            return fs::read(&path)
                .map(Some)
                .map_err(|source| io_error(&path, source));
        }
        for (_, archive) in &self.archives {
            if let Some(bytes) = archive.read(path)? {
                return Ok(Some(bytes));
            }
        }
        match &self.base {
            Some(base) => base.read(path),
            None => Ok(None),
        }
    }

    /// Every file in `folder` and the folders below it, each path once.
    ///
    /// The order is the game's: loose files, then each archive's in the order
    /// it stores them, then those of a game under this folder. Where two `.tdf`
    /// files define the same feature, TA uses the one that comes first here.
    ///
    /// # Errors
    ///
    /// Fails if a folder on disk cannot be read.
    pub fn files(&self, folder: &str) -> Result<Vec<String>, Error> {
        let mut found = self.own_files(folder)?;
        if let Some(base) = &self.base {
            found.extend(base.files(folder)?);
        }
        let mut seen = HashSet::new();
        found.retain(|path| seen.insert(path.to_ascii_lowercase()));
        Ok(found)
    }

    /// As [`Install::files`], without those of a game under this folder. A path
    /// may come more than once.
    ///
    /// # Errors
    ///
    /// Fails if a folder on disk cannot be read.
    pub fn own_files(&self, folder: &str) -> Result<Vec<String>, Error> {
        let folder = key(folder);
        let prefix = if folder.is_empty() {
            folder.clone()
        } else {
            format!("{folder}/")
        };
        let mut found = Vec::new();
        for path in self.loose(&folder)? {
            if path.is_dir() {
                collect(&path, &prefix, self.links, &mut found)?;
            }
        }
        for (_, archive) in &self.archives {
            found.extend(
                archive
                    .entries()
                    .iter()
                    .map(|entry| entry.path())
                    .filter(|path| path.to_ascii_lowercase().starts_with(&prefix))
                    .map(str::to_string),
            );
        }
        Ok(found)
    }

    /// Everything on disk that `path` could name. A disk that tells letter case
    /// apart may have several, and the first wins.
    fn loose(&self, path: &str) -> Result<Vec<PathBuf>, Error> {
        let mut found = vec![self.root.clone()];
        // Names are matched against what is in each folder, so a `..` matches
        // nothing and a path cannot leave the game folder.
        for part in key(path).split('/').filter(|part| !part.is_empty()) {
            let mut next = Vec::new();
            for folder in found.into_iter().filter(|path| path.is_dir()) {
                let inside =
                    list(&folder, self.links).map_err(|source| io_error(&folder, source))?;
                next.extend(
                    inside
                        .into_iter()
                        .filter(|(name, _)| name.eq_ignore_ascii_case(part))
                        .map(|(_, path)| path),
                );
            }
            found = next;
        }
        Ok(found)
    }
}

/// Why the game would not load an archive that can be read.
fn refuses(game: Game, name: &str, archive: &Archive) -> Option<Error> {
    match (game, archive.version()) {
        (Game::Kingdoms, Version::Kingdoms) => return None,
        (Game::Kingdoms, Version::Ta) => {
            return Some(Error::UnknownVersion {
                what: "TA: Kingdoms archive",
                version: 0x0001_0000,
            })
        }
        (Game::TotalAnnihilation, Version::Kingdoms) => {
            return Some(Error::UnknownVersion {
                what: "Total Annihilation archive",
                version: 0x0002_0000,
            })
        }
        (Game::TotalAnnihilation, Version::Ta) => {}
    }
    if extension(name) == "gp3" && !name.eq_ignore_ascii_case(TA_PATCH) {
        return Some(Error::NotThePatch);
    }
    match archive.has_trailer() {
        Ok(true) => None,
        Ok(false) => Some(Error::NoTrailer),
        Err(error) => Some(error),
    }
}

fn collect(folder: &Path, prefix: &str, links: bool, found: &mut Vec<String>) -> Result<(), Error> {
    for (name, path) in list(folder, links).map_err(|source| io_error(folder, source))? {
        // A link to a folder is left out, because it could lead back here.
        if path.is_dir() {
            if !path.is_symlink() {
                collect(&path, &format!("{prefix}{name}/"), links, found)?;
            }
        } else if path.is_file() {
            found.push(format!("{prefix}{name}"));
        }
    }
    Ok(())
}

/// What is in a folder, in the order the games list it: by name in upper case.
/// Without `links`, links are left out.
fn list(folder: &Path, links: bool) -> io::Result<Vec<(String, PathBuf)>> {
    let mut found = Vec::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        if !links && entry.file_type()?.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        found.push((name, entry.path()));
    }
    found.sort_by_cached_key(|(name, _)| (name.to_ascii_uppercase(), name.clone()));
    Ok(found)
}

fn extension(name: &str) -> String {
    name.rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())
        .unwrap_or_default()
}

fn io_error(path: &Path, source: io::Error) -> Error {
    Error::Io {
        path: path.to_path_buf(),
        source,
    }
}
