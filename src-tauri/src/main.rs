// Prevents an extra console window on Windows in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod asset_protocol;
mod before_exit;
mod media_stream;
mod open_file;
mod portable_update;
mod settings;
mod win_job;

// Work around a WebKitGTK + AppImage failure on Linux: the AppImage bundles its
// own (Ubuntu-built) libwayland-client and GPU stack, which shadow the host's
// and break EGL display creation on modern Wayland systems
// ("Could not create default EGL display: EGL_BAD_PARAMETER. Aborting...",
// leaving a blank window or an outright abort). See release notes / issue
// history for the diagnosis.
//
// Two fixes, applied only when running from an AppImage so native .deb/.rpm
// installs and `tauri dev` are untouched:
//   1. Prefer the safer WebKit render paths via env vars (read at webview init).
//   2. On Wayland, re-exec once with the host's libwayland-client.so.0 in
//      LD_PRELOAD. The library is resolved by the dynamic linker before main()
//      runs, so setting an env var in-process can't help — only a fresh exec
//      with LD_PRELOAD set can force the host copy to win over the bundled one.
#[cfg(target_os = "linux")]
fn linux_appimage_webview_workaround() {
    use std::env;

    // Only inside an AppImage bundle (the runtime sets APPIMAGE to its path).
    if env::var_os("APPIMAGE").is_none() {
        return;
    }

    // Respect any value the user already set; otherwise pick the safe paths.
    if env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
    if env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none() {
        env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
    }

    // The libwayland-client shadowing only bites on Wayland sessions.
    let on_wayland = env::var_os("WAYLAND_DISPLAY").is_some()
        || env::var("XDG_SESSION_TYPE")
            .map(|v| v == "wayland")
            .unwrap_or(false);
    if !on_wayland {
        return;
    }
    // Don't loop forever, and don't clobber a user-provided preload.
    if env::var_os("COILBOX_WAYLAND_REEXEC").is_some() || env::var_os("LD_PRELOAD").is_some() {
        return;
    }

    // Find the host's 64-bit libwayland-client. lib64 first so 64-bit Fedora
    // doesn't pick the 32-bit /usr/lib copy; then the Debian multiarch path;
    // then Arch's /usr/lib.
    const CANDIDATES: &[&str] = &[
        "/usr/lib64/libwayland-client.so.0",
        "/usr/lib/x86_64-linux-gnu/libwayland-client.so.0",
        "/usr/lib/libwayland-client.so.0",
    ];
    let Some(host_lib) = CANDIDATES.iter().find(|p| std::path::Path::new(p).exists()) else {
        return; // no host copy to preload; run as-is rather than risk a worse state
    };

    let Ok(exe) = env::current_exe() else {
        return;
    };

    use std::os::unix::process::CommandExt;
    let err = std::process::Command::new(exe)
        .args(env::args_os().skip(1))
        .env("LD_PRELOAD", host_lib)
        .env("COILBOX_WAYLAND_REEXEC", "1")
        .exec();
    // exec() only returns on failure; fall through and try to run anyway.
    eprintln!("coilbox: libwayland re-exec failed, continuing without it: {err}");
}

// Keep GIO to the modules the AppImage shipped (issue #1012).
//
// The AppImage carries the GLib of its build base (2.72, from Ubuntu 22.04), but
// GIO scans the module directory it was compiled with, which on the user's
// machine is the host's. On any distribution newer than the build base those
// modules want a GLib we do not have, so every launch prints
//
//   libgvfscommon.so: undefined symbol: g_task_set_static_name
//   Failed to load module: .../libgvfsdbus.so
//
// and the app is left with no gvfs at all. GLib reads GIO_MODULE_DIR first and
// only falls back to the compiled-in path, so naming the bundled directory keeps
// the scan inside the AppImage, where the TLS module we do use already lives.
//
// Set before the Wayland re-exec below so it survives it.
#[cfg(target_os = "linux")]
fn pin_gio_modules_to_bundle() {
    use std::env;

    if env::var_os("APPIMAGE").is_none() || env::var_os("GIO_MODULE_DIR").is_some() {
        return;
    }
    // linuxdeploy's GTK hook points this at the bundled directory, so it already
    // carries the architecture triple in the path.
    let Some(bundled) = env::var_os("GIO_EXTRA_MODULES") else {
        return;
    };
    if std::path::Path::new(&bundled).is_dir() {
        env::set_var("GIO_MODULE_DIR", bundled);
    }
}

/// Called by the frontend after the update has downloaded and before the updater
/// hands over to the installer. On Windows it lets the installer run outside our
/// Job Object so it isn't killed when we exit a moment later. A no-op elsewhere.
#[tauri::command]
fn prepare_for_update() -> Result<(), String> {
    win_job::stop_confining_new_children()
}

