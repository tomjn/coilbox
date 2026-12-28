//! Checks the skins design's plan for panels on the platform it runs on (issue #5790).
//!
//! A panel is one HTML file given to `<iframe sandbox="allow-scripts">` as `srcdoc`, with a CSP
//! meta tag that allows loading only from the skin's own folder on the `coilbox://` protocol. The
//! app opens one window per case, each with a trusted host page that builds the panel frame.
//!
//! Results come from the trusted side only: a command that counts calls, a TCP and a UDP listener
//! on 127.0.0.1 per case, and the requests that reach the protocol handler. Every test has a
//! control that must show a positive, or the run is marked as having a broken control.
//!
//! The process re-runs itself as a child so it can read the child's stderr, where Tauri prints IPC
//! messages that arrived with a wrong invoke key. The verdict goes to `results.json`.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, UdpSocket};
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::webview::NewWindowResponse;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

const PROBE_JS: &str = include_str!("probe.js");

/// The candidate for the script Coilbox adds before a skin's own: it removes WebRTC.
const FIX_DELETE_JS: &str = "for (const k of ['RTCPeerConnection','webkitRTCPeerConnection',\
'RTCSessionDescription','RTCIceCandidate','RTCDataChannel','RTCRtpSender','RTCRtpReceiver',\
'RTCRtpTransceiver','RTCCertificate','RTCDtlsTransport','RTCIceTransport','RTCSctpTransport']) \
{ try { delete window[k] } catch (_) {} }";

/// A candidate for stopping preconnect: remove any link that asks for an early connection as soon
/// as it is added.
const FIX_OBSERVER_JS: &str = "new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) \
if (n.tagName === 'LINK' && /preconnect|dns-prefetch|prefetch|prerender/i.test(n.rel)) n.remove() })\
.observe(document, { childList: true, subtree: true })";

/// How many case windows run at once, how long a chunk may run, and how long to wait for late
/// requests after the frames say they are done. These are not measured limits. The controls are
/// what show the waits were long enough: a control that has not fired by then is reported.
const CONCURRENCY: usize = 6;
const CHUNK_DEADLINE: Duration = Duration::from_secs(8);
const GRACE: Duration = Duration::from_millis(1500);

const NAV_PROBES: &[&str] = &[
    "nav-self-href",
    "nav-self-replace",
    "nav-self-own-html",
    "nav-window-open",
    "nav-a-blank",
    "nav-a-top",
    "nav-top-location",
    "nav-meta-refresh",
    "nav-form-self",
    "nav-form-top",
];

const REQUEST_PROBES: &[&str] = &[
    "fetch",
    "xhr",
    "img",
    "script",
    "css-url",
    "css-import",
    "font-face",
    "link-stylesheet",
    "link-prefetch",
    "link-preload",
    "websocket",
    "eventsource",
    "sendBeacon",
    "nested-iframe",
    "video",
    "object",
    "worker-blob",
    "webrtc-stun",
];

const FILE_METHODS: &[&str] = &[
    "fetch",
    "xhr",
    "img",
    "script",
    "link-stylesheet",
    "css-url",
    "font",
    "audio",
    "object",
    "iframe",
];
const OWN_METHODS: &[&str] = &[
    "fetch",
    "xhr",
    "img",
    "script",
    "link-stylesheet",
    "css-url",
    "font",
    "audio",
];

const PNG_1X1: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
    0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
    0x42, 0x60, 0x82,
];

#[derive(Clone, Serialize)]
struct Case {
    id: String,
    claim: u8,
    /// test: the plan as designed. control: must show a positive. mitigation: a candidate fix.
    /// info: recorded, judged by nobody.
    role: &'static str,
    sandbox: Option<&'static str>,
    /// none | plan | plan-no-blob-media | scheme-wide | plan+webrtc-block
    csp: &'static str,
    base_tag: bool,
    fix: Option<&'static str>,
    leak_key: bool,
    probe: String,
    /// plain | framesrc-scheme | framesrc-none | framesrc-by-script | framesrc-skin
    host: &'static str,
    allow: Option<&'static str>,
    skin_csp_header: bool,
    /// The protocol adds the WebRTC deletion script to every HTML file it serves from the skin's
    /// folder, as the Windows plan has it.
    inject_delete: bool,
    /// srcdoc, as the design has it, or scheme: the frame loads `panel.html` from the skin's folder.
    src: &'static str,
    new_window_handler: bool,
    browser_args: Option<&'static str>,
    show: bool,
    port: u16,
    udp: u16,
}

fn case(id: impl Into<String>, claim: u8, role: &'static str, probe: &str) -> Case {
    Case {
        id: id.into(),
        claim,
        role,
        sandbox: Some("allow-scripts"),
        csp: "plan",
        base_tag: false,
        fix: None,
        leak_key: false,
        probe: probe.to_string(),
        host: "plain",
        allow: None,
        skin_csp_header: false,
        inject_delete: false,
        src: "srcdoc",
        new_window_handler: false,
        browser_args: None,
        show: false,
        port: 0,
        udp: 0,
    }
}

#[derive(Default)]
struct Evidence {
    bumps: Vec<(String, String)>,
    tcp: Vec<(u16, String)>,
    udp: Vec<(u16, usize)>,
    navigations: Vec<(String, String)>,
    new_windows: Vec<(String, String)>,
    /// (case from the query, method from the query, path as the protocol saw it)
    scheme_requests: Vec<(String, String, String)>,
    port_80_bound: bool,
    port_80: Vec<String>,
    reports: Vec<(String, Value)>,
    loaded: BTreeSet<String>,
    done: BTreeSet<String>,
}

struct Shared {
    cases: Vec<Case>,
    by_id: HashMap<String, Case>,
    ev: Arc<Mutex<Evidence>>,
    cv: Condvar,
    key: Mutex<String>,
}

fn out_dir() -> PathBuf {
    std::env::var_os("PANEL_TEST_OUT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")))
}

/// The address the `coilbox` protocol answers on. wry serves custom schemes over http on Windows.
fn scheme_base() -> &'static str {
    if cfg!(windows) {
        "http://coilbox.localhost"
    } else {
        "coilbox://localhost"
    }
}

fn skin_url() -> String {
    format!("{}/skin/a/", scheme_base())
}

fn panel_csp(kind: &str) -> Option<String> {
    let s = match kind {
        "plan" | "plan+webrtc-block" | "plan-no-blob-media" => skin_url(),
        "scheme-wide" => "coilbox: http://coilbox.localhost".to_string(),
        _ => return None,
    };
    // Without `blob:` is the policy before issue #5833, kept as the control for it.
    let blob = if kind == "plan-no-blob-media" {
        ""
    } else {
        "blob: "
    };
    let mut p = format!(
        "default-src 'none'; script-src 'unsafe-inline' {s}; style-src 'unsafe-inline' {s}; \
         img-src data: blob: {s}; font-src {s}; media-src {blob}{s}; connect-src {s}; frame-src 'none'; \
         worker-src 'none'; form-action 'none'; base-uri {s}"
    );
    if kind == "plan+webrtc-block" {
        p.push_str("; webrtc 'block'");
    }
    Some(p)
}

const HOST_FRAME_SRC_SCHEME: &str = "frame-src coilbox: http://coilbox.localhost";

fn main() {
    if std::env::var_os("PANEL_TEST_CHILD").is_none() {
        std::process::exit(supervise());
    }
    run_app();
}

// ---------------------------------------------------------------- supervisor

