/**
 * Which files in a map's `mapconfig/overlays` a write may replace or remove
 * (issues #7271 and #7275).
 *
 * The first line of a file says that coilbox wrote it, and not for which project.
 * So coilbox keeps a record of each file that a project wrote or was given, with a
 * digest of what the file held. A record counts only while the file still holds
 * that. Every other file is left as it is.
 *
 * An overlay whose points were taken in from a file has a `fileId`, which a rename
 * keeps. An undo that takes such an overlay away must not take its points out of
 * the map, and deleting it must, so a delete lists the id in `deletedFileIds`.
 *
 * | The file                       | An overlay has its key    | No overlay has its key        |
 * | ------------------------------ | ------------------------- | ----------------------------- |
 * | not coilbox's                  | left                      | left                          |
 * | coilbox's, no record that fits | left                      | left                          |
 * | the author agreed to replace   | replaced                  | left                          |
 * | written, record with no id     | replaced                  | removed                       |
 * | written or taken in, with an   | replaced by the overlay   | removed when that overlay is  |
 * | id                             | with that id, else left   | written under another key or  |
 * |                                |                           | was deleted, else left        |
 *
 * A write, or a yes to one file, gives the file a new record. A file that is left
 * is shown to the author, who can use its points or replace it.
 */

import { useSetting } from "@picoframe/frame";
import { useRef } from "react";

import { hash } from "@/lego/moduleUpdates";
import { readStoredSettingIfInstalled } from "@/lib/storedSetting";
import type { OverlayFile } from "./bindings";
import type { MapDoc, PointOverlay } from "./mapDoc";
import { keyProblem } from "./overlayEdits";
import type { LeftOverlay } from "./overlayFiles";

export interface FileRecord {
  /** The project's folder. */
  project: string;
  /** The folder that the map is written to. */
  outDir: string;
  key: string;
  /** What the file held, see {@link holds}. */
  holds: string;
  /** The id of the overlay whose points these are, when they came from a file. */
  fileId?: string;
  /** The author agreed to have the file replaced, and no write has done it yet. */
  agreed?: true;
}

type Place = Pick<FileRecord, "project" | "outDir">;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A digest of what a file holds, which changes when the file does. */
export const holds = ({ own, overlay, error }: OverlayFile) =>
  hash(JSON.stringify([own, overlay, error]));

export const recordsOf = (
  records: readonly FileRecord[],
  { project, outDir }: Place,
) => records.filter((one) => one.project === project && one.outDir === outDir);

/** The record that still fits `file`. `records` are those of its folder. */
const recordFor = (file: OverlayFile, records: readonly FileRecord[]) =>
  file.own
    ? records.find(
        (one) => same(one.key, file.key) && one.holds === holds(file),
      )
    : undefined;

/** The file that stops `overlay` from being written, if there is one. */
export function fileInWay(
  { key, fileId }: PointOverlay,
  files: readonly OverlayFile[],
  records: readonly FileRecord[],
): OverlayFile | undefined {
  return files.find((file) => {
    if (!same(file.key, key)) return false;
    const record = recordFor(file, records);
    if (!record) return true;
    return !record.agreed && !!record.fileId && record.fileId !== fileId;
  });
}

/** The keys of the files that an overlay with this `fileId` can be given without
 *  a question, because all that is in them is the project's. */
export const freeKeys = (
  files: readonly OverlayFile[],
  records: readonly FileRecord[],
  fileId?: string,
): string[] =>
  files.flatMap((file) => {
    const record = recordFor(file, records);
    return record &&
      !record.agreed &&
      (!record.fileId || record.fileId === fileId)
      ? file.key
      : [];
  });

