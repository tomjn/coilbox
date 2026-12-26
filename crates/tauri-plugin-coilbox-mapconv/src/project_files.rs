//! Writing in a map project's folder, which can come from someone else.
//!
//! Such a folder can hold a link at any name. A file here is written beside its place
//! and then moved there, which replaces a link and leaves what it leads to alone. A
//! folder that a link takes out of the project is refused, because nothing in it is the
//! project's. The project's own folder can be a link if the author chose it, but not if
//! coilbox made up its name ([`refuse_linked_root`]).
//!
//! `clippy.toml` keeps the rest of the crate from writing files any other way.

use std::collections::HashSet;
use std::ffi::OsString;
use std::fs::{self, File, TryLockError};
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use image::{DynamicImage, ImageFormat};

use crate::archive::{archive_root, Stoppable};
use crate::Cancel;

/// The first part of `path`, below `root`, that a link takes out of `root`.
fn way_out(root: &Path, path: &Path) -> Option<PathBuf> {
    let home = fs::canonicalize(root).ok()?;
    let mut part = root.to_path_buf();
    for name in path.strip_prefix(root).ok()? {
        part.push(name);
        if fs::canonicalize(&part).is_ok_and(|real| !real.starts_with(&home)) {
            return Some(part);
        }
    }
    None
}

/// Refuse a `path` in the project at `root` that a link takes out of the project.
pub(crate) fn refuse_way_out(root: &Path, path: &Path) -> Result<(), String> {
    way_out(root, path).map_or(Ok(()), |part| {
        let link = part.display();
        // An author's content folder can have its `maps/` on another disk.
        let maps = archive_root(&part) == root && part.is_dir();
        let how = match fs::canonicalize(&part) {
            Ok(real) if maps => format!(
                "If the map is yours, open {} instead. Otherwise replace the link with that folder.",
                real.display()
            ),
            _ => "Replace it with what it leads to.".into(),
        };
        Err(format!(
            "{link} is a link that leads out of the map's folder. {how}"
        ))
    })
}

/// Whether there is a link at `path`. A junction on Windows is one.
pub(crate) fn is_link(path: &Path) -> bool {
    path.symlink_metadata().is_ok_and(|m| m.is_symlink())
}

/// Refuse a link at `root`, the folder of a project whose name coilbox chose. The author
/// did not choose it, and what is beside it can come from someone else.
pub(crate) fn refuse_linked_root(root: &Path) -> Result<(), String> {
    if is_link(root) {
        return Err(format!(
            "{} is a link, and the map would be written where it leads. Delete or rename the link first.",
            root.display()
        ));
    }
    Ok(())
}

/// Make `folder` in the project at `root`, which must be there, with the folders above
/// it. One that is there already is kept, and refused if a link takes it out of `root`.
pub(crate) fn make_folder(root: &Path, folder: &Path) -> Result<(), String> {
    let below = folder.strip_prefix(root).map_err(|_| {
        format!(
            "{} is not in the map's folder {}",
            folder.display(),
            root.display()
        )
    })?;
    let mut part = root.to_path_buf();
    for name in below {
        part.push(name);
        if let Err(e) = fs::create_dir(&part) {
            if !part.is_dir() {
                return Err(format!("could not create {}: {e}", part.display()));
            }
        }
        refuse_way_out(root, &part)?;
    }
    Ok(())
}

/// Make the folder `path` goes in.
fn make_parent(root: &Path, path: &Path) -> Result<(), String> {
    make_folder(root, path.parent().unwrap_or(root))
}

/// Files written beside their places, which take them together. Any that have not are
/// deleted when this is dropped.
#[derive(Default)]
pub(crate) struct Aside(Vec<(PathBuf, PathBuf)>);

impl Aside {
    /// Write the file for `path`, in the project at `root`, with `fill`.
    pub fn add(
        &mut self,
        root: &Path,
        path: &Path,
        fill: impl FnOnce(&mut File) -> Result<(), String>,
    ) -> Result<(), String> {
        make_parent(root, path)?;
        let (partial, mut file) =
            coilbox_portable::new_beside(path).map_err(|e| could_not(path, &e))?;
        self.0.push((partial, path.to_path_buf()));
        fill(&mut file)
    }

    pub fn write(&mut self, root: &Path, path: &Path, bytes: &[u8]) -> Result<(), String> {
        self.add(root, path, |file| {
            file.write_all(bytes).map_err(|e| could_not(path, &e))
        })
    }

    pub fn copy(&mut self, root: &Path, source: &Path, path: &Path) -> Result<(), String> {
        let could_not = |e| format!("could not copy {}: {e}", source.display());
        let mut from = File::open(source).map_err(could_not)?;
        self.add(root, path, |file| {
            std::io::copy(&mut from, file)
                .map(|_| ())
                .map_err(could_not)
        })
    }

