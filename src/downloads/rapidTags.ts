import { dlRepos, dlVersions, type Version } from "./bindings";

/** What a rapid tag points at now, and whether the pool holds that package. */
export interface RapidTag {
  md5: string;
  installed: boolean;
  /** The master that lists the tag's repository, to fetch it from. */
  masterUrl: string;
}

/**
 * The current package of each rapid tag, read from the rapid indexes. Each
 * answers from the copy on disk when there is one, which is the copy the Browse
 * Rapid page reads. `stale` is set when any copy has not been fetched since the
 * app started, and a second call with `revalidate` fetches those. A tag's
 * repository is the part before the colon. A tag that no master lists, or
 * whose index cannot be read, is left out.
 */
export async function loadRapidTags(
  tags: readonly string[],
  masterUrls: readonly string[],
  dataDir: string | undefined,
  revalidate = false,
): Promise<{ tags: Record<string, RapidTag>; stale: boolean }> {
  const wanted = [...new Set(tags)];
  if (wanted.length === 0) return { tags: {}, stale: false };
  let stale = false;
  const repos = new Map<string, { url: string; masterUrl: string }>();
  for (const masterUrl of masterUrls) {
    try {
      const listed = await dlRepos({ masterUrl, revalidate });
      stale ||= listed.stale;
      for (const r of listed.repos)
        if (!repos.has(r.name)) repos.set(r.name, { url: r.url, masterUrl });
    } catch {
      // A master that cannot be read cannot vouch for any tag.
    }
  }
  const out: Record<string, RapidTag> = {};
  const versions = new Map<string, Awaited<ReturnType<typeof dlVersions>>>();
  for (const tag of wanted) {
    const repo = repos.get(tag.split(":")[0]);
    if (!repo) continue;
    const repoUrl = repo.url;
    try {
      let read = versions.get(repoUrl);
      if (!read) {
        read = await dlVersions({ repoUrl, dataDir, revalidate });
        stale ||= read.stale;
        versions.set(repoUrl, read);
      }
      const v = read.versions.find((x) => x.tag === tag);
      if (v)
        out[tag] = {
          md5: v.md5,
          installed: v.installed,
          masterUrl: repo.masterUrl,
        };
    } catch {
      // Leave the tag out. The game page reports an unreadable index.
    }
  }
  return { tags: out, stale };
}

/**
 * The exact tag a rapid master lists for a game name, or null when it lists no
 * such name. pr-downloader reads the text before a colon as a repository name,
 * so it never finds a game whose name has a colon in it, such as `MechCommander:
 * Legacy test-3923-c2258a6`, by name. Such a game has to be fetched by its tag.
 *
 * The copies on disk are read first, and fetched again only when they do not
 * list the name, since a build newer than them is not in them. A `git:` tag is
 * chosen over a moving one such as `mcl:test`, which can point at a newer build
 * by the time pr-downloader reads it.
 */
export async function resolveRapidTagByName(
  gameName: string,
  masterUrl: string,
): Promise<string | null> {
  const find = async (revalidate: boolean) => {
    const { repos } = await dlRepos({ masterUrl, revalidate });
    for (const repo of repos) {
      let versions: Version[];
      try {
        ({ versions } = await dlVersions({ repoUrl: repo.url, revalidate }));
      } catch {
        continue;
      }
      const named = versions.filter((v) => v.name === gameName);
      if (named.length > 0)
        return (named.find((v) => v.kind === "snapshot") ?? named[0]).tag;
    }
    return null;
  };
  return (await find(false)) ?? (await find(true));
}
