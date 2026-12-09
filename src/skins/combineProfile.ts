import type { Profile } from "../profile/profile";
import type { Skin } from "./readSkin";

/**
 * The profile Coilbox runs on, worked out from the distribution's profile and
 * the active skin. The rules are "How a skin combines with a distribution
 * profile" in `docs/superpowers/specs/2026-12-08-skins-design.md`.
 */

/** The fields only the active skin supplies, once a skin or `standard` is picked. */
export const SKIN_FIELDS = [
  "title",
  "layout",
  "welcome",
  "home",
  "onboarding",
  "splash",
  "sound",
  "background",
  "theme",
  "accent",
  "base",
  "mode",
  "quit",
  "css",
  "backdrop",
] as const satisfies readonly (keyof Profile)[];

/**
 * What the player picked: an installed skin, `standard` for Coilbox's own look,
 * or `null` when nothing is picked and the distribution's look stays.
 */
export type PickedLook = Skin | "standard" | null;

/** A list field as written, which a hand-edited file may not hold as a list. */
const list = (value: unknown): string[] => (Array.isArray(value) ? value : []);

/**
 * Whether the distribution narrows Coilbox at all, so that "Show all of Coilbox"
 * would change something. An empty `hide` or `hideSettings` list narrows nothing,
 * while an empty `lobby.presets` takes every built in server away.
 */
export function isNarrowed(distribution: Profile): boolean {
  const { hide, hideSettings, gameFilter, lobby } = distribution;
  return Boolean(
    list(hide).length ||
      list(hideSettings).length ||
      gameFilter?.regex ||
      gameFilter?.names?.length ||
      lobby?.presets,
  );
}

/**
 * Combine the distribution's profile with the picked look. `showAll` is the
 * "Show all of Coilbox" switch, which drops the distribution's narrowing. Has no
 * side effects.
 */
export function combineProfile(
  distribution: Profile,
  picked: PickedLook,
  showAll: boolean,
): Profile {
  const combined: Profile = { ...distribution };
  if (showAll) {
    delete combined.hide;
    delete combined.hideSettings;
    delete combined.gameFilter;
    if (combined.lobby) {
      combined.lobby = { ...combined.lobby };
      delete combined.lobby.presets;
    }
  }
  if (picked === null) return combined;

  for (const field of SKIN_FIELDS) delete combined[field];
  if (picked === "standard") return combined;

  for (const field of SKIN_FIELDS)
    if (picked[field] !== undefined)
      Object.assign(combined, { [field]: picked[field] });
  for (const field of ["hide", "hideSettings"] as const) {
    const ids = [...list(combined[field]), ...list(picked[field])];
    if (ids.length) combined[field] = [...new Set(ids)];
  }
  return combined;
}
