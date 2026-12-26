//! Writing in a map project's folder, which can come from someone else.
//!
//! Such a folder can hold a link at any name. A file here is written beside its place
//! and then moved there, which replaces a link and leaves what it leads to alone. A
//! folder that a link takes out of the project is refused, because nothing in it is the
//! project's. The project's own folder can be a link if the author chose it, but not if
//! coilbox made up its name ([`refuse_linked_root`]).
//!
//! `clippy.toml` keeps the rest of the crate from writing files any other way.

use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

use image::{DynamicImage, ImageFormat};

use crate::archive::archive_root;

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

/// A new folder beside `place`, to be filled and then put there. It is deleted when this
/// is dropped before that. Its name starts with a dot and does not end in `.sdd`, so the
/// engine does not take it for a map.
pub(crate) struct FolderAside {
    pub partial: PathBuf,
    pub place: PathBuf,
}

impl FolderAside {
    /// `place` is a name that coilbox made up, so a link there is refused.
    pub fn new(place: PathBuf) -> Result<Self, String> {
        refuse_linked_root(&place)?;
        let name = place.file_name().ok_or("invalid map filename")?;
        let mut number = 0;
        loop {
            let partial = format!(".{}.{number}.tmp", name.to_string_lossy());
            let partial = place.with_file_name(partial);
            match fs::create_dir(&partial) {
                Ok(()) => return Ok(Self { partial, place }),
                // Another run's, or left by one that never ended.
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => number += 1,
                Err(e) => return Err(format!("could not create {}: {e}", partial.display())),
            }
        }
    }

    /// Put the folder in its place. One that is there already takes in its files, and
    /// keeps the others it has.
    pub fn put_in_place(self) -> Result<(), String> {
        refuse_linked_root(&self.place)?;
        match fs::rename(&self.partial, &self.place) {
            Err(_) if self.place.is_dir() => self.merge(),
            done => done.map_err(|e| could_not(&self.place, &e)),
        }
    }

    fn merge(&self) -> Result<(), String> {
        let mut files = Vec::new();
        let mut folders = vec![self.partial.clone()];
        // Every folder first, so that a link out of the project is refused before a file
        // is moved.
        while let Some(folder) = folders.pop() {
            make_folder(&self.place, &self.placed(&folder))?;
            let could_not = |e| format!("could not read {}: {e}", folder.display());
            for entry in fs::read_dir(&folder).map_err(could_not)? {
                let entry = entry.map_err(could_not)?;
                let is_folder = entry.file_type().map_err(could_not)?.is_dir();
                if is_folder { &mut folders } else { &mut files }.push(entry.path());
            }
        }
        for file in files {
            let path = self.placed(&file);
            fs::rename(&file, &path).map_err(|e| could_not(&path, &e))?;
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
        let _ = fs::remove_dir_all(&self.partial);
    }
}

/// What was at the names a program is about to write, moved beside them. Links are moved
/// too, so the program follows none. When this is dropped, each goes back if its name is
/// free and is deleted if the program wrote a file there.
pub(crate) struct Replaced {
    names: Vec<PathBuf>,
    moved: Vec<(PathBuf, PathBuf)>,
}

impl Replaced {
    pub fn move_aside(names: Vec<PathBuf>) -> Result<Self, String> {
        let mut this = Self {
            names,
            moved: Vec::new(),
        };
        for path in &this.names {
            if is_there(path) {
                let could_not = |e| format!("could not move {}: {e}", path.display());
                let (aside, _) = coilbox_portable::new_beside(path).map_err(could_not)?;
                // Windows does not move a link to a folder over a file.
                fs::remove_file(&aside).map_err(could_not)?;
                fs::rename(path, &aside).map_err(could_not)?;
                this.moved.push((aside, path.clone()));
            }
        }
        Ok(this)
    }

    /// Delete what the program wrote and put back what was there.
    pub fn put_back(mut self) -> Result<(), String> {
        let mut done = Ok(());
        for path in self.names.iter().filter(|path| is_there(path)) {
            if let Err(e) = fs::remove_file(path) {
                done = Err(format!("could not remove {}: {e}", path.display()));
            }
        }
        // Taken, so that dropping this deletes none that could not go back.
        for (aside, path) in std::mem::take(&mut self.moved) {
            if let Err(e) = fs::rename(&aside, &path) {
                let (aside, path) = (aside.display(), path.display());
                done = Err(format!(
                    "could not put back {path}, which is now {aside}: {e}"
                ));
            }
        }
        done
    }
}

impl Drop for Replaced {
    fn drop(&mut self) {
        for (aside, path) in &self.moved {
            if path.symlink_metadata().is_err() {
                let _ = fs::rename(aside, path);
            } else if clear_links([aside.clone()]).is_ok() {
                let _ = fs::remove_file(aside);
            }
        }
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

    #[test]
    fn a_new_folder_joins_the_one_in_its_place() {
        let (dir, outside) = (temp_dir("coilbox-files"), Outside::new());
        let place = dir.join("map.sdd");
        let filled = || {
            let new = FolderAside::new(place.clone()).unwrap();
            fs::create_dir(new.partial.join("maps")).unwrap();
            fs::write(new.partial.join("maps/a"), "new").unwrap();
            new
        };
        drop(filled());
        assert!(names(&dir).is_empty());
        filled().put_in_place().unwrap();
        fs::write(place.join("maps/a"), "old").unwrap();
        fs::write(place.join("maps/mine"), "mine").unwrap();
        filled().put_in_place().unwrap();
        assert_eq!(fs::read(place.join("maps/a")).unwrap(), b"new");
        assert_eq!(names(&place.join("maps")), ["a", "mine"]);
        assert_eq!(names(&dir), ["map.sdd"]);

        fs::rename(place.join("maps"), dir.join("elsewhere")).unwrap();
        outside.link_folder(&place, "maps");
        assert!(filled().put_in_place().unwrap_err().contains("is a link"));
        outside.is_untouched();
        assert_eq!(names(&dir), ["elsewhere", "map.sdd"]);
    }

    #[test]
    fn what_a_program_replaced_goes_back_when_it_is_stopped() {
        let (root, outside) = (temp_dir("coilbox-files"), Outside::new());
        let all = ["file", "kept", "link", "new"].map(|name| root.join(name));
        let start = || {
            for name in &all[..2] {
                fs::write(name, "mine").unwrap();
            }
            outside.link(&root, &["link"]);
            let replaced = Replaced::move_aside(all.to_vec()).unwrap();
            for name in ["file", "link", "new"] {
                fs::write(root.join(name), "theirs").unwrap();
            }
            replaced
        };
        start().put_back().unwrap();
        assert_eq!(names(&root), ["file", "kept", "link"]);
        assert_eq!(fs::read(&all[0]).unwrap(), b"mine");
        assert!(is_link(&all[2]));
        outside.is_untouched();

        drop(start());
        assert_eq!(names(&root), ["file", "kept", "link", "new"]);
        assert_eq!(fs::read(&all[0]).unwrap(), b"theirs");
        assert_eq!(fs::read(&all[1]).unwrap(), b"mine");
        outside.is_replaced(&root, &["link"]);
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