/// Swap mode for a portable Windows update: `--apply-portable-update <dir> <pid>`.
///
/// The staged build is started this way by the copy it replaces. It waits for that
/// process to exit, copies itself into `<dir>`, relaunches from there and stops.
/// Nothing else in `main` runs, which matters twice over: no window is created,
/// and the single-instance plugin is never registered, so it cannot mistake this
/// for a duplicate launch and kill it mid-copy.
fn swap_mode_args() -> Option<(std::path::PathBuf, u32)> {
    let mut args = std::env::args_os().skip(1);
    if args.next()? != portable_update::APPLY_ARG {
        return None;
    }
    let target = std::path::PathBuf::from(args.next()?);
    let pid = args.next()?.to_str()?.parse().ok()?;
    Some((target, pid))
}

fn main() {
    if let Some((target, pid)) = swap_mode_args() {
        if let Err(e) = portable_update::run_swap(&target, pid) {
            eprintln!("coilbox: {e}");
            std::process::exit(1);
        }
        return;
    }

    // Windows: name the missing WebView2 runtime ourselves instead of leaving
    // Tauri's dialog and a blank window (issue #4873). The closure is the call
    // Tauri makes to decide the same thing. Swap mode above opens no window, so
    // it does not need the runtime. A no-op elsewhere.
    coilbox_webview2::exit_if_runtime_missing(|| tauri::webview_version().is_ok());

    // Clear a staging folder the update we just applied left behind. Before the
    // window opens so it is gone by the time anyone could look, and best effort
    // because the process that did the copy may still be running out of it.
    portable_update::clear_staging();

    // Dev builds only: when this process started, for timing a launch against
    // the lines the plugins and the webview record later (issue #3713).
    #[cfg(debug_assertions)]
    eprintln!(
        "[launch] process_start t={}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );

    // Dev builds only: end with the process that started us, so a rebuild under
    // `tauri dev` replaces this app rather than leaving it running beside the
    // new one when a cargo shim sits in between (issue #6105).
    #[cfg(debug_assertions)]
    coilbox_proc::die_with_own_parent();

    #[cfg(target_os = "linux")]
    pin_gio_modules_to_bundle();
    #[cfg(target_os = "linux")]
    linux_appimage_webview_workaround();

    // Windows: tie spawned sidecars to our lifetime so an NSIS update can overwrite
    // their .exe files instead of failing on a locked, orphaned process. No-op
    // elsewhere.
    win_job::confine_children_to_job();

    let mut builder = tauri::Builder::default();

    // Windows/Linux (issue #483): a second launch carrying a `coilbox://` link
    // (e.g. from clicking one in Discord) starts a brand new process rather than
    // the OS delivering the URL to the one already running, unlike macOS. This
    // plugin intercepts that second launch and kills it, and because the
    // `deep-link` feature is enabled it hands the launch's argv straight to
    // `tauri_plugin_deep_link::handle_cli_arguments`, which validates the URL
    // against the configured `coilbox` scheme and emits the same
    // `deep-link://new-url` event the frontend's `onOpenUrl` listener already
    // handles for macOS warm starts (see `DeepLinkHandler`, issue #388). The
    // callback below raises the existing window, the ordinary single-instance
    // behaviour, and passes on a `.sdz` or `.sd7` the second launch was given,
    // which is what opening one from the file manager does (see `open_file`).
    // The plugin's docs require registering it before any other plugin, and
    // macOS already gets warm-start links and files from the OS, so it is
    // compiled out there to avoid double-handling.
    #[cfg(not(target_os = "macos"))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            use tauri::{Emitter, Manager};
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
            let archives = open_file::archives_in(&argv, std::path::Path::new(&cwd));
            if !archives.is_empty() {
                let _ = app.emit(open_file::EVENT, archives);
            }
        }));
    }

    builder = builder
        .plugin(picoframe_core::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // `coilbox://` deep links (issue #388): a link in Discord or lobby chat
        // carries an action (join a battle, import a preset/challenge, open a
        // screen). The plugin captures the launch URL for cold start and emits
        // `deep-link://new-url` while running. The frontend confirms every link
        // before acting. Note the same `coilbox://` string also names the webview
        // asset protocol registered below. They live at different layers (OS URL
        // dispatch vs in-webview asset serving) and do not collide.
        .plugin(tauri_plugin_deep_link::init())
        // Serve local media (images/audio/video/fonts) from the portable `.coilbox`
        // folder and per-campaign app-data over `coilbox://`, with HTTP range support
        // so `<video>` can seek. Registered here rather than in a picoframe plugin so
        // it's shared and needs no command ACL. Blocking file IO runs off-thread.
        .register_asynchronous_uri_scheme_protocol("coilbox", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || {
                responder.respond(asset_protocol::handle(&app, &request));
            });
        });
    // picoframe:plugins-start
    builder = builder.plugin(tauri_plugin_coilbox_downloads::init());
    builder = builder.plugin(tauri_plugin_coilbox_uberstress::init());
    builder = builder.plugin(tauri_plugin_coilbox_mapconv::init());
    builder = builder.plugin(tauri_plugin_coilbox_anim::init());
    builder = builder.plugin(tauri_plugin_coilbox_content::init());
    builder = builder.plugin(tauri_plugin_coilbox_unitsync::init());
    builder = builder.plugin(tauri_plugin_coilbox_play::init());
    builder = builder.plugin(tauri_plugin_coilbox_campaign::init());
    builder = builder.plugin(tauri_plugin_coilbox_scenario::init());
    builder = builder.plugin(tauri_plugin_coilbox_lego::init());
    builder = builder.plugin(tauri_plugin_coilbox_workshop::init());
    builder = builder.plugin(tauri_plugin_coilbox_compat::init());
    builder = builder.plugin(tauri_plugin_coilbox_conquest::init());
    builder = builder.plugin(tauri_plugin_coilbox_runlite::init());
    builder = builder.plugin(tauri_plugin_coilbox_profile::init());
    builder = builder.plugin(tauri_plugin_coilbox_lobby_servers::init());
    builder = builder.plugin(tauri_plugin_coilbox_multiplayer::init());
    builder = builder.plugin(tauri_plugin_coilbox_hub::init());
    builder = builder.plugin(tauri_plugin_coilbox_direct::init());
    builder = builder.plugin(tauri_plugin_coilbox_skins::init());
    // picoframe:plugins-end

    builder = builder.setup(|app| {
        // Until the page paints, the window shows this colour rather than white. It
        // matches picoframe's dark background. `Builder::setup` keeps only the last
        // hook it is given, so everything that needs one goes here.
        use tauri::Manager;
        app.manage(media_stream::start(app.handle()));
        if let Some(window) = app.get_webview_window("main") {
            if matches!(window.theme(), Ok(tauri::Theme::Dark)) {
                let dark = tauri::window::Color(17, 17, 19, 255);
                if let Err(e) = window.set_background_color(Some(dark)) {
                    eprintln!("coilbox: could not set the window background: {e}");
                }
            }
        }

        // In a dev (non-bundled) build the OS has no record of the `coilbox://`
        // scheme, so on Windows and Linux register it at runtime so links dispatch
        // during development. macOS resolves the scheme from the bundled app's
        // Info.plist only, so runtime registration is neither available nor needed
        // there. A release build ships the scheme in its bundle, so this is dev-only.
        #[cfg(all(debug_assertions, any(target_os = "windows", target_os = "linux")))]
        {
            use tauri_plugin_deep_link::DeepLinkExt;
            if let Err(e) = app.deep_link().register_all() {
                eprintln!("coilbox: dev deep-link scheme registration failed: {e}");
            }
        }
        Ok(())
    });

    // Dev-only: expose a WebSocket server so AI agents can drive the app
    // (screenshots, DOM, input). The `tauri-mcp` server in .mcp.json connects to it.
    // It takes the first free port from 9223, so several instances can run at
    // once. Bound to localhost so nothing else on the network can drive the app.
    // Never registered in release builds. Also gated on the `mcp` feature, which
    // is off by default so the plugin and its dependencies are absent from a
    // release build entirely. `bun tauri dev` enables it via scripts/tauri.mjs.
    #[cfg(all(debug_assertions, feature = "mcp"))]
    {
        builder = builder.plugin(
            tauri_plugin_mcp_bridge::Builder::new()
                .bind_address("127.0.0.1")
                .build(),
        );
    }

    // macOS: Quit in the app menu (Cmd+Q) ends the process without telling the
    // page, so an edit a page was holding back to write after a pause is lost
    // (issue #6263). Closing the window does tell it, and waits for it, so Quit
    // closes the window instead. See `before_exit`.
    #[cfg(target_os = "macos")]
    {
        use tauri::menu::{Menu, MenuItem, MenuItemKind};
        use tauri::Manager;
        const QUIT_ID: &str = "coilbox-quit";
        builder = builder
            .menu(|app| {
                let menu = Menu::default(app)?;
                // The first submenu is the app menu, and the last item in it is Quit.
                if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.into_iter().next() {
                    if let Some(quit) = app_menu.items()?.pop() {
                        app_menu.remove(&quit)?;
                    }
                    let name = app.package_info().name.clone();
                    app_menu.append(&MenuItem::with_id(
                        app,
                        QUIT_ID,
                        format!("Quit {name}"),
                        true,
                        Some("Cmd+Q"),
                    )?)?;
                }
                Ok(menu)
            })
            .on_menu_event(|app, event| {
                if event.id().as_ref() != QUIT_ID {
                    return;
                }
                match app.get_webview_window("main") {
                    Some(window) => {
                        if let Err(e) = window.close() {
                            eprintln!("coilbox: could not close the window to quit: {e}");
                            app.exit(0);
                        }
                    }
                    None => app.exit(0),
                }
            });
    }

    builder
        .manage(before_exit::Holds::default())
        .on_page_load(|webview, payload| before_exit::on_page_load(webview, payload.event()))
        .on_window_event(before_exit::on_window_event)
        .invoke_handler(tauri::generate_handler![
            prepare_for_update,
            before_exit::before_exit_hold,
            before_exit::before_exit_release,
            media_stream::media_stream_base,
            open_file::launch_archives,
            portable_update::portable_update_supported,
            portable_update::portable_update_stage,
            portable_update::portable_update_finish,
            settings::app_settings_load,
            settings::app_settings_save
        ])
        .run(tauri::generate_context!())
        .expect("error while running coilbox");
}
