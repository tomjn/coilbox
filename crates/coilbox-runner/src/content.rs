//! Getting a replay's engine, game and map into the content folder.
//!
//! The content folder is the engine's data folder: `engine/<version>/`,
//! `games/`, `maps/`, and rapid's `packages/` and `pool/`. Each fetch writes
//! under a temporary name and renames, so the engine never reads half a file.
//!
//! The engine sources mirror `install_recoil_engine`, `unpack_engine` and
//! `restore_exec_bits` in `tauri-plugin-coilbox-downloads/src/lib.rs`, and the
//! map sources mirror `downloadMapAnySource` in `src/downloads/downloadMap.ts`.

use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::{budget, http, lookup, platform, rapid};

/// RecoilEngine's releases, by tag.
const GITHUB_RELEASES: &str =
    "https://api.github.com/repos/beyond-all-reason/RecoilEngine/releases/tags/";
/// springfiles' search.
const SPRINGFILES: &str = "https://springfiles.springrts.com/json.php";
/// The maps.evolutionrts.info mirror's list. It answers 406 to a request with
/// no User-Agent, and the runner's client always sends one.
const EVOLUTIONRTS_LIST: &str = "https://maps.evolutionrts.info/maps/?list=json";

/// Where the runner's engines, games and maps are, and how to fetch more.
pub struct Content {
    pub dir: PathBuf,
    pub work_dir: PathBuf,
    pub hub: String,
    pub client: reqwest::Client,
}

/// One line of progress for the journal.
pub type Say<'a> = &'a (dyn Fn(&str) + Sync);

impl Content {
    /// The headless engine's folder for `version`.
    pub fn engine_dir(&self, version: &str) -> PathBuf {
        self.dir.join("engine").join(version)
    }

    /// Make sure the engine `version` is installed, and answer its folder.
    pub async fn engine(&self, version: &str, say: Say<'_>) -> Result<PathBuf, String> {
        if !http::plain_file_name(version) {
            return Err(format!(
                "{version:?} is not an engine version this runner can install"
            ));
        }
        let platform = platform::platform()?;
        let dest = self.engine_dir(version);
        let key = budget::engine_key(version);
        let rel = PathBuf::from("engine").join(version);
        if coilbox_replay::analysis::launch::headless_binary(&dest).is_file() {
            budget::record(&self.work_dir, &key, vec![rel])?;
            return Ok(dest);
        }
        let archive = self.dir.join("engine").join(format!(".{version}.7z"));
        let mut tried = Vec::new();
        match self
            .engine_from_github(version, platform, &archive, say)
            .await
        {
            Ok(()) => {}
            Err(e) => {
                tried.push(format!("RecoilEngine releases: {e}"));
                if let Err(e) = self.engine_from_hub(version, platform, &archive, say).await {
                    tried.push(format!("the hub: {e}"));
                    return Err(format!(
                        "no {platform} build of engine {version}. {}",
                        tried.join(". ")
                    ));
                }
            }
        }
        say(&format!("unpacking engine {version}"));
        let unpacked = unpack_engine(archive.clone(), dest.clone()).await;
        let _ = std::fs::remove_file(&archive);
        unpacked?;
        if !coilbox_replay::analysis::launch::headless_binary(&dest).is_file() {
            return Err(format!("engine {version} has no headless binary"));
        }
        budget::record(&self.work_dir, &key, vec![rel])?;
        Ok(dest)
    }

    async fn engine_from_github(
        &self,
        version: &str,
        platform: &str,
        archive: &Path,
        say: Say<'_>,
    ) -> Result<(), String> {
        let url = format!("{GITHUB_RELEASES}{}", url_path_segment(version));
        let bytes = http::get_bytes(&self.client, &url).await?;
        let release: Value = serde_json::from_slice(&bytes).map_err(|e| format!("{url}: {e}"))?;
        let asset = github_asset(&release, &platform::engine_asset_suffix(platform))
            .ok_or_else(|| format!("release {version} has no {platform} build"))?;
        say(&format!("fetching engine {version} from {}", asset.url));
        http::download(
            &self.client,
            &asset.url,
            archive,
            &http::Expect {
                size: Some(asset.size),
                sha256: asset.sha256.as_deref(),
                md5: None,
            },
        )
        .await
        .map(|_| ())
    }

