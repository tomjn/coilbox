//! Games from rapid, the Spring content system pr-downloader speaks.
//!
//! A repository's `versions.gz` lists packages as `tag,md5,depends,longname`.
//! A package is `packages/<md5>.sdp`, a gzip list of the files in the game, and
//! each file is `pool/<md5[0..2]>/<md5[2..]>.gz` under the repository, a gzip of
//! the file whose MD5 is that name. The runner fetches the package, then every
//! pool file it does not hold, and writes the package last, so the engine never
//! sees a game with files missing.
//!
//! The parsers mirror `parse_repos` and `parse_versions` in
//! `tauri-plugin-coilbox-downloads/src/rapid.rs`, and the package reader mirrors
//! `for_each_sdp_record` in `tauri-plugin-coilbox-content/src/rapid_pool.rs`.
//! Those crates depend on Tauri, so the runner keeps its own copies.

use std::collections::{HashSet, VecDeque};
use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use flate2::read::GzDecoder;

use crate::http;

/// Beyond All Reason's own rapid server. Its games come only from here.
pub const BAR_REPOS: &str = "https://repos-cdn.beyondallreason.dev";
/// The BAR repository that holds the game.
pub const BAR_REPO: &str = "byar";
/// Every other game's master list of repositories.
pub const SPRING_REPOS: &str = "https://repos.springrts.com/repos.gz";

/// How many pool files are fetched at once. A choice: enough to keep a
/// connection busy with the many small files a game has, few enough to be
/// polite to a volunteer's server.
const POOL_FETCHES: usize = 8;

/// A rapid repository.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Repo {
    pub name: String,
    pub url: String,
}

/// One package a repository lists.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Version {
    pub tag: String,
    pub md5: String,
    pub depends: Vec<String>,
    pub name: String,
}

/// Parse a `repos.gz` body, `name,url,,` per line.
pub fn parse_repos(body: &str) -> Vec<Repo> {
    body.lines()
        .filter_map(|line| {
            let mut it = line.trim().split(',');
            let name = it.next()?.trim();
            let url = it.next()?.trim();
            (!name.is_empty() && !url.is_empty()).then(|| Repo {
                name: name.to_string(),
                url: url.trim_end_matches('/').to_string(),
            })
        })
        .collect()
}

/// Parse a `versions.gz` body, `tag,md5,depends,longname` per line. The long
/// name keeps any commas in it. `depends` is split on `|`, with a `rapid://`
/// prefix dropped.
pub fn parse_versions(body: &str) -> Vec<Version> {
    body.lines()
        .filter_map(|line| {
            let line = line.trim();
            let mut parts = line.splitn(4, ',');
            let tag = parts.next()?.trim();
            if tag.is_empty() {
                return None;
            }
            let md5 = parts.next().map(str::trim).unwrap_or_default();
            let depends = parts
                .next()
                .unwrap_or_default()
                .split('|')
                .map(|d| d.trim().trim_start_matches("rapid://"))
                .filter(|d| !d.is_empty())
                .map(str::to_string)
                .collect();
            let name = parts
                .next()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(tag);
            Some(Version {
                tag: tag.to_string(),
                md5: md5.to_ascii_lowercase(),
                depends,
                name: name.to_string(),
            })
        })
        .collect()
}

/// Whether `md5` is 32 hex digits, so it can name a file.
pub fn is_md5(md5: &str) -> bool {
    md5.len() == 32 && md5.bytes().all(|b| b.is_ascii_hexdigit())
}

/// One file a package lists.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub name: String,
    pub md5: String,
}

/// Parse a package: a gzip stream of `u8 name length | name | 16 byte md5 |
/// 4 byte crc32 | 4 byte size` records, as pr-downloader's `parseSdp` reads it.
pub fn parse_sdp(compressed: &[u8]) -> Result<Vec<Entry>, String> {
    if compressed.is_empty() {
        return Err("the package is empty".into());
    }
    let mut raw = Vec::new();
    GzDecoder::new(compressed)
        .read_to_end(&mut raw)
        .map_err(|e| format!("the package is not gzip: {e}"))?;
    let mut entries = Vec::new();
    let mut rest = raw.as_slice();
    while let Some((&len, after)) = rest.split_first() {
        let len = usize::from(len);
        if after.len() < len + 24 {
            return Err("the package ends part way through a file".into());
        }
        entries.push(Entry {
            name: String::from_utf8_lossy(&after[..len]).into_owned(),
            md5: http::hex(&after[len..len + 16]),
        });
        rest = &after[len + 24..];
    }
    Ok(entries)
}

/// Where a pool file is under a repository or a content folder:
/// `pool/<first two hex digits>/<the other thirty>.gz`.
pub fn pool_path(md5: &str) -> String {
    format!("pool/{}/{}.gz", &md5[..2], &md5[2..])
}

