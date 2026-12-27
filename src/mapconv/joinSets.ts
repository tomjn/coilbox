import type { MapFeatureSet } from "@/lib/mapFeatures/featuresLayer";

/** The two sets as one. With one of them null it is the other itself. */
export function joinSets(
  a: MapFeatureSet | null | undefined,
  b: MapFeatureSet | null | undefined,
): MapFeatureSet | null {
  if (!a || !b) return a ?? b ?? null;
  return {
    placed: [...a.placed, ...b.placed],
    types: new Map([...a.types, ...b.types]),
    models: new Map([...a.models, ...b.models]),
  };
}