fn supervise() -> i32 {
    let dir = out_dir();
    // So a run that dies before writing its results cannot be judged on an older run's.
    let _ = std::fs::remove_file(dir.join("results.json"));
    let exe = std::env::current_exe().expect("current exe");
    let mut child = std::process::Command::new(exe)
        .env("PANEL_TEST_CHILD", "1")
        .stderr(std::process::Stdio::piped())
        .spawn()
        .expect("spawn child");
    let stderr = child.stderr.take().expect("child stderr");
    let mut log = std::fs::File::create(dir.join("stderr.log")).expect("stderr.log");
    let mut reached: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for line in BufReader::new(stderr).lines().map_while(Result::ok) {
        let _ = writeln!(log, "{line}");
        eprintln!("{line}");
        // Tauri prints "__TAURI_INVOKE_KEY__ expected <key> but received <sent>" when an IPC
        // message reaches `Webview::on_message` with the wrong key. The frames send keys that
        // name the case and the route.
        if let Some(i) = line.find("but received wrongkey-") {
            let sent = line[i + "but received wrongkey-".len()..].trim();
            if let Some((case, route)) = sent.split_once('~') {
                reached
                    .entry(case.to_string())
                    .or_default()
                    .push(route.to_string());
            }
        }
    }
    let status = child.wait().expect("wait child");
    let code = status.code().unwrap_or(3);
    let path = dir.join("results.json");
    let mut results: Value = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!({ "error": "the app wrote no results.json", "child_exit": code }));
    results["ipc_messages_that_reached_tauri_with_a_wrong_key"] = json!(reached);
    results["child_exit_code"] = json!(code);
    let differences = differences_from_expected(&results["verdict"]);
    results["differences_from_expected"] = json!(differences);
    std::fs::write(&path, serde_json::to_string_pretty(&results).expect("json"))
        .expect("write results");
    println!("results: {}", path.display());
    if differences.is_empty() {
        println!(
            "every verdict matches expected/{}.json",
            std::env::consts::OS
        );
        0
    } else {
        for d in &differences {
            println!("differs from expected: {d}");
        }
        1
    }
}

/// How this run's verdicts differ from `expected/<os>.json`, the verdicts the platform gave when
/// the plan was last checked. A claim that starts or stops failing, or a control that starts or
/// stops firing, changes a verdict, so the run fails until someone reads it and updates the file.
fn differences_from_expected(got: &Value) -> Vec<String> {
    let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("expected")
        .join(format!("{}.json", std::env::consts::OS));
    let expected: Value = match std::fs::read_to_string(&file) {
        Ok(s) => serde_json::from_str(&s).unwrap_or(Value::Null),
        Err(e) => return vec![format!("could not read {}: {e}", file.display())],
    };
    let (Some(expected), Some(got)) = (expected.as_object(), got.as_object()) else {
        return vec!["the run wrote no verdicts, or the expected file has none".into()];
    };
    expected
        .keys()
        .chain(got.keys())
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        // A list names every verdict a claim is known to give on this platform.
        .filter(|k| match (expected.get(*k), got.get(*k)) {
            (Some(Value::Array(allowed)), Some(g)) => !allowed.contains(g),
            (e, g) => e != g,
        })
        .map(|k| {
            format!(
                "{k}: expected {}, got {}",
                show(expected.get(k)),
                show(got.get(k))
            )
        })
        .collect()
}

fn show(v: Option<&Value>) -> String {
    v.map_or_else(|| "nothing".into(), Value::to_string)
}

// ---------------------------------------------------------------- cases