/// A pool file's address in a repository.
pub fn pool_url(repo_url: &str, md5: &str) -> String {
    format!("{}/{}", repo_url.trim_end_matches('/'), pool_path(md5))
}

/// A package's address in a repository.
pub fn package_url(repo_url: &str, md5: &str) -> String {
    format!("{}/packages/{md5}.sdp", repo_url.trim_end_matches('/'))
}

/// Whether a game is Beyond All Reason, whose games come only from its own
/// server.
pub fn is_bar(game: &str) -> bool {
    game.starts_with("Beyond All Reason ")
}

/// Gunzip a fetched URL.
fn gunzip(bytes: &[u8], url: &str) -> Result<String, String> {
    let mut text = String::new();
    GzDecoder::new(bytes)
        .read_to_string(&mut text)
        .map_err(|e| format!("{url} is not gzip text: {e}"))?;
    Ok(text)
}

/// The repositories to look in for `game`.
async fn repos_for(client: &reqwest::Client, game: &str) -> Result<Vec<Repo>, String> {
    if is_bar(game) {
        return Ok(vec![Repo {
            name: BAR_REPO.into(),
            url: format!("{BAR_REPOS}/{BAR_REPO}"),
        }]);
    }
    let body = http::get_bytes(client, SPRING_REPOS).await?;
    Ok(parse_repos(&gunzip(&body, SPRING_REPOS)?))
}

/// A package found in a repository.
#[derive(Debug, Clone)]
struct Found {
    repo: Repo,
    version: Version,
}

/// Every repository's list, read once per install and then searched for each
/// package a game needs.
struct Index {
    lists: Vec<(Repo, Vec<Version>)>,
}

impl Index {
    async fn read(client: &reqwest::Client, repos: Vec<Repo>) -> Self {
        let mut lists = Vec::new();
        for repo in repos {
            let url = format!("{}/versions.gz", repo.url);
            // A repository that cannot be read is one fewer place to look,
            // not a reason to stop looking.
            let Ok(body) = http::get_bytes(client, &url).await else {
                continue;
            };
            let Ok(text) = gunzip(&body, &url) else {
                continue;
            };
            lists.push((repo, parse_versions(&text)));
        }
        Self { lists }
    }

    /// The package whose long name is `name` exactly, or for a dependency
    /// whose tag is `name`.
    fn find(&self, name: &str, by_tag: bool) -> Option<Found> {
        self.lists.iter().find_map(|(repo, versions)| {
            versions
                .iter()
                .find(|v| v.name == name || (by_tag && v.tag == name))
                .filter(|v| is_md5(&v.md5))
                .map(|version| Found {
                    repo: repo.clone(),
                    version: version.clone(),
                })
        })
    }
}

/// What installing a game wrote: each package's `.sdp`, the game's first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Installed {
    pub packages: Vec<PathBuf>,
}

/// Install `game`, named by its long name, and what it depends on, from rapid
/// into `content`. `Ok(None)` when no repository lists it.
pub async fn install(
    client: &reqwest::Client,
    content: &Path,
    game: &str,
    say: &(dyn Fn(&str) + Sync),
) -> Result<Option<Installed>, String> {
    let index = Index::read(client, repos_for(client, game).await?).await;
    let Some(first) = index.find(game, false) else {
        return Ok(None);
    };
    let mut wanted = VecDeque::from([first]);
    let mut seen = HashSet::new();
    let mut packages = Vec::new();
    while let Some(found) = wanted.pop_front() {
        if !seen.insert(found.version.md5.clone()) {
            continue;
        }
        for depend in &found.version.depends {
            match index.find(depend, true) {
                Some(dep) => wanted.push_back(dep),
                // A dependency rapid does not have may be an archive the
                // engine ships or one a map mirror holds. The engine says so
                // if it is truly missing.
                None => say(&format!(
                    "{} depends on {depend}, which no rapid repository lists",
                    found.version.name
                )),
            }
        }
        say(&format!(
            "fetching {} from rapid repository {}",
            found.version.name, found.repo.name
        ));
        packages.push(install_package(client, content, &found.repo, &found.version.md5).await?);
    }
    Ok(Some(Installed { packages }))
}

/// Fetch one package and its missing pool files, then write the package.
async fn install_package(
    client: &reqwest::Client,
    content: &Path,
    repo: &Repo,
    md5: &str,
) -> Result<PathBuf, String> {
    let sdp_path = content.join("packages").join(format!("{md5}.sdp"));
    let url = package_url(&repo.url, md5);
    let sdp = http::get_bytes(client, &url).await?;
    let entries = parse_sdp(&sdp).map_err(|e| format!("{url}: {e}"))?;
    let missing: Vec<String> = entries
        .iter()
        .map(|e| e.md5.clone())
        .collect::<HashSet<_>>()
        .into_iter()
        .filter(|md5| !content.join(pool_path(md5)).is_file())
        .collect();
    fetch_pool_files(client, content, &repo.url, missing).await?;
    write_atomically(&sdp_path, &sdp)?;
    Ok(sdp_path)
}