    async fn engine_from_hub(
        &self,
        version: &str,
        platform: &str,
        archive: &Path,
        say: Say<'_>,
    ) -> Result<(), String> {
        // No key: the hub refuses a runner key on every route but the runner's
        // own, and the engine list needs no sign in.
        let url = coilbox_hub_client::endpoint::api_url(
            &self.hub,
            &format!("/api/v1/engines?platform={platform}"),
            "Asking the hub for an engine",
        )?;
        let bytes = http::get_bytes(&self.client, &url).await?;
        let list: Value = serde_json::from_slice(&bytes).map_err(|e| format!("{url}: {e}"))?;
        let engine = hub_engine(&list, version, platform)
            .ok_or_else(|| format!("the hub lists no {platform} build of {version}"))?;
        let mut errors = Vec::new();
        for source in &engine.sources {
            say(&format!("fetching engine {version} from {source}"));
            let got = http::download(
                &self.client,
                source,
                archive,
                &http::Expect {
                    size: Some(engine.size),
                    sha256: Some(&engine.sha256),
                    md5: None,
                },
            )
            .await;
            match got {
                Ok(_) => return Ok(()),
                Err(e) => errors.push(e),
            }
        }
        Err(errors.join(". "))
    }

    /// Make sure the game the replay names is installed.
    pub async fn game(&self, name: &str, say: Say<'_>) -> Result<(), String> {
        let key = budget::game_key(name);
        if let Some((archive, _)) = lookup::find_game(std::slice::from_ref(&self.dir), name) {
            budget::record(&self.work_dir, &key, vec![self.relative(archive.path())])?;
            return Ok(());
        }
        let mut tried = Vec::new();
        match rapid::install(&self.client, &self.dir, name, say).await {
            Ok(Some(installed)) => {
                let paths = installed
                    .packages
                    .iter()
                    .map(|p| self.relative(p))
                    .collect();
                budget::record(&self.work_dir, &key, paths)?;
                return self.installed(name);
            }
            Ok(None) => tried.push("no rapid repository lists it".to_string()),
            Err(e) => tried.push(format!("rapid: {e}")),
        }
        match self.springfiles_file(name, "game", "games", say).await {
            Ok(Some(path)) => {
                budget::record(&self.work_dir, &key, vec![self.relative(&path)])?;
                return self.installed(name);
            }
            Ok(None) => tried.push("springfiles does not have it".to_string()),
            Err(e) => tried.push(format!("springfiles: {e}")),
        }
        Err(format!("{name} could not be fetched. {}", tried.join(". ")))
    }

    /// Whether the game just fetched is the one the replay names.
    fn installed(&self, name: &str) -> Result<(), String> {
        lookup::find_game(std::slice::from_ref(&self.dir), name)
            .map(|_| ())
            .ok_or_else(|| {
                format!(
                    "the archive fetched for {name} does not call itself {name} in its modinfo.lua"
                )
            })
    }

    /// Make sure the map the replay names is installed.
    pub async fn map(&self, name: &str, say: Say<'_>) -> Result<(), String> {
        let key = budget::map_key(name);
        let usage = budget::Usage::load(&self.work_dir);
        let known = usage.items.get(&key).is_some_and(|item| {
            !item.paths.is_empty() && item.paths.iter().all(|p| self.dir.join(p).is_file())
        });
        if known {
            return budget::record(&self.work_dir, &key, Vec::new());
        }
        if let Some(path) = map_on_disk(&self.dir.join("maps"), name) {
            return budget::record(&self.work_dir, &key, vec![self.relative(&path)]);
        }
        let mut tried = Vec::new();
        for source in ["the hub", "springfiles", "maps.evolutionrts.info"] {
            let got = match source {
                "the hub" => self.map_from_hub(name, say).await,
                "springfiles" => self.springfiles_file(name, "map", "maps", say).await,
                _ => self.map_from_evolutionrts(name, say).await,
            };
            match got {
                Ok(Some(path)) => {
                    return budget::record(&self.work_dir, &key, vec![self.relative(&path)]);
                }
                Ok(None) => tried.push(format!("{source} does not have it")),
                Err(e) => tried.push(format!("{source}: {e}")),
            }
        }
        Err(format!(
            "{name} is on none of the map sources. {}",
            tried.join(". ")
        ))
    }