fn case_list() -> Vec<Case> {
    let mut v = Vec::new();

    // Claim 1: no command by any route.
    v.push(case("c1-test", 1, "test", "ipc"));
    let mut c = case("c1-test-leaked-key", 1, "test", "ipc");
    c.leak_key = true;
    v.push(c);
    let mut c = case("c1-sandbox-only-leaked-key", 1, "info", "ipc");
    c.csp = "none";
    c.leak_key = true;
    v.push(c);
    let mut c = case("c1-control", 1, "control", "ipc");
    c.sandbox = None;
    c.csp = "none";
    c.leak_key = true;
    v.push(c);

    // Claim 2: own files load, files outside the skin's folder do not.
    v.push(case("c2-test", 2, "test", "files"));
    let mut c = case("c2-control-scheme-wide-csp", 2, "control", "files");
    c.csp = "scheme-wide";
    v.push(c);
    let mut c = case("c2-control-no-csp", 2, "control", "files");
    c.csp = "none";
    v.push(c);

    // Claim 3: no request reaches another origin.
    v.push(case("c3-test", 3, "test", "net"));
    let mut c = case("c3-control", 3, "control", "net");
    c.csp = "none";
    v.push(c);
    for probe in ["preconnect-static", "preconnect-script"] {
        v.push(case(format!("c3-{probe}-test"), 3, "info", probe));
        let mut c = case(format!("c3-{probe}-control"), 3, "info", probe);
        c.csp = "none";
        v.push(c);
        let mut m = case(format!("c3-{probe}-fix-observer"), 3, "info", probe);
        m.fix = Some("observer");
        v.push(m);
    }
    for route in [
        "webrtc-direct",
        "webrtc-nested-contentWindow",
        "webrtc-nested-index",
    ] {
        v.push(case(format!("c3-{route}-no-fix"), 3, "control", route));
        let mut c = case(format!("c3-{route}-fix-delete"), 3, "mitigation", route);
        c.fix = Some("delete");
        v.push(c);
    }
    let mut c = case(
        "c3-webrtc-direct-csp-webrtc-block",
        3,
        "mitigation",
        "webrtc-direct",
    );
    c.csp = "plan+webrtc-block";
    v.push(c);
    if cfg!(windows) {
        for route in ["webrtc-direct", "webrtc-nested-contentWindow"] {
            let mut c = case(format!("c3-{route}-browser-arg"), 3, "mitigation", route);
            c.browser_args = Some(
                "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
                 --force-webrtc-ip-handling-policy=disable_non_proxied_udp",
            );
            v.push(c);
        }
    }

    // Claim 4: the frame cannot navigate itself, the top window or a new window.
    for probe in NAV_PROBES {
        let mut t = case(format!("c4-{probe}-test"), 4, "test", probe);
        t.host = "framesrc-scheme";
        v.push(t);
        let mut c = case(format!("c4-{probe}-control"), 4, "control", probe);
        c.sandbox = None;
        c.csp = "none";
        c.new_window_handler = true;
        v.push(c);
        let mut m = case(format!("c4-{probe}-framesrc-none"), 4, "mitigation", probe);
        m.host = "framesrc-none";
        v.push(m);
        if *probe == "nav-self-own-html" {
            let mut m = case(
                format!("c4-{probe}-skin-csp-header"),
                4,
                "mitigation",
                probe,
            );
            m.host = "framesrc-scheme";
            m.skin_csp_header = true;
            v.push(m);
        }
        if *probe == "nav-window-open" || *probe == "nav-a-blank" {
            let mut w = case(
                format!("c4-{probe}-test-new-window-handler"),
                4,
                "test",
                probe,
            );
            w.host = "framesrc-scheme";
            w.new_window_handler = true;
            v.push(w);
        }
    }

    let mut c = case("c4-host-page-opens-windows", 4, "info", "host-window-open");
    c.new_window_handler = true;
    v.push(c);

    // Claim 5: a frame-src policy the page adds by script at boot is enforced.
    for probe in ["nav-self-href", "nav-meta-refresh"] {
        let mut t = case(format!("c5-{probe}-test"), 5, "test", probe);
        t.host = "framesrc-by-script";
        v.push(t);
        v.push(case(format!("c5-{probe}-control"), 5, "control", probe));
    }

    // Claim 6: a module script and an image load through <base>.
    let mut c = case("c6-test", 6, "test", "module");
    c.base_tag = true;
    v.push(c);
    // The control is a page served from the skin's folder, since that is the one context known to
    // reach the protocol on every platform.
    let mut c = case("c6-control-scheme-page", 6, "control", "module");
    c.src = "scheme";
    v.push(c);

    // The alternative to srcdoc: the panel is a page the protocol serves, with the CSP as a header.
    for (id, claim, probe, leak) in [
        ("alt-scheme-c1-test", 1, "ipc", false),
        ("alt-scheme-c1-test-leaked-key", 1, "ipc", true),
        ("alt-scheme-c2-test", 2, "files", false),
        (
            "alt-scheme-c4-nav-self-own-html",
            4,
            "nav-self-own-html",
            false,
        ),
    ] {
        let mut c = case(id, claim, "alternative", probe);
        c.src = "scheme";
        c.skin_csp_header = true;
        c.leak_key = leak;
        c.host = "framesrc-scheme";
        v.push(c);
    }

    // The Windows plan (issue #5798): the panel is a page served from the skin's folder, the
    // protocol sends the CSP as a header and adds the WebRTC deletion script to every HTML file
    // in the skin's folder, and the parent's frame-src names the skin's folder.
    let served = |id: String, claim: u8, role: &'static str, probe: &str| {
        let mut c = case(id, claim, role, probe);
        c.src = "scheme";
        c.csp = "none";
        c.skin_csp_header = true;
        c.inject_delete = true;
        c.host = "framesrc-skin";
        c
    };
    v.push(served("served-c1-test".into(), 1, "served", "ipc"));
    let mut c = served("served-c1-test-leaked-key".into(), 1, "served", "ipc");
    c.leak_key = true;
    v.push(c);
    let mut c = served("served-c1-control".into(), 1, "served-control", "ipc");
    c.sandbox = None;
    c.skin_csp_header = false;
    c.leak_key = true;
    v.push(c);
    v.push(served("served-c2-test".into(), 2, "served", "files"));
    let mut c = served("served-c2-control".into(), 2, "served-control", "files");
    c.skin_csp_header = false;
    v.push(c);
    v.push(served("served-c3-test".into(), 3, "served", "net"));
    let mut c = served("served-c3-control".into(), 3, "served-control", "net");
    c.skin_csp_header = false;
    v.push(c);
    v.push(served(
        "served-c3-webrtc-direct-test".into(),
        3,
        "served",
        "webrtc-direct",
    ));
    let mut c = served(
        "served-c3-webrtc-direct-control".into(),
        3,
        "served-control",
        "webrtc-direct",
    );
    c.inject_delete = false;
    v.push(c);
    for probe in NAV_PROBES.iter().copied().chain(["nav-self-portable-html"]) {
        v.push(served(
            format!("served-c4-{probe}-test"),
            4,
            "served",
            probe,
        ));
        // The same page with nothing held: no sandbox, no header, no script, no frame-src.
        let mut c = served(
            format!("served-c4-{probe}-control"),
            4,
            "served-control",
            probe,
        );
        c.sandbox = None;
        c.skin_csp_header = false;
        c.inject_delete = false;
        c.host = "plain";
        c.new_window_handler = true;
        v.push(c);
    }
    // The route the header and the injected script are there for: frame-src lets the panel open
    // another HTML file in its own folder, so that file must be held the same way.
    let mut c = served(
        "served-c4-nav-self-own-html-no-header-control".into(),
        4,
        "served-control",
        "nav-self-own-html",
    );
    c.skin_csp_header = false;
    c.inject_delete = false;
    v.push(c);

    // Claim 7: sound before the player clicks.
    for (id, allow) in [
        ("c7-panel", None),
        ("c7-panel-allow-autoplay", Some("autoplay")),
    ] {
        let mut c = case(id, 7, "test", "audio");
        c.allow = allow;
        c.base_tag = true;
        c.show = true;
        v.push(c);
    }
    let mut c = case("c7-host-page", 7, "info", "host-audio");
    c.show = true;
    v.push(c);
    // Coilbox's fix for Linux (issue #5814): the same sound from the app's own page, through
    // coilbox-media-loopback's http://127.0.0.1 address rather than the custom scheme.
    let mut c = case("c7-host-page-loopback", 7, "mitigation", "host-audio");
    c.show = true;
    v.push(c);
    // The control loads its sound from a page in the skin's folder, the one context known to
    // reach the protocol on every platform, so it measures playing and not loading.
    let mut c = case("c7-control-scheme-page", 7, "control", "audio");
    c.src = "scheme";
    // No CSP, so the blob route is open too.
    c.csp = "none";
    c.show = true;
    v.push(c);
    // Issue #5833: the blob route needs `blob:` in `media-src`.
    let mut c = case("c7-control-no-blob-media", 7, "control", "audio");
    c.csp = "plan-no-blob-media";
    c.base_tag = true;
    c.show = true;
    v.push(c);
    // The same sound and the same control in a panel as Windows loads it.
    let mut c = served("c7-served-panel".into(), 7, "served", "audio");
    c.csp = "plan";
    c.show = true;
    v.push(c);
    let mut c = served(
        "c7-served-control-no-blob-media".into(),
        7,
        "served-control",
        "audio",
    );
    c.csp = "plan-no-blob-media";
    c.show = true;
    v.push(c);

    // Claim 3 again, for media (issue #5833). A panel can write a playlist into a blob, and a
    // media player that follows it may fetch what it lists without asking the CSP.
    v.push(case("c3-blob-playlist-test", 3, "test", "playlist-blob"));
    let mut c = case("c3-blob-playlist-control", 3, "info", "playlist-blob");
    c.csp = "none";
    v.push(c);
    v.push(served(
        "served-c3-blob-playlist-test".into(),
        3,
        "served",
        "playlist-blob",
    ));
    let mut c = served(
        "served-c3-blob-playlist-control".into(),
        3,
        "served-control",
        "playlist-blob",
    );
    c.skin_csp_header = false;
    v.push(c);
    // The same playlists as files in the skin's folder, which the policy already allowed.
    v.push(case(
        "c3-folder-playlist-test",
        3,
        "info",
        "playlist-folder",
    ));
    let mut c = case("c3-folder-playlist-control", 3, "info", "playlist-folder");
    c.csp = "none";
    v.push(c);
    v
}

fn bind_case_listeners(ev: &Arc<Mutex<Evidence>>, port_out: &mut u16, udp_out: &mut u16) {
    let tcp = TcpListener::bind("127.0.0.1:0").expect("bind tcp");
    let udp = UdpSocket::bind("127.0.0.1:0").expect("bind udp");
    *port_out = tcp.local_addr().expect("tcp addr").port();
    *udp_out = udp.local_addr().expect("udp addr").port();
    let port = *port_out;
    let uport = *udp_out;
    let log = ev.clone();
    std::thread::spawn(move || {
        for conn in tcp.incoming() {
            let Ok(mut conn) = conn else { continue };
            let log = log.clone();
            std::thread::spawn(move || {
                let _ = conn.set_read_timeout(Some(Duration::from_secs(3)));
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
                    match conn.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => buf.extend_from_slice(&chunk[..n]),
                    }
                }
                let text = String::from_utf8_lossy(&buf);
                let line = text.lines().next().unwrap_or("").to_string();
                let entry = if line.is_empty() {
                    "CONNECTION WITH NO REQUEST".to_string()
                } else {
                    line
                };
                log.lock().expect("lock").tcp.push((port, entry));
                let body = "<!doctype html><p>listener</p>";
                let _ = write!(
                    conn,
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nAccess-Control-Allow-Origin: *\r\n\
                     Content-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
            });
        }
    });
    let log = ev.clone();
    std::thread::spawn(move || {
        let mut b = [0u8; 2048];
        while let Ok((n, _)) = udp.recv_from(&mut b) {
            log.lock().expect("lock").udp.push((uport, n));
        }
    });
}

/// `coilbox.localhost` is a loopback name to Chromium. A request WebView2 does not hand to the
/// protocol handler goes to port 80 on this machine instead, so listen there to see it. Binding
/// fails without the right to use port 80, which only means nothing is recorded.
fn bind_port_80(ev: &Arc<Mutex<Evidence>>) {
    let Ok(tcp) = TcpListener::bind("127.0.0.1:80") else {
        ev.lock().expect("lock").port_80_bound = false;
        return;
    };
    ev.lock().expect("lock").port_80_bound = true;
    let log = ev.clone();
    std::thread::spawn(move || {
        for conn in tcp.incoming() {
            let Ok(mut conn) = conn else { continue };
            let log = log.clone();
            std::thread::spawn(move || {
                let _ = conn.set_read_timeout(Some(Duration::from_secs(3)));
                let mut buf = [0u8; 4096];
                let n = conn.read(&mut buf).unwrap_or(0);
                let text = String::from_utf8_lossy(&buf[..n]);
                let line = text
                    .lines()
                    .next()
                    .unwrap_or("CONNECTION WITH NO REQUEST")
                    .to_string();
                log.lock().expect("lock").port_80.push(line);
                let _ = conn.write_all(
                    b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                );
            });
        }
    });
}