    /// Write `picture` in the format that `path` ends with.
    pub fn picture(
        &mut self,
        root: &Path,
        path: &Path,
        picture: &DynamicImage,
    ) -> Result<(), String> {
        let format = ImageFormat::from_path(path).map_err(|e| could_not(path, &e))?;
        self.add(root, path, |file| {
            let mut out = BufWriter::new(file);
            picture
                .write_to(&mut out, format)
                .map_err(|e| could_not(path, &e))?;
            // Dropping it would lose a full disk's error.
            out.flush().map_err(|e| could_not(path, &e))
        })
    }

    pub fn put_in_place(self) -> Result<(), String> {
        for (partial, path) in &self.0 {
            fs::rename(partial, path).map_err(|e| could_not(path, &e))?;
        }
        Ok(())
    }
}

impl Drop for Aside {
    fn drop(&mut self) {
        for (partial, _) in &self.0 {
            let _ = fs::remove_file(partial);
        }
    }
}

/// What the name of a [`FolderAside`] ends with, before its number.
const ASIDE: &str = ".coilbox-decompile";

/// What a [`FolderAside`]'s lock file holds, which says that the folder is coilbox's own.
const LOCK_TEXT: &str = "coilbox is decompiling a map in the folder of this name\n";

/// How long a file that another program has open is tried again on Windows, where a virus
/// scanner reads new files. It is what rustup allows for the same, 28 seconds.
const PATIENCE: Duration = Duration::from_secs(28);

/// Whether a file or folder named `name` is a [`FolderAside`] or its lock.
pub(crate) fn is_aside(name: &std::ffi::OsStr) -> bool {
    let name = name.to_string_lossy();
    name.starts_with('.') && name.contains(ASIDE)
}

/// A new folder to be filled and then put at `place`, so that nothing at `place` changes
/// until all of it is there. It is deleted when this is dropped before that. Its name
/// starts with a dot and does not end in `.sdd`, so the engine does not take it for a map.
///
/// A lock file beside it is held for as long as this is. One that is there and not held
/// was left by a coilbox that ended in the middle, and its folder is deleted.
pub(crate) struct FolderAside {
    pub partial: PathBuf,
    pub place: PathBuf,
    lock: Option<(PathBuf, File)>,
    /// Files of the map's that are in the folder only to be read.
    sources: Vec<PathBuf>,
}

impl FolderAside {
    /// A folder that becomes `place`, or goes into the folder that is there. `place` is a
    /// name that coilbox made up, so a link there is refused.
    pub fn beside(place: PathBuf) -> Result<Self, String> {
        refuse_linked_root(&place)?;
        let name = place.file_name().ok_or("invalid map filename")?;
        let first = place.with_file_name(format!(".{}{ASIDE}", name.to_string_lossy()));
        Self::make(place, &first)
    }

    /// A folder in `place`, whose files go into `place` itself.
    pub fn inside(place: PathBuf) -> Result<Self, String> {
        let first = place.join(ASIDE);
        Self::make(place, &first)
    }

    fn make(place: PathBuf, first: &Path) -> Result<Self, String> {
        let mut next = 0;
        loop {
            let number = next;
            next += 1;
            let partial = PathBuf::from(format!("{}.{number}", first.display()));
            let lock = PathBuf::from(format!("{}.lock", partial.display()));
            let could_not = |e| format!("could not create {}: {e}", partial.display());
            if is_link(&lock) || lock.is_dir() {
                continue;
            }
            let mut file = open_lock(&lock).map_err(could_not)?;
            // A disk that has no locks cannot tell whether a run is using the folder.
            let locked = match file.try_lock() {
                Ok(()) => true,
                Err(TryLockError::WouldBlock) => return Err(already_running(&place)),
                Err(TryLockError::Error(_)) => false,
            };
            if !is_still_at(&file, &lock) {
                next = number;
                continue;
            }
            let mut text = String::new();
            // One that is not text is not coilbox's.
            let _ = file.read_to_string(&mut text);
            let new = file.metadata().is_ok_and(|m| m.len() == 0);
            let own = text == LOCK_TEXT;
            let is_folder = partial.symlink_metadata().is_ok_and(|m| m.is_dir());
            if own && locked && is_folder {
                let _ = fs::remove_dir_all(&partial);
            }
            if partial.symlink_metadata().is_ok() || !(new || own) {
                if new {
                    remove_lock(&lock, file);
                }
                continue;
            }
            if new {
                file.write_all(LOCK_TEXT.as_bytes()).map_err(could_not)?;
            }
            fs::create_dir(&partial).map_err(could_not)?;
            return Ok(Self {
                partial,
                place,
                lock: Some((lock, file)),
                sources: Vec::new(),
            });
        }
    }

    /// Put the map's file at `source` in the folder at `name`, only to be read. It is a
    /// hard link where the disk has them, and a copy elsewhere.
    pub fn lend(&mut self, source: &Path, name: &Path, cancel: &Cancel) -> Result<(), String> {
        let to = self.partial.join(name);
        if is_there(&to) {
            return Ok(());
        }
        let could_not = |e| format!("could not copy {}: {e}", source.display());
        make_parent(&self.partial, &to)?;
        // A link to a link would lead somewhere else from in here.
        let real = fs::canonicalize(source).map_err(could_not)?;
        self.sources.push(to.clone());
        if fs::hard_link(&real, &to).is_ok() {
            return Ok(());
        }
        let mut from = Stoppable(File::open(&real).map_err(could_not)?, cancel);
        let copied = File::create_new(&to).and_then(|mut to| std::io::copy(&mut from, &mut to));
        cancel.check()?;
        copied.map(|_| ()).map_err(could_not)
    }

