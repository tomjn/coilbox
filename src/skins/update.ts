/**
 * Updates of skins that came from GitHub (issue #5803), copying how widget
 * updates behave (`src/widgets/widgetCheck.ts`).
 *
 * When Coilbox starts and when the Skins section opens, the latest release of
 * each such skin is read. A tag different from the recorded one is an update,
 * held in memory until the next check. A skin with auto-update on takes it then,
 * unless the new version asks for something the player has not agreed to, or a
 * trial of that tag ended without Keep.
 *
 * An update of the kept skin goes on trial, as picking a skin does. Its new
 * version is installed beside the old one, and `skin_settle` deletes whichever
 * was not kept.
 */

import { useSyncExternalStore } from "react";
import { dlGithubLatestRelease } from "../game-updates/bindings";
import { reloadProfile } from "../profile/authoring";
import { getActiveSkin } from "./activeSkin";
import {
  type SkinEntry,
  skinDiscard,
  skinList,
  skinTrialSet,
  skinUpdate,
} from "./bindings";
import { keptChoice } from "./choice";
import { type GithubSkin, stageGithubSkin } from "./github";
import { installsAllowed } from "./offer";
import { readSkin, type SkinContents } from "./readSkin";

/**
 * What the player is asked to agree to. A panel can make sound with no audio
 * file at all, so a panel counts as sound.
 */
export function skinAsks(contains: SkinContents): SkinContents {
  return { ...contains, sound: contains.sound || contains.panel };
}

/** The parts `asks` holds that the player has not agreed to. */
export function newParts(
  asks: SkinContents,
  agreed: SkinContents,
): (keyof SkinContents)[] {
  return (["css", "panel", "sound"] as const).filter(
    (part) => asks[part] && !agreed[part],
  );
}

/** A skin from GitHub that can be updated: not a version waiting on a trial. */
type GithubEntry = SkinEntry & {
  source: Extract<SkinEntry["source"], { type: "github" }>;
};

function fromGithub(entry: SkinEntry): entry is GithubEntry {
  return entry.source.type === "github" && !entry.replaces;
}

/** The newer tag found for each skin id. */
let found: ReadonlyMap<string, string> = new Map();
const listeners = new Set<() => void>();

function publish(next: ReadonlyMap<string, string>) {
  found = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The newer tag of the skin `id`, or null when none was found. */
export function updateTag(id: string): string | null {
  return found.get(id) ?? null;
}

/** {@link updateTag} for React, for every skin. */
export function useSkinUpdates(): ReadonlyMap<string, string> {
  return useSyncExternalStore(subscribe, () => found);
}

/** Forget what was found, for tests. */
export function resetSkinUpdates(): void {
  publish(new Map());
}

/**
 * Read the latest release of each skin in `items` that came from GitHub. A
 * release GitHub could not give leaves what is known of that skin as it was.
 */
export async function checkSkinUpdates(items: SkinEntry[]): Promise<void> {
  await Promise.all(
    items.filter(fromGithub).map(async (entry) => {
      try {
        const { tag } = await dlGithubLatestRelease({
          repo: entry.source.repo,
        });
        const next = new Map(found);
        if (tag !== entry.source.tag) next.set(entry.id, tag);
        else next.delete(entry.id);
        publish(next);
      } catch (e) {
        console.warn(`skins: could not check ${entry.source.repo}`, e);
      }
    }),
  );
}

/** An update downloaded and staged, and what it asks of the player. */
export interface StagedUpdate extends GithubSkin {
  /** It asks for something the player has not agreed to, or it is refused. */
  ask: boolean;
}

/** Download and stage the latest release of the skin `entry`. */
export async function stageSkinUpdate(entry: SkinEntry): Promise<StagedUpdate> {
  if (!fromGithub(entry)) throw new Error(`${entry.name} has no updates.`);
  const github = await stageGithubSkin(entry.source.repo);
  const { refusals, contains } = readSkin(github.staged);
  const ask =
    refusals.length > 0 ||
    newParts(skinAsks(contains), entry.agreed).length > 0;
  return { ...github, ask };
}

/**
 * Install the update staged as `token` for the skin `entry`. `agreed` is null
 * when it asks for nothing new. An update of the kept skin goes on trial and the
 * page reloads. So does one of the skin on trial, which the new version takes
 * over.
 */
export async function applySkinUpdate(
  entry: SkinEntry,
  token: string,
  agreed: SkinContents | null,
  source: GithubSkin["source"],
): Promise<SkinEntry> {
  const trial = keptChoice() === entry.id;
  const next = await skinUpdate({
    token,
    id: entry.id,
    agreed,
    source,
    trial,
  });
  const rest = new Map(found);
  rest.delete(entry.id);
  publish(rest);
  const active = getActiveSkin();
  if (trial || (active.from === "trial" && active.id === entry.id)) {
    await skinTrialSet({ id: next.id });
    reloadProfile();
  }
  return next;
}

/**
 * Apply each update found for a skin in `items` with auto-update on. One that
 * asks for something new waits for the player, and so does a tag whose trial
 * ended without Keep. The kept skin goes last, since its update reloads the
 * page.
 */
export async function autoUpdateSkins(items: SkinEntry[]): Promise<void> {
  const kept = keptChoice();
  const due = items
    .filter(fromGithub)
    .filter((entry) => {
      const tag = found.get(entry.id);
      return (
        entry.autoUpdate && tag !== undefined && !entry.declined?.includes(tag)
      );
    })
    .sort((a, b) => Number(a.id === kept) - Number(b.id === kept));
  for (const entry of due) {
    try {
      const staged = await stageSkinUpdate(entry);
      // The release may have moved on to a declined tag since the check.
      if (staged.ask || entry.declined?.includes(staged.source.tag)) {
        await skinDiscard({ token: staged.staged.token });
        continue;
      }
      await applySkinUpdate(entry, staged.staged.token, null, staged.source);
    } catch (e) {
      console.warn(`skins: could not update ${entry.name}`, e);
    }
  }
}

/** Check every skin from GitHub and auto-update, as Coilbox starts. */
export async function checkSkinsAtStart(): Promise<void> {
  if (!installsAllowed()) return;
  try {
    const { items } = await skinList({});
    await checkSkinUpdates(items);
    await autoUpdateSkins(items);
  } catch (e) {
    console.warn("skins: could not check for updates", e);
  }
}
