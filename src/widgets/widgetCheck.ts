/**
 * Which widgets have an update (issue #5548).
 *
 * Each recorded file copy is checked against what its address holds now, when
 * coilbox starts and when the Widgets page opens. Results are held in memory,
 * because the next start asks again. Only the ETag of an unchanged file is
 * kept, on the record. An update found for a copy with auto-update on is applied
 * as soon as its address has answered (issue #5550).
 */

import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  contentWidgetCheck,
  type PlayerWidgetFile,
  type WidgetCheckAnswer,
  type WidgetCheckProblem,
} from "@/content/bindings";
import { loadContentState } from "@/content/contentState";
import { errorText } from "@/lib/helpers";
import { fileKey } from "./widgetFiles";
import { scanWidgetRoots } from "./widgetRoots";
import {
  autoUpdateWidgetFiles,
  readSources,
  updateSources,
  useWidgetSources,
  type WidgetSource,
} from "./widgetSources";

export type WidgetCheck =
  | { state: "current" }
  | { state: "update" }
  | { state: "failed"; problem: WidgetCheckProblem };

/** A result, with the record it is about. */
interface Checked {
  url: string;
  sha256: string;
  result: WidgetCheck;
}

type Checks = ReadonlyMap<string, Checked>;
type FileRef = Pick<PlayerWidgetFile, "root" | "path">;

let checks: Checks = new Map();
const listeners = new Set<() => void>();

function publish(next: Checks) {
  checks = next;
  for (const listener of listeners) listener();
}

/** Whether `record` is still the one that was asked about. */
function same(record: WidgetSource, asked: Omit<Checked, "result">) {
  return record.url === asked.url && record.sha256 === asked.sha256;
}

function recordOf(sources: readonly WidgetSource[], file: FileRef) {
  return sources.find((s) => s.root === file.root && s.path === file.path);
}

/** The result for `file`, unless its record has changed since. */
function checkOf(
  held: Checks,
  sources: readonly WidgetSource[],
  file: FileRef,
): WidgetCheck | null {
  const checked = held.get(fileKey(file));
  const record = recordOf(sources, file);
  return checked && record && same(record, checked) ? checked.result : null;
}

export function readCheck(file: FileRef): WidgetCheck | null {
  return checkOf(checks, readSources(), file);
}

/** Requests still waiting, so copies with one address and ETag, and checks
 *  made at the same time, share one. */
const waiting = new Map<string, Promise<WidgetCheckAnswer>>();

function ask(url: string, etag: string | null): Promise<WidgetCheckAnswer> {
  const key = JSON.stringify([url, etag]);
  let request = waiting.get(key);
  if (!request) {
    request = contentWidgetCheck({ url, etag })
      .catch(
        (e): WidgetCheckAnswer => ({
          kind: "failed",
          problem: { kind: "unreachable", detail: errorText(e) },
        }),
      )
      .finally(() => waiting.delete(key));
    waiting.set(key, request);
  }
  return request;
}

/** What `answer` means for one copy. */
function verdict(record: WidgetSource, answer: WidgetCheckAnswer): WidgetCheck {
  if (answer.kind === "notModified") return { state: "current" };
  if (answer.kind === "failed") {
    return { state: "failed", problem: answer.problem };
  }
  if (answer.sha256 === record.sha256) return { state: "current" };
  return answer.problem
    ? { state: "failed", problem: answer.problem }
    : { state: "update" };
}

async function checkRecord(record: WidgetSource) {
  const answer = await ask(record.url, record.etag);
  const now = recordOf(readSources(), record);
  if (!now || !same(now, record)) return;
  // Only the ETag of the recorded file is kept. Another file's would get a 304
  // next time and hide the update.
  if (
    answer.kind === "fetched" &&
    answer.sha256 === now.sha256 &&
    answer.etag !== now.etag
  ) {
    updateSources((sources) =>
      sources.map((s) => (s === now ? { ...s, etag: answer.etag } : s)),
    );
  }
  publish(
    new Map(checks).set(fileKey(record), {
      url: record.url,
      sha256: record.sha256,
      result: verdict(record, answer),
    }),
  );
}

/** Apply the update found at `url` to those of `files` with auto-update on. An
 *  update that is not written leaves the check as it was, so the row still
 *  offers it, and pressing it asks or says why. */
async function autoUpdate(url: string, files: readonly FileRef[]) {
  const due = files.some((file) => {
    const record = recordOf(readSources(), file);
    return (
      record?.url === url &&
      record.autoUpdate &&
      readCheck(file)?.state === "update"
    );
  });
  if (!due) return;
  try {
    await autoUpdateWidgetFiles(url, files);
  } catch (e) {
    console.warn(`could not update the widget from ${url}`, e);
  }
}

/** Check each of `files` that has a record, and auto-update from each address. */
export async function checkWidgetUpdates(
  files: readonly FileRef[],
): Promise<void> {
  const sources = readSources();
  const records = files.flatMap((file) => recordOf(sources, file) ?? []);
  await Promise.all(
    [...new Set(records.map((r) => r.url))].map(async (url) => {
      await Promise.all(records.filter((r) => r.url === url).map(checkRecord));
      await autoUpdate(url, files);
    }),
  );
}

/** Scan every content root and check what is in them, as coilbox starts. */
export async function checkWidgetsAtStart(): Promise<void> {
  try {
    const state = await loadContentState();
    const roots = state.roots
      .filter((r) => r.exists && r.valid)
      .map((r) => r.path);
    if (roots.length === 0) return;
    const scan = await scanWidgetRoots(roots);
    await checkWidgetUpdates(scan.files);
  } catch (e) {
    // The Widgets page scans again and says what it could not read.
    console.warn("could not check the widgets for updates", e);
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Check `files` as the Widgets page lists them, each one once while the page is
 * open, and answer what is known about a file.
 */
export function useWidgetChecks(
  files: readonly PlayerWidgetFile[] | undefined,
): (file: FileRef) => WidgetCheck | null {
  const held = useSyncExternalStore(subscribe, () => checks);
  const sources = useWidgetSources();
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const due = (files ?? []).filter(
      (f) =>
        !asked.current.has(fileKey(f)) &&
        recordOf(readSources(), f) !== undefined,
    );
    for (const file of due) asked.current.add(fileKey(file));
    void checkWidgetUpdates(due);
  }, [files]);
  return (file) => checkOf(held, sources, file);
}

/** Forget every result. For tests, which share this module. */
export function resetChecks() {
  waiting.clear();
  publish(new Map());
}
