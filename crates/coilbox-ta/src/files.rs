//! A map's files: its mission archive's, where it is in one, then the game's.

use std::collections::HashSet;

use crate::{Archive, Error, Install};

/// What a map reads. A map in a `.kmp` mission archive takes each file from
/// that archive, and from the game folder where the archive has none.
#[derive(Debug, Clone, Copy)]
pub struct Files<'a> {
    pub install: &'a Install,
    pub mission: Option<&'a Archive>,
}

impl Files<'_> {
    /// As [`Install::read`], with the mission archive first.
    ///
    /// # Errors
    ///
    /// Fails as [`Install::read`] does.
    pub fn read(&self, path: &str) -> Result<Option<Vec<u8>>, Error> {
        if let Some(mission) = self.mission {
            if let Some(bytes) = mission.read(path)? {
                return Ok(Some(bytes));
            }
        }
        self.install.read(path)
    }

    /// As [`Install::files`], with the mission archive's first, so that its
    /// definition of a name wins.
    ///
    /// # Errors
    ///
    /// Fails as [`Install::files`] does.
    pub fn list(&self, folder: &str) -> Result<Vec<String>, Error> {
        let prefix = format!("{}/", folder.to_ascii_lowercase());
        let mut found: Vec<String> = self
            .mission
            .into_iter()
            .flat_map(Archive::entries)
            .map(|entry| entry.path())
            .filter(|path| path.to_ascii_lowercase().starts_with(&prefix))
            .map(str::to_string)
            .collect();
        found.extend(self.install.files(folder)?);
        let mut seen = HashSet::new();
        found.retain(|path| seen.insert(path.to_ascii_lowercase()));
        Ok(found)
    }
}
