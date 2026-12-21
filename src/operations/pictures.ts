/**
 * The picture each operation card shows (issue #6362). The conquest plugin
 * keeps one JPEG per operation key (`conquest:<id>`, `warpath:<id>` or
 * `map:<id>`, as `operations.ts` makes them) and hands it over as a `data:`
 * URI. Each key is read once a session, and a save or a delete updates every
 * mounted {@link useOperationPicture} for that key.
 */

import { useEffect, useSyncExternalStore } from "react";
import {
  operationPictureDelete,
  operationPictureRead,
  operationPictureSave,
} from "../conquest/bindings";

/** What is known of each key: a `data:` URI, or null for no picture. */
const pictures = new Map<string, string | null>();
/** How many times each key has been set, so a slow read never lands on a newer value. */
const versions = new Map<string, number>();
/** How many deletes each key has had, so a picture taken before one is not kept after it. */
const deletes = new Map<string, number>();
const listeners = new Map<string, Set<() => void>>();
const reading = new Set<string>();

function publish(key: string, picture: string | null) {
  pictures.set(key, picture);
  versions.set(key, (versions.get(key) ?? 0) + 1);
  for (const listener of listeners.get(key) ?? []) listener();
}

/**
 * Read the picture for `key` unless it is known or already being read. A key
 * the plugin refuses, or a read that fails, counts as no picture.
 */
function load(key: string) {
  if (pictures.has(key) || reading.has(key)) return;
  reading.add(key);
  const at = versions.get(key) ?? 0;
  operationPictureRead({ key })
    .then(
      ({ picture }) => picture,
      () => null,
    )
    .then((picture) => {
      reading.delete(key);
      if ((versions.get(key) ?? 0) === at) publish(key, picture);
    });
}

function subscribe(key: string, listener: () => void) {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(key);
  };
}

/**
 * The picture for the operation `key` as a `data:` URI, or null while it is
 * read and when it has none. It changes when a picture is saved or deleted
 * for that key. With no key, nothing is read and the answer is null.
 */
export function useOperationPicture(key: string | undefined): string | null {
  const picture = useSyncExternalStore(
    (listener) => (key === undefined ? () => {} : subscribe(key, listener)),
    () => (key === undefined ? null : (pictures.get(key) ?? null)),
  );
  useEffect(() => (key === undefined ? undefined : load(key)), [key]);
  return picture;
}

/**
 * Keep `image`, a base64 `data:image/...` URI, as the picture for `key`. The
 * plugin scales it down and stores it as JPEG, and mounted components get the
 * stored picture.
 */
export async function saveOperationPicture(
  key: string,
  image: string,
): Promise<void> {
  await operationPictureSave({ key, image });
  const { picture } = await operationPictureRead({ key });
  publish(key, picture);
}

/**
 * How many times a delete for `key` has started. A picture takes this before it
 * draws and checks it before it saves, so one taken for an operation that was
 * deleted meanwhile is not kept.
 */
export function deletesOf(key: string): number {
  return deletes.get(key) ?? 0;
}

/** Delete the picture for `key`, and show none in mounted components. */
export async function deleteOperationPicture(key: string): Promise<void> {
  deletes.set(key, deletesOf(key) + 1);
  await operationPictureDelete({ key });
  publish(key, null);
}

/**
 * Delete the pictures for `keys` for an action that must go on whatever
 * happens to them. A failure is logged and never thrown, and a picture left
 * behind is replaced the next time the map is opened and a turn is played.
 */
export async function discardOperationPictures(
  ...keys: string[]
): Promise<void> {
  await Promise.all(
    keys.map((key) =>
      deleteOperationPicture(key).catch((e) =>
        console.warn(`operations: could not delete the picture for ${key}`, e),
      ),
    ),
  );
}