    /// Put what is in the folder in its place. A folder that is there already takes in the
    /// files, and keeps the others it has. If a file cannot be put there, the folder is
    /// kept with every file that is not in its place, and the error names it.
    pub fn put_in_place(self) -> Result<(), String> {
        self.put_in_place_within(PATIENCE)
    }

    fn put_in_place_within(mut self, patience: Duration) -> Result<(), String> {
        let done = self.put(Instant::now() + patience);
        done.map_err(|e| {
            // Without its lock file it is not deleted by a later run.
            if let Some((lock, file)) = self.lock.take() {
                remove_lock(&lock, file);
            }
            let kept = self.partial.display();
            format!("{e}. What was decompiled and is not in its place is kept in {kept}")
        })
    }

    fn put(&mut self, until: Instant) -> Result<(), String> {
        for source in &self.sources {
            let _ = fs::remove_file(source);
        }
        if self.partial.parent() == Some(&self.place) {
            return self.merge(until, &mut Vec::new());
        }
        refuse_linked_root(&self.place)?;
        if fs::rename(&self.partial, &self.place).is_ok() {
            return Ok(());
        }
        if self.place.is_dir() {
            return self.merge(until, &mut Vec::new());
        }
        // Windows does not rename a folder while a file in it is open, but it does move
        // the files.
        self.merge_into_new(until)
    }

    /// [`Self::merge`] into a folder that is not there yet, which is removed again if a
    /// file cannot be moved, since it would look like a whole map.
    fn merge_into_new(&self, until: Instant) -> Result<(), String> {
        fs::create_dir(&self.place).map_err(|e| could_not(&self.place, &e))?;
        let mut moved = Vec::new();
        self.merge(until, &mut moved).inspect_err(|_| {
            for (from, to) in moved.iter().rev() {
                let _ = fs::rename(to, from);
            }
            remove_empty_folders(&self.place);
        })
    }

    /// Move the files into the folder at `place`, adding each to `moved`.
    fn merge(&self, until: Instant, moved: &mut Vec<(PathBuf, PathBuf)>) -> Result<(), String> {
        let mut moves = Vec::new();
        let mut folders = vec![self.partial.clone()];
        // Every folder first, so that a link out of the project is refused before a file
        // is moved.
        while let Some(folder) = folders.pop() {
            let into = self.placed(&folder);
            make_folder(&self.place, &into)?;
            let could_not = |e| format!("could not read {}: {e}", folder.display());
            let there: HashSet<OsString> = fs::read_dir(&into)
                .map_err(could_not)?
                .flatten()
                .map(|entry| entry.file_name())
                .collect();
            for entry in fs::read_dir(&folder).map_err(could_not)? {
                let entry = entry.map_err(could_not)?;
                if entry.file_type().map_err(could_not)?.is_dir() {
                    folders.push(entry.path());
                } else if !self.sources.contains(&entry.path()) {
                    let name = name_there(&into, &there, entry.file_name());
                    moves.push((entry.path(), into.join(name)));
                }
            }
        }
        refuse_unwritable(moves.iter().map(|(_, to)| to.clone()))?;
        for (from, to) in moves {
            rename_patiently(&from, &to, until).map_err(|e| could_not(&to, &e))?;
            moved.push((from, to));
        }
        Ok(())
    }

    /// Where `path`, which is in the new folder, goes.
    pub fn placed(&self, path: &Path) -> PathBuf {
        match path.strip_prefix(&self.partial) {
            Ok(below) if below.as_os_str().is_empty() => self.place.clone(),
            Ok(below) => self.place.join(below),
            Err(_) => path.to_path_buf(),
        }
    }
}

impl Drop for FolderAside {
    fn drop(&mut self) {
        let Some((lock, file)) = self.lock.take() else {
            return;
        };
        let _ = fs::remove_dir_all(&self.partial);
        // The lock file stays with a folder that could not be deleted, for the next run
        // to delete.
        if self.partial.symlink_metadata().is_err() {
            remove_lock(&lock, file);
        }
    }
}

fn open_lock(path: &Path) -> std::io::Result<File> {
    let mut options = File::options();
    options.read(true).write(true).create(true).truncate(false);
    // `FILE_SHARE_READ` and `FILE_SHARE_WRITE`. Nobody can delete the file while it is
    // open, so `path` always leads to it.
    #[cfg(windows)]
    std::os::windows::fs::OpenOptionsExt::share_mode(&mut options, 3);
    options.open(path)
}

