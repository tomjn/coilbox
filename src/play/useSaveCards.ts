import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { contentListSaves, type SaveFile } from "@/content/bindings";
import { useContentState } from "@/content/contentState";
import { describeError } from "@/i18n/uiError";
import { playSaveRecords, type SaveRecord } from "./bindings";
import {
  buildSaveCards,
  type FolderSaves,
  groupSaves,
  type SaveCard,
  type SaveGroup,
} from "./saves";

/** What one read of every content folder found. */
interface Read {
  folders: FolderSaves[];
  records: SaveRecord[];
  error: string | null;
}

/**
 * The Save games page's list: every content folder's saves, joined with the
 * records of the games coilbox ran, as cards grouped by game.
 *
 * It asks each folder in turn through `content_list_saves`, so a folder that
 * fails does not hide the others. The first failure is `error` and the rest
 * still show. A failed read of the records is not an error, because a save with
 * no record is still a card. It only loses its time played and match.
 */
export function useSaveCards() {
  const { state } = useContentState();
  const roots = useMemo(() => state?.roots.map((r) => r.path) ?? null, [state]);
  const rootsKey = roots?.join("\n") ?? null;
  const [read, setRead] = useState<Read | null>(null);
  const [loading, setLoading] = useState(false);
  // Only the newest read may set the state, so a slow earlier one cannot
  // replace a refresh that came after it.
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++latest.current;
    if (rootsKey === null) return;
    const folderPaths = rootsKey === "" ? [] : rootsKey.split("\n");
    setLoading(true);
    const [listed, recorded] = await Promise.all([
      Promise.allSettled(folderPaths.map((root) => contentListSaves({ root }))),
      playSaveRecords({}).then(
        (r) => r.records,
        () => [] as SaveRecord[],
      ),
    ]);
    if (mine !== latest.current) return;
    const folders: FolderSaves[] = [];
    let error: string | null = null;
    for (const [i, result] of listed.entries()) {
      if (result.status === "fulfilled") {
        folders.push({ folder: folderPaths[i], saves: result.value.saves });
      } else {
        error ??= describeError(result.reason);
      }
    }
    setRead({ folders, records: recorded, error });
    setLoading(false);
  }, [rootsKey]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const cards: SaveCard<SaveFile>[] = useMemo(
    () => (read ? buildSaveCards(read.folders, read.records) : []),
    [read],
  );
  const groups: SaveGroup<SaveFile>[] = useMemo(
    () => groupSaves(cards),
    [cards],
  );

  return {
    groups,
    cards,
    loading,
    error: read?.error ?? null,
    refresh,
    /** Whether every folder has answered at least once. */
    ready: read !== null,
  };
}
