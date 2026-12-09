import { setPresentationFiles, skinFiles } from "../profile/fileSource";
import {
  type Profile,
  type SplashConfig,
  setCombinedProfile,
} from "../profile/profile";
import { skinRead, skinTrialGet } from "./bindings";
import { combineProfile, type PickedLook } from "./combineProfile";
import { pageFrameSrc, panelLoading } from "./panelDocument";
import { panelsRun } from "./panelPlatform";
import { readSkin, type Skin, type SkinReadInput } from "./readSkin";
import { loadSkinStylesheet, rewriteSkinCss } from "./skinStylesheet";

/**
 * Which skin Coilbox starts with, worked out once at boot. The trial id the
 * skins plugin holds wins over the `skins.active` setting, so a skin picked for
 * a trial applies after the page reloads and is gone after Coilbox restarts.
 */

/**
 * The setting holding the kept choice: an installed skin's id, {@link STANDARD}
 * or {@link DISTRIBUTION}.
 */
export const ACTIVE_SKIN_KEY = "skins.active";

/** The id that picks Coilbox's own look, with none of the distribution's. */
export const STANDARD = "standard";

/**
 * The id that picks the distribution's own look. It reads the same as nothing
 * picked, but a trial needs an id to hold.
 */
export const DISTRIBUTION = "distribution";

/** The skin Coilbox started with. */
export interface ActiveSkin {
  /** The id that was picked, or null when nothing was. */
  id: string | null;
  /** Whether the id came from a trial or from the setting. */
  from: "trial" | "setting" | null;
  /** What the profile was combined with. */
  picked: PickedLook;
  /**
   * Why the picked skin was not applied, when it was not: it is no longer
   * installed, or it fails the install checks. Coilbox then starts as if
   * {@link STANDARD} were picked.
   */
  problem: string | null;
  /** The applied skin has a panel anywhere: welcome, backdrop, home or a page. */
  panels?: boolean;
}

/**
 * The id of the installed skin whose files the page shows, or null when the
 * look is Coilbox's own or the distribution's. A panel draws only from this skin.
 */
export function activeSkinId(): string | null {
  return active.id !== null &&
    typeof active.picked === "object" &&
    active.picked !== null
    ? active.id
    : null;
}

const NOTHING: ActiveSkin = {
  id: null,
  from: null,
  picked: null,
  problem: null,
};

let active: ActiveSkin = NOTHING;

/** The skin Coilbox started with (nothing picked until boot works it out). */
export function getActiveSkin(): ActiveSkin {
  return active;
}

const listeners = new Set<() => void>();

/** Hear when {@link getActiveSkin} changes, for `useSyncExternalStore`. */
export function subscribeActiveSkin(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The player kept the skin on trial, so it is the setting's pick from now. */
export function markActiveSkinKept(): void {
  active = { ...active, from: "setting" };
  for (const listener of listeners) listener();
}

/** The id the setting holds, from its raw JSON in the settings cache. */
function storedId(raw: string | null): string | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "string" && value !== "" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Point the `url()` addresses in the skin's CSS values at its folder, since
 * Coilbox's page is not in that folder.
 */
function withSkinAddresses(id: string, skin: Skin): Skin {
  const out: Skin = { ...skin };
  const css = (value: unknown) =>
    typeof value === "string" ? rewriteSkinCss(id, value, "") : value;
  if (skin.theme && typeof skin.theme === "object")
    out.theme = Object.fromEntries(
      Object.entries(skin.theme).map(([name, value]) => [name, css(value)]),
    ) as Record<string, string>;
  if (skin.background !== undefined)
    out.background = css(skin.background) as string;
  if (skin.splash && typeof skin.splash === "object")
    out.splash = {
      ...skin.splash,
      background: css(skin.splash.background) as SplashConfig["background"],
    };
  return out;
}

/**
 * Work out the active skin from the trial id and the raw `skins.active` value.
 * `read` fetches an installed skin's files and throws when there is no such
 * skin.
 */
export async function resolveActiveSkin(
  trial: string | null,
  stored: string | null,
  read: (id: string) => Promise<SkinReadInput>,
): Promise<ActiveSkin> {
  const setting = storedId(stored);
  const id = trial ?? setting;
  if (id === null) return NOTHING;
  const from = trial !== null ? "trial" : "setting";
  if (id === DISTRIBUTION) return { id, from, picked: null, problem: null };
  if (id === STANDARD) return { id, from, picked: STANDARD, problem: null };
  const standard = (problem: string): ActiveSkin => ({
    id,
    from,
    picked: STANDARD,
    problem,
  });

  let input: SkinReadInput;
  try {
    input = await read(id);
  } catch (e) {
    return standard(`The skin ${id} is not installed: ${String(e)}`);
  }
  let result: ReturnType<typeof readSkin>;
  try {
    result = readSkin(input);
  } catch (e) {
    return standard(`The skin ${id} could not be read: ${String(e)}`);
  }
  if (!result.skin || result.refusals.length > 0)
    return standard(
      `The skin ${id} fails the install checks: ${result.refusals
        .map((r) => `${r.file}: ${r.message}`)
        .join(" ")}`,
    );
  return {
    id,
    from,
    picked: withSkinAddresses(id, result.skin),
    problem: null,
    panels: result.contains.panel,
  };
}

/**
 * Combine the distribution's profile with the active skin and make the result
 * what `getProfile()` answers. Call before any other boot read of the profile.
 * Returns the combined profile.
 */
export async function applyActiveSkin(
  distribution: Profile,
  stored: string | null,
): Promise<Profile> {
  let trial: string | null = null;
  try {
    trial = (await skinTrialGet({})).id;
  } catch (e) {
    console.warn("skins: could not read the skin on trial", e);
  }
  active = await resolveActiveSkin(trial, stored, (id) => skinRead({ id }));
  if (active.problem)
    console.warn(`skins: starting as standard Coilbox. ${active.problem}`);
  // "Show all of Coilbox" has no switch yet (issue #5804).
  const profile = combineProfile(distribution, active.picked, false);
  setCombinedProfile(profile);
  if (active.id !== null && typeof active.picked === "object")
    setPresentationFiles(skinFiles(active.id));
  return profile;
}

/**
 * Add the frame policy to Coilbox's page when the active skin has a panel and
 * panels run here. Call at boot, before anything is drawn: a policy added later
 * would not hold a frame already on the page. Without a panel the page carries
 * no frame policy at all.
 */
export function applyPanelFramePolicy(): void {
  const id = activeSkinId();
  if (id === null || !active.panels || !panelsRun()) return;
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = pageFrameSrc(id, panelLoading());
  document.head.prepend(meta);
}

/** The `<style>` element holding the active skin's stylesheet. */
const STYLE_ID = "coilbox-skin-css";

/**
 * Add the active skin's stylesheet to the page, after Coilbox's own CSS so it
 * wins a tie. Does nothing without a skin or when the file cannot be used.
 */
export async function applySkinStylesheet(): Promise<void> {
  const { id, picked } = active;
  if (id === null || typeof picked !== "object" || !picked?.css) return;
  const css = await loadSkinStylesheet(id, picked.css);
  if (css === null) {
    console.warn(`skins: the stylesheet of skin ${id} could not be applied`);
    return;
  }
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = css;
  document.head.append(style);
}