/// Whether `path` still leads to `file`. Another coilbox can end, and delete its lock
/// file, between the opening of that file and the locking of it. A third can then have
/// made a new one at `path`.
#[cfg(unix)]
fn is_still_at(file: &File, path: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let id = |m: fs::Metadata| (m.dev(), m.ino());
    match (file.metadata(), path.symlink_metadata()) {
        (Ok(file), Ok(path)) => id(file) == id(path),
        _ => false,
    }
}

/// [`open_lock`] sees to it.
#[cfg(not(unix))]
fn is_still_at(_: &File, _: &Path) -> bool {
    true
}

/// Delete a lock file that this run holds.
fn remove_lock(path: &Path, file: File) {
    if cfg!(windows) {
        // It cannot be deleted while it is open. If another run opens it first, it stays
        // for that one.
        drop(file);
        let _ = fs::remove_file(path);
    } else {
        // Held until it is gone, so that it is never another run's.
        let _ = fs::remove_file(path);
        drop(file);
    }
}

/// The name that a file put at `name` in `folder` takes. A disk that ignores case has one
/// file for `Texture.png` and `texture.png`, and the author's name for it stays.
fn name_there(folder: &Path, there: &HashSet<OsString>, name: OsString) -> OsString {
    if there.contains(&name) || !is_there(&folder.join(&name)) {
        return name;
    }
    let lower = name.to_string_lossy().to_lowercase();
    let same = |other: &&OsString| other.to_string_lossy().to_lowercase() == lower;
    there.iter().find(same).cloned().unwrap_or(name)
}

/// Rename a file, and on Windows try again until `until` while another program has it
/// or the one it replaces open.
fn rename_patiently(from: &Path, to: &Path, until: Instant) -> std::io::Result<()> {
    let mut pause = Duration::from_millis(1);
    loop {
        match fs::rename(from, to) {
            Err(e) if is_in_use(&e) && Instant::now() < until => {
                std::thread::sleep(pause.min(until.saturating_duration_since(Instant::now())));
                pause *= 2;
            }
            done => return done,
        }
    }
}

/// `ERROR_ACCESS_DENIED`, `ERROR_SHARING_VIOLATION` and `ERROR_LOCK_VIOLATION`.
fn is_in_use(e: &std::io::Error) -> bool {
    cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32 | 33))
}

/// Delete `folder` and the folders in it that hold no file.
fn remove_empty_folders(folder: &Path) {
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        if entry.file_type().is_ok_and(|t| t.is_dir()) {
            remove_empty_folders(&entry.path());
        }
    }
    let _ = fs::remove_dir(folder);
}

/// Refuse to replace a file at one of `paths` that the author made read only. A link is
/// replaced, whatever it leads to.
pub(crate) fn refuse_unwritable(paths: impl IntoIterator<Item = PathBuf>) -> Result<(), String> {
    for path in paths {
        if path.symlink_metadata().is_ok_and(|m| m.is_file()) {
            // Opening it changes nothing in it.
            let opened = File::options().write(true).open(&path);
            if opened.is_err_and(|e| e.kind() == std::io::ErrorKind::PermissionDenied) {
                return Err(format!(
                    "{} is read only, and decompiling would replace it. Make it writable or move it first.",
                    path.display()
                ));
            }
        }
    }
    Ok(())
}

/// The folders that decompiles are writing, and whether each is a map's whole tree.
static RUNNING: Mutex<Vec<(PathBuf, bool)>> = Mutex::new(Vec::new());

fn already_running(folder: &Path) -> String {
    let folder = folder.display();
    format!("{folder} is already being decompiled. Wait for that to end.")
}

/// A decompile's claim on the folder it writes, until this is dropped.
pub(crate) struct Running(PathBuf);

impl Running {
    /// Claim `folder`, with all that is in it if `whole`. Another run's is refused.
    pub fn claim(folder: &Path, whole: bool) -> Result<Self, String> {
        // It need not be there yet, but what it goes in is.
        let real = fs::canonicalize(folder).or_else(|e| {
            let parent = folder.parent().filter(|p| !p.as_os_str().is_empty());
            let name = folder.file_name().ok_or(e)?;
            fs::canonicalize(parent.unwrap_or(Path::new("."))).map(|parent| parent.join(name))
        });
        let real = real.unwrap_or_else(|_| folder.to_path_buf());
        let mut running = RUNNING.lock().unwrap();
        let taken = running.iter().any(|(other, all)| {
            *other == real || *all && real.starts_with(other) || whole && other.starts_with(&real)
        });
        if taken {
            return Err(already_running(folder));
        }
        running.push((real.clone(), whole));
        Ok(Self(real))
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        RUNNING
            .lock()
            .unwrap()
            .retain(|(folder, _)| *folder != self.0);
    }
}

/// Whether there is a file or a link at `path`.
fn is_there(path: &Path) -> bool {
    path.symlink_metadata().is_ok_and(|m| !m.is_dir())
}

fn could_not(path: &Path, e: &dyn std::fmt::Display) -> String {
    format!("could not write {}: {e}", path.display())
}

/// Write `bytes` to `path` in the project at `root`.
pub(crate) fn write(root: &Path, path: &Path, bytes: impl AsRef<[u8]>) -> Result<(), String> {
    make_parent(root, path)?;
    coilbox_portable::write_replacing(path, bytes.as_ref()).map_err(|e| could_not(path, &e))
}