    async fn map_from_hub(&self, name: &str, say: Say<'_>) -> Result<Option<PathBuf>, String> {
        let url = coilbox_hub_client::endpoint::api_url(
            &self.hub,
            "/api/v1/maps/lookup",
            "Asking the hub for a map",
        )?;
        let response = self
            .client
            .post(&url)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(serde_json::json!({ "names": [name] }).to_string())
            .send()
            .await
            .map_err(|e| format!("{url}: {e}"))?;
        if !response.status().is_success() {
            return Err(format!("{url} answered {}", response.status()));
        }
        let body = json_of(response).await?;
        let mut errors = Vec::new();
        for download in hub_map_downloads(&body) {
            say(&format!("fetching map {name} from {}", download.url));
            let dest = self.dir.join("maps").join(&download.filename);
            let expect = http::Expect {
                sha256: download.sha256.as_deref(),
                ..Default::default()
            };
            match http::download(&self.client, &download.url, &dest, &expect).await {
                Ok(_) => return Ok(Some(dest)),
                Err(e) => errors.push(e),
            }
        }
        if errors.is_empty() {
            Ok(None)
        } else {
            Err(errors.join(". "))
        }
    }

    async fn map_from_evolutionrts(
        &self,
        name: &str,
        say: Say<'_>,
    ) -> Result<Option<PathBuf>, String> {
        let bytes = http::get_bytes(&self.client, EVOLUTIONRTS_LIST).await?;
        let list: Value = serde_json::from_slice(&bytes)
            .map_err(|e| format!("{EVOLUTIONRTS_LIST} is not the map list: {e}"))?;
        let Some(file) = evolutionrts_match(&list, name) else {
            return Ok(None);
        };
        say(&format!("fetching map {name} from {}", file.url));
        let dest = self.dir.join("maps").join(&file.filename);
        let expect = http::Expect {
            md5: file.md5.as_deref(),
            ..Default::default()
        };
        http::download(&self.client, &file.url, &dest, &expect).await?;
        Ok(Some(dest))
    }

    /// A game or map from springfiles, by its exact name, into `folder`.
    async fn springfiles_file(
        &self,
        name: &str,
        category: &str,
        folder: &str,
        say: Say<'_>,
    ) -> Result<Option<PathBuf>, String> {
        let url = format!(
            "{SPRINGFILES}?springname={}&category={category}",
            http::query_value(name)
        );
        let bytes = http::get_bytes(&self.client, &url).await?;
        let list: Value = serde_json::from_slice(&bytes).map_err(|e| format!("{url}: {e}"))?;
        let Some(file) = springfiles_match(&list, name) else {
            return Ok(None);
        };
        let dest = self.dir.join(folder).join(&file.filename);
        let mut errors = Vec::new();
        for mirror in &file.mirrors {
            say(&format!("fetching {name} from {mirror}"));
            let expect = http::Expect {
                md5: file.md5.as_deref(),
                ..Default::default()
            };
            match http::download(&self.client, mirror, &dest, &expect).await {
                Ok(_) => return Ok(Some(dest)),
                Err(e) => errors.push(e),
            }
        }
        Err(format!("every mirror failed: {}", errors.join(". ")))
    }

    fn relative(&self, path: &Path) -> PathBuf {
        path.strip_prefix(&self.dir).unwrap_or(path).to_path_buf()
    }
}

/// A response's body as JSON.
async fn json_of(response: reqwest::Response) -> Result<Value, String> {
    let url = response.url().to_string();
    let bytes = response.bytes().await.map_err(|e| format!("{url}: {e}"))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("{url}: {e}"))
}