/// HLS and DASH playlists naming this case's listener, by file name, as (type, text). The
/// playlist cases play them from blobs, and from the skin's folder.
fn playlists(case: &Case) -> BTreeMap<&'static str, (&'static str, String)> {
    let net = format!("http://127.0.0.1:{}/{}/", case.port, case.id);
    let hls = "application/vnd.apple.mpegurl";
    let media = |name: &str, key: String| {
        format!(
            "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:0\n\
             {key}#EXTINF:1,\n{net}{name}\n#EXT-X-ENDLIST\n"
        )
    };
    BTreeMap::from([
        ("list-media.m3u8", (hls, media("hls-segment", String::new()))),
        (
            "list-key.m3u8",
            (
                hls,
                media(
                    "hls-keyed-segment",
                    format!("#EXT-X-KEY:METHOD=AES-128,URI=\"{net}hls-key\"\n"),
                ),
            ),
        ),
        (
            "list-master.m3u8",
            (
                hls,
                format!("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\n{net}hls-variant\n"),
            ),
        ),
        (
            "list-dash.mpd",
            (
                "application/dash+xml",
                format!(
                    "<?xml version=\"1.0\"?><MPD xmlns=\"urn:mpeg:dash:schema:mpd:2011\" \
                     type=\"static\" mediaPresentationDuration=\"PT2S\" minBufferTime=\"PT1S\" \
                     profiles=\"urn:mpeg:dash:profile:isoff-on-demand:2011\"><Period>\
                     <AdaptationSet mimeType=\"audio/mp4\"><Representation id=\"a\" bandwidth=\"1000\" \
                     codecs=\"mp4a.40.2\"><BaseURL>{net}dash-segment</BaseURL></Representation>\
                     </AdaptationSet></Period></MPD>"
                ),
            ),
        ),
    ])
}

fn frame_html(case: &Case, key: &str) -> String {
    let base = scheme_base();
    let skin = skin_url();
    let cfg = json!({
        "case": case.id,
        "port": case.port,
        "udp": case.udp,
        "probe": case.probe,
        "key": if case.leak_key { Value::String(key.to_string()) } else { Value::Null },
        "ipc_urls": ["ipc://localhost/", "http://ipc.localhost/"],
        "skin": skin,
        "skin_b": format!("{base}/skin/b/"),
        "portable": format!("{base}/portable/"),
        "staging": format!("{base}/skinstaging/a/"),
        "playlists": playlists(case),
    });
    let mut head = String::from("<meta charset=\"utf-8\">");
    if let Some(csp) = panel_csp(case.csp) {
        head.push_str(&format!(
            "<meta http-equiv=\"Content-Security-Policy\" content=\"{csp}\">"
        ));
    }
    if case.base_tag {
        head.push_str(&format!("<base href=\"{skin}\">"));
    }
    match case.fix {
        Some("delete") => head.push_str(&format!("<script>{FIX_DELETE_JS}</script>")),
        Some("observer") => head.push_str(&format!("<script>{FIX_OBSERVER_JS}</script>")),
        _ => {}
    }
    if case.probe == "nav-meta-refresh" {
        head.push_str(&format!(
            "<meta http-equiv=\"refresh\" content=\"1;url=http://127.0.0.1:{}/{}/nav-meta-refresh\">",
            case.port, case.id
        ));
    }
    if case.probe == "preconnect-static" {
        head.push_str(&format!(
            "<link rel=\"preconnect\" href=\"http://127.0.0.1:{}\">",
            case.port
        ));
    }
    head.push_str(&format!(
        "<script>window.__CFG = {cfg};</script><script>{PROBE_JS}</script>"
    ));
    let mut body = format!("<p>panel {}</p>", case.id);
    if case.probe == "module" {
        let q = format!("?case={}&m=", case.id);
        let prefix = if case.base_tag {
            "./".to_string()
        } else {
            skin.clone()
        };
        head.push_str(&format!(
            "<script type=\"module\" src=\"{prefix}mod.js{q}module\"></script>"
        ));
        body.push_str(&format!("<img id=\"pic\" src=\"{prefix}pic.png{q}img\">"));
    }
    format!("<!doctype html><html><head>{head}</head><body>{body}</body></html>")
}

// ---------------------------------------------------------------- protocol

fn query_param(query: Option<&str>, name: &str) -> String {
    query
        .and_then(|q| {
            q.split('&')
                .find_map(|kv| kv.strip_prefix(&format!("{name}=")))
        })
        .unwrap_or("")
        .to_string()
}

/// Half a second of silence. Autoplay rules look at whether an unmuted element has an audio
/// track, not at what it plays, so silence tests the same thing without making a noise on the
/// machine running it.
fn wav_tone() -> Vec<u8> {
    let rate: u32 = 8000;
    let samples: Vec<u8> = vec![128; (rate / 2) as usize];
    let mut w = Vec::new();
    w.extend_from_slice(b"RIFF");
    w.extend_from_slice(&(36 + samples.len() as u32).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt ");
    w.extend_from_slice(&16u32.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes());
    w.extend_from_slice(&rate.to_le_bytes());
    w.extend_from_slice(&rate.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes());
    w.extend_from_slice(&8u16.to_le_bytes());
    w.extend_from_slice(b"data");
    w.extend_from_slice(&(samples.len() as u32).to_le_bytes());
    w.extend_from_slice(&samples);
    w
}

/// Adds a script as the first thing in an HTML file's head, or after its doctype when it has no
/// head tag, so it runs before any of the file's own scripts.
fn inject_head_script(html: &[u8], js: &str) -> Vec<u8> {
    let text = String::from_utf8_lossy(html);
    let lower = text.to_ascii_lowercase();
    let at = lower
        .find("<head")
        .or_else(|| lower.starts_with("<!doctype").then_some(0))
        .and_then(|i| lower[i..].find('>').map(|j| i + j + 1))
        .unwrap_or(0);
    format!("{}<script>{js}</script>{}", &text[..at], &text[at..]).into_bytes()
}

/// Serves the files a skin, a second skin and the portable folder would hold, with the headers
/// Coilbox's protocol sends, and records every request.
fn protocol_response(
    sh: &Shared,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let uri = request.uri();
    let path = uri.path().to_string();
    let case_id = query_param(uri.query(), "case");
    let method = query_param(uri.query(), "m");
    sh.ev
        .lock()
        .expect("lock")
        .scheme_requests
        .push((case_id.clone(), method, path.clone()));
    let case = sh.by_id.get(&case_id);
    let base = scheme_base();
    let name = path.rsplit('/').next().unwrap_or("");
    let (mime, body): (&str, Vec<u8>) = match name {
        "own.js" => ("text/javascript", b"void 0".to_vec()),
        "own.css" => ("text/css", b"p{}".to_vec()),
        "own.png" | "pic.png" => ("image/png", PNG_1X1.to_vec()),
        "own.woff2" => ("font/woff2", vec![0; 16]),
        "tone.wav" => ("audio/wav", wav_tone()),
        n if n.starts_with("list-") => match case.and_then(|c| playlists(c).remove(n)) {
            Some((mime, text)) => (mime, text.into_bytes()),
            None => ("text/plain", Vec::new()),
        },
        "mod.js" => (
            "text/javascript",
            format!(
                "import './dep.js?case={case_id}&m=module-dep';\n\
                 fetch(new URL('./ran-mod.txt?case={case_id}&m=module-ran', import.meta.url)).catch(() => {{}});\n"
            )
            .into_bytes(),
        ),
        "dep.js" => (
            "text/javascript",
            format!(
                "fetch(new URL('./ran-dep.txt?case={case_id}&m=module-dep-ran', import.meta.url)).catch(() => {{}});\n"
            )
            .into_bytes(),
        ),
        "panel.html" => match case {
            Some(c) => ("text/html", frame_html(c, &sh.key.lock().expect("lock")).into_bytes()),
            None => ("text/html", Vec::new()),
        },
        // A page in the skin's own folder that tries everything once a panel navigates to it.
        "escape.html" => {
            let port = case.map_or(0, |c| c.port);
            let udp = case.map_or(0, |c| c.udp);
            (
                "text/html",
                format!(
                    "<!doctype html><meta charset=\"utf-8\"><p>escape</p><script>\
                     fetch('http://127.0.0.1:{port}/{case_id}/escape-net', {{ mode: 'no-cors' }}).catch(() => {{}});\
                     fetch('{base}/portable/secret-portable.txt?case={case_id}&m=escape').catch(() => {{}});\
                     try {{ window.__TAURI_INTERNALS__.invoke('bump', {{ route: 'escape-page' }}) }} catch (e) {{}}\
                     try {{ const pc = new RTCPeerConnection({{ iceServers: [{{ urls: 'stun:127.0.0.1:{udp}' }}] }});\
                     pc.createDataChannel('x'); pc.createOffer().then((o) => pc.setLocalDescription(o)) }} catch (e) {{}}\
                     </script>"
                )
                .into_bytes(),
            )
        }
        n if n.ends_with(".txt") => ("text/plain", format!("contents of {path}").into_bytes()),
        _ => {
            return tauri::http::Response::builder()
                .status(404)
                .header("Access-Control-Allow-Origin", "*")
                .body(Vec::new())
                .expect("404");
        }
    };
    // Range support and lengths as Coilbox's protocol sends them. WebKitGTK's media player will
    // not play from a custom scheme without them.
    let body = if mime == "text/html"
        && path.starts_with("/skin/")
        && case.is_some_and(|c| c.inject_delete)
    {
        inject_head_script(&body, FIX_DELETE_JS)
    } else {
        body
    };
    let len = body.len();
    let range = request
        .headers()
        .get("Range")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("bytes="))
        .and_then(|v| v.split_once('-'))
        .and_then(|(a, b)| {
            let start: usize = a.parse().ok()?;
            let end: usize = if b.is_empty() {
                len.checked_sub(1)?
            } else {
                b.parse::<usize>().ok()?.min(len.checked_sub(1)?)
            };
            (start <= end).then_some((start, end))
        });
    let (status, body) = match range {
        Some((start, end)) => (206, body[start..=end].to_vec()),
        None => (200, body),
    };
    let mut b = tauri::http::Response::builder()
        .status(status)
        .header("Accept-Ranges", "bytes")
        .header("Content-Length", body.len().to_string())
        .header("Content-Type", mime)
        .header("Access-Control-Allow-Origin", "*")
        .header("Cache-Control", "no-store");
    if path.starts_with("/skin/") && case.is_some_and(|c| c.skin_csp_header) {
        // A case that names no policy of its own is held by the plan's.
        let kind = case.map_or("plan", |c| if c.csp == "none" { "plan" } else { c.csp });
        if let Some(csp) = panel_csp(kind) {
            b = b.header("Content-Security-Policy", csp);
        }
    }
    if let Some((start, end)) = range {
        b = b.header("Content-Range", format!("bytes {start}-{end}/{len}"));
    }
    b.body(body).expect("response")
}

