/**
 * The brush shapes that the author loaded (issue #7355). There is one list for the Sculpt and
 * the Paint tool, and for every project. The picture of a shape is read once, when the shape
 * is chosen.
 */

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { mapconvThumbUrl } from "@/lib/assetUrl";
import { errorText } from "@/lib/helpers";
import { type BrushShape, mcListBrushShapes } from "./bindings";
import { isRead, keepShape, SHAPE_SIDE } from "./brushShapes";

interface Loaded {
  /** Null until it is read. */
  list: BrushShape[] | null;
  /** Why the list or the picture of a shape cannot be read. */
  error: string | null;
}

const NONE: Loaded = { list: null, error: null };
let now = NONE;
const listeners = new Set<() => void>();
/** The newest read of the list, which is the only one that counts. */
let asked = 0;
const reading = new Set<string>();

function set(next: Partial<Loaded>) {
  now = { ...now, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function refresh() {
  const mine = ++asked;
  try {
    const { shapes } = await mcListBrushShapes(undefined);
    if (mine === asked) set({ list: shapes, error: null });
  } catch (e) {
    if (mine === asked) set({ error: errorText(e) });
  }
}

/** Forgets the list, for a test. */
export function forgetBrushShapes() {
  asked++;
  now = NONE;
}

/** The loaded shapes, which are read once `wanted`. */
export function useBrushShapes(wanted: boolean) {
  const loaded = useSyncExternalStore(subscribe, () => now);
  const again = useCallback(refresh, []);
  useEffect(() => {
    if (wanted && now.list === null) void again();
  }, [wanted, again]);
  return { ...loaded, refresh: again };
}

async function read({ id, file }: BrushShape) {
  const image = new Image();
  // The canvas it is drawn on is read back.
  image.crossOrigin = "anonymous";
  image.src = mapconvThumbUrl(file);
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SHAPE_SIDE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return;
  context.drawImage(image, 0, 0, SHAPE_SIDE, SHAPE_SIDE);
  const { data } = context.getImageData(0, 0, SHAPE_SIDE, SHAPE_SIDE);
  const amounts = new Float32Array(SHAPE_SIDE * SHAPE_SIDE);
  // It is grey, so red is all of it.
  for (let at = 0; at < amounts.length; at++) amounts[at] = data[at * 4] / 255;
  keepShape(id, amounts);
}

/**
 * Reads the picture of the shape that a brush has, where that is a loaded one. Answers the
 * list, and whether a stroke can start with the shape.
 */
export function useChosenShape(name: string) {
  const { list } = useBrushShapes(!isRead(name));
  const ready = isRead(name);
  const shape = ready ? undefined : list?.find(({ id }) => id === name);
  useEffect(() => {
    if (!shape || reading.has(shape.id)) return;
    reading.add(shape.id);
    read(shape).then(
      // Draws those that wait for it again.
      () => {
        reading.delete(shape.id);
        set({ error: null });
      },
      (e) => {
        reading.delete(shape.id);
        set({ error: errorText(e) });
      },
    );
  }, [shape]);
  return { list, read: ready };
}
