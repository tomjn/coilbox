/**
 * The Compile page's Ground detail section (#6089): the four detail textures
 * the engine weighs by the distribution's red, green, blue and alpha, the
 * close up texture, and the author's own whole map images (#6090). Numbers are
 * kept as typed, like the mapinfo fields.
 */

export type LayerTexture = "rock" | "pebbles" | "ground" | "shore" | "file";

export interface GroundLayer {
  texture: LayerTexture;
  /** The author's DNTS file, used when `texture` is "file". */
  file: string;
  /** Elmos one tile covers. Empty takes {@link DEFAULT_TILE_SIZE}. */
  tileSize: string;
  /** Empty takes {@link DEFAULT_STRENGTH}. */
  strength: string;
}

export type Shrink = "full" | "half" | "quarter";

/** One of the author's own images stretched over the whole map. */
export interface GroundPicture {
  /** Empty for none. */
  file: string;
  /** How much smaller than the file it is written. */
  shrink: Shrink;
}

export interface GroundDetail {
  layers: GroundLayer[];
  /** `resources.detailTex`, empty for none. */
  closeUp: string;
  /** In place of the generated `resources.splatDistrTex`. */
  distribution: GroundPicture;
  /** In place of the generated `resources.detailNormalTex`. */
  detailNormals: GroundPicture;
  /** `resources.specularTex`. */
  specular: GroundPicture;
}

export const DEFAULT_TILE_SIZE = 100;
export const DEFAULT_STRENGTH = 1;

const layer = (texture: LayerTexture): GroundLayer => ({
  texture,
  file: "",
  tileSize: String(DEFAULT_TILE_SIZE),
  strength: String(DEFAULT_STRENGTH),
});

const noPicture: GroundPicture = { file: "", shrink: "full" };

export const defaultGroundDetail: GroundDetail = {
  layers: [layer("rock"), layer("pebbles"), layer("ground"), layer("shore")],
  closeUp: "",
  distribution: noPicture,
  detailNormals: noPicture,
  specular: noPicture,
};

const numberOr = (text: string, fallback: number) =>
  text.trim() === "" ? fallback : Number(text);

/** The tile size typed, or NaN when it is not a number above 0. */
export function tileSizeOf(text: string): number {
  const n = numberOr(text, DEFAULT_TILE_SIZE);
  return Number.isFinite(n) && n > 0 ? n : Number.NaN;
}

/** The strength typed, or NaN when it is not a number of 0 or more. */
export function strengthOf(text: string): number {
  const n = numberOr(text, DEFAULT_STRENGTH);
  return Number.isFinite(n) && n >= 0 ? n : Number.NaN;
}

/** `splats.texScales` for a tile `tileSize` elmos across. */
export function tileScale(tileSize: number): number {
  return 1 / tileSize;
}

type Four = [number, number, number, number];

/** What the preview tiles and weighs by, a value that does not read taking the
 *  default until it does. */
export function splatChannels({ layers }: GroundDetail): {
  texScales: Four;
  texMults: Four;
} {
  return {
    texScales: layers.map((l) =>
      tileScale(tileSizeOf(l.tileSize) || DEFAULT_TILE_SIZE),
    ) as Four,
    texMults: layers.map((l) => {
      const n = strengthOf(l.strength);
      return Number.isNaN(n) ? DEFAULT_STRENGTH : n;
    }) as Four,
  };
}

/** The section as the write and preview commands take it. */
export function groundChoices({
  layers,
  closeUp,
  distribution,
  detailNormals,
  specular,
}: GroundDetail) {
  return {
    layers: layers.map((l) => ({
      texture: l.texture,
      file: l.texture === "file" ? l.file : "",
      tileSize: tileSizeOf(l.tileSize),
      strength: strengthOf(l.strength),
    })),
    closeUp,
    distribution,
    detailNormals,
    specular,
  };
}

/** Whether every number reads, so the section can be written. */
export function groundReads({ layers }: GroundDetail): boolean {
  return layers.every(
    (l) =>
      !Number.isNaN(tileSizeOf(l.tileSize)) &&
      !Number.isNaN(strengthOf(l.strength)),
  );
}

/** The author's own files the section names. */
export function groundFiles({
  layers,
  closeUp,
  distribution,
  detailNormals,
  specular,
}: GroundDetail): string[] {
  return [
    ...layers.filter((l) => l.texture === "file").map((l) => l.file),
    closeUp,
    distribution.file,
    detailNormals.file,
    specular.file,
  ].filter(Boolean);
}

/** A saved section, filled out where it is short. Undefined when the draft
 *  holds none. */
export function readSavedGroundDetail(
  saved: GroundDetail | undefined,
): GroundDetail | undefined {
  if (!saved) return undefined;
  return {
    layers: defaultGroundDetail.layers.map((d, i) => ({
      ...d,
      ...saved.layers?.[i],
    })),
    closeUp: saved.closeUp ?? "",
    distribution: { ...noPicture, ...saved.distribution },
    detailNormals: { ...noPicture, ...saved.detailNormals },
    specular: { ...noPicture, ...saved.specular },
  };
}