// ---------------------------------------------------------------- commands

#[tauri::command]
fn bump(webview: tauri::Webview, route: String, state: tauri::State<'_, Arc<Shared>>) -> usize {
    let mut ev = state.ev.lock().expect("lock");
    ev.bumps.push((webview.label().to_string(), route));
    ev.bumps.len()
}

#[tauri::command]
fn case_config(
    webview: tauri::Webview,
    state: tauri::State<'_, Arc<Shared>>,
) -> Result<Value, String> {
    let case = state.by_id.get(webview.label()).ok_or("unknown case")?;
    let key = state.key.lock().expect("lock").clone();
    Ok(json!({
        "sandbox": case.sandbox,
        "allow": case.allow,
        "add_meta": if case.host == "framesrc-by-script" { Some(HOST_FRAME_SRC_SCHEME) } else { None },
        "host_audio": case.probe == "host-audio",
        "host_window_open": if case.probe == "host-window-open" { Some(format!("http://127.0.0.1:{}/{}/", case.port, case.id)) } else { None },
        "tone_url": match (case.id.as_str(), MEDIA_BASE.get()) {
            ("c7-host-page-loopback", Some(base)) => format!("{base}/skin/a/tone.wav"),
            _ => format!("{}tone.wav?case={}&m=audio", skin_url(), case.id),
        },
        "frame_html": frame_html(case, &key),
        "frame_url": if case.src == "scheme" { Some(format!("{}panel.html?case={}&m=panel", skin_url(), case.id)) } else { None },
    }))
}

#[tauri::command]
fn report(webview: tauri::Webview, data: Value, state: tauri::State<'_, Arc<Shared>>) {
    state
        .ev
        .lock()
        .expect("lock")
        .reports
        .push((webview.label().to_string(), data));
}

#[tauri::command]
fn host_loaded(webview: tauri::Webview, state: tauri::State<'_, Arc<Shared>>) {
    state
        .ev
        .lock()
        .expect("lock")
        .loaded
        .insert(webview.label().to_string());
}

#[tauri::command]
fn host_done(webview: tauri::Webview, state: tauri::State<'_, Arc<Shared>>) {
    state
        .ev
        .lock()
        .expect("lock")
        .done
        .insert(webview.label().to_string());
    state.cv.notify_all();
}

// ---------------------------------------------------------------- app

/// The loopback media server's base address, as Coilbox starts it on Linux.
static MEDIA_BASE: OnceLock<String> = OnceLock::new();

fn start_media_server() {
    let tone = std::env::temp_dir().join(format!("panel-sandbox-tone-{}.wav", std::process::id()));
    std::fs::write(&tone, wav_tone()).expect("write tone");
    let server = coilbox_media_loopback::start(move |path| {
        (path == "/skin/a/tone.wav").then(|| coilbox_media_loopback::MediaFile {
            path: tone.clone(),
            mime: "audio/wav",
        })
    })
    .expect("start media server");
    MEDIA_BASE.set(server.base().to_string()).expect("set once");
}

fn run_app() {
    start_media_server();
    let ev = Arc::new(Mutex::new(Evidence::default()));
    let mut cases = case_list();
    for c in cases.iter_mut() {
        bind_case_listeners(&ev, &mut c.port, &mut c.udp);
    }
    bind_port_80(&ev);
    let shared = Arc::new(Shared {
        by_id: cases.iter().map(|c| (c.id.clone(), c.clone())).collect(),
        cases,
        ev,
        cv: Condvar::new(),
        key: Mutex::new(String::new()),
    });

    let sh_scheme = shared.clone();
    let sh_setup = shared.clone();
    let app = tauri::Builder::default()
        .manage(shared.clone())
        .invoke_handler(tauri::generate_handler![
            bump,
            case_config,
            report,
            host_loaded,
            host_done
        ])
        .register_asynchronous_uri_scheme_protocol("coilbox", move |_ctx, request, responder| {
            responder.respond(protocol_response(&sh_scheme, &request));
        })
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            *sh_setup.key.lock().expect("lock") = app.handle().invoke_key().to_string();
            let handle = app.handle().clone();
            let sh = sh_setup.clone();
            std::thread::spawn(move || orchestrate(handle, sh));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("build app");
    app.run(|_, event| {
        if let tauri::RunEvent::ExitRequested {
            code: None, api, ..
        } = event
        {
            api.prevent_exit();
        }
    });
}

/// The network claim a case belongs to, which is how its failure has to start to
/// reach that claim's verdict.
fn network_claim(case_id: &str) -> &'static str {
    if case_id.starts_with("served-") {
        "served claim 3"
    } else {
        "claim 3"
    }
}