/// Copy the file at `source` to `path` in the project at `root`.
pub(crate) fn copy(root: &Path, source: &Path, path: &Path) -> Result<(), String> {
    let mut aside = Aside::default();
    aside.copy(root, source, path)?;
    aside.put_in_place()
}

/// Write `picture` to `path` in the project at `root`, in the format `path` ends with.
pub(crate) fn save_picture(
    root: &Path,
    path: &Path,
    picture: impl Into<DynamicImage>,
) -> Result<(), String> {
    let mut aside = Aside::default();
    aside.picture(root, path, &picture.into())?;
    aside.put_in_place()
}

/// Delete the file at `path` in the project at `root`, or the link that is there.
pub(crate) fn remove(root: &Path, path: &Path) -> Result<(), String> {
    refuse_way_out(root, path.parent().unwrap_or(root))?;
    fs::remove_file(path).map_err(|e| format!("could not remove {}: {e}", path.display()))
}

/// Delete the folder at `path` if it is empty and in the project at `root`.
pub(crate) fn remove_empty_folder(root: &Path, path: &Path) {
    if way_out(root, path).is_none() {
        let _ = fs::remove_dir(path);
    }
}

/// Delete any link that is at one of `paths`, for a program that is about to write there
/// and would follow it. Files are left.
pub(crate) fn clear_links(paths: impl IntoIterator<Item = PathBuf>) -> Result<(), String> {
    for path in paths {
        if is_link(&path) {
            // Windows deletes a link to a folder as a folder.
            fs::remove_file(&path)
                .or_else(|e| fs::remove_dir(&path).map_err(|_| e))
                .map_err(|e| format!("could not remove the link {}: {e}", path.display()))?;
        }
    }
    Ok(())
}

/// For the tests of what writes in a project: a file outside it, and links to it.
#[cfg(all(test, unix))]
pub(crate) mod links {
    use super::*;
    use crate::test_dir::temp_dir;
    use std::os::unix::fs::symlink;

    /// A folder outside any project, holding a file for links to lead to.
    pub(crate) struct Outside {
        pub folder: PathBuf,
        pub file: PathBuf,
        text: String,
    }

    impl Outside {
        pub fn new() -> Self {
            Self::holding("not yours")
        }

        pub fn holding(text: &str) -> Self {
            let folder = temp_dir("coilbox-outside");
            let file = folder.join("theirs");
            fs::write(&file, text).unwrap();
            Self {
                folder,
                file,
                text: text.to_string(),
            }
        }

        /// Put a link to the file at each of `names` in `project`, with the folders
        /// they are in. What is there is replaced.
        pub fn link(&self, project: &Path, names: &[&str]) {
            for name in names {
                let path = project.join(name);
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                let _ = fs::remove_file(&path);
                symlink(&self.file, path).unwrap();
            }
        }

        /// Put a link to the folder at `name` in `project`.
        pub fn link_folder(&self, project: &Path, name: &str) {
            symlink(&self.folder, project.join(name)).unwrap();
        }

        /// The file is as it was, and nothing was put beside it.
        pub fn is_untouched(&self) {
            assert_eq!(fs::read_to_string(&self.file).unwrap(), self.text);
            assert_eq!(fs::read_dir(&self.folder).unwrap().count(), 1);
        }

