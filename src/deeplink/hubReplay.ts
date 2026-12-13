import { t } from "@lingui/core/macro";
import { errorText } from "@/lib/helpers";
import { loadContentState } from "../content/contentState";
import { loadReplays } from "../content/replayList";
import { dlDownloadFileRaw } from "../downloads/bindings";
import { progressChannel } from "../downloads/progressChannel";

/**
 * The replay of a match named by its game id, for
 * `coilbox://open?screen=replay&game=<id>` (issue #5509): one already on disk,
 * or else the hub's listed copy, downloaded from a mirror.
 */

export interface FoundReplay {
  fileName: string;
  /** The content folder it is in. */
  root: string;
}

interface Listed {
  sha256: string;
  mirrors: string[];
}

/** What the hub's catalogue says about the match's replay file. */
async function listedReplay(hubUrl: string, fileName: string): Promise<Listed> {
  let body: { mirrors?: unknown; replays?: unknown };
  try {
    const response = await fetch(
      `${hubUrl.replace(/\/+$/, "")}/api/v1/catalogue`,
      { headers: { accept: "application/json" } },
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    body = await response.json();
  } catch (e) {
    const reason = errorText(e);
    throw new Error(t`Could not read the hub's list of replays: ${reason}`);
  }
  const list = (value: unknown) =>
    (Array.isArray(value) ? value : []) as Record<string, unknown>[];
  const sha256 = list(body?.replays).find(
    (r) => r?.filename === fileName,
  )?.sha256;
  // Without a hash there is nothing to check the download against.
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(sha256)) {
    throw new Error(t`The hub does not have a replay of this match.`);
  }
  const mirrors = list(body?.mirrors)
    .map((m) => m?.base_url)
    .filter((url): url is string => typeof url === "string" && url !== "");
  if (mirrors.length === 0) {
    throw new Error(t`The hub lists no mirror to download this replay from.`);
  }
  return { sha256, mirrors };
}

export async function findOrFetchReplay(o: {
  /** 32 lowercase hex digits, as the parser leaves it. */
  gameId: string;
  /** The folder the replay library lists. */
  libraryRoot: string | undefined;
  /** The folder downloads go to. */
  downloadRoot: string | undefined;
  /** Null when the hub is switched off. */
  hubUrl: string | null;
  /** Called when the replay is not on disk and the hub is about to be asked. */
  onDownload: () => void;
}): Promise<FoundReplay> {
  const others = await loadContentState().then(
    (state) => state.roots.map((r) => r.path),
    () => [],
  );
  const roots = new Set(
    [o.libraryRoot, o.downloadRoot, ...others].filter((r): r is string => !!r),
  );
  for (const root of roots) {
    // Read again, so a game that has just ended is found. A folder that will
    // not list holds nothing that can be opened.
    const replays = await loadReplays(root, true).catch(() => []);
    const hit = replays.find((r) => r.gameId === o.gameId);
    if (hit) return { fileName: hit.filename, root };
  }

  if (!o.hubUrl) {
    throw new Error(
      t`You do not have this replay, and the hub is switched off, so it cannot be downloaded.`,
    );
  }
  const root = o.downloadRoot;
  if (!root) {
    throw new Error(
      t`There is no content folder to keep replays in. Choose one in Settings > Sources.`,
    );
  }
  o.onDownload();
  const fileName = `${o.gameId}.sdfz`;
  // A file of this name that will not read is a download that was cut off, and
  // is written over. One that reads is somebody's replay.
  const inTheWay = (await loadReplays(root).catch(() => [])).find(
    (r) => r.filename === fileName,
  );
  if (inTheWay?.gameType) {
    throw new Error(
      t`A different replay called ${fileName} is already in your download folder.`,
    );
  }
  const { sha256, mirrors } = await listedReplay(o.hubUrl, fileName);

  let failure = "";
  for (const mirror of mirrors) {
    try {
      // The command deletes a file that does not match the hash, or that
      // stops part way, and fails.
      await dlDownloadFileRaw({
        url: `${mirror.replace(/\/+$/, "")}/replays/${fileName}`,
        destDir: `${root}/demos`,
        filename: fileName,
        sha256,
        onProgress: progressChannel(() => {}),
      });
      await loadReplays(root, true).catch(() => {});
      return { fileName, root };
    } catch (e) {
      failure = errorText(e);
    }
  }
  throw new Error(t`Could not download the replay: ${failure}`);
}
