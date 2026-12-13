import { t } from "@lingui/core/macro";
import type { EnqueueInput } from "../downloads/DownloadQueueProvider";
import { fetchNewestRecoil } from "../downloads/engineInstall";
import { loadHubEngines } from "../downloads/engineLists";

/**
 * The download-queue request for the newest engine release, or null when there
 * is no release for this platform. The queue's engine kinds rescan content
 * after the install.
 *
 * With no official release, as on macOS, the hub's newest build for this
 * computer is the fallback. `hubUrl` is null when the distribution turned the
 * hub off, and then there is no fallback.
 */
export async function engineDownloadRequest(
  writePath: string,
  label: (version: string) => string,
  hubUrl: string | null,
): Promise<EnqueueInput | null> {
  const { release } = await fetchNewestRecoil();
  if (release) {
    return {
      kind: "engineRecoil",
      label: label(release.version),
      args: {
        version: release.version,
        assetUrl: release.assetUrl,
        writePath,
      },
    };
  }
  if (!hubUrl) return null;
  const { engines } = await loadHubEngines(hubUrl);
  const newest = engines[0];
  if (!newest) return null;
  const name = label(newest.version);
  return {
    kind: "engineHub",
    label: t`${name} (hub test build)`,
    sizeBytes: newest.size,
    args: {
      version: newest.version,
      sources: newest.sources,
      sha256: newest.sha256,
      listedAt: newest.listedAt,
      writePath,
    },
  };
}