/// `text` as one segment of a URL path.
fn url_path_segment(text: &str) -> String {
    http::query_value(text).replace('+', "%20")
}

/// A RecoilEngine release's asset for this platform.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Asset {
    pub url: String,
    pub size: u64,
    pub sha256: Option<String>,
}

/// The asset whose name ends `suffix`. GitHub gives an asset's SHA-256 as
/// `digest` (`sha256:<hex>`) on releases made since it started to, and the
/// download is checked against it when it is there.
pub fn github_asset(release: &Value, suffix: &str) -> Option<Asset> {
    release
        .get("assets")?
        .as_array()?
        .iter()
        .find(|a| {
            a.get("name")
                .and_then(Value::as_str)
                .is_some_and(|n| n.ends_with(suffix))
        })
        .and_then(|a| {
            Some(Asset {
                url: a.get("browser_download_url")?.as_str()?.to_string(),
                size: a.get("size")?.as_u64()?,
                sha256: a
                    .get("digest")
                    .and_then(Value::as_str)
                    .and_then(|d| d.strip_prefix("sha256:"))
                    .map(str::to_string),
            })
        })
}

/// An engine build the hub lists.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HubEngine {
    pub size: u64,
    pub sha256: String,
    pub sources: Vec<String>,
}

/// The hub's listing of `version` for `platform`, from `GET /api/v1/engines`.
pub fn hub_engine(list: &Value, version: &str, platform: &str) -> Option<HubEngine> {
    list.get("engines")?.as_array()?.iter().find_map(|e| {
        let text = |k: &str| e.get(k).and_then(Value::as_str);
        if text("version")? != version || text("platform")? != platform {
            return None;
        }
        Some(HubEngine {
            size: e.get("size")?.as_u64()?,
            sha256: text("sha256")?.to_string(),
            sources: e
                .get("sources")?
                .as_array()?
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect(),
        })
    })
}

/// A file to fetch into a folder under its own name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Download {
    pub url: String,
    pub filename: String,
    pub sha256: Option<String>,
}

/// The `url` downloads the hub's map lookup lists for the first name asked
/// about, in its order. A `github` entry needs a release lookup the runner
/// does not do, so it is left out, as is a file name that is not plain.
pub fn hub_map_downloads(body: &Value) -> Vec<Download> {
    let Some(downloads) = body
        .get("results")
        .and_then(|r| r.get(0))
        .and_then(|r| r.get("map"))
        .and_then(|m| m.get("downloads"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };
    downloads
        .iter()
        .filter(|d| d.get("kind").and_then(Value::as_str) == Some("url"))
        .filter_map(|d| {
            let filename = d.get("filename")?.as_str()?.to_string();
            http::plain_file_name(&filename).then_some(())?;
            Some(Download {
                url: d.get("value")?.as_str()?.to_string(),
                filename,
                sha256: d
                    .get("sha256")
                    .and_then(Value::as_str)
                    .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
                    .map(str::to_string),
            })
        })
        .collect()
}

/// A file springfiles or a map mirror lists.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Listed {
    pub filename: String,
    pub mirrors: Vec<String>,
    pub url: String,
    pub md5: Option<String>,
}

fn md5_of(entry: &Value) -> Option<String> {
    entry
        .get("md5")
        .and_then(Value::as_str)
        .filter(|m| rapid::is_md5(m))
        .map(str::to_ascii_lowercase)
}