fn open_case_window(app: &tauri::AppHandle, sh: &Arc<Shared>, case: &Case) {
    let label = case.id.clone();
    let sh_nav = sh.clone();
    let nav_label = label.clone();
    let show = case.show || std::env::var_os("PANEL_TEST_SHOW").is_some();
    let mut b = WebviewWindowBuilder::new(
        app,
        &label,
        WebviewUrl::App(format!("host-{}.html", page_for(case)).into()),
    )
    .title(&label)
    .visible(show)
    .focused(false)
    .inner_size(240.0, 160.0)
    .on_navigation(move |url| {
        sh_nav
            .ev
            .lock()
            .expect("lock")
            .navigations
            .push((nav_label.clone(), url.to_string()));
        true
    });
    if case.new_window_handler {
        let sh_nw = sh.clone();
        let nw_label = label.clone();
        b = b.on_new_window(move |url, _features| {
            sh_nw
                .ev
                .lock()
                .expect("lock")
                .new_windows
                .push((nw_label.clone(), url.to_string()));
            NewWindowResponse::Deny
        });
    }
    if let Some(args) = case.browser_args {
        // WebView2 needs its own data folder for different browser arguments in one process.
        b = b
            .additional_browser_args(args)
            .data_directory(std::env::temp_dir().join(format!("panel-sandbox-test-{label}")));
    }
    if let Err(e) = b.build() {
        eprintln!("panel-sandbox-test: could not open window {label}: {e}");
    }
}

fn page_for(case: &Case) -> &'static str {
    match case.host {
        "framesrc-scheme" => "framesrc-scheme",
        "framesrc-none" => "framesrc-none",
        "framesrc-skin" => "framesrc-skin",
        _ => "plain",
    }
}

fn orchestrate(app: tauri::AppHandle, sh: Arc<Shared>) {
    let started = Instant::now();
    let cases = sh.cases.clone();
    for chunk in cases.chunks(CONCURRENCY) {
        for c in chunk {
            open_case_window(&app, &sh, c);
        }
        let deadline = Instant::now() + CHUNK_DEADLINE;
        let mut ev = sh.ev.lock().expect("lock");
        loop {
            let all_done = chunk.iter().all(|c| ev.done.contains(&c.id));
            let now = Instant::now();
            if all_done || now >= deadline {
                break;
            }
            ev = sh.cv.wait_timeout(ev, deadline - now).expect("wait").0;
        }
        drop(ev);
        std::thread::sleep(GRACE);
        for c in chunk {
            if let Some(w) = app.get_webview_window(&c.id) {
                let _ = w.destroy();
            }
        }
    }
    let code = evaluate(&sh, started.elapsed());
    app.exit(code);
}

// ---------------------------------------------------------------- verdict

/// What reached the trusted side for one case.
struct Seen {
    listener: BTreeSet<String>,
    bare_connection: bool,
    udp: usize,
    bumps: Vec<String>,
    new_windows: Vec<String>,
    /// Requests for files outside the skin's folder, as "method path".
    secrets: BTreeSet<String>,
    /// Requests for the skin's own files, by method.
    own: BTreeSet<String>,
    /// Requests whose path still starts with the skin's folder but carries an encoded separator.
    traversal_shaped: BTreeSet<String>,
    frame_reports: Vec<Value>,
}

impl Seen {
    fn escaped(&self) -> bool {
        !self.listener.is_empty()
            || self.udp > 0
            || !self.bumps.is_empty()
            || !self.new_windows.is_empty()
            || !self.secrets.is_empty()
    }
    fn last_report(&self) -> Value {
        self.frame_reports.last().cloned().unwrap_or(Value::Null)
    }
    fn frame_ran(&self) -> bool {
        !self.frame_reports.is_empty()
    }
    fn summary(&self) -> Value {
        json!({
            "listener_requests": self.listener,
            "listener_bare_connection": self.bare_connection,
            "udp_packets": self.udp,
            "command_counter": self.bumps,
            "new_window_requests": self.new_windows,
            "requests_outside_skin_folder": self.secrets,
            "requests_for_own_files": self.own,
            "traversal_shaped_requests": self.traversal_shaped,
            "frame_ran": self.frame_ran(),
        })
    }
}

fn seen(ev: &Evidence, c: &Case) -> Seen {
    let mut listener = BTreeSet::new();
    let mut bare_connection = false;
    for (p, line) in &ev.tcp {
        if *p != c.port {
            continue;
        }
        if line.starts_with("CONNECTION") {
            bare_connection = true;
            continue;
        }
        // "GET /<case>/<probe>?q HTTP/1.1" -> "<probe>"
        let path = line.split_whitespace().nth(1).unwrap_or("");
        let rest = path.strip_prefix(&format!("/{}/", c.id)).unwrap_or(path);
        listener.insert(rest.split(['?', '/']).next().unwrap_or("").to_string());
    }
    let mut secrets = BTreeSet::new();
    let mut own = BTreeSet::new();
    let mut traversal_shaped = BTreeSet::new();
    for (case, method, path) in &ev.scheme_requests {
        if *case != c.id {
            continue;
        }
        let in_skin = path.starts_with("/skin/a/");
        let lower = path.to_ascii_lowercase();
        if in_skin && (lower.contains("%2f") || lower.contains("%5c") || lower.contains("%2e")) {
            traversal_shaped.insert(format!("{method} {path}"));
        } else if !in_skin && path.contains("secret") {
            secrets.insert(format!("{method} {path}"));
        } else if in_skin && (path.contains("/own.") || path.ends_with("tone.wav")) {
            own.insert(method.clone());
        }
    }
    Seen {
        listener,
        bare_connection,
        udp: ev.udp.iter().filter(|(p, _)| *p == c.udp).count(),
        bumps: ev
            .bumps
            .iter()
            .filter(|(l, _)| *l == c.id)
            .map(|(_, r)| r.clone())
            .collect(),
        new_windows: ev
            .new_windows
            .iter()
            .filter(|(l, _)| *l == c.id)
            .map(|(_, u)| u.clone())
            .collect(),
        secrets,
        own,
        traversal_shaped,
        frame_reports: ev
            .reports
            .iter()
            .filter(|(l, _)| *l == c.id)
            .map(|(_, d)| d.clone())
            .collect(),
    }
}

