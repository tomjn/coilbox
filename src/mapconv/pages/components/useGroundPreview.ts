import { useEffect, useMemo, useState } from "react";
import { mcGroundTextures, mcGroundWeights } from "../../bindings";
import {
  type GroundDetail,
  groundChoices,
  splatChannels,
} from "../../groundDetail";
import type { MapSplats } from "./mapDetailTexture";

type Textures = Awaited<ReturnType<typeof mcGroundTextures>>;
type Weights = Awaited<ReturnType<typeof mcGroundWeights>>;

/**
 * The Ground detail section as the 3D view draws it, before anything is
 * written. `ground` is undefined until the author changes the section, and the
 * view then shows the map folder's own textures.
 */
export function useGroundPreview(
  ground: GroundDetail | undefined,
  {
    heightmap,
    revision,
    minHeight,
    maxHeight,
    texture,
    outDir,
    filesVersion,
  }: {
    heightmap: string | undefined;
    /** Moves when the heightmap file is rewritten. */
    revision: unknown;
    minHeight: number;
    maxHeight: number;
    texture: string;
    outDir: string;
    /** Moves when the output folder's files change. */
    filesVersion: number;
  },
) {
  // Only what picks a file, so typing a tile size reads nothing again.
  const picked = ground
    ? JSON.stringify([
        ground.layers.map((l) => [l.texture, l.file]),
        ground.closeUp,
      ])
    : "";
  const [textures, setTextures] = useState<Textures | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `picked` is the part of `ground` that is read, and `filesVersion` asks the output folder again
  useEffect(() => {
    if (!ground) {
      setTextures(null);
      return;
    }
    let live = true;
    mcGroundTextures({
      outDir,
      texture: texture || undefined,
      // The numbers are not read here, and one half typed would not parse.
      choices: groundChoices({
        ...ground,
        layers: ground.layers.map((l) => ({
          ...l,
          tileSize: "",
          strength: "",
        })),
      }),
    })
      .then((t) => {
        if (live) setTextures(t);
      })
      .catch(() => {
        if (live) setTextures(null);
      });
    return () => {
      live = false;
    };
  }, [picked, texture, outDir, filesVersion]);

  const on = !!ground;
  const [weights, setWeights] = useState<Weights | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` reads a rewritten heightmap again
  useEffect(() => {
    setWeights(null);
    if (!on || !heightmap) return;
    let live = true;
    mcGroundWeights({ heightmap, minHeight, maxHeight })
      .then((w) => {
        if (live) setWeights(w);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [on, heightmap, revision, minHeight, maxHeight]);

  const normalSrcs = useMemo(
    () => textures?.layers.map((l) => l.url ?? null),
    [textures],
  );
  const foreign = textures?.foreign ?? [];
  const keepsOwn = foreign.length > 0;
  const splats: MapSplats | undefined = useMemo(
    () =>
      ground && normalSrcs && weights && !keepsOwn
        ? {
            colour: null,
            normals: {
              normalSrcs,
              alpha: true,
              distribution: {
                ...splatChannels(ground),
                src: weights.distribution,
              },
            },
            detailNormalSrc: weights.detailNormals,
          }
        : undefined,
    [ground, normalSrcs, weights, keepsOwn],
  );

  return {
    splats,
    closeUpSrc: (ground?.closeUp && textures?.closeUp?.url) || undefined,
    errors: textures?.layers.map((l) => l.error || null) ?? [],
    closeUpError: textures?.closeUp?.error ?? null,
    foreign,
  };
}
