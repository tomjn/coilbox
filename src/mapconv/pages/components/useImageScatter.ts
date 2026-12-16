/**
 * The "From image" state of the Features tool (issue #6085): the picked image,
 * what each channel places, and the features those settings would add.
 */

import { useMemo, useState } from "react";

import type { MapFeature } from "../../mapDoc";
import {
  needsHeights,
  type ScatterGround,
  type ScatterSettings,
} from "../../scatter";
import {
  DEFAULT_CHANNELS,
  hasLowAlpha,
  type ImageChannels,
  scatterFromImage,
  withoutStanding,
} from "../../scatterImage";
import { useImagePlanes } from "../../useImagePlanes";
import type { ImageScatterState } from "./featureToolContext";

export function useImageScatter({
  active,
  settings,
  ground,
  worldWidth,
  worldHeight,
  features,
  add,
}: {
  /** The panel is showing, so the count is worth working out. */
  active: boolean;
  settings: ScatterSettings;
  ground: ScatterGround;
  worldWidth: number;
  worldHeight: number;
  /** The features the document has now. */
  features: MapFeature[];
  /** Add the features to the document, as one change. */
  add: (features: MapFeature[]) => void;
}): ImageScatterState {
  const [picked, setPicked] = useState<{ path: string; seed: number } | null>(
    null,
  );
  const [channels, setChannels] = useState<ImageChannels>(DEFAULT_CHANNELS);
  const [vents, setVents] = useState(false);
  const { planes, error, reading } = useImagePlanes(
    picked,
    worldWidth,
    worldHeight,
  );
  const canMarkVents = useMemo(() => !!planes && hasLowAlpha(planes), [planes]);

  const seed = picked?.seed ?? 0;
  const { heights, metal, starts } = ground;
  const scattered = useMemo(() => {
    if (!active || !planes) return NOTHING;
    if (needsHeights(settings) && !heights) return NOTHING;
    return scatterFromImage({
      image: planes,
      channels,
      vents,
      settings,
      ground: { heights, metal, starts },
      worldWidth,
      worldHeight,
      seed,
    });
  }, [
    active,
    planes,
    channels,
    vents,
    settings,
    heights,
    metal,
    starts,
    worldWidth,
    worldHeight,
    seed,
  ]);

  const placed = useMemo(
    () => withoutStanding(scattered, features),
    [scattered, features],
  );

  return {
    path: picked?.path ?? "",
    setPath: (path) =>
      setPicked(
        path ? { path, seed: Math.floor(Math.random() * 2 ** 32) } : null,
      ),
    channels,
    setChannel: (channel, patch) =>
      setChannels((c) => ({ ...c, [channel]: { ...c[channel], ...patch } })),
    vents,
    setVents,
    canMarkVents,
    reading,
    error,
    placed,
    apply: () => {
      if (placed.length > 0) add(placed);
    },
  };
}

const NOTHING: MapFeature[] = [];
