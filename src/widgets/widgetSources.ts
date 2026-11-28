/**
 * Where each widget came from (issue #5547).
 *
 * A single file widget names the address of its latest version in an
 * `@updateURL` comment line. Coilbox keeps a record of each such file, made when
 * it adds one or when a scan finds one it has no record of. A file without the
 * header has no record. Updating a widget (issue #5549) writes the file at its
 * address over the recorded copies, at a press or, with the record's auto-update
 * switch on (issue #5550), when a check finds an update.
 */

import { useSyncExternalStore } from "react";
import {
  contentWidgetAdd,
  contentWidgetUpdate,
  type PlayerWidgetFile,
  type WidgetAddOutcome,
  type WidgetFileRef,
  type WidgetUpdateOutcome,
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
  /** When auto-update wrote the file, if it was the last update of it. */
  autoUpdatedAt?: number;
}

function at<T extends WidgetFileRef>(
  list: readonly T[],
  root: string,
  path: string,
) {
  return list.find((s) => s.root === root && s.path === path);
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

/** Turn the auto-update switch of the record of `file` on or off. */
export function switchAutoUpdate(
  sources: readonly WidgetSource[],
  { root, path }: WidgetFileRef,
  autoUpdate: boolean,
): readonly WidgetSource[] {
  return sources.map((s) =>
    s.root === root && s.path === path ? { ...s, autoUpdate } : s,
  );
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

/** What an address sent for a file that is then added. */
export interface FetchedFrom {
  url: string;
  sha256: string;
  etag: string | null;
}

/**
 * Record what an add did under `root`. Each file written takes the hash of what
 * was written. The auto-update switch stays on only while the address is the
 * same. A file holding what `from` sent takes its ETag. Files written without a
 * header, and widgets removed, lose their records.
 */
export function noteAdded(
  sources: readonly WidgetSource[],
  root: string,
  { written, removed }: Extract<WidgetAddOutcome, { kind: "added" }>,
  from?: FetchedFrom,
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
        etag:
          from?.url === updateUrl && from.sha256 === sha256 ? from.etag : null,
      },
    ];
  });
  return records.length > 0 ? [...left, ...records] : left;
}

/** Whether the player has changed a file since coilbox recorded it. */
export function isEdited(
  record: WidgetSource | undefined,
  file: Pick<PlayerWidgetFile, "sha256">,
): boolean {
  return (
    record !== undefined &&
    file.sha256 !== null &&
    file.sha256 !== record.sha256
  );
}

/**
 * Record what an update wrote over the copies recorded as `before`. Each takes
 * the new file's hash and the address its header now names, with the ETag only
 * while that is the address that sent it. The auto-update switch is as it was,
 * even where a scan has meanwhile read a moved address and started the record
 * again. A record dropped meanwhile stays dropped. `autoAt` is when, for an
 * update auto-update made.
 */
export function noteUpdated(
  sources: readonly WidgetSource[],
  before: readonly WidgetSource[],
  outcome: Extract<WidgetUpdateOutcome, { kind: "updated" }>,
  autoAt?: number,
): readonly WidgetSource[] {
  const { sha256, updateUrl: url, etag } = outcome;
  return sources.map((now) => {
    const had = at(before, now.root, now.path);
    if (!had || !at(outcome.copies, now.root, now.path)) return now;
    const kept = now.url === had.url && now.sha256 === had.sha256 ? now : had;
    return {
      root: now.root,
      path: now.path,
      url,
      sha256,
      etag: url === had.url ? etag : null,
      autoUpdate: kept.autoUpdate,
      ...(autoAt !== undefined && { autoUpdatedAt: autoAt }),
    };
  });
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

/** `content_widget_add`, recording where each file it writes came from. `from`
 *  is what the address sent, when the file was fetched from one. */
export async function addWidgetFiles(
  args: Parameters<typeof contentWidgetAdd>[0],
  from?: FetchedFrom,
): Promise<WidgetAddOutcome> {
  const outcome = await contentWidgetAdd(args);
  if (outcome.kind === "added") {
    updateSources((s) => noteAdded(s, args.writeDir, outcome, from));
  }
  return outcome;
}

/** The last update asked of each address, so the next one waits for it. */
const updating = new Map<string, Promise<unknown>>();

function queueUpdate(
  url: string,
  files: readonly WidgetFileRef[],
  accept: { edited: boolean; orders: boolean },
  auto: boolean,
): Promise<WidgetUpdateOutcome> {
  const run = async () => {
    const before = readSources().filter(
      (s) =>
        s.url === url && (!auto || s.autoUpdate) && at(files, s.root, s.path),
    );
    const outcome = await contentWidgetUpdate({
      url,
      copies: before.map(({ root, path, sha256 }) => ({ root, path, sha256 })),
      acceptEdited: accept.edited,
      acceptOrders: accept.orders,
    });
    if (outcome.kind === "updated") {
      const autoAt = auto ? Date.now() : undefined;
      updateSources((s) => noteUpdated(s, before, outcome, autoAt));
    }
    return outcome;
  };
  const next = (updating.get(url) ?? Promise.resolve()).then(run, run);
  updating.set(url, next);
  return next;
}

/**
 * `content_widget_update` over every one of `files` recorded from `url`,
 * recording what it wrote. With nothing accepted, it answers `confirm` and
 * writes nothing when a copy has been edited or the new file starts giving
 * orders.
 */
export function updateWidgetFiles(
  url: string,
  files: readonly WidgetFileRef[],
  accept = { edited: false, orders: false },
): Promise<WidgetUpdateOutcome> {
  return queueUpdate(url, files, accept, false);
}

/**
 * {@link updateWidgetFiles} over only the copies with auto-update on, accepting
 * nothing, so a `confirm` answer leaves them for the player.
 */
export function autoUpdateWidgetFiles(
  url: string,
  files: readonly WidgetFileRef[],
): Promise<WidgetUpdateOutcome> {
  return queueUpdate(url, files, { edited: false, orders: false }, true);
}