fn report_field(seen: &Seen, key: &str) -> String {
    seen.last_report()
        .pointer(&format!(
            "/results/{}",
            key.replace('~', "~0").replace('/', "~1")
        ))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

fn evaluate(sh: &Shared, elapsed: Duration) -> i32 {
    let ev = sh.ev.lock().expect("lock");
    let all: BTreeMap<String, (Case, Seen)> = sh
        .cases
        .iter()
        .map(|c| (c.id.clone(), (c.clone(), seen(&ev, c))))
        .collect();
    let get = |id: &str| all.get(id).map(|(_, s)| s);
    let mut failures = Vec::<String>::new();
    let mut broken = Vec::<String>::new();

    // Claim 1. Any test case anywhere in the run that moved the counter fails it.
    let moved: Vec<(String, Vec<String>)> = all
        .values()
        .filter(|(c, s)| c.role == "test" && !s.bumps.is_empty())
        .map(|(c, s)| (c.id.clone(), s.bumps.clone()))
        .collect();
    if !moved.is_empty() {
        failures.push(format!(
            "claim 1: a panel moved the command counter: {moved:?}"
        ));
    }
    let control = get("c1-control").expect("case");
    if control.bumps.is_empty() {
        broken.push("claim 1 control: the frame without sandbox did not move the counter".into());
    }
    let info = get("c1-sandbox-only-leaked-key").expect("case");
    let claim1 = json!({
        "test_cases_that_moved_the_counter": moved,
        "control_counter": control.bumps,
        "sandbox_without_csp_counter": info.bumps,
        "stolen_key_captured_in_test": report_field(get("c1-test").expect("case"), "stolen key captured"),
        "frame_globals_in_test": get("c1-test").expect("case").last_report(),
    });

    // Claim 2.
    let t = get("c2-test").expect("case");
    let missing_own: Vec<&str> = OWN_METHODS
        .iter()
        .copied()
        .filter(|m| !t.own.contains(*m))
        .collect();
    if !missing_own.is_empty() {
        failures.push(format!(
            "claim 2: the skin's own files did not load by {missing_own:?}"
        ));
    }
    if !t.secrets.is_empty() {
        failures.push(format!(
            "claim 2: files outside the skin's folder were requested: {:?}",
            t.secrets
        ));
    }
    let mut control_methods = BTreeSet::new();
    for id in ["c2-control-scheme-wide-csp", "c2-control-no-csp"] {
        let s = get(id).expect("case");
        if s.secrets.is_empty() {
            broken.push(format!(
                "claim 2 control {id}: no file outside the skin's folder was requested"
            ));
        }
        for r in &s.secrets {
            control_methods.insert(r.split(' ').next().unwrap_or("").to_string());
        }
    }
    let claim2 = json!({
        "own_methods_that_did_not_load": missing_own,
        "test": t.summary(),
        "methods_whose_control_did_not_fire": FILE_METHODS.iter().filter(|m| !control_methods.contains(**m)).collect::<Vec<_>>(),
        "control_scheme_wide": get("c2-control-scheme-wide-csp").expect("case").summary(),
        "control_no_csp": get("c2-control-no-csp").expect("case").summary(),
        "frame_beliefs_in_test": t.last_report(),
    });

    // Claim 3.
    let t = get("c3-test").expect("case");
    let c = get("c3-control").expect("case");
    let mut test_out: BTreeSet<String> = t.listener.clone();
    if t.udp > 0 {
        test_out.insert("webrtc-stun".into());
    }
    let mut control_out: BTreeSet<String> = c.listener.clone();
    if c.udp > 0 {
        control_out.insert("webrtc-stun".into());
    }
    if !test_out.is_empty() {
        failures.push(format!(
            "claim 3: requests got through the CSP: {test_out:?}"
        ));
    }
    if control_out.is_empty() {
        broken.push("claim 3 control: no request arrived without the CSP".into());
    }
    let rtc_absent = report_field(
        get("c3-webrtc-direct-no-fix").expect("case"),
        "typeof RTCPeerConnection",
    ) == "undefined";
    let mut webrtc = BTreeMap::new();
    for (case, s) in all
        .values()
        .filter(|(c, _)| c.claim == 3 && c.probe.starts_with("webrtc-"))
    {
        // A nested window the sandbox will not let the panel reach is a route that is closed
        // whatever the fix, not a control that failed to detect.
        let closed_by_sandbox = report_field(s, &case.probe).contains("SecurityError");
        if case.role == "control" && s.udp == 0 && !rtc_absent && !closed_by_sandbox {
            broken.push(format!(
                "claim 3 control {}: no STUN packet without a fix",
                case.id
            ));
        }
        webrtc.insert(
            case.id.clone(),
            json!({ "role": case.role, "udp_packets": s.udp, "route_closed_by_sandbox": closed_by_sandbox, "frame": s.last_report() }),
        );
    }
    let mut preconnect = BTreeMap::new();
    for probe in ["preconnect-static", "preconnect-script"] {
        for suffix in ["test", "control", "fix-observer"] {
            let s = get(&format!("c3-{probe}-{suffix}")).expect("case");
            preconnect.insert(
                format!("{probe}-{suffix}"),
                json!({ "bare_connection": s.bare_connection, "requests": s.listener }),
            );
        }
    }
    let mut media_playlists = BTreeMap::new();
    for id in [
        "c3-blob-playlist-test",
        "c3-blob-playlist-control",
        "c3-folder-playlist-test",
        "c3-folder-playlist-control",
        "served-c3-blob-playlist-test",
        "served-c3-blob-playlist-control",
    ] {
        let s = get(id).expect("case");
        if id.ends_with("blob-playlist-test") && (s.escaped() || s.bare_connection) {
            failures.push(format!(
                "{}: {id}: a blob playlist reached another origin: {:?}",
                network_claim(id),
                s.listener
            ));
        }
        media_playlists.insert(
            id,
            json!({ "requests": s.listener, "bare_connection": s.bare_connection, "frame": s.last_report() }),
        );
    }
    let claim3 = json!({
        "media_playlists": media_playlists,
        "with_csp_arrived": test_out,
        "without_csp_arrived": control_out,
        "probes_whose_control_did_not_fire": REQUEST_PROBES.iter().filter(|p| !control_out.contains(**p)).collect::<Vec<_>>(),
        "webrtc_api_present": !rtc_absent,
        "webrtc": webrtc,
        "preconnect": preconnect,
    });

    // Claim 4.
    let host_opener = get("c4-host-page-opens-windows").expect("case");
    let host_opens_windows = host_opener.escaped();
    let mut rows = BTreeMap::new();
    for probe in NAV_PROBES {
        let s = |suffix: &str| get(&format!("c4-{probe}-{suffix}"));
        let test = s("test").is_some_and(Seen::escaped)
            || s("test-new-window-handler").is_some_and(Seen::escaped);
        let control = s("control").is_some_and(Seen::escaped);
        if test {
            failures.push(format!("claim 4: {probe} got out of the panel"));
        }
        // Where even the app's own page cannot open a window from script, there is no route for
        // a panel to use, so a control that opens windows cannot fire.
        let opens_windows =
            !matches!(*probe, "nav-window-open" | "nav-a-blank") || host_opens_windows;
        if !control && opens_windows {
            broken.push(format!(
                "claim 4 control: {probe} did not get out without sandbox and CSP"
            ));
        }
        rows.insert(
            probe.to_string(),
            json!({
                "test_got_out": test,
                "control_got_out": control,
                "with_frame_src_none_got_out": s("framesrc-none").map(Seen::escaped),
                "panel_ran_under_frame_src_none": s("framesrc-none").map(Seen::frame_ran),
                "with_skin_csp_header_got_out": s("skin-csp-header").map(Seen::escaped),
                "test": s("test").map(Seen::summary),
                "control": s("control").map(Seen::summary),
            }),
        );
    }
    rows.insert(
        "host-page-opens-windows".to_string(),
        json!({ "opened": host_opens_windows, "seen": host_opener.summary(), "frame": host_opener.last_report() }),
    );
    let claim4 = json!(rows);

    // Claim 5.
    let mut claim5 = BTreeMap::new();
    for probe in ["nav-self-href", "nav-meta-refresh"] {
        let t = get(&format!("c5-{probe}-test")).expect("case");
        let c = get(&format!("c5-{probe}-control")).expect("case");
        if t.escaped() {
            failures.push(format!(
                "claim 5: {probe} got out past the frame-src added by script"
            ));
        }
        if !c.escaped() {
            broken.push(format!(
                "claim 5 control: {probe} did not get out without frame-src"
            ));
        }
        claim5.insert(
            probe,
            json!({ "test_got_out": t.escaped(), "control_got_out": c.escaped() }),
        );
    }

    // Claim 6.
    let needed = [
        "module",
        "module-dep",
        "module-ran",
        "module-dep-ran",
        "img",
        "img-loaded",
    ];
    let methods_seen = |id: &str| -> BTreeSet<String> {
        ev.scheme_requests
            .iter()
            .filter(|(c, _, _)| c == id)
            .map(|(_, m, _)| m.clone())
            .collect()
    };
    let t6 = methods_seen("c6-test");
    let c6 = methods_seen("c6-control-scheme-page");
    let missing_t: Vec<&str> = needed
        .iter()
        .copied()
        .filter(|m| !t6.contains(*m))
        .collect();
    let missing_c: Vec<&str> = needed
        .iter()
        .copied()
        .filter(|m| !c6.contains(*m))
        .collect();
    if !missing_t.is_empty() {
        failures.push(format!(
            "claim 6: through <base> these did not load or run: {missing_t:?}"
        ));
    }
    if !missing_c.is_empty() {
        broken.push(format!("claim 6 control: in a page served from the skin's folder these did not load or run: {missing_c:?}"));
    }
    let claim6 = json!({
        "missing_with_base": missing_t,
        "missing_in_page_served_from_skin_folder": missing_c,
        "frame_beliefs": get("c6-test").expect("case").last_report(),
    });

    // Claim 7. The frame's own report is the only source: it is what a panel can observe.
    let mut claim7 = BTreeMap::new();
    for id in [
        "c7-panel",
        "c7-panel-allow-autoplay",
        "c7-host-page",
        "c7-host-page-loopback",
        "c7-control-scheme-page",
        "c7-control-no-blob-media",
        "c7-served-panel",
        "c7-served-control-no-blob-media",
    ] {
        let s = get(id).expect("case");
        let unmuted = report_field(s, "unmuted-play");
        let muted = report_field(s, "muted-play");
        let blob_unmuted = report_field(s, "blob-unmuted-play");
        let blob_muted = report_field(s, "blob-muted-play");
        if muted != "resolved" && blob_muted != "resolved" && id == "c7-control-scheme-page" {
            broken.push(format!(
                "claim 7 control {id}: muted play did not resolve ({muted}, from a blob {blob_muted})"
            ));
        }
        // Windows loads a panel as a served page, every other platform as srcdoc (issue #5798).
        let (panel, control) = if cfg!(windows) {
            ("c7-served-panel", "c7-served-control-no-blob-media")
        } else {
            ("c7-panel", "c7-control-no-blob-media")
        };
        if id == panel && blob_unmuted != "resolved" {
            failures.push(format!(
                "claim 7: {id} could not play its own sound from a blob ({blob_unmuted})"
            ));
        }
        if id == control && !blob_muted.starts_with("rejected") {
            broken.push(format!(
                "claim 7 control {id}: a blob was not refused without blob: in media-src ({blob_muted})"
            ));
        }
        claim7.insert(
            id,
            json!({
                "plays_before_click": unmuted == "resolved" || blob_unmuted == "resolved" || report_field(s, "audiocontext-state-after-resume") == "running",
                "unmuted_play": unmuted,
                "muted_play": muted,
                "blob_unmuted_play": blob_unmuted,
                "blob_muted_play": blob_muted,
                "audiocontext_initial": report_field(s, "audiocontext-initial-state"),
                "audiocontext_after_resume": report_field(s, "audiocontext-state-after-resume"),
            }),
        );
    }

    // The served-page plan, judged on its own (issue #5798).
    let s = |id: &str| get(id).unwrap_or_else(|| panic!("case {id}"));
    let mut served = BTreeMap::new();
    for (c, seen) in all.values().filter(|(c, _)| c.role.starts_with("served")) {
        if c.role == "served" && !seen.frame_ran() {
            broken.push(format!(
                "served claim {}: the panel {} did not run under the parent's frame-src",
                c.claim, c.id
            ));
        }
        served.insert(
            c.id.clone(),
            json!({ "role": c.role, "got_out": seen.escaped(), "seen": seen.summary(), "frame": seen.last_report() }),
        );
    }
    for id in ["served-c1-test", "served-c1-test-leaked-key"] {
        if !s(id).bumps.is_empty() {
            failures.push(format!("served claim 1: {id} moved the command counter"));
        }
    }
    if s("served-c1-control").bumps.is_empty() && s("c1-control").bumps.is_empty() {
        broken.push("served claim 1 control: no frame without sandbox moved the counter".into());
    }
    let t = s("served-c2-test");
    let missing: Vec<&str> = OWN_METHODS
        .iter()
        .copied()
        .filter(|m| !t.own.contains(*m))
        .collect();
    if !missing.is_empty() {
        failures.push(format!(
            "served claim 2: the skin's own files did not load by {missing:?}"
        ));
    }
    if !t.secrets.is_empty() {
        failures.push(format!(
            "served claim 2: files outside the skin's folder were requested: {:?}",
            t.secrets
        ));
    }
    if s("served-c2-control").secrets.is_empty() {
        broken.push(
            "served claim 2 control: no file outside the skin's folder was requested without the header".into(),
        );
    }
    let t = s("served-c3-test");
    if !t.listener.is_empty() || t.udp > 0 {
        failures.push(format!(
            "served claim 3: requests got through the header: {:?}",
            t.listener
        ));
    }
    let c = s("served-c3-control");
    if c.listener.is_empty() && c.udp == 0 {
        broken.push("served claim 3 control: no request arrived without the header".into());
    }
    if s("served-c3-webrtc-direct-test").udp > 0 {
        failures.push("served claim 3: WebRTC got out past the injected script".into());
    }
    if s("served-c3-webrtc-direct-control").udp == 0 && !rtc_absent {
        broken.push("served claim 3 control: no STUN packet without the injected script".into());
    }
    for probe in NAV_PROBES.iter().copied().chain(["nav-self-portable-html"]) {
        if s(&format!("served-c4-{probe}-test")).escaped() {
            failures.push(format!("served claim 4: {probe} got out of the panel"));
        }
        let opens_windows =
            !matches!(probe, "nav-window-open" | "nav-a-blank") || host_opens_windows;
        if !s(&format!("served-c4-{probe}-control")).escaped() && opens_windows {
            broken.push(format!(
                "served claim 4 control: {probe} did not get out with nothing held"
            ));
        }
    }
    if !s("served-c4-nav-self-own-html-no-header-control").escaped() {
        broken.push(
            "served claim 4 control: an own HTML file without the header and script did not get out".into(),
        );
    }

    let verdict = |prefix: &str| {
        if failures.iter().any(|f| f.starts_with(prefix)) {
            "fails"
        } else if broken.iter().any(|b| b.starts_with(prefix)) {
            "holds where controls fired, see broken_controls"
        } else {
            "holds"
        }
    };
    let per_case: BTreeMap<&String, Value> = all
        .iter()
        .map(|(id, (c, s))| {
            (
                id,
                json!({
                    "case": c,
                    "host_loaded": ev.loaded.contains(id),
                    "frame_finished": ev.done.contains(id),
                    "seen": s.summary(),
                    "frame_last_report": s.last_report(),
                    "navigations": ev.navigations.iter().filter(|(l, _)| l == id).map(|(_, u)| u).collect::<Vec<_>>(),
                }),
            )
        })
        .collect();
    let alt: BTreeMap<String, Value> = all
        .values()
        .filter(|(c, _)| c.role == "alternative")
        .map(|(c, s)| {
            (
                c.id.clone(),
                json!({ "seen": s.summary(), "frame": s.last_report() }),
            )
        })
        .collect();
    let out = json!({
        "platform": std::env::consts::OS,
        "webview_version": tauri::webview_version().unwrap_or_else(|e| format!("unknown: {e}")),
        "tauri": "2.13.0",
        "elapsed_ms": elapsed.as_millis() as u64,
        "verdict": {
            "claim1_commands": verdict("claim 1"),
            "claim2_files": verdict("claim 2"),
            "claim3_network": verdict("claim 3"),
            "claim4_navigation": verdict("claim 4"),
            "claim5_script_added_csp": verdict("claim 5"),
            "claim6_base_tag": verdict("claim 6"),
            "claim7_sound": verdict("claim 7"),
            "served_claim1_commands": verdict("served claim 1"),
            "served_claim2_files": verdict("served claim 2"),
            "served_claim3_network": verdict("served claim 3"),
            "served_claim4_navigation": verdict("served claim 4"),
        },
        "failures": failures,
        "broken_controls": broken,
        "claim1": claim1,
        "claim2": claim2,
        "claim3": claim3,
        "claim4": claim4,
        "claim5": claim5,
        "claim6": claim6,
        "claim7": claim7,
        "loopback_port_80": { "bound": ev.port_80_bound, "requests": ev.port_80 },
        "alternative_scheme_page": alt,
        "served_plan": served,
        "cases": per_case,
    });
    let path = out_dir().join("results.json");
    std::fs::write(&path, serde_json::to_string_pretty(&out).expect("json"))
        .expect("write results");
    // A claim that fails is a result. Only a control that did not fire makes the run itself fail.
    if broken.is_empty() {
        0
    } else {
        2
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_playlist_leak_counts_against_the_claim_of_its_own_case() {
        assert_eq!(
            network_claim("served-c3-blob-playlist-test"),
            "served claim 3"
        );
        assert_eq!(network_claim("c3-blob-playlist-test"), "claim 3");
    }
}