/// The springfiles entry whose `springname` is `name` exactly. springfiles
/// sends `""` for a list with nothing in it.
pub fn springfiles_match(list: &Value, name: &str) -> Option<Listed> {
    list.as_array()?.iter().find_map(|entry| {
        if entry.get("springname").and_then(Value::as_str) != Some(name) {
            return None;
        }
        let filename = entry.get("filename")?.as_str()?.to_string();
        if !http::plain_file_name(&filename) {
            return None;
        }
        let mirrors: Vec<String> = entry
            .get("mirrors")
            .and_then(Value::as_array)
            .map(|m| {
                m.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        (!mirrors.is_empty()).then(|| Listed {
            url: mirrors[0].clone(),
            mirrors,
            filename,
            md5: md5_of(entry),
        })
    })
}

/// A name as the app compares a map's name with a mirror's file name: lower
/// case, without `.sd7` or `.sdz`, and without spaces, underscores or hyphens.
/// The rule is `norm` in `src/downloads/gameRepos.ts`.
pub fn norm(name: &str) -> String {
    let lower = name.to_lowercase();
    let stem = lower
        .strip_suffix(".sd7")
        .or_else(|| lower.strip_suffix(".sdz"))
        .unwrap_or(&lower);
    stem.chars()
        .filter(|c| !c.is_whitespace() && *c != '_' && *c != '-')
        .collect()
}

/// The maps.evolutionrts.info file for map `name`, matched by file name.
pub fn evolutionrts_match(list: &Value, name: &str) -> Option<Listed> {
    let target = norm(name);
    list.get("files")?.as_array()?.iter().find_map(|f| {
        let filename = f.get("name")?.as_str()?.to_string();
        let lower = filename.to_ascii_lowercase();
        let archive = lower.ends_with(".sd7") || lower.ends_with(".sdz");
        if !archive || !http::plain_file_name(&filename) || norm(&filename) != target {
            return None;
        }
        let url = f.get("url")?.as_str()?.to_string();
        Some(Listed {
            mirrors: vec![url.clone()],
            url,
            filename,
            md5: md5_of(f),
        })
    })
}

/// A map archive already in `maps` whose file name matches `name`.
fn map_on_disk(maps: &Path, name: &str) -> Option<PathBuf> {
    let target = norm(name);
    std::fs::read_dir(maps)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .find(|p| {
            let file = p.file_name().and_then(|n| n.to_str()).unwrap_or_default();
            let lower = file.to_ascii_lowercase();
            (lower.ends_with(".sd7") || lower.ends_with(".sdz")) && norm(file) == target
        })
}

/// Unpack an engine build into `dest` through a folder beside it, so a half
/// unpacked engine is never at `dest`, and put back its execute bits.
async fn unpack_engine(archive: PathBuf, dest: PathBuf) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let temp = dest.with_file_name(format!(
            ".{}.unpacking",
            dest.file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("engine")
        ));
        let _ = std::fs::remove_dir_all(&temp);
        let result = refuse_colons(&archive)
            .and_then(|()| {
                sevenz_rust2::decompress_file(&archive, &temp).map_err(|e| e.to_string())
            })
            .map_err(|e| format!("could not unpack the engine: {e}"))
            .and_then(|()| {
                restore_exec_bits(&archive, &temp);
                let _ = std::fs::remove_dir_all(&dest);
                std::fs::rename(&temp, &dest)
                    .map_err(|e| format!("could not move the engine to {}: {e}", dest.display()))
            });
        if result.is_err() {
            let _ = std::fs::remove_dir_all(&temp);
        }
        result
    })
    .await
    .map_err(|e| format!("the unpacking stopped: {e}"))?
}

/// Refuse an archive that holds a name with a colon, which names a drive or a
/// file's stream on Windows. Mirrors `refuse_colons` in the downloads plugin.
fn refuse_colons(archive: &Path) -> Result<(), String> {
    let listing = sevenz_rust2::Archive::open(archive).map_err(|e| e.to_string())?;
    match listing.files.iter().find(|e| e.name.contains(':')) {
        Some(entry) => Err(format!("it holds a file named {:?}", entry.name)),
        None => Ok(()),
    }
}

/// 7-Zip's unix extension bit. When set in an entry's attributes, the POSIX
/// mode is in the top 16 bits.
#[cfg(unix)]
const UNIX_EXTENSION: u32 = 0x8000;

/// The execute bits an archive entry asks for. Mirrors `archived_exec_bits`.
#[cfg(unix)]
fn archived_exec_bits(attributes: u32) -> Option<u32> {
    if attributes & UNIX_EXTENSION == 0 {
        return None;
    }
    let bits = (attributes >> 16) & 0o111;
    (bits != 0).then_some(bits)
}