/// Fetch pool files, [`POOL_FETCHES`] at a time, checking each one's MD5.
async fn fetch_pool_files(
    client: &reqwest::Client,
    content: &Path,
    repo_url: &str,
    md5s: Vec<String>,
) -> Result<(), String> {
    let limit = Arc::new(tokio::sync::Semaphore::new(POOL_FETCHES));
    let mut tasks = tokio::task::JoinSet::new();
    for md5 in md5s {
        let permit = limit
            .clone()
            .acquire_owned()
            .await
            .map_err(|e| e.to_string())?;
        let client = client.clone();
        let url = pool_url(repo_url, &md5);
        let dest = content.join(pool_path(&md5));
        tasks.spawn(async move {
            let _permit = permit;
            fetch_pool_file(&client, &url, &dest, &md5).await
        });
        // Stop at the first failure rather than fetching the rest of a game
        // that cannot be whole.
        while let Some(done) = tasks.try_join_next() {
            done.map_err(|e| e.to_string())??;
        }
    }
    while let Some(done) = tasks.join_next().await {
        done.map_err(|e| e.to_string())??;
    }
    Ok(())
}

async fn fetch_pool_file(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    md5: &str,
) -> Result<(), String> {
    let gz = http::get_bytes(client, url).await?;
    let mut plain = Vec::new();
    GzDecoder::new(gz.as_slice())
        .read_to_end(&mut plain)
        .map_err(|e| format!("{url} is not gzip: {e}"))?;
    let got = http::md5_hex(&plain);
    if got != md5 {
        return Err(format!("{url} unpacks to MD5 {got}, not {md5}"));
    }
    write_atomically(dest, &gz)
}

/// Write `bytes` to `path` through a temporary file beside it.
pub fn write_atomically(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("{} has no folder", path.display()))?;
    std::fs::create_dir_all(parent)
        .map_err(|e| format!("could not create {}: {e}", parent.display()))?;
    let temp = parent.join(format!(
        ".{}.part",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("file")
    ));
    std::fs::write(&temp, bytes)
        .and_then(|()| std::fs::rename(&temp, path))
        .map_err(|e| {
            let _ = std::fs::remove_file(&temp);
            format!("could not write {}: {e}", path.display())
        })
}

/// The pool files every package in `content/packages` lists.
pub fn referenced_pool_files(content: &Path) -> HashSet<String> {
    let mut set = HashSet::new();
    let Ok(dir) = std::fs::read_dir(content.join("packages")) else {
        return set;
    };
    for entry in dir.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("sdp") {
            continue;
        }
        if let Ok(entries) = std::fs::read(&path)
            .map_err(|e| e.to_string())
            .and_then(|b| parse_sdp(&b))
        {
            set.extend(entries.into_iter().map(|e| e.md5));
        }
    }
    set
}

