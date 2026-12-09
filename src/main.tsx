import { t } from "@lingui/core/macro";
import { I18nProvider } from "@lingui/react";
import type { HomeOverride } from "@picoframe/frame";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { plugins } from "./app.plugins";
import { ErrorBoundary } from "./general/ErrorBoundary";
import { SPLASH_ENABLED_KEY } from "./general/splash";
import { loadHomeBackground } from "./home/background";
import { loadContentArt } from "./home/contentArt";
import HomeRoute from "./home/HomeRoute";
import { loadHomeMarkup } from "./home/markup";
import { i18n, loadLocale } from "./i18n";
import { LocalisedAppFrame } from "./i18n/LocalisedAppFrame";
import { bootLocale, LANGUAGE_KEY } from "./i18n/language";
import { loadLocalePacks } from "./i18n/packs";
import { applyUiZoom, DEFAULT_UI_ZOOM, UI_ZOOM_KEY } from "./lib/uiZoom";
import { seedExistingInstall } from "./onboarding/settle";
import { applyProfilePages } from "./profile/CustomPage";
import { presentationFiles } from "./profile/fileSource";
import { applyProfileSettingsHiding } from "./profile/hidden";
import { applyProfileSlots, buildLayoutConfig } from "./profile/layout";
import { applyProfileLinks } from "./profile/links";
import { loadProfilePages } from "./profile/pages";
import {
  applyBootBackground,
  applyProfileSidebarSeed,
  forceProfileTheme,
  getProfileRoot,
  loadProfile,
  resolveProfileImage,
  resolveSplashSrc,
  resolveWelcome,
} from "./profile/profile";
import Splash from "./profile/Splash";
import {
  announceSettingsLoadProblem,
  createTauriSettingsStorage,
} from "./settings-storage";
import {
  ACTIVE_SKIN_KEY,
  applyActiveSkin,
  applyPanelFramePolicy,
  applySkinStylesheet,
  SHOW_ALL_KEY,
} from "./skins/activeSkin";
import { SkinTrialBar } from "./skins/SkinTrialBar";
import { checkSkinsAtStart } from "./skins/update";
import "./index.css";
import { loadMediaStreamBase } from "./lib/mediaStream";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root element");

// Dev builds only: one mark after each boot read below, so its cost can be read
// back with `performance.getEntriesByType("mark")` (issue #3713). A mark's
// `startTime` counts from the webview's navigation start, so `start` is also how
// long the modules took to load. Statically dropped from release builds.
if (import.meta.env.DEV) performance.mark("coilbox:boot:start");

// Hydrate the settings cache from app-data before first render, so useSetting
// reads return persisted values synchronously on mount.
const settingsStorage = await createTauriSettingsStorage();
// On Linux, where audio and video load from before any player renders.
await loadMediaStreamBase();
// An install that already had settings when onboarding shipped skips it, and so
// does one whose settings file failed to load, which is no new install. This runs
// before anything else writes a setting, so the answer is exact.
seedExistingInstall(settingsStorage, settingsStorage.hadSettings);
if (import.meta.env.DEV) performance.mark("coilbox:boot:settings");

// Load the distribution profile (a bundler-supplied .coilbox/profile.json) before
// first render so the title, theme, and welcome are applied without a flash of the
// default. Absent profile => empty, so vanilla Coilbox is untouched.
const { profile: distribution } = await loadProfile();
if (import.meta.env.DEV) performance.mark("coilbox:boot:profile");

// Read the profile's language packs (.coilbox/locales/<code>/), so the catalog
// below can merge one in and the picker can list the languages they add.
await loadLocalePacks();
if (import.meta.env.DEV) performance.mark("coilbox:boot:locale-packs");

// Load the catalog before first render, so the first frame is already in the
// player's language: the Language setting, or the profile's `defaultLocale` or
// the system's when it is unset.
await loadLocale(bootLocale(settingsStorage.get(LANGUAGE_KEY)));
if (import.meta.env.DEV) performance.mark("coilbox:boot:locale");

// Combine the distribution profile with the active skin: the one on trial, else the `skins.active`
// setting (issue #5796). Every step below runs on the combined profile, and the
// skin's files are read from its own folder.
const profile = await applyActiveSkin(
  distribution,
  settingsStorage.get(ACTIVE_SKIN_KEY),
  settingsStorage.get(SHOW_ALL_KEY),
);
if (import.meta.env.DEV) performance.mark("coilbox:boot:skin");
// Look for newer releases of skins from GitHub, and apply those set to
// auto-update (issue #5803). Nothing waits for it.
void checkSkinsAtStart();
// A skin with panels gets the page's frame policy now, before anything is drawn
// (issue #5798).
applyPanelFramePolicy();

