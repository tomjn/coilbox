import { useEffect, useMemo, useRef, useState } from "react";
import { errorText } from "@/lib/helpers";
import type { FeatureJob, MadeFeatures } from "./featureRules";
import { NO_PAINT } from "./groundPaint";
import type { FeatureRule, MapFeature, MapPatch } from "./mapDoc";
import type { GroundParts } from "./materialsAt";
import { type Heights, sentHeights } from "./playability";
import { featuresOffThread } from "./playabilityJobs";

/** What the rules of Automatic features make of the map that is open. */
export interface RuledFeatures {
  /** The features by the ids of the rules. */
  byRule: ReadonlyMap<string, readonly MapFeature[]>;
  /** All of them, in the order of the rules. */
  all: readonly MapFeature[];
  /** Whether they are still those of the map before its last change. */
  busy: boolean;
  /** Why they cannot be worked out. */
  error: string | null;
  /** Whether the map would have more than the engine has room for, and so gets none. */
  tooMany: boolean;
}

const NO_RULES: FeatureRule[] = [];
const NO_PATCHES: MapPatch[] = [];
const NONE: ReadonlyMap<string, readonly MapFeature[]> = new Map();

const isSame = (a: readonly MapFeature[], b: readonly MapFeature[]) =>
  a === b ||
  (a.length === b.length &&
    a.every(({ name, x, z, rot }, n) => {
      const other = b[n];
      return (
        x === other.x &&
        z === other.z &&
        rot === other.rot &&
        name === other.name
      );
    }));

/**
 * Works out the features of the rules whenever the land or something else that they go by has
 * changed. The last ones stay until the next are there.
 */
export function useFeatureRules({
  folder,
  rules = NO_RULES,
  heights,
  waits,
  ground,
  roads,
  off,
  metal,
  starts,
  placed,
  rooms = null,
  symmetry,
}: {
  /** The project's folder. */
  folder: string;
  rules?: readonly FeatureRule[];
  /** The ground once it has sat still, or null while it is not known. */
  heights: Heights | null;
  /** The ground or what lies on it is about to change. */
  waits: boolean;
  ground: Omit<GroundParts, "heights" | "patches"> & { patches?: MapPatch[] };
} & Pick<
  FeatureJob,
  "roads" | "off" | "metal" | "starts" | "placed" | "symmetry" | "rooms"
>): RuledFeatures {
  // The paint of a large map is many megabytes to send.
  const looks = rules.some(
    ({ types, materials }) => types.length > 0 && materials.length > 0,
  );
  const { cover, floorIsPainted, tiles } = ground;
  const { rules: laid, rough, patches = NO_PATCHES } = ground;
  const rulesOff = looks ? ground.rulesOff : NO_PAINT.squares;
  const landforms = looks ? ground.landforms : NO_PAINT;
  const paint = looks ? ground.paint : NO_PAINT;
  const job = useMemo<FeatureJob | null>(
    () =>
      heights && rules.length > 0
        ? {
            ...{ rules, roads, off, metal, starts, symmetry, rooms },
            placed: placed.map(({ x, z, room }) => ({ x, z, room })),
            ground: {
              ...{ heights: sentHeights(heights), cover, rules: laid, rough },
              ...{ rulesOff, tiles, floorIsPainted, patches },
              ...{ landforms, paint },
            },
          }
        : null,
    [
      heights,
      rules,
      roads,
      off,
      metal,
      starts,
      symmetry,
      rooms,
      placed,
      cover,
      laid,
      rough,
      rulesOff,
      tiles,
      floorIsPainted,
      patches,
      landforms,
      paint,
    ],
  );
  const [made, setMade] = useState<{
    folder: string;
    job: FeatureJob;
    /** The last that could be worked out, and the rules that it is of. */
    of: readonly FeatureRule[];
    result: MadeFeatures | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (!job) return;
    const abort = new AbortController();
    featuresOffThread(job, abort.signal).then(
      (result) => {
        if (!abort.signal.aborted)
          setMade({ folder, job, of: job.rules, result, error: null });
      },
      (e: unknown) => {
        if (!abort.signal.aborted)
          setMade((before) => ({
            ...(before?.folder === folder
              ? before
              : { of: job.rules, result: null }),
            ...{ folder, job, error: errorText(e) },
          }));
      },
    );
    return () => abort.abort();
  }, [folder, job]);

  const last = job && made?.folder === folder ? made : null;
  const byRule = useMemo(
    () =>
      last?.result
        ? new Map(
            last.of.map(({ id }, n) => [id, last.result?.features[n] ?? []]),
          )
        : NONE,
    [last],
  );
  const now = useMemo(
    () => rules.flatMap(({ id }) => byRule.get(id) ?? []),
    [rules, byRule],
  );
  // The 3D view builds all models again for another list, which most changes of the map do not
  // make.
  const before = useRef(now);
  if (!isSame(before.current, now)) before.current = now;
  const all = before.current;
  return {
    ...{ byRule, all, error: last?.error ?? null },
    busy: rules.length > 0 && (waits || (job !== null && last?.job !== job)),
    tooMany: last?.error === null && last.result?.tooMany === true,
  };
}
