/**
 * Telling the hub that a widget or skin from its gallery was installed (issue
 * #6331), so it can show how many times each has been. Like the import count in
 * `./importCount`, the request is a `POST` with no body, no account, no token and
 * no identifier beyond the listing id the player was already looking at. The hub
 * answers 204, or 404 for an id it does not know, and nothing here reads either.
 *
 * It is sent once the install has finished, and only for an install that came
 * from a hub listing. A pasted address or a file has no listing id and sends
 * nothing, and neither does an update of something already installed.
 *
 * The off switches are the import count's: no trusted hub, and
 * `isHubImportCountEnabled()`.
 */

import { useCallback, useRef } from "react";
import { isHubImportCountEnabled } from "@/profile/profile";
import { useTrustedHubUrl } from "./config";

export type InstallKind = "widgets" | "skins";

/**
 * Where to report an install of listing `id`, or null when there is nothing to
 * report. Every reason not to send is a null here, as in `importCountUrl`.
 */
export function installCountUrl(
  kind: InstallKind,
  id: string | undefined,
  hubUrl: string | null,
  allowed: boolean,
): string | null {
  if (!id || !hubUrl || !allowed) return null;
  const base = hubUrl.replace(/\/+$/, "");
  return `${base}/api/v1/${kind}/${encodeURIComponent(id)}/installed`;
}

/**
 * Send the count, and forget about it. Returns before the request settles and
 * never throws, so a hub that is slow or down cannot touch the install.
 */
export function reportInstall(url: string | null): void {
  if (!url) return;
  try {
    void fetch(url, { method: "POST" }).catch(() => undefined);
  } catch {
    // A ping must never affect the install that triggered it.
  }
}

/**
 * Report a finished install of listing `id`, from the one point that knows the
 * install completed. The hub address is read through a ref so the function keeps
 * its identity, as `useReportHubImport` does.
 */
export function useReportHubInstall(
  kind: InstallKind,
): (id: string | undefined) => void {
  const hubUrl = useTrustedHubUrl();
  const latest = useRef(hubUrl);
  latest.current = hubUrl;
  return useCallback(
    (id: string | undefined) => {
      reportInstall(
        installCountUrl(kind, id, latest.current, isHubImportCountEnabled()),
      );
    },
    [kind],
  );
}