if (settingsStorage.loadProblem) {
  announceSettingsLoadProblem(settingsStorage.loadProblem);
}
const appTitle = profile.title ?? t`Coilbox`;

// Paint the profile's boot background immediately (ending any white flash this
// session) and cache it so the index.html boot script applies it before first paint
// next launch. No-op when the profile sets no background.
applyBootBackground();

// Force the profile's colour scheme / accent (if set) before render — pre-seeds
// picoframe's persisted theme so the brand wins even over a player's prior choice.
forceProfileTheme();

// Seed the sidebar-collapsed state from the profile (only when the user has no
// stored value), before render so the sidebar starts in the intended state.
applyProfileSidebarSeed();

// Read back the card art this install painted last launch, so the home page paints
// it at first render instead of a beat later. Synchronous, and here rather than at
// module load because the key is the portable root and only the profile knows it.
// Two installs on one machine share localStorage but share no content (issue #1115).
loadContentArt(getProfileRoot());

// Resolve the profile's layout images (popover menu logo + the three top-bar slot
// logos) before first render, like the splash: each is read from the folder of
// whoever supplied it, so it must be awaited before building the layout config and
// slot contributions. All null without a profile (or when the paths don't resolve).
const menuImageSrc = await resolveProfileImage(
  profile.layout?.menu?.image,
  presentationFiles(),
);
const logoImages = {
  left: await resolveProfileImage(
    profile.layout?.left?.image,
    presentationFiles(),
  ),
  center: await resolveProfileImage(
    profile.layout?.center?.image,
    presentationFiles(),
  ),
  right: await resolveProfileImage(
    profile.layout?.right?.image,
    presentationFiles(),
  ),
};
if (import.meta.env.DEV) performance.mark("coilbox:boot:layout-images");

// Load the profile's custom markdown pages (.coilbox/pages/*.md) before finalizing
// the plugin list, so their routes + nav items can be injected below. No-op (empty)
// without a profile or a pages folder.
await loadProfilePages();
if (import.meta.env.DEV) performance.mark("coilbox:boot:pages");

// Resolve the welcome's html/css `@.coilbox/...` file references to text before render
// so BrandedWelcome has its content ready (like the splash/logo resolves above). No-op
// when the profile has no welcome; inline fragments resolve to themselves.
await resolveWelcome();
if (import.meta.env.DEV) performance.mark("coilbox:boot:welcome");

// Read the `@.coilbox/...` markup the profile's `home` zones reference, for the
// same reason and by the same route: rendering is synchronous, so a distribution's
// intro sentence has to be in memory before the home page draws. A no-op (no file
// IO at all) for a profile with no `home` key.
await loadHomeMarkup(profile.home);
if (import.meta.env.DEV) performance.mark("coilbox:boot:home-markup");

// Check the `home.background` file is there, for the reason directly above and
// one more: an image that is not there paints nothing, which is what switching
// the backdrop off looks like, so without this a typo in the path has no symptom
// at all. A no-op for a profile that references no backdrop.
await loadHomeBackground(profile.home);
if (import.meta.env.DEV) performance.mark("coilbox:boot:home-background");

// Hide any settings sections the profile lists (uses SettingsSection.useVisible,
// injected centrally so no plugin needs to opt in). No-op without a profile.
// applyProfileSlots injects the profile's top-bar logos (left/center/right slots);
// a no-op when the profile sets none. applyProfilePages adds the custom-page routes
// and their sidebar nav; a no-op when the profile ships no pages.
const appPlugins = applyProfilePages(
  applyProfileSlots(
    applyProfileLinks(applyProfileSettingsHiding(plugins)),
    logoImages,
  ),
);

// The OS title bar is a separate surface from the AppFrame `title` prop (which
// drives in-app chrome), and is otherwise fixed by tauri.conf.json. Best-effort:
// a failure here must not block startup.
getCurrentWindow()
  .setTitle(appTitle)
  .catch((e) => console.warn("profile: could not set window title", e));