/// Delete pool files no package lists any more, as `prune` in the content
/// plugin's `rapid_pool.rs` does. Only files named as pool files are touched.
/// Answers the bytes freed.
pub fn prune_pool(content: &Path) -> u64 {
    let referenced = referenced_pool_files(content);
    let mut freed = 0;
    let Ok(shards) = std::fs::read_dir(content.join("pool")) else {
        return 0;
    };
    for shard in shards.flatten() {
        let shard_name = shard.file_name().to_string_lossy().into_owned();
        if shard_name.len() != 2 || !shard_name.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        let Ok(files) = std::fs::read_dir(shard.path()) else {
            continue;
        };
        for file in files.flatten() {
            let name = file.file_name().to_string_lossy().into_owned();
            let Some(stem) = name.strip_suffix(".gz") else {
                continue;
            };
            let md5 = format!("{shard_name}{stem}").to_ascii_lowercase();
            if !is_md5(&md5) || referenced.contains(&md5) {
                continue;
            }
            let size = file.metadata().map(|m| m.len()).unwrap_or(0);
            if std::fs::remove_file(file.path()).is_ok() {
                freed += size;
            }
        }
    }
    freed
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use std::io::Write as _;

    /// A package listing `files`, each with the MD5 of its contents.
    pub fn sdp_of(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut raw = Vec::new();
        for (name, contents) in files {
            raw.push(name.len() as u8);
            raw.extend_from_slice(name.as_bytes());
            let md5 = http::md5_hex(contents);
            for i in 0..16 {
                raw.push(u8::from_str_radix(&md5[i * 2..i * 2 + 2], 16).unwrap());
            }
            raw.extend_from_slice(&[0; 4]);
            raw.extend_from_slice(&(contents.len() as u32).to_le_bytes());
        }
        gzip(&raw)
    }

    pub fn gzip(bytes: &[u8]) -> Vec<u8> {
        let mut gz = GzEncoder::new(Vec::new(), flate2::Compression::default());
        gz.write_all(bytes).unwrap();
        gz.finish().unwrap()
    }

    /// Put `files` in `content` as a rapid game: a package and its pool files.
    pub fn install_fake(content: &Path, files: &[(&str, &[u8])]) -> PathBuf {
        let sdp = sdp_of(files);
        for (_, contents) in files {
            let md5 = http::md5_hex(contents);
            write_atomically(&content.join(pool_path(&md5)), &gzip(contents)).unwrap();
        }
        let path = content
            .join("packages")
            .join(format!("{}.sdp", http::md5_hex(&sdp)));
        write_atomically(&path, &sdp).unwrap();
        path
    }

    #[test]
    fn repos_and_versions_read_as_rapid_writes_them() {
        let repos = parse_repos(
            "byar,https://repos-cdn.beyondallreason.dev/byar,,\n\nbroken\nzk,https://repos.springrts.com/zk/,,\n",
        );
        assert_eq!(repos.len(), 2);
        assert_eq!(repos[1].name, "zk");
        assert!(repos[1].url.ends_with("springrts.com/zk"));

        let versions = parse_versions(concat!(
            "byar:test,3B34B33C9FA1378918274E65F5D2786A,,Beyond All Reason test-32159-bd98fc0\n",
            "sfc:stable,0123456789abcdef0123456789abcdef,rapid://sfcassets:1|Spring Features v1.9,Splinter, Faction 1\n",
            ",x,,y\n",
            "bare:tag,ffffffffffffffffffffffffffffffff\n",
        ));
        assert_eq!(versions.len(), 3);
        assert_eq!(versions[0].name, "Beyond All Reason test-32159-bd98fc0");
        assert_eq!(versions[0].md5, "3b34b33c9fa1378918274e65f5d2786a");
        assert!(versions[0].depends.is_empty());
        assert_eq!(versions[1].depends, ["sfcassets:1", "Spring Features v1.9"]);
        assert_eq!(versions[1].name, "Splinter, Faction 1");
        assert_eq!(versions[2].name, "bare:tag");
    }

    #[test]
    fn a_package_lists_its_files_and_their_pool_md5s() {
        let sdp = sdp_of(&[("modinfo.lua", b"return {}"), ("a/b.lua", b"x")]);
        let entries = parse_sdp(&sdp).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].name, "modinfo.lua");
        assert_eq!(entries[0].md5, http::md5_hex(b"return {}"));
        assert!(parse_sdp(b"").is_err());
        assert!(parse_sdp(&gzip(&[5, b'a'])).is_err());
    }

    #[test]
    fn pool_files_live_under_the_first_two_hex_digits() {
        let md5 = "0e1fdd12b278d691a9ed5097bc88ae22";
        assert_eq!(pool_path(md5), "pool/0e/1fdd12b278d691a9ed5097bc88ae22.gz");
        let repo = format!("{BAR_REPOS}/{BAR_REPO}/");
        assert!(pool_url(&repo, md5).ends_with("/byar/pool/0e/1fdd12b278d691a9ed5097bc88ae22.gz"));
        assert!(package_url(&repo, md5)
            .ends_with("/byar/packages/0e1fdd12b278d691a9ed5097bc88ae22.sdp"));
        assert!(!pool_url(&repo, md5).contains("byar//pool"));
    }

    #[test]
    fn only_beyond_all_reason_uses_its_own_server() {
        assert!(is_bar("Beyond All Reason test-32159-bd98fc0"));
        assert!(!is_bar("Beyond All Reasonable 1"));
        assert!(!is_bar("Zero-K v1.14.12.2"));
    }

    #[test]
    fn pruning_keeps_what_a_package_lists_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        let content = dir.path();
        install_fake(content, &[("modinfo.lua", b"kept")]);
        let orphan = http::md5_hex(b"orphan");
        write_atomically(&content.join(pool_path(&orphan)), &gzip(b"orphan")).unwrap();
        std::fs::write(content.join("pool").join("README"), b"not a pool file").unwrap();

        assert!(prune_pool(content) > 0);
        assert!(!content.join(pool_path(&orphan)).exists());
        assert!(content.join(pool_path(&http::md5_hex(b"kept"))).exists());
        assert!(content.join("pool").join("README").exists());
    }
}