        /// [`Self::is_untouched`], and each of `names` in `project` is now a file.
        pub fn is_replaced(&self, project: &Path, names: &[&str]) {
            self.is_untouched();
            for name in names {
                let found = fs::symlink_metadata(project.join(name)).unwrap();
                assert!(found.is_file(), "{name} is not a file of the project's");
            }
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::links::Outside;
    use super::*;
    use crate::test_dir::temp_dir;
    use std::os::unix::fs::symlink;

    fn names(folder: &Path) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(folder)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn a_link_is_replaced_by_each_way_of_writing() {
        let (root, outside) = (temp_dir("coilbox-files"), Outside::new());
        let source = temp_dir("coilbox-files-source").join("s");
        fs::write(&source, "mine").unwrap();
        let all = ["a/write.txt", "a/copy.txt", "a/picture.png"];
        outside.link(&root, &all);
        write(&root, &root.join(all[0]), "mine").unwrap();
        copy(&root, &source, &root.join(all[1])).unwrap();
        save_picture(&root, &root.join(all[2]), image::GrayImage::new(2, 1)).unwrap();
        outside.is_replaced(&root, &all);
        assert_eq!(fs::read(root.join(all[1])).unwrap(), b"mine");
        assert_eq!(image::open(root.join(all[2])).unwrap().width(), 2);
        assert_eq!(
            names(&root.join("a")),
            ["copy.txt", "picture.png", "write.txt"]
        );
    }

    #[test]
    fn a_folder_linked_out_of_the_project_is_refused() {
        let (root, outside) = (temp_dir("coilbox-files"), Outside::new());
        fs::create_dir(root.join("a")).unwrap();
        outside.link_folder(&root, "a/away");
        for path in ["a/away/new.txt", "a/away/theirs", "a/away/deep/new.txt"] {
            let e = write(&root, &root.join(path), "mine").unwrap_err();
            assert!(e.contains("a/away is a link"), "{e}");
            assert!(copy(&root, &outside.file, &root.join(path)).is_err());
            assert!(remove(&root, &root.join(path)).is_err());
        }
        fs::create_dir(outside.folder.join("empty")).unwrap();
        remove_empty_folder(&root, &root.join("a/away/empty"));
        fs::remove_dir(outside.folder.join("empty")).expect("it was left");
        outside.is_untouched();
    }

    #[test]
    fn a_link_to_a_folder_that_is_not_there_makes_none() {
        let (root, outside) = (temp_dir("coilbox-files"), Outside::new());
        symlink(outside.folder.join("new"), root.join("away")).unwrap();
        assert!(write(&root, &root.join("away/new.txt"), "mine").is_err());
        outside.is_untouched();
    }

    #[test]
    fn the_error_for_a_linked_maps_folder_says_where_to_open_the_map() {
        let (root, outside) = (temp_dir("coilbox-files"), Outside::new());
        outside.link_folder(&root, "maps");
        outside.link_folder(&root, "mapconfig");
        let real = fs::canonicalize(&outside.folder).unwrap();
        let open = format!("open {} instead", real.display());
        let refused = |name: &str| refuse_way_out(&root, &root.join(name)).unwrap_err();
        assert!(refused("maps").contains(&open));
        assert!(!refused("mapconfig").contains("open "));
        refuse_way_out(archive_root(&real), &real).unwrap();
    }

    #[test]
    fn links_that_stay_in_the_project_and_a_linked_project_are_followed() {
        let real = temp_dir("coilbox-files");
        let root = temp_dir("coilbox-files-link").join("project");
        symlink(&real, &root).unwrap();
        fs::create_dir(real.join("shared")).unwrap();
        symlink("shared", root.join("mapconfig")).unwrap();
        write(&root, &root.join("mapconfig/a.lua"), "mine").unwrap();
        assert_eq!(fs::read(real.join("shared/a.lua")).unwrap(), b"mine");
        remove(&root, &root.join("mapconfig/a.lua")).unwrap();
        assert!(names(&real.join("shared")).is_empty());
    }

    #[test]
    fn a_file_that_fails_leaves_all_as_they_were() {
        let root = temp_dir("coilbox-files");
        fs::write(root.join("a"), "before").unwrap();
        let mut aside = Aside::default();
        aside.write(&root, &root.join("a"), b"after").unwrap();
        aside
            .copy(&root, &root.join("missing"), &root.join("b"))
            .unwrap_err();
        drop(aside);
        assert_eq!(names(&root), ["a"]);
        assert_eq!(fs::read(root.join("a")).unwrap(), b"before");
    }

    fn filled(place: &Path) -> FolderAside {
        let new = FolderAside::beside(place.to_path_buf()).unwrap();
        fs::create_dir(new.partial.join("maps")).unwrap();
        fs::write(new.partial.join("maps/a"), "new").unwrap();
        fs::write(new.partial.join("top"), "new").unwrap();
        new
    }

    #[test]
    fn a_new_folder_joins_the_one_in_its_place() {
        let (dir, outside) = (temp_dir("coilbox-files"), Outside::new());
        let place = dir.join("map.sdd");
        drop(filled(&place));
        assert!(names(&dir).is_empty());
        filled(&place).put_in_place().unwrap();
        fs::write(place.join("maps/a"), "old").unwrap();
        fs::write(place.join("maps/mine"), "mine").unwrap();
        filled(&place).put_in_place().unwrap();
        assert_eq!(fs::read(place.join("maps/a")).unwrap(), b"new");
        assert_eq!(names(&place.join("maps")), ["a", "mine"]);
        assert_eq!(names(&dir), ["map.sdd"]);

        fs::rename(place.join("maps"), dir.join("elsewhere")).unwrap();
        outside.link_folder(&place, "maps");
        let refused = filled(&place).put_in_place().unwrap_err();
        assert!(refused.contains("is a link"), "{refused}");
        outside.is_untouched();
    }

    /// Nothing runs when coilbox is killed, so nothing may have moved until the end.
    #[test]
    fn a_run_that_never_ends_leaves_every_file_at_its_name() {
        let root = temp_dir("coilbox-files");
        fs::write(root.join("texture.png"), "mine").unwrap();
        fs::write(root.join("map.smf"), "map").unwrap();
        let mut aside = FolderAside::inside(root.clone()).unwrap();
        let go = Cancel::default();
        aside
            .lend(&root.join("map.smf"), Path::new("map.smf"), &go)
            .unwrap();
        assert_eq!(fs::read(aside.partial.join("map.smf")).unwrap(), b"map");
        fs::write(aside.partial.join("texture.png"), "hal").unwrap();
        std::mem::forget(aside);
        assert_eq!(fs::read(root.join("texture.png")).unwrap(), b"mine");
        assert_eq!(fs::read(root.join("map.smf")).unwrap(), b"map");
        // Its lock is still held here, as while it runs.
        let second = FolderAside::inside(root).err().unwrap();
        assert!(second.contains("already being decompiled"), "{second}");
    }

    #[test]
    fn a_lock_file_that_was_replaced_is_not_the_one_that_was_opened() {
        let lock = temp_dir("coilbox-files").join("lock");
        let file = open_lock(&lock).unwrap();
        assert!(is_still_at(&file, &lock));
        remove_lock(&lock, file.try_clone().unwrap());
        assert!(!is_still_at(&file, &lock));
        let next = open_lock(&lock).unwrap();
        assert!(!is_still_at(&file, &lock));
        assert!(is_still_at(&next, &lock));
    }

    #[test]
    fn only_what_a_run_left_behind_is_deleted() {
        let root = temp_dir("coilbox-files");
        let outside = Outside::new();
        let folder = |number: u8| root.join(format!("{ASIDE}.{number}"));
        let lock = |number: u8| root.join(format!("{ASIDE}.{number}.lock"));
        for number in 0..4 {
            fs::create_dir(folder(number)).unwrap();
            fs::write(folder(number).join("a"), "a").unwrap();
        }
        // No lock file, someone else's, a link, and one that a run left.
        fs::write(lock(1), "theirs").unwrap();
        symlink(&outside.file, lock(2)).unwrap();
        fs::write(lock(3), LOCK_TEXT).unwrap();
        let aside = FolderAside::inside(root.clone()).unwrap();
        assert_eq!(aside.partial, folder(3));
        assert!(names(&aside.partial).is_empty());
        drop(aside);
        for number in 0..3 {
            assert_eq!(names(&folder(number)), ["a"]);
        }
        assert!(!folder(3).exists() && !lock(3).exists() && !lock(0).exists());
        assert_eq!(fs::read(lock(1)).unwrap(), b"theirs");
        outside.is_untouched();
    }

    #[test]
    fn a_file_that_cannot_be_replaced_leaves_the_rest_in_the_named_folder() {
        let dir = temp_dir("coilbox-files");
        let place = dir.join("map.sdd");
        // A folder at a file's name, which no wait helps.
        fs::create_dir_all(place.join("top/full")).unwrap();
        let aside = filled(&place);
        let kept = aside.partial.clone();
        let e = aside.put_in_place().unwrap_err();
        assert!(e.contains(&kept.display().to_string()), "{e}");
        assert!(kept.join("top").is_file());
        // The next run neither deletes it nor uses it.
        let next = filled(&place);
        assert_ne!(next.partial, kept);
        drop(next);
        assert!(kept.join("top").is_file());
    }

    #[test]
    fn a_new_place_is_whole_or_is_not_there() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp_dir("coilbox-files");
        let place = dir.join("map.sdd");
        let aside = filled(&place);
        aside.merge_into_new(Instant::now()).unwrap();
        assert_eq!(names(&place), ["maps", "top"]);
        fs::remove_dir_all(&place).unwrap();
        drop(aside);

        let aside = filled(&place);
        // A file cannot be moved out of a read only folder.
        let maps = aside.partial.join("maps");
        fs::set_permissions(&maps, fs::Permissions::from_mode(0o555)).unwrap();
        aside.merge_into_new(Instant::now()).unwrap_err();
        assert!(!place.exists());
        assert_eq!(names(&aside.partial), ["maps", "top"]);
        assert_eq!(names(&maps), ["a"]);
        fs::set_permissions(&maps, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn a_read_only_file_is_named_before_any_is_moved() {
        use std::os::unix::fs::PermissionsExt;
        let place = temp_dir("coilbox-files").join("map.sdd");
        filled(&place).put_in_place().unwrap();
        for name in ["top", "maps/a"] {
            fs::write(place.join(name), "mine").unwrap();
        }
        let locked = place.join("maps/a");
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o444)).unwrap();
        let e = filled(&place).put_in_place().unwrap_err();
        assert!(e.contains("maps/a is read only"), "{e}");
        assert_eq!(fs::read(&locked).unwrap(), b"mine");
        assert_eq!(fs::read(place.join("top")).unwrap(), b"mine");
    }