// Apply the fullscreen state before render so a fullscreen session doesn't flash
// a windowed frame on launch. `fullscreenLocked` (kiosk) forces it on, overriding
// everything. Otherwise seed semantics apply: an unset key falls back to the
// profile's `fullscreen` default; once the user has toggled it the stored value
// wins. The settings cache holds JSON-serialized values, so the boolean is "true".
const fullscreenRaw = settingsStorage.get("window.fullscreen");
const fullscreenOn = profile.fullscreenLocked
  ? true
  : fullscreenRaw === null
    ? profile.fullscreen === true
    : fullscreenRaw === "true";
if (fullscreenOn) {
  getCurrentWindow()
    .setFullscreen(true)
    .catch((e) => console.warn("fullscreen: boot apply failed", e));
}

// And the UI zoom, for the same reason: a session set to 150% should not draw
// one frame at 100% and then jump. `GeneralProvider` keeps it in step after
// this, and `applyUiZoom` snaps anything out of range back into it.
applyUiZoom(
  Number(settingsStorage.get(UI_ZOOM_KEY) ?? DEFAULT_UI_ZOOM) ||
    DEFAULT_UI_ZOOM,
);

// Theme overrides re-point picoframe's CSS variables app-wide (every colour token
// is a CSS var), so a branded build recolours the whole shell, not just the welcome.
if (profile.theme) {
  for (const [name, value] of Object.entries(profile.theme)) {
    document.documentElement.style.setProperty(name, value);
  }
}

// The skin's stylesheet goes in after the theme, already checked by readSkin at
// boot. A no-op without a skin or when it names no stylesheet.
await applySkinStylesheet();
if (import.meta.env.DEV) performance.mark("coilbox:boot:skin-css");

// Coilbox owns `/` for everyone, branded or not (issue #985). CoilboxHome picks
// the arm: a profile with a `welcome` gets that welcome as the whole page, and
// everything else gets Coilbox's own layout, which still renders the `home.top`
// and `home.bottom` slots picoframe plugins inject into. Unconditional because
// picoframe's launcher is a placeholder we've outgrown, and because leaving it
// installed for vanilla builds would mean maintaining two homes.
//
// `HomeRoute` wraps it with the one thing both arms need collected before either
// of them draws: the get-started offer (issue #1111).
const home: HomeOverride = { Component: HomeRoute };

// Resolve the startup splash before first paint (so the image is ready and there's
// no empty-overlay flash). Skipped when the profile has no splash or the user turned
// it off — only an explicit "false" suppresses it, so an unset key still shows.
const splashOn =
  profile.splash != null && settingsStorage.get(SPLASH_ENABLED_KEY) !== "false";
const splashSrc = splashOn ? await resolveSplashSrc() : null;
if (import.meta.env.DEV) performance.mark("coilbox:boot:splash");

// Dev-only: install the tauri-plugin-mcp webview bridge so the Tauri MCP server's
// execute_js / query_page / type_text / wait_for / manage_storage tools work.
// Statically dropped from release builds (import.meta.env.DEV === false).
if (import.meta.env.DEV) {
  const { setupTauriMcpBridge } = await import("./dev/setup-tauri-mcp");
  await setupTauriMcpBridge();
  performance.mark("coilbox:boot:mcp-bridge");
}

// A single logged choke-point for otherwise-silent failures: an un-`.catch`ed
// command rejection or a stray runtime error would otherwise be console-only (or
// nothing). We don't auto-surface these as UI — many rejections are best-effort
// boot calls already handled above — but we make sure they're never invisible.
window.addEventListener("unhandledrejection", (e) => {
  console.error("coilbox: unhandled promise rejection", e.reason);
});
window.addEventListener("error", (e) => {
  console.error("coilbox: uncaught error", e.error ?? e.message);
});

createRoot(root).render(
  <StrictMode>
    <I18nProvider i18n={i18n}>
      <ErrorBoundary>
        <LocalisedAppFrame
          plugins={appPlugins}
          title={appTitle}
          home={home}
          layout={buildLayoutConfig(profile, menuImageSrc)}
          settingsStorage={settingsStorage}
        />
      </ErrorBoundary>
      {/* Outside the boundary, so a page that crashes under a skin on trial
          still leaves the way back. */}
      <SkinTrialBar />
      {profile.splash && splashSrc && (
        <Splash config={profile.splash} src={splashSrc} />
      )}
    </I18nProvider>
  </StrictMode>,
);
if (import.meta.env.DEV) performance.mark("coilbox:boot:render");
