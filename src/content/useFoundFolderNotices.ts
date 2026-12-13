import { useLingui } from "@lingui/react/macro";
import { useSetting } from "@picoframe/frame";
import { useEffect, useRef } from "react";
import { notify } from "@/notify/notify";
import type { ContentRoot } from "./bindings";
import { watchContentState } from "./contentState";

/** The folders the player has already been told about, by path. */
export const TOLD_FOLDERS_KEY = "content.announcedFolders";

const isBar = (root: ContentRoot): boolean =>
  root.origins.includes("bar") || root.origins.includes("bar-assets");

/**
 * The Beyond All Reason and Zero-K folders coilbox found by itself that the
 * player has not been told about. A folder they added is one they know of.
 */
export function newlyFoundFolders(
  roots: ContentRoot[],
  told: readonly string[],
): ContentRoot[] {
  return roots.filter(
    (r) =>
      r.source === "auto" &&
      r.exists &&
      r.valid &&
      (isBar(r) || r.origins.includes("zerok")) &&
      !told.includes(r.path),
  );
}

/**
 * Tell the player once about each game folder coilbox adds. The list of folders
 * already told is a setting, so a restart, a rescan or a drive that comes back
 * does not say it again.
 */
export function useFoundFolderNotices(): void {
  const { t } = useLingui();
  const [told, setTold] = useSetting<string[]>(TOLD_FOLDERS_KEY, []);
  // Two state changes can arrive before a render, so this is written at once.
  const latest = useRef(told);
  latest.current = told;

  useEffect(
    () =>
      watchContentState((state) => {
        const found = newlyFoundFolders(state.roots, latest.current);
        if (found.length === 0) return;
        latest.current = [...latest.current, ...found.map((r) => r.path)];
        setTold(latest.current);
        for (const root of found) {
          const path = root.path;
          void notify({
            title: isBar(root)
              ? t`Added your Beyond All Reason folder`
              : t`Added your Zero-K folder`,
            body: root.readOnly
              ? t`${path} is read only, so Coilbox will not change it.`
              : path,
            to: "/settings/content-folders",
          });
        }
      }),
    [setTold, t],
  );
}
