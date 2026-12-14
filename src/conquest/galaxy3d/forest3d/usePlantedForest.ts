import { useEffect, useState } from "react";
import { plantForestOffThread } from "../../landJobs";
import type { ForestPlantInput, PlantedForest } from "./plant";

/**
 * A shallow copy whose typed arrays are ordinary properties again. Land from
 * the worker comes back with its arrays hidden from key enumeration (see
 * `landJobs.ts`), and a worker message leaves hidden properties behind.
 */
export function sendable<T extends object>(value: T): T {
  const out = { ...value } as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(value)) {
    const child = (value as Record<string, unknown>)[key];
    if (ArrayBuffer.isView(child)) out[key] = child;
  }
  return out as T;
}

/**
 * Whether two values hold the same data. Typed arrays are compared element by
 * element, and properties hidden from enumeration are compared too. Anything
 * that is not a plain object, an array or a typed array is the same only when
 * it is the same object.
 */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (ArrayBuffer.isView(a)) {
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) {
      if (!Object.is(x[i], y[i])) return false;
    }
    return true;
  }
  const proto = Object.getPrototypeOf(a);
  if (proto !== Object.prototype && proto !== Array.prototype) return false;
  const keys = Object.getOwnPropertyNames(a);
  if (keys.length !== Object.getOwnPropertyNames(b).length) return false;
  return keys.every(
    (key) =>
      Object.hasOwn(b, key) &&
      sameData(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
      ),
  );
}

type Planting = { input: ForestPlantInput; planted?: PlantedForest };

/**
 * The last forest planted, so the next view of the same land draws at once.
 * The campaign page and the briefing behind it show the same map one after
 * the other. A failed planting is not kept, so it is tried again.
 */
let lastPlanted: Planting | null = null;

/** Forgets the last forest planted. For tests. */
export function forgetPlantedForest(): void {
  lastPlanted = null;
}

/** The last forest planted, when it was planted from the same data. */
function keptFor(input: ForestPlantInput | undefined): Planting | null {
  if (!input || !lastPlanted) return null;
  if (lastPlanted.input === input) return lastPlanted;
  if (!sameData(lastPlanted.input, input)) return null;
  // Answered with this input from now on, so the check runs once a view.
  lastPlanted = { input, planted: lastPlanted.planted };
  return lastPlanted;
}

/**
 * The forest planted from `input` in the land worker. `pending` is true until
 * it is in. A failed planting leaves the map without trees rather than
 * without a map.
 */
export function usePlantedForest(input: ForestPlantInput | undefined): {
  pending: boolean;
  planted?: PlantedForest;
} {
  const [done, setDone] = useState<Planting | null>(null);
  // The same forest object as last time, so the view can tell it is the same.
  const kept = done?.input === input ? null : keptFor(input);

  useEffect(() => {
    if (!input) return;
    // Planted since this input was rendered, by an earlier input with the
    // same data.
    const kept = keptFor(input);
    if (kept) {
      setDone(kept);
      return;
    }
    let cancelled = false;
    plantForestOffThread(input).then(
      (planted) => {
        if (planted) lastPlanted = { input, planted };
        if (!cancelled) setDone({ input, planted });
      },
      (err) => {
        if (cancelled) return;
        console.warn("The forest could not be planted.", err);
        setDone({ input });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [input]);

  if (!input) return { pending: false };
  const current = kept ?? done;
  if (current?.input !== input) return { pending: true };
  return { pending: false, planted: current.planted };
}
