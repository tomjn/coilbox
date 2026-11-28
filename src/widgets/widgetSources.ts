/**
 * Where each widget came from (issue #5547).
 *
 * A single file widget names the address of its latest version in an
 * `@updateURL` comment line. Coilbox keeps a record of each such file, made when
 * it adds one or when a scan finds one it has no record of. A file without the
 * header has no record.
 */

import { useSyncExternalStore } from "react";
import {
  contentWidgetAdd,
  type PlayerWidgetFile,
  type WidgetAddOutcome,
} from "@/content/bindings";
import {
  readStoredSettingIfInstalled,
  writeStoredSetting,
} from "@/lib/storedSetting";

export interface WidgetSource {
  /** The content root and the path under it, as the scan spells them. */
  root: string;
  path: string;
  /** The address the file's header names. */
  url: string;
  /** Of the bytes coilbox last wrote, or last saw match the address. */
  sha256: string;
  /** From the last answer from the address, if it sent one. */
  etag: string | null;
  autoUpdate: boolean;
}

function at(sources: readonly WidgetSource[], root: string, path: string) {
  return sources.find((s) => s.root === root && s.path === path);
}

function fresh(
  root: string,
  path: string,
  url: string,
  sha256: string,
): WidgetSource {
  return { root, path, url, sha256, etag: null, autoUpdate: false };
}

/** Forget the records of `paths` under `root`. */
export function dropSources(
  sources: readonly WidgetSource[],
  root: string,
  paths: readonly string[],
): readonly WidgetSource[] {
  const left = sources.filter(
    (s) => s.root !== root || !paths.includes(s.path),
  );
  return left.length === sources.length ? sources : left;
}

/** Whether two lists record the same files, whatever their ETags. */
export function sameFiles(
  a: readonly WidgetSource[],
  b: readonly WidgetSource[],
): boolean {
  return (
    a.length === b.length &&
    a.every((s) => {
      const other = at(b, s.root, s.path);
      return other?.url === s.url && other.sha256 === s.sha256;
    })
  );
}

/**
 * Bring the records in line with scanned files. A header with no record, or one
 * naming another address than the record, starts a record from the file as it
 * is. A file whose header has gone loses its record. Otherwise the record stays
 * as it was, so a later check can tell that the file has changed since. A file
 * that could not be read, or was not scanned, says nothing either way.
 */
export function noteScanned(
  sources: readonly WidgetSource[],
  files: readonly PlayerWidgetFile[],
): readonly WidgetSource[] {
  let next = sources;
  for (const { root, path, updateUrl, sha256 } of files) {
    if (sha256 === null) continue;
    if ((at(next, root, path)?.url ?? null) === updateUrl) continue;
    next = dropSources(next, root, [path]);
    if (updateUrl !== null) {
      next = [...next, fresh(root, path, updateUrl, sha256)];
    }
  }
  return next;
}

/**
 * Record what an add did under `root`. Each file written takes the hash of what
 * was written. The auto-update switch stays on only while the address is the
 * same. Files written without a header, and widgets removed, lose their records.
 */
export function noteAdded(
  sources: readonly WidgetSource[],
  root: string,
  { written, removed }: Extract<WidgetAddOutcome, { kind: "added" }>,
): readonly WidgetSource[] {
  const left = dropSources(sources, root, [
    ...removed,
    ...written.map((w) => w.path),
  ]);
  const records = written.flatMap(({ path, updateUrl, sha256 }) => {
    if (updateUrl === null) return [];
    const had = at(sources, root, path);
    return [
      {
        ...fresh(root, path, updateUrl, sha256),
        autoUpdate: had?.url === updateUrl && had.autoUpdate,
      },
    ];
  });
  return records.length > 0 ? [...left, ...records] : left;
}

// ---------------------------------------------------------------------------
// The stored records
// ---------------------------------------------------------------------------

export const WIDGET_SOURCES_KEY = "widgets.sources";

let current: readonly WidgetSource[] | null = null;
const listeners = new Set<() => void>();

export function readSources(): readonly WidgetSource[] {
  current ??= readStoredSettingIfInstalled<readonly WidgetSource[]>(
    WIDGET_SOURCES_KEY,
    [],
  );
  return current;
}

/** Fold `change` over the stored records. */
export function updateSources(
  change: (sources: readonly WidgetSource[]) => readonly WidgetSource[],
) {
  const prev = readSources();
  const next = change(prev);
  if (next === prev) return;
  current = next;
  writeStoredSetting(WIDGET_SOURCES_KEY, next);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useWidgetSources(): readonly WidgetSource[] {
  return useSyncExternalStore(subscribe, readSources);
}

/** Forget the records read so far. For tests, which share this module. */
export function resetSources() {
  current = null;
}

/** `content_widget_add`, recording where each file it writes came from. */
export async function addWidgetFiles(
  args: Parameters<typeof contentWidgetAdd>[0],
): Promise<WidgetAddOutcome> {
  const outcome = await contentWidgetAdd(args);
  if (outcome.kind === "added") {
    updateSources((s) => noteAdded(s, args.writeDir, outcome));
  }
  return outcome;
}
