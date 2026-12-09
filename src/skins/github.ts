import { t } from "@lingui/core/macro";
import { Channel } from "@tauri-apps/api/core";
import { describeError, parseUiError, UI_ERROR_CODES } from "@/i18n/uiError";
import { formatBytes } from "@/lib/format";
import {
  type DownloadProgress,
  dlDownloadFileRaw,
} from "../downloads/bindings";
import { dlGithubLatestRelease } from "../game-updates/bindings";
import {
  type SkinSource,
  type StagedSkin,
  skinDownloadPrepare,
  skinStage,
} from "./bindings";

/** Getting a skin from a GitHub repo's latest release. */

/** The asset a release must carry. */
const ASSET = "skin.zip";

/**
 * The `owner/name` in what the player typed: that itself, or the repo's GitHub
 * address. `null` for anything else.
 */
export function parseRepo(input: string): string | null {
  let slug = input.trim();
  const address = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.*)$/i.exec(slug);
  if (address) {
    slug = address[1].split(/[?#]/)[0].split("/").slice(0, 2).join("/");
  }
  slug = slug.replace(/\/$/, "").replace(/\.git$/i, "");
  // An owner holds no dot, which keeps `example.com/file` from being a repo.
  return /^[\w-]+\/(?!\.\.?$)[\w.-]+$/.test(slug) ? slug : null;
}

/**
 * The repo of a GitHub repo's own address, `https://github.com/owner/name`.
 * Anything deeper, such as a release's file, is `null`.
 */
export function githubRepoFromUrl(url: string): string | null {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return null;
  }
  const host = target.hostname.replace(/^www\./, "");
  if (target.protocol !== "https:" || host !== "github.com") return null;
  const path = target.pathname.replace(/^\/|\/$/g, "");
  return path.split("/").length === 2 ? parseRepo(path) : null;
}

/** The repo was read, and its latest release holds no skin. */
export class NotASkinError extends Error {}

/** A skin from GitHub, waiting in staging for the install drawer. */
export interface GithubSkin {
  staged: StagedSkin;
  /** What `skin_commit` records. */
  source: Extract<SkinSource, { type: "github" }>;
  /** Whether GitHub gave a checksum and the download matched it. */
  checked: boolean;
}

/** Download `skin.zip` from the latest release of `input` and stage it. */
export async function stageGithubSkin(input: string): Promise<GithubSkin> {
  const repo = parseRepo(input);
  if (!repo) {
    throw new Error(
      t`Give a GitHub repo as owner/name, or as its address on github.com.`,
    );
  }
  let release: Awaited<ReturnType<typeof dlGithubLatestRelease>>;
  try {
    release = await dlGithubLatestRelease({ repo });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (parseUiError(message).code !== UI_ERROR_CODES.githubNoRelease) throw e;
    throw new NotASkinError(describeError(e));
  }
  const { tag, assets } = release;
  const asset = assets.find((a) => a.name === ASSET);
  if (!asset) {
    throw new NotASkinError(
      t`The latest release of ${repo} has no file named skin.zip, so there is no skin to add.`,
    );
  }
  const { dir, maxBytes } = await skinDownloadPrepare({});
  // A first filter: the unpacker applies the same limit to what comes out.
  if (asset.size > maxBytes) {
    const size = formatBytes(asset.size);
    const limit = formatBytes(maxBytes);
    throw new Error(
      t`skin.zip is ${size}, which is larger than a skin may be (${limit}).`,
    );
  }
  const sha256 = asset.digest?.startsWith("sha256:")
    ? asset.digest.slice("sha256:".length)
    : undefined;
  const { path } = await dlDownloadFileRaw({
    url: asset.url,
    destDir: dir,
    filename: ASSET,
    sha256,
    onProgress: new Channel<DownloadProgress>(),
  });
  return {
    staged: await skinStage({ path }),
    source: { type: "github", repo, tag },
    checked: sha256 !== undefined,
  };
}
