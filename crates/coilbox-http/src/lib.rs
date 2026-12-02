//! Every HTTP client in coilbox comes from [`builder`].
//!
//! reqwest 0.13 builds on aws-lc-rs and the operating system's certificate
//! store unless told otherwise. Coilbox uses ring everywhere and trusts the
//! webpki roots, as its lobby connections do, so each client gets that config
//! here. `clippy.toml` refuses `reqwest::Client::builder`, `Client::new` and
//! `reqwest::get` everywhere else, because with `rustls-no-provider` a client
//! built without this config panics when it is built.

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
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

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