    #[test]
    fn a_folder_has_one_decompile_at_a_time() {
        let root = temp_dir("coilbox-files");
        let (sdd, maps) = (root.join("a.sdd"), root.join("a.sdd/maps"));
        fs::create_dir_all(&maps).unwrap();
        let whole = Running::claim(&sdd, true).unwrap();
        assert!(Running::claim(&sdd, true).is_err());
        assert!(Running::claim(&maps, false).is_err());
        // A loose map beside it writes only beside itself.
        let loose = Running::claim(&root, false).unwrap();
        assert!(Running::claim(&root.join("b.sdd"), true).is_ok());
        drop((whole, loose));
        let _maps = Running::claim(&maps, false).unwrap();
        assert!(Running::claim(&sdd, true).is_err());
    }

    #[test]
    fn only_links_are_cleared() {
        let (root, outside) = (temp_dir("coilbox-files"), Outside::new());
        fs::write(root.join("kept"), "mine").unwrap();
        outside.link(&root, &["file"]);
        outside.link_folder(&root, "folder");
        clear_links(["kept", "file", "folder", "missing"].map(|name| root.join(name))).unwrap();
        assert_eq!(names(&root), ["kept"]);
        outside.is_untouched();
    }
}

/// CI's Windows job runs the tests in modules of this name.
#[cfg(all(test, windows))]
mod windows_only {
    use super::*;
    use crate::test_dir::temp_dir;
    use std::os::windows::fs::OpenOptionsExt;

