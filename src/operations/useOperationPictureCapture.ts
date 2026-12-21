/**
 * Takes an operation's picture from its open map page (issue #6363): once when
 * the map first opens without one, and again each time the operation's saved
 * state changes. The page passes a `version` built from that saved state, so a
 * picture is only taken after the save that changed it.
 */

import { useEffect, useRef } from "react";
import { operationPictureRead } from "../conquest/bindings";
import type { GalaxyCapture } from "../conquest/galaxy3d/GalaxyView";
import {
  deleteOperationPicture,
  deletesOf,
  saveOperationPicture,
} from "./pictures";

/**
 * The size asked of the map view. A card shows the picture at a few hundred
 * pixels wide, and this is twice what a card of that width needs on a screen
 * with double pixel density. The store accepts up to 2560 by 1440 and a bigger
 * picture only makes a bigger file.
 */
export const PICTURE_WIDTH = 1280;
export const PICTURE_HEIGHT = 720;

interface Job {
  key: string;
  version: string;
  capture: GalaxyCapture;
  /** Take a picture only if the store has none. */
  onlyIfMissing: boolean;
}

function toDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("unreadable"));
    reader.readAsDataURL(blob);
  });
}

/**
 * Take and keep one picture. It never rejects, and says whether the picture is
 * as it should be: kept, or not needed.
 *
 * Taking one takes time, and the operation can be deleted in the meantime,
 * for example a finished run cleared while its last picture is drawn. A picture
 * saved after that delete would stay for good, so it is not saved, or is
 * deleted again if the delete came while it was saving.
 */
async function take({ key, capture, onlyIfMissing }: Job): Promise<boolean> {
  try {
    if (onlyIfMissing) {
      const { picture } = await operationPictureRead({ key });
      if (picture) return true;
    }
    const deletes = deletesOf(key);
    const blob = await capture.capture(PICTURE_WIDTH, PICTURE_HEIGHT);
    const image = await toDataUri(blob);
    if (deletesOf(key) !== deletes) return false;
    await saveOperationPicture(key, image);
    if (deletesOf(key) !== deletes) {
      await deleteOperationPicture(key);
      return false;
    }
    return true;
  } catch (e) {
    console.warn(`operations: no picture for ${key}`, e);
    return false;
  }
}

/**
 * Take and keep the picture for the operation `key` from `capture`, unless the
 * store already has one. The Operations page uses it for maps it draws off
 * screen (issue #6367). It never rejects, and says whether the picture is as it
 * should be: kept, or not needed. See `take` for what happens when the
 * operation is deleted while its picture is drawn.
 */
export function takeMissingPicture(
  key: string,
  capture: GalaxyCapture,
): Promise<boolean> {
  return take({ key, version: "", capture, onlyIfMissing: true });
}

/**
 * How long {@link startOperationPicture}'s keep function waits for the drawing
 * of the picture, counted from the call. A limit, because the drawing is the one
 * step that can hang: the view waits for its scene to be built, and a view that
 * never builds never answers. The save after it is two Tauri commands that
 * settle, so it is waited for in full and carries no limit.
 *
 * Measured in a portable instance with the window hidden, over twelve Begins
 * (three each on a globe Cities map, a flat Cities map, a Galaxy map and a
 * warpath on Cities). The drawing, from pressing Begin to the picture in hand,
 * took 53, 73 and 77 ms (globe), 46, 66 and 77 ms (flat), 26, 31 and 33 ms
 * (Galaxy) and 295, 295 and 492 ms (warpath). The slowest was 492 ms. The save
 * took 201 to 654 ms and the call is made after the map is saved, so the
 * drawing has had a head start. 2000 ms is a little over four times the slowest
 * drawing. The map page takes a picture itself when this one is not kept.
 */
export const PICTURE_DRAW_WAIT_MS = 2000;

/**
 * Start drawing a picture of `capture` now, for an operation that is not saved
 * yet. The returned function keeps it as the picture for the operation `key`
 * once that is known. It waits for the drawing for up to
 * {@link PICTURE_DRAW_WAIT_MS}, and for the save for as long as it takes. It
 * never rejects: a picture that cannot be had is logged, and the map page takes
 * one when it opens without one.
 */
export function startOperationPicture(
  capture: GalaxyCapture,
): (key: string) => Promise<void> {
  const drawn = capture
    .capture(PICTURE_WIDTH, PICTURE_HEIGHT)
    .then(toDataUri, (e) => {
      console.warn("operations: no picture for the new operation", e);
      return null;
    });
  return async (key) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const image = await Promise.race([
        drawn,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), PICTURE_DRAW_WAIT_MS);
        }),
      ]);
      if (image) await saveOperationPicture(key, image);
    } catch (e) {
      console.warn(`operations: no picture for ${key}`, e);
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * Keep the picture for the operation `key` up to date from `capture`.
 *
 * The first `version` seen for a key takes a picture only when the store has
 * none. Each later `version` takes one whatever the store has. Nothing is taken
 * while `key` or `capture` is null, and a `capture` that arrives later is
 * treated as the first sight of the key. One picture is taken at a time, and
 * versions that arrive meanwhile leave one more picture for the latest of them.
 * A failure is logged and never thrown. A version whose picture failed is taken
 * again when a new `capture` arrives, because the usual failure is a map view
 * that was replaced (Regenerate map builds the land again) before it answered.
 */
export function useOperationPictureCapture(
  key: string | null,
  capture: GalaxyCapture | null,
  version: string,
): void {
  // `version` is null for a key whose latest picture failed.
  const seen = useRef<{ key: string; version: string | null } | null>(null);
  const busy = useRef(false);
  const next = useRef<Job | null>(null);

  // Leaving the page drops a picture still waiting its turn.
  useEffect(
    () => () => {
      next.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!key || !capture) return;
    const previous = seen.current;
    if (previous?.key === key && previous.version === version) return;
    seen.current = { key, version };
    next.current = {
      key,
      version,
      capture,
      onlyIfMissing: previous?.key !== key,
    };
    if (busy.current) return;
    busy.current = true;
    void (async () => {
      try {
        for (let job = next.current; job; job = next.current) {
          next.current = null;
          const kept = await take(job);
          const now = seen.current;
          if (!kept && now?.key === job.key && now.version === job.version) {
            seen.current = { key: job.key, version: null };
          }
        }
      } finally {
        busy.current = false;
      }
    })();
  }, [key, capture, version]);
}