/** The keys of the files that the next write removes. */
export function keysToRemove(
  { overlays = [], deletedFileIds = [] }: MapDoc,
  files: readonly OverlayFile[],
  records: readonly FileRecord[],
): string[] {
  const written = (id: string) => {
    const index = overlays.findIndex((one) => one.fileId === id);
    if (index < 0) return deletedFileIds.includes(id);
    const above = overlays.slice(0, index).map((one) => one.key);
    return (
      !keyProblem(overlays[index].key, above) &&
      !fileInWay(overlays[index], files, records)
    );
  };
  return files.flatMap((file) => {
    if (overlays.some((one) => same(one.key, file.key))) return [];
    // Two files can differ only in case, and the writer takes either.
    if (files.some((one) => one !== file && same(one.key, file.key))) return [];
    const record = recordFor(file, records);
    if (!record || record.agreed) return [];
    return !record.fileId || written(record.fileId) ? record.key : [];
  });
}

/** What is asked of the writer. */
export interface WritePlan {
  overlays: PointOverlay[];
  /** The keys of the files to remove. */
  removed: string[];
  /** The keys of the files that are replaced whoever wrote them. */
  takeOver: string[];
  /** The overlays that are not sent. */
  left: LeftOverlay[];
}

/** What a write of the whole project does. The writer itself leaves a file that is
 *  not coilbox's, and says so. */
export function planWrite(
  doc: MapDoc,
  files: readonly OverlayFile[],
  records: readonly FileRecord[],
): WritePlan {
  const overlays: PointOverlay[] = [];
  const left: LeftOverlay[] = [];
  for (const one of doc.overlays ?? [])
    if (fileInWay(one, files, records)?.own)
      left.push({ key: one.key, why: "notOurs" });
    else overlays.push(one);
  const removed = keysToRemove(doc, files, records);
  return { overlays, removed, takeOver: [], left };
}

/** The records with one for `file`, whose points were taken in by the overlay with
 *  `fileId`, or with none, which the author agreed to have replaced. */
export function withNote(
  records: readonly FileRecord[],
  { project, outDir }: Place,
  file: OverlayFile,
  fileId?: string,
): FileRecord[] {
  const key = file.key.toLowerCase();
  const rest = records.filter(
    (one) =>
      one.project !== project || one.outDir !== outDir || one.key !== key,
  );
  const note = { project, outDir, key, holds: holds(file) };
  return [...rest, fileId ? { ...note, fileId } : { ...note, agreed: true }];
}

/**
 * The records after a write of `sent`, from the files `before` and `after` it. What
 * changed was written, also by a write that failed on a later file, and so was what
 * is in `written`. Another project's record of such a file ends.
 */
export function afterWrite(
  records: readonly FileRecord[],
  { project, outDir }: Place,
  sent: readonly PointOverlay[],
  before: readonly OverlayFile[],
  after: readonly OverlayFile[],
  written: readonly string[],
): FileRecord[] {
  const fresh = after.flatMap((file): FileRecord[] => {
    const overlay = sent.find((one) => same(one.key, file.key));
    if (!overlay || !file.own) return [];
    const now = holds(file);
    const old = before.find((one) => one.key === file.key);
    if (
      old &&
      holds(old) === now &&
      !written.includes(`mapconfig/overlays/${overlay.key}.lua`)
    )
      return [];
    const { key, fileId } = overlay;
    return [
      {
        project,
        outDir,
        key,
        holds: now,
        ...(fileId !== undefined && { fileId }),
      },
    ];
  });
  const rest = records.filter(
    (one) =>
      one.outDir !== outDir ||
      (!fresh.some(({ key }) => key === one.key) &&
        (one.project !== project ||
          after.some((file) => same(file.key, one.key)))),
  );
  return [...rest, ...fresh];
}

const KEY = "mapconv.overlayRecords";

/**
 * The records of every project, and a way to change them. They are kept in the app's
 * settings and not in the project, because they name folders of this computer. With
 * the records lost, no file has one that fits, and each is left.
 */
export function useOverlayRecords() {
  const [saved, save] = useSetting<FileRecord[]>(KEY, []);
  // Read by a write that ends after renders, or after the page has gone.
  const latest = useRef(saved);
  latest.current = saved;
  const change = (next: (records: FileRecord[]) => FileRecord[]) => {
    latest.current = next(readStoredSettingIfInstalled(KEY, latest.current));
    save(latest.current);
  };
  return [latest, change] as const;
}