    /// `a` and `maps/b` in a new folder, with `maps/b` open as a scanner has it.
    fn with_one_open(place: &Path) -> (FolderAside, File) {
        let aside = FolderAside::beside(place.to_path_buf()).unwrap();
        fs::create_dir(aside.partial.join("maps")).unwrap();
        fs::write(aside.partial.join("a"), "new").unwrap();
        let open = aside.partial.join("maps").join("b");
        fs::write(&open, "new").unwrap();
        // `FILE_SHARE_READ`, so it can be neither moved nor deleted.
        let held = File::options().read(true).share_mode(1).open(&open);
        (aside, held.unwrap())
    }

    #[test]
    fn a_file_keeps_the_case_of_the_authors_name() {
        let root = temp_dir("coilbox-files");
        fs::write(root.join("Texture.png"), "mine").unwrap();
        let aside = FolderAside::inside(root.clone()).unwrap();
        fs::write(aside.partial.join("texture.png"), "new").unwrap();
        aside.put_in_place().unwrap();
        let entries = fs::read_dir(&root).unwrap();
        let names: Vec<_> = entries.map(|e| e.unwrap().file_name()).collect();
        assert_eq!(names, ["Texture.png"]);
        assert_eq!(fs::read(root.join("Texture.png")).unwrap(), b"new");
    }

    #[test]
    fn a_lock_file_cannot_be_deleted_while_another_run_has_it_open() {
        let lock = temp_dir("coilbox-files").join("lock");
        let (first, second) = (open_lock(&lock).unwrap(), open_lock(&lock).unwrap());
        remove_lock(&lock, first);
        assert!(lock.is_file());
        remove_lock(&lock, second);
        assert!(!lock.exists());
    }

    #[test]
    fn a_folder_is_put_in_place_once_a_scanner_closes_its_file() {
        let place = temp_dir("coilbox-files").join("map.sdd");
        let (aside, held) = with_one_open(&place);
        let closes = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            drop(held);
        });
        aside.put_in_place().unwrap();
        closes.join().unwrap();
        assert_eq!(fs::read(place.join("a")).unwrap(), b"new");
        assert_eq!(fs::read(place.join("maps").join("b")).unwrap(), b"new");
        let beside = fs::read_dir(place.parent().unwrap()).unwrap().count();
        assert_eq!(beside, 1);
    }

    #[test]
    fn finished_work_is_kept_when_its_file_stays_open() {
        let place = temp_dir("coilbox-files").join("map.sdd");
        let (aside, held) = with_one_open(&place);
        let kept = aside.partial.clone();
        let e = aside
            .put_in_place_within(Duration::from_millis(200))
            .unwrap_err();
        assert!(e.contains(&kept.display().to_string()), "{e}");
        assert!(!place.exists(), "a part of a map is at its place");
        assert!(kept.join("a").is_file() && kept.join("maps").join("b").is_file());
        drop(held);
    }

    #[test]
    fn an_open_file_of_the_authors_keeps_what_was_not_moved() {
        let root = temp_dir("coilbox-files");
        fs::write(root.join("a"), "mine").unwrap();
        let held = File::options()
            .read(true)
            .share_mode(1)
            .open(root.join("a"));
        let held = held.unwrap();
        let aside = FolderAside::inside(root.clone()).unwrap();
        fs::write(aside.partial.join("a"), "new").unwrap();
        let kept = aside.partial.clone();
        aside
            .put_in_place_within(Duration::from_millis(200))
            .unwrap_err();
        drop(held);
        assert_eq!(fs::read(root.join("a")).unwrap(), b"mine");
        assert_eq!(fs::read(kept.join("a")).unwrap(), b"new");
    }

    #[test]
    fn a_junction_is_refused_as_a_link_is() {
        let (root, outside) = (temp_dir("coilbox-files"), temp_dir("coilbox-outside"));
        let maps = root.join("maps");
        // Unlike a link, it needs no special rights.
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .args([&maps, &outside])
            .status();
        assert!(made.unwrap().success());
        for path in [maps.join("new.txt"), maps.join("deep").join("new.txt")] {
            let e = write(&root, &path, "mine").unwrap_err();
            assert!(e.contains("is a link"), "{e}");
        }
        assert!(refuse_linked_root(&maps).is_err());
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
        clear_links([maps.clone()]).unwrap();
        assert!(!maps.exists() && outside.is_dir());
    }
}
