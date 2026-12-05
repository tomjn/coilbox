//! The runner's own HTTP: one client, and downloads that check what arrived.

use std::io::Write as _;
use std::path::Path;
use std::time::Duration;

use md5::Md5;
use sha2::{Digest, Sha256};

/// What every request says it is.
pub const USER_AGENT: &str = concat!("coilbox-runner/", env!("CARGO_PKG_VERSION"));

/// How long a connection may take to open. The hub client's value.
const CONNECT_TIMEOUT: Duration = coilbox_hub_client::HTTP_TIMEOUT;

/// How long a download may go without a byte arriving. A choice: long enough
/// for a slow mirror, short enough that a dead one is given up on.
const READ_TIMEOUT: Duration = Duration::from_secs(120);

/// The runner's client, built as every coilbox client is.
pub fn client() -> Result<reqwest::Client, String> {
    coilbox_http::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT)
        .build()
        .map_err(|e| format!("could not build an HTTP client: {e}"))
}

/// What a download must be. Each check that is set must pass.
#[derive(Debug, Default, Clone)]
pub struct Expect<'a> {
    pub size: Option<u64>,
    pub sha256: Option<&'a str>,
    pub md5: Option<&'a str>,
}

/// GET `url` and answer the body, refusing a status that is not a success.
pub async fn get_bytes(client: &reqwest::Client, url: &str) -> Result<Vec<u8>, String> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("{url}: {e}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("{url} answered {status}"));
    }
    response
        .bytes()
        .await
        .map(|b| b.to_vec())
        .map_err(|e| format!("{url}: {e}"))
}

/// GET `url` into `dest`, checking it against `expect`. The file is written
/// beside `dest` under another name and renamed when it passes, so `dest` only
/// ever holds a whole, checked file.
pub async fn download(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    expect: &Expect<'_>,
) -> Result<u64, String> {
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("could not create {}: {e}", parent.display()))?;
    }
    let part = dest.with_file_name(format!(
        ".{}.part",
        dest.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("download")
    ));
    let result = fetch_into(client, url, &part, expect).await;
    match result {
        Ok(size) => {
            std::fs::rename(&part, dest).map_err(|e| {
                let _ = std::fs::remove_file(&part);
                format!("could not move the download to {}: {e}", dest.display())
            })?;
            Ok(size)
        }
        Err(e) => {
            let _ = std::fs::remove_file(&part);
            Err(e)
        }
    }
}

async fn fetch_into(
    client: &reqwest::Client,
    url: &str,
    part: &Path,
    expect: &Expect<'_>,
) -> Result<u64, String> {
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("{url}: {e}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("{url} answered {status}"));
    }
    let mut file = std::fs::File::create(part)
        .map_err(|e| format!("could not write {}: {e}", part.display()))?;
    let mut sha = Sha256::new();
    let mut md5 = Md5::new();
    let mut size = 0u64;
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("{url}: {e}"))? {
        size += chunk.len() as u64;
        if expect.size.is_some_and(|want| size > want) {
            return Err(format!(
                "{url} sent more than the {} bytes expected",
                expect.size.unwrap_or(0)
            ));
        }
        sha.update(&chunk);
        md5.update(&chunk);
        file.write_all(&chunk)
            .map_err(|e| format!("could not write {}: {e}", part.display()))?;
    }
    file.sync_all()
        .map_err(|e| format!("could not write {}: {e}", part.display()))?;
    check(
        url,
        size,
        &hex(&sha.finalize()),
        &hex(&md5.finalize()),
        expect,
    )?;
    Ok(size)
}

/// Whether a download's size and hashes are the ones expected.
pub fn check(
    url: &str,
    size: u64,
    sha256: &str,
    md5: &str,
    expect: &Expect<'_>,
) -> Result<(), String> {
    if let Some(want) = expect.size {
        if size != want {
            return Err(format!("{url} was {size} bytes, not {want}"));
        }
    }
    if let Some(want) = expect.sha256 {
        if !sha256.eq_ignore_ascii_case(want.trim()) {
            return Err(format!("{url} has SHA-256 {sha256}, not {want}"));
        }
    }
    if let Some(want) = expect.md5 {
        if !md5.eq_ignore_ascii_case(want.trim()) {
            return Err(format!("{url} has MD5 {md5}, not {want}"));
        }
    }
    Ok(())
}

/// Lower case hex.
pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The MD5 of `bytes`, as lower case hex.
pub fn md5_hex(bytes: &[u8]) -> String {
    hex(&Md5::digest(bytes))
}

/// `text` made safe to put in a query string.
pub fn query_value(text: &str) -> String {
    url::form_urlencoded::byte_serialize(text.as_bytes()).collect()
}

/// Whether `name` is a plain file name, safe to join onto a folder: no folder
/// separators, not empty, and not hidden or a parent reference.
pub fn plain_file_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && !name.contains(['/', '\\', '\0'])
        && !name.contains(':')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_download_must_match_every_check_given() {
        let sha = hex(&Sha256::digest(b"abc"));
        let md5 = md5_hex(b"abc");
        assert_eq!(md5, "900150983cd24fb0d6963f7d28e17f72");
        let all = Expect {
            size: Some(3),
            sha256: Some(&sha),
            md5: Some(&md5),
        };
        assert!(check("u", 3, &sha, &md5, &all).is_ok());
        assert!(check("u", 4, &sha, &md5, &all).is_err());
        assert!(check("u", 3, "00", &md5, &all).is_err());
        assert!(check("u", 3, &sha, "00", &all).is_err());
        assert!(check("u", 9, "00", "00", &Expect::default()).is_ok());
    }

    #[test]
    fn only_plain_names_are_joined_onto_a_folder() {
        assert!(plain_file_name("supreme_isthmus_v1.8.sd7"));
        for bad in ["", "..", ".hidden", "a/b", "a\\b", "c:x"] {
            assert!(!plain_file_name(bad), "{bad}");
        }
    }

    #[test]
    fn the_user_agent_names_the_runner_and_its_version() {
        assert!(USER_AGENT.starts_with("coilbox-runner/"));
        assert_eq!(query_value("Supreme Isthmus v1.8"), "Supreme+Isthmus+v1.8");
    }
}
