import { setPresentationFiles, skinFiles } from "../profile/fileSource";
import {
  type Profile,
  type SplashConfig,
  setCombinedProfile,
} from "../profile/profile";
import { skinList, skinRead, skinSettle, skinTrialGet } from "./bindings";
import { combineProfile, type PickedLook } from "./combineProfile";
import { installsAllowed, noteSkins, skinsOffered } from "./offer";
import { pageFrameSrc, panelLoading } from "./panelDocument";
import { readSkin, type Skin, type SkinReadInput } from "./readSkin";
import { loadSkinStylesheet, rewriteSkinCss } from "./skinStylesheet";

/**
 * Which skin Coilbox starts with, worked out once at boot. The trial id the
 * skins plugin holds wins over the `skins.active` setting, so a skin picked for
 * a trial applies after the page reloads and is gone after Coilbox restarts.
 * With neither, a distribution's `skin` field names a bundled skin to start on.
 * Its `skinPicker: false` ignores both, so that skin always applies.
 */

/**
 * The setting holding the kept choice: an installed skin's id, {@link STANDARD}
 * or {@link DISTRIBUTION}.
 */
export const ACTIVE_SKIN_KEY = "skins.active";

/** The setting holding the "Show all of Coilbox" switch. */
export const SHOW_ALL_KEY = "skins.showAll";

/** The id that picks Coilbox's own look, with none of the distribution's. */
export const STANDARD = "standard";

/**
 * The id that picks the distribution's own look. It reads the same as nothing
 * picked, but a trial needs an id to hold.
 */
export const DISTRIBUTION = "distribution";

/** The skin Coilbox started with. */
export interface ActiveSkin {
  /** The id in use, or null when nothing was picked and there is no default. */
  id: string | null;
  /** Whether the id came from a trial, the setting or the profile's `skin`. */
  from: "trial" | "setting" | "default" | null;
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

let startsOn: string | null = null;

/**
 * The bundled skin a player who has picked nothing gets: the profile's `skin`,
 * when it names one that can be used.
 */
export function defaultSkinId(): string | null {
  return startsOn;
}

/**
 * The id of the skin whose files the page shows, or null when the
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

type Read = (id: string) => Promise<SkinReadInput>;

/**
 * Read and check the skin `id`. One that cannot be used answers with standard
 * Coilbox and says why.
 */
async function loadSkin(
  id: string,
  from: ActiveSkin["from"],
  read: Read,
): Promise<ActiveSkin> {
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
 * The profile's `skin` as it applies to a player who has picked nothing, or null
 * when the profile names none or it cannot be used. The distribution's own look
 * then stays, and Settings > Distribution profile says what is wrong.
 */
export async function resolveDefaultSkin(
  named: unknown,
  read: Read,
): Promise<ActiveSkin | null> {
  if (typeof named !== "string" || !named) return null;
  if (named === STANDARD || named === DISTRIBUTION) return null;
  const skin = await loadSkin(named, "default", read);
  if (!skin.problem) return skin;
  console.warn(`skins: the profile's skin was not applied. ${skin.problem}`);
  return null;
}

/**
 * Work out the active skin from the trial id and the raw `skins.active` value.
 * `read` fetches a skin's files and throws when there is no such skin.
 * `fallback` is what {@link resolveDefaultSkin} answered.
 */
export async function resolveActiveSkin(
  trial: string | null,
  stored: string | null,
  read: Read,
  fallback: ActiveSkin | null = null,
): Promise<ActiveSkin> {
  const id = trial ?? storedId(stored);
  if (id === null) return fallback ?? NOTHING;
  const from = trial !== null ? "trial" : "setting";
  if (id === DISTRIBUTION) return { id, from, picked: null, problem: null };
  if (id === STANDARD) return { id, from, picked: STANDARD, problem: null };
  return loadSkin(id, from, read);
}

/**
 * Combine the distribution's profile with the active skin and make the result
 * what `getProfile()` answers. Call before any other boot read of the profile.
 * `storedShowAll` is the raw `skins.showAll` value. Returns the combined profile.
 */
export async function applyActiveSkin(
  distribution: Profile,
  stored: string | null,
  storedShowAll: string | null = null,
): Promise<Profile> {
  const choosing = installsAllowed(distribution);
  let trial: string | null = null;
  if (choosing) {
    try {
      trial = (await skinTrialGet({})).id;
    } catch (e) {
      console.warn("skins: could not read the skin on trial", e);
    }
    try {
      // An update whose trial ended without Keep, by Go back or a restart, is
      // deleted, and one that was kept replaces the old version.
      await skinSettle({ kept: storedId(stored) });
    } catch (e) {
      console.warn("skins: could not finish an update's trial", e);
    }
    try {
      noteSkins(await skinList({}));
    } catch (e) {
      console.warn("skins: could not list the skins", e);
    }
  }
  const read = (id: string) => skinRead({ id });
  const fallback = await resolveDefaultSkin(distribution.skin, read);
  startsOn = fallback?.id ?? null;
  active = await resolveActiveSkin(
    trial,
    choosing ? stored : null,
    read,
    fallback,
  );
  if (active.problem)
    console.warn(`skins: starting as standard Coilbox. ${active.problem}`);
  // Only while the section holding the switch is offered, so that a player can
  // always turn it off again.
  const showAll =
    storedShowAll === "true" && skinsOffered(active.problem !== null);
  const profile = combineProfile(distribution, active.picked, showAll);
  setCombinedProfile(profile);
  if (active.id !== null && typeof active.picked === "object")
    setPresentationFiles(skinFiles(active.id));
  return profile;
}

/**
 * Add the frame policy to Coilbox's page when the active skin has a panel. Call
 * at boot, before anything is drawn: a policy added later
 * would not hold a frame already on the page. Without a panel the page carries
 * no frame policy at all.
 */
export function applyPanelFramePolicy(): void {
  const id = activeSkinId();
  if (id === null || !active.panels) return;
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
