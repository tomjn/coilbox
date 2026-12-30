import { useEffect, useMemo, useState } from "react";
import { mapconvThumbUrl } from "../../../lib/assetUrl";
import {
  type DetailMaterials,
  type DetailTiles,
  mcGroundTextures,
  mcGroundWeights,
  mcImageInfo,
} from "../../bindings";
import {
  type GroundDetail,
  groundChoices,
  splatChannels,
} from "../../groundDetail";
import type { MapSplats } from "./mapDetailTexture";

type Textures = Awaited<ReturnType<typeof mcGroundTextures>>;
type Weights = Awaited<ReturnType<typeof mcGroundWeights>>;

/** The longest side the 3D view takes a whole map picture at. */
const PREVIEW_MAX = 2048;

/**
 * The author's picture at `path` as the view can load it: undefined with no
 * file, and until it is read.
 */
function usePicture(path: string, filesVersion: number) {
  const [read, setRead] = useState<{ path: string; src: string } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `filesVersion` reads a rewritten file again
  useEffect(() => {
    if (!path) return;
    let live = true;
    mcImageInfo({ path, max: PREVIEW_MAX })
      .then((info) => {
        const src = info.thumbFile
          ? mapconvThumbUrl(info.thumbFile)
          : info.thumb;
        if (live && src) setRead({ path, src });
      })
      // The field's own preview says why a file will not read.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [path, filesVersion]);
  return read?.path === path ? read.src : undefined;
}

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
    tiles,
    materials,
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
    /** What the heightmap was made with, when it has terrain tiles. */
    tiles?: DetailTiles;
    /** What the ground is covered and painted with. */
    materials?: DetailMaterials;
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
  const { cover, list = [], folder: project } = materials?.materials ?? {};
  const covering = list.find(({ id }) => id === cover)?.picture;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `picked` is the part of `ground` that is read, `covering` and `project` those of the materials, and `filesVersion` asks the output folder again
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
      ...(covering !== undefined && { materials: materials?.materials }),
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
  }, [picked, texture, outDir, filesVersion, covering, project]);

  const on = !!ground;
  const ownDistribution = ground?.distribution.file ?? "";
  // The author's own distribution replaces what the tiles and the materials carry.
  const detail = !ownDistribution && tiles?.tiles.length ? tiles : undefined;
  const folder = detail?.folder;
  const placed = detail?.tiles;
  const blend = detail?.blend;
  const own = ownDistribution ? undefined : materials;
  // Another tile size does not change them.
  const kinds = JSON.stringify([
    own?.materials?.cover,
    own?.materials?.list.map(({ id, detail }) => [id, detail]),
    own?.materials?.rules,
    own?.materials?.rulesOff,
    own?.painted,
  ]);
  const sources = JSON.stringify(ground?.layers.map(({ texture }) => texture));
  const [weights, setWeights] = useState<Weights | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` reads a rewritten heightmap again, and `kinds` is what is read of the materials
  useEffect(() => {
    setWeights(null);
    if (!on || !heightmap) return;
    let live = true;
    mcGroundWeights({
      heightmap,
      minHeight,
      maxHeight,
      textures: JSON.parse(sources),
      ...(folder !== undefined &&
        placed &&
        blend !== undefined && {
          tiles: { folder, tiles: placed, blend },
        }),
      ...own,
    })
      .then((w) => {
        if (live) setWeights(w);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [
    ...[on, heightmap, revision, minHeight, maxHeight],
    ...[folder, placed, blend, kinds, sources],
  ]);

  const ownNormals = ground?.detailNormals.file ?? "";
  const ownDistributionSrc = usePicture(ownDistribution, filesVersion);
  const ownNormalsSrc = usePicture(ownNormals, filesVersion);
  const distributionSrc = ownDistribution
    ? ownDistributionSrc
    : weights?.distribution;
  const detailNormalSrc = ownNormals ? ownNormalsSrc : weights?.detailNormals;

  const normalSrcs = useMemo(
    () => textures?.layers.map((l) => l.url ?? null),
    [textures],
  );
  const foreign = textures?.foreign ?? [];
  const keepsOwn = foreign.length > 0;
  const splats: MapSplats | undefined = useMemo(
    () =>
      ground && normalSrcs && distributionSrc && !keepsOwn
        ? {
            colour: null,
            normals: {
              normalSrcs,
              alpha: true,
              distribution: {
                ...splatChannels(ground),
                src: distributionSrc,
              },
            },
            detailNormalSrc: detailNormalSrc ?? null,
          }
        : undefined,
    [ground, normalSrcs, distributionSrc, detailNormalSrc, keepsOwn],
  );

  return {
    splats,
    closeUpSrc: (ground?.closeUp && textures?.closeUp?.url) || undefined,
    errors: textures?.layers.map((l) => l.error || null) ?? [],
    closeUpError: textures?.closeUp?.error ?? null,
    foreign,
  };
}
