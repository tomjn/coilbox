//! Every HTTP client in coilbox comes from [`builder`].
//!
//! reqwest 0.13 builds on aws-lc-rs and the operating system's certificate
//! store unless told otherwise. Coilbox uses ring everywhere and trusts the
//! webpki roots, as its lobby connections do, so each client gets that config
//! here. `clippy.toml` refuses `reqwest::Client::builder`, `Client::new` and
//! `reqwest::get` everywhere else, because with `rustls-no-provider` a client
//! built without this config panics when it is built.
//!
//! [`plain_file_name`] is here too, because every crate that saves a download
//! uses it.

use std::sync::{Arc, OnceLock};

/// A client builder that speaks TLS through ring and trusts the webpki roots.
#[allow(clippy::disallowed_methods)]
pub fn builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder().tls_backend_preconfigured(tls_config().clone())
}

/// A client with reqwest's defaults apart from TLS.
pub fn client() -> Result<reqwest::Client, reqwest::Error> {
    builder().build()
}

/// Whether `name` is a plain name for a file or a folder on every platform, so
/// that joining it onto a folder names something in that folder.
///
/// It has no separators and no colon, and is not hidden. It does not end in a dot
/// or a space, which Windows drops, and is not one of Windows' device names, which
/// name a device in any folder and with any ending.
pub fn plain_file_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && !name.ends_with(['.', ' '])
        && !name.contains(|c: char| matches!(c, '/' | '\\' | ':') || c.is_control())
        && !is_device_name(name)
}

/// Whether Windows reads `name` as one of its devices. The list is from
/// "Naming Files, Paths, and Namespaces" in Microsoft's documentation, with
/// the two console names and the zero that older versions also take.
fn is_device_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name).trim_end();
    let stem = stem.to_ascii_uppercase();
    if matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) {
        return true;
    }
    let port = stem.strip_prefix("COM").or(stem.strip_prefix("LPT"));
    let mut number = port.unwrap_or_default().chars();
    matches!(
        number.next(),
        Some('0'..='9' | '\u{b9}' | '\u{b2}' | '\u{b3}')
    ) && number.next().is_none()
}

fn tls_config() -> &'static rustls::ClientConfig {
    static CONFIG: OnceLock<rustls::ClientConfig> = OnceLock::new();
    CONFIG.get_or_init(|| {
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let mut roots = rustls::RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        rustls::ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .expect("ring supports rustls's default protocol versions")
            .with_root_certificates(roots)
            .with_no_client_auth()
    })
}

#[cfg(test)]
mod tests {
    use super::plain_file_name;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn only_plain_names_are_joined_onto_a_folder() {
        for good in [
            "supreme_isthmus_v1.8.sd7",
            "Some Map (v2).sdz",
            "105.1.1-2511-g747f18b BAR105",
            "spring_bar_{BAR105}105.0-430-g2727993",
            "Комета.sd7",
            "console.sdz",
            "nullspace.sd7",
            "COM10.sdz",
            "com.sdz",
        ] {
            assert!(plain_file_name(good), "{good}");
        }
        for bad in [
            "",
            "..",
            ".hidden",
            " ",
            "a/b",
            "a\\b",
            "c:x",
            "a.",
            "a ",
            "a.sdz. ",
            "a\0",
            "a\nb",
            "a\u{85}b",
            "NUL",
            "nul.sdz",
            "Con",
            "aux.tar.gz",
            "prn .sd7",
            "COM1.sdz",
            "lpt9",
            "com\u{b2}.sdz",
            "CONIN$",
        ] {
            assert!(!plain_file_name(bad), "{bad:?}");
        }
    }

    #[test]
    fn builds_a_client() {
        super::client().expect("a client from the ring config");
    }

    #[tokio::test]
    async fn fetches_over_plain_http() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0u8; 1024];
            let _ = socket.read(&mut request).await.unwrap();
            socket
                .write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok")
                .await
                .unwrap();
        });

        let body = super::client()
            .unwrap()
            .get(format!("http://{addr}/"))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();

        assert_eq!(body, "ok");
        server.await.unwrap();
    }
}