/// sevenz-rust2 writes contents and drops modes, so `spring-headless` lands
/// unrunnable. Mirrors `restore_exec_bits` in the downloads plugin.
#[cfg(unix)]
fn restore_exec_bits(archive: &Path, dest: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let Ok(listing) = sevenz_rust2::Archive::open(archive) else {
        return;
    };
    for entry in listing.files.iter().filter(|e| !e.is_directory) {
        let Some(bits) = archived_exec_bits(entry.windows_attributes) else {
            continue;
        };
        let path = dest.join(&entry.name);
        let Ok(meta) = std::fs::metadata(&path) else {
            continue;
        };
        let mode = meta.permissions().mode();
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode | bits));
    }
}

#[cfg(not(unix))]
fn restore_exec_bits(_archive: &Path, _dest: &Path) {}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_github_asset_is_the_plain_build_for_this_platform() {
        let release = json!({ "tag_name": "2025.06.21", "assets": [
            { "name": "recoil_2025.06.21_arm64-linux-tracy.7z", "browser_download_url": "t", "size": 1 },
            { "name": "recoil_2025.06.21_arm64-linux.7z", "browser_download_url": "p", "size": 3,
              "digest": "sha256:abcd" },
            { "name": "recoil_2025.06.21_amd64-linux.7z", "browser_download_url": "a", "size": 2 },
        ]});
        assert_eq!(
            github_asset(&release, &platform::engine_asset_suffix("arm64-linux")),
            Some(Asset {
                url: "p".into(),
                size: 3,
                sha256: Some("abcd".into())
            })
        );
        let amd = github_asset(&release, &platform::engine_asset_suffix("amd64-linux")).unwrap();
        assert_eq!((amd.url.as_str(), amd.sha256), ("a", None));
        assert_eq!(github_asset(&release, "_amd64-windows.7z"), None);
    }

    #[test]
    fn the_hub_engine_matches_version_and_platform_exactly() {
        let list = json!({ "engines": [
            { "version": "2025.06.21", "platform": "amd64-windows", "size": 1, "sha256": "w", "sources": ["w"] },
            { "version": "2025.06.21", "platform": "amd64-linux", "size": 2, "sha256": "l", "sources": ["m1", "m2"] },
        ]});
        assert_eq!(
            hub_engine(&list, "2025.06.21", "amd64-linux"),
            Some(HubEngine {
                size: 2,
                sha256: "l".into(),
                sources: vec!["m1".into(), "m2".into()]
            })
        );
        assert_eq!(hub_engine(&list, "2025.06.2", "amd64-linux"), None);
    }

    #[test]
    fn the_hub_map_lookup_gives_its_url_downloads_in_order() {
        let sha = "a".repeat(64);
        let body = json!({ "format": "coilbox-hub-map-lookup", "version": 1, "results": [
            { "map_name": "Comet", "map": { "downloads": [
                { "kind": "github", "value": "owner/repo" },
                { "kind": "url", "value": "u1", "filename": "comet.sd7", "sha256": sha },
                { "kind": "url", "value": "u2", "filename": "../escape.sd7" },
                { "kind": "url", "value": "u3", "filename": "comet.sd7", "sha256": "short" },
            ]}}
        ]});
        let downloads = hub_map_downloads(&body);
        assert_eq!(downloads.len(), 2);
        assert_eq!(downloads[0].sha256.as_deref(), Some(sha.as_str()));
        assert_eq!(downloads[1].url, "u3");
        assert_eq!(downloads[1].sha256, None);
        assert!(
            hub_map_downloads(&json!({ "results": [{ "map_name": "x", "map": null }] })).is_empty()
        );
    }

    #[test]
    fn springfiles_matches_the_exact_name_and_reads_an_empty_mirror_list() {
        let list = json!([
            { "springname": "Comet v2", "filename": "comet_v2.sd7", "mirrors": ["m"], "md5": "0123456789ABCDEF0123456789abcdef" },
            { "springname": "Comet", "filename": "comet.sd7", "mirrors": "", "md5": null },
            { "springname": "Comet", "filename": "comet.sd7", "mirrors": ["m1", "m2"], "md5": "x" },
        ]);
        let hit = springfiles_match(&list, "Comet").unwrap();
        assert_eq!(hit.mirrors, ["m1", "m2"]);
        assert_eq!(hit.md5, None);
        let v2 = springfiles_match(&list, "Comet v2").unwrap();
        assert_eq!(v2.md5.as_deref(), Some("0123456789abcdef0123456789abcdef"));
        assert!(springfiles_match(&list, "Nope").is_none());
    }

    #[test]
    fn evolutionrts_matches_by_file_name_as_the_app_does() {
        assert_eq!(
            norm("Supreme Isthmus v1.8"),
            norm("supreme_isthmus_v1.8.sd7")
        );
        let list = json!({ "files": [
            { "name": "readme.txt", "url": "r" },
            { "name": "Supreme_Isthmus_v1.8.sd7", "url": "s", "md5": "04a3fb20acf6ce3b140e02175fe8450c" },
        ]});
        let hit = evolutionrts_match(&list, "Supreme Isthmus v1.8").unwrap();
        assert_eq!(hit.url, "s");
        assert_eq!(hit.filename, "Supreme_Isthmus_v1.8.sd7");
        assert!(evolutionrts_match(&list, "Other").is_none());
    }

    #[test]
    fn an_engine_version_must_be_a_plain_folder_name() {
        assert!(http::plain_file_name("105.1.1-2511-g747f18b BAR105"));
        assert!(http::plain_file_name("2025.06.21"));
        for bad in ["", "..", "a/b", "a\\b", " ", "1.0.", "1.0 ", "NUL"] {
            assert!(!http::plain_file_name(bad), "{bad:?}");
        }
        assert_eq!(url_path_segment("105.1 BAR"), "105.1%20BAR");
    }

    #[test]
    fn a_map_already_on_disk_is_found_by_file_name() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("comet_catcher_redux.sd7"), b"x").unwrap();
        std::fs::write(dir.path().join("notes.txt"), b"x").unwrap();
        assert!(map_on_disk(dir.path(), "Comet Catcher Redux").is_some());
        assert!(map_on_disk(dir.path(), "notes").is_none());
    }

    #[test]
    fn an_engine_with_a_colon_in_a_name_is_not_unpacked() {
        let dir = tempfile::tempdir().unwrap();
        let archive = dir.path().join("engine.7z");
        let mut writer = sevenz_rust2::ArchiveWriter::create(&archive).unwrap();
        for name in ["spring-headless", "base/D:/x"] {
            let entry = sevenz_rust2::ArchiveEntry::new_file(name);
            writer.push_archive_entry(entry, Some(&b"x"[..])).unwrap();
        }
        writer.finish().unwrap();
        let dest = dir.path().join("engine").join("1.0");
        std::fs::create_dir_all(&dest).unwrap();
        std::fs::write(dest.join("kept"), "kept").unwrap();

        let refused = tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(unpack_engine(archive, dest.clone()));

        assert!(refused.unwrap_err().contains("base/D:/x"));
        assert!(
            dest.join("kept").is_file(),
            "the engine there is left alone"
        );
        assert!(!dest.join("spring-headless").exists());
    }

    #[cfg(unix)]
    #[test]
    fn an_unpacked_engine_keeps_its_execute_bits() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let archive = dir.path().join("engine.7z");
        let mut writer = sevenz_rust2::ArchiveWriter::create(&archive).unwrap();
        let mut entry = sevenz_rust2::ArchiveEntry::new_file("spring-headless");
        entry.has_windows_attributes = true;
        entry.windows_attributes = UNIX_EXTENSION | (0o755 << 16);
        writer
            .push_archive_entry(entry, Some(&b"#!/bin/sh\n"[..]))
            .unwrap();
        writer.finish().unwrap();
        let dest = dir.path().join("engine").join("1.0");

        tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(unpack_engine(archive, dest.clone()))
            .unwrap();

        let mode = std::fs::metadata(dest.join("spring-headless"))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o111, 0o111);
        assert!(!dir.path().join("engine").join(".1.0.unpacking").exists());
    }
}
