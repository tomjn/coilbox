/**
 * Whether a skin's panels run on this platform. They run on macOS and Windows
 * and are off on Linux, where a panel could call a command. See "Results on each
 * platform" in `docs/superpowers/specs/2026-12-08-skins-design.md`.
 *
 * Detected from the user agent, as `assetUrl` tells Windows apart, because
 * `@tauri-apps/plugin-os` is not a dependency here.
 */
export function panelsRun(): boolean {
  return /windows|macintosh|mac os x/i.test(navigator.userAgent);
}
