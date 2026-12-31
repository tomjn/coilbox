//! Whether a map has rooms that were drawn in coilbox, and whether it has any
//! metal (issue #7528). A match on such a map takes the map's own metal spots in
//! a game that would scatter them at random.
//!
//! Compile writes [`ROOMS`] into every map with rooms and into no other. Looking
//! for it reads the archive's list of files and no file in it, so it costs the
//! same for a map with a very large ground texture as for any other. The metal is
//! read only once that file is there.

use crate::ffi::Unitsync;
use crate::mapfile::MapFile;
use std::path::Path;

/// `ROOMS` in `tauri-plugin-coilbox-mapconv/src/room_walls.rs`.
const ROOMS: &str = "mapconfig/coilbox_rooms.lua";

/// Whether the map in `archive` has rooms.
pub(crate) fn has_rooms(us: &Unitsync, archive: &Path) -> bool {
    let Some(handle) = us.open_archive(&archive.to_string_lossy()) else {
        return false;
    };
    let found = us
        .list_archive_files(handle)
        .iter()
        .any(|(path, _)| path.eq_ignore_ascii_case(ROOMS));
    us.close_archive(handle);
    found
}

/// Whether any square of the map in `archive` holds metal, or `None` when its
/// metal could not be read.
pub(crate) fn has_metal(us: &Unitsync, map_name: &str, archive: &Path) -> Option<bool> {
    let smf = us.map_file_name(crate::minimap::map_index(us, map_name)?)?;
    let map_file = MapFile::from_archive(us, archive, &smf);
    let (w, h) = map_file
        .as_ref()
        .map(MapFile::metal_size)
        .or_else(|| us.map_dimensions(map_name))?;
    let metal = crate::metalmap::read_metal(us, map_file.as_ref(), map_name, w, h)?;
    Some(metal.iter().any(|&density| density > 0))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ffi::stub::{calls, install, World};

    /// The stand-in library with a map that holds `members`.
    fn library(members: &[&str], metal: Vec<u8>) -> Unitsync {
        install(World {
            map_name: World::MAP.into(),
            map_file: "maps/stubmap.smf".into(),
            members: members
                .iter()
                .map(|name| (name.to_string(), Vec::new()))
                .collect(),
            metal_size: (2, 2),
            metal,
            ..World::default()
        });
        let us = Unitsync::stub();
        us.init(false, 0);
        us
    }

    #[test]
    fn a_map_with_the_file_of_rooms_has_rooms_whatever_the_case_of_its_name() {
        for name in [ROOMS, "MapConfig/Coilbox_Rooms.lua"] {
            let us = library(&["maps/stubmap.smf", name], Vec::new());
            assert!(has_rooms(&us, Path::new("/maps/stubmap.sdz")), "{name}");
        }
    }

    #[test]
    fn looking_for_rooms_reads_no_file_and_closes_the_archive() {
        let us = library(&["maps/stubmap.smf", "maps/stubmap.smt"], Vec::new());
        assert!(!has_rooms(&us, Path::new("/maps/stubmap.sdz")));
        assert_eq!(calls("OpenArchiveFile"), 0);
        assert_eq!(calls("GetInfoMap"), 0);
        assert_eq!(calls("OpenArchive"), calls("CloseArchive"));
    }

    #[test]
    fn one_square_with_metal_is_metal_and_a_map_of_zeros_has_none() {
        let archive = Path::new("/maps/stubmap.sdz");
        let us = library(&[ROOMS], vec![0, 0, 1, 0]);
        assert_eq!(has_metal(&us, World::MAP, archive), Some(true));
        let us = library(&[ROOMS], vec![0; 4]);
        assert_eq!(has_metal(&us, World::MAP, archive), Some(false));
    }

    #[test]
    fn metal_that_cannot_be_read_is_not_an_answer() {
        let us = library(&[ROOMS], Vec::new());
        assert_eq!(
            has_metal(&us, World::MAP, Path::new("/maps/stubmap.sdz")),
            None
        );
    }
}
