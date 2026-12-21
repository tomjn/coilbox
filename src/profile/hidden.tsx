import { NavGate } from "@picoframe/frame";
import type { FramePlugin } from "@picoframe/plugin-sdk";
import type { ComponentType } from "react";
import { getProfile } from "./profile";
import { canonicalProfileId } from "./renamedIds";

/**
 * Nav hiding driven by the distribution profile's `hide` list. A bundled build can
 * remove top-level features it doesn't want (e.g. `library.games`) by id, without
 * a fork. Mirrors the feature-toggle gating in `../general/features`, but the source
 * is the read-once profile rather than a live user setting — so these are plain
 * predicates (not reactive hooks): the profile can't change during the session.
 *
 * A hideable nav item opts in by referencing `isProfileHidden(id)` in its
 * `useVisible`; its route opts in via `gateProfileHidden(id, loader)`.
 */

/**
 * Replay analytics keys (milestone 17, #1170). Unlike the nav ids below, these
 * hide sections inside a page, so a distribution can switch each part off
 * separately. `analytics.run` is its own key because it is the only part that
 * costs anything: it runs the engine over a replay.
 *
 * A surface gates itself with one line, `!isProfileHidden("analytics.<name>")`,
 * written as a string literal so the call site scan in `hidden.test.ts` sees it.
 */
export const ANALYTICS_HIDE_IDS: string[] = [
  "analytics.matchStats",
  "analytics.spatialLayers",
  "analytics.mapInsight",
  "analytics.run",
];

/**
 * The analytics keys no surface gates on yet. A profile may list them, so they
 * stay in `HIDEABLE_NAV_IDS`, but they do nothing until their issue lands.
 * Remove a key from here in the same change that gates its surface: the test
 * in `hidden.test.ts` fails if a key is listed here and also gated.
 */
export const UNWIRED_ANALYTICS_IDS: string[] = [];

/**
 * Nav ids that opt into profile hiding via `isProfileHidden(id)`. Hiding is opt-in
 * per nav item, with no central registry, so this is the authoritative set the
 * profile's `hide` list can actually affect — anything else is a silent no-op. The
 * on-demand profile validation checks `hide` against this.
 *
 * KEEP IN SYNC with the `isProfileHidden(...)` call sites (see `content/index.ts`,
 * `downloads/index.ts`, `multiplayer/index.tsx`, `conquest/index.ts`,
 * `runlite/index.ts`, `operations/index.ts`, `career/index.ts`, `campaign/index.ts`, `hub/index.tsx` and
 * `hub/pages/BrowsePage.tsx`): add an id here whenever a nav item opts into
 * hiding.
 *
 * `content.setupPacks` is the one id here that no longer names a nav item. It
 * hides the hub screen's "Share a pack" button, so a distribution that switched
 * pack sharing off keeps it off now the page has gone.
 */
export const HIDEABLE_NAV_IDS: string[] = [
  "library.games",
  "content.setupPacks",
  "library.rapid",
  "hub.browse",
  "multiplayer.battles",
  "multiplayer.stats",
  "multiplayer.admin",
  "conquest.list",
  "conquest.mapEditor",
  "runlite.list",
  "career.overview",
  "campaign.builder",
  ...ANALYTICS_HIDE_IDS,
];

/**
 * Is this nav item hidden by the active profile? `false` for every id when no
 * profile is loaded. Safe to call inside a nav item's `useVisible` — it reads a
 * static module value, so it needn't (and doesn't) use React state.
 */
export function isProfileHidden(id: string): boolean {
  const hide = getProfile().hide;
  return hide?.some((h) => canonicalProfileId(h) === id) ?? false;
}

/** Is this settings section hidden by the active profile? */
export function isSettingsHidden(id: string): boolean {
  const hide = getProfile().hideSettings;
  return hide?.some((h) => canonicalProfileId(h) === id) ?? false;
}

/**
 * Inject a profile-driven `useVisible` into every plugin's settings sections, so a
 * bundled distribution can hide settings by id (`hideSettings`) without each plugin
 * opting in. Uses the `SettingsSection.useVisible` gate added in plugin-sdk 0.0.7;
 * composes with any existing predicate (evaluated unconditionally to respect the
 * rules of hooks). No-op when the profile hides no settings, so vanilla is untouched
 * and no section gains a hook it wouldn't otherwise have.
 *
 * Note: this is presentational (hides from the settings nav); a hidden section stays
 * reachable by direct `/settings/<id>` link — the frame has no settings route gate.
 */
export function applyProfileSettingsHiding(
  plugins: FramePlugin[],
): FramePlugin[] {
  if (!getProfile().hideSettings?.length) return plugins;
  return plugins.map((p) =>
    p.settings?.length
      ? {
          ...p,
          settings: p.settings.map((s) => {
            const base = s.useVisible;
            return {
              ...s,
              useVisible: () =>
                (base ? base() : true) && !isSettingsHidden(s.id),
            };
          }),
        }
      : p,
  );
}

/**
 * Wrap a route's lazy loader so its page redirects home when the profile hides
 * `id` — mirroring the item's `useVisible`, so a deep-linked/bookmarked route for a
 * hidden feature isn't reachable.
 */
export function gateProfileHidden(
  id: string,
  loader: () => Promise<{ default: ComponentType }>,
): () => Promise<{ default: ComponentType }> {
  return async () => {
    const { default: Page } = await loader();
    return { default: gatedPage(Page, id) };
  };
}

/**
 * Like {@link gateProfileHidden}, for a page that stands for several ids. It
 * redirects home only when the profile hides every one of them, so one id left
 * visible keeps the page.
 */
export function gateProfileHiddenAll(
  ids: readonly string[],
  loader: () => Promise<{ default: ComponentType }>,
): () => Promise<{ default: ComponentType }> {
  return async () => {
    const { default: Page } = await loader();
    return { default: gatedPage(Page, ids) };
  };
}

function gatedPage(Page: ComponentType, ids: string | readonly string[]) {
  const all = typeof ids === "string" ? [ids] : ids;
  function GatedProfilePage() {
    return (
      <NavGate use={() => !all.every(isProfileHidden)}>
        <Page />
      </NavGate>
    );
  }
  return GatedProfilePage;
}
