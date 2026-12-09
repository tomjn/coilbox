/**
 * Getting the skin a link names (issue #5805), whether a hub listing or a
 * GitHub repo's address. The caller asks `installsAllowed` first.
 */

import { t } from "@lingui/core/macro";
import { type SkinEntry, skinDiscard, skinList } from "./bindings";
import { type GithubSkin, stageGithubSkin } from "./github";
import type { PendingSkin } from "./SkinInstallDrawer";
import { stageSkinUpdate } from "./update";

/** What the install drawer takes for a skin staged from GitHub. */
export function githubPending(
  { staged, source, checked }: GithubSkin,
  update?: SkinEntry,
): PendingSkin {
  const { tag } = source;
  const address = `github.com/${source.repo}`;
  return {
    staged,
    from: t`${address}, release ${tag}`,
    source,
    unchecked: !checked,
    agreed: update?.agreed,
    update,
  };
}

/** A staged skin to ask about, or the installed one with nothing newer. */
export type LinkedSkin = { pending: PendingSkin } | { installed: SkinEntry };

/**
 * Download and stage the skin in `repo`. A repo already installed is staged as
 * an update of that skin, so there is never a second copy of it.
 */
export async function stageLinkedSkin(repo: string): Promise<LinkedSkin> {
  const wanted = repo.toLowerCase();
  const { items } = await skinList({});
  const entry = items.find(
    (item) =>
      !item.replaces &&
      item.source.type === "github" &&
      item.source.repo.toLowerCase() === wanted,
  );
  if (!entry) return { pending: githubPending(await stageGithubSkin(repo)) };
  const update = await stageSkinUpdate(entry);
  if (
    entry.source.type === "github" &&
    update.source.tag === entry.source.tag
  ) {
    await skinDiscard({ token: update.staged.token });
    return { installed: entry };
  }
  return { pending: githubPending(update, entry) };
}
