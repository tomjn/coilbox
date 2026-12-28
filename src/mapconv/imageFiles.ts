/**
 * Which pictures have been read, and whether their files have changed since
 * (issue #7288). A path whose file has changed gets a new version, and what
 * shows it reads again.
 */

import { useCallback, useSyncExternalStore } from "react";
import { mcFileStamps } from "./bindings";

/** Null for no file there, undefined where it could not be looked at. */
type Stamp = string | null | undefined;

const read = new Map<string, Promise<Stamp>>();
const versions = new Map<string, number>();
const listeners = new Set<(path: string) => void>();

async function stampsOf(paths: string[]): Promise<Stamp[]> {
  try {
    return (await mcFileStamps({ paths })).stamps;
  } catch {
    return paths.map(() => undefined);
  }
}

/** Keeps the file's stamp from before its first read. */
export function noteImage(path: string): Promise<Stamp> {
  let stamp = read.get(path);
  if (!stamp) {
    stamp = stampsOf([path]).then(([first]) => first);
    read.set(path, stamp);
  }
  return stamp;
}

/** The file at `path` has been written again. */
export function imageMoved(path: string) {
  read.delete(path);
  versions.set(path, (versions.get(path) ?? 0) + 1);
  for (const moved of listeners) moved(path);
}

export function onImageMoved(listener: (path: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** How many times the file at `path` has been seen to change. */
export function imageVersion(path: string): number {
  return versions.get(path) ?? 0;
}

/** Moves when the file at `path` has changed. */
export function useImageVersion(path: string | undefined): number {
  const version = useCallback(() => imageVersion(path ?? ""), [path]);
  return useSyncExternalStore(onImageMoved, version);
}

/** [`useImageVersion`] for whatever shows one of several files. */
export function useImagesVersion(paths: string[]): number {
  return useSyncExternalStore(onImageMoved, () =>
    paths.reduce((sum, path) => sum + imageVersion(path), 0),
  );
}

/** Looks at every picture that has been read. True when one has changed. */
export async function refreshImages(): Promise<boolean> {
  const noted = [...read];
  if (noted.length === 0) return false;
  const now = await stampsOf(noted.map(([path]) => path));
  let changed = false;
  await Promise.all(
    noted.map(async ([path, kept], i) => {
      const before = await kept;
      // Read again meanwhile, so this answer is about an older read.
      if (read.get(path) !== kept || now[i] === undefined) return;
      if (before === undefined) read.set(path, Promise.resolve(now[i]));
      else if (before !== now[i]) {
        imageMoved(path);
        changed = true;
      }
    }),
  );
  return changed;
}
