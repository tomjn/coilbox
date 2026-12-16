/**
 * The Compile page's Ground detail section (#6089): the four detail textures
 * the engine weighs by the distribution's red, green, blue and alpha, and the
 * close up texture. Numbers are kept as typed, like the mapinfo fields.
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

export interface GroundDetail {
  layers: GroundLayer[];
  /** `resources.detailTex`, empty for none. */
  closeUp: string;
}

export const DEFAULT_TILE_SIZE = 100;
export const DEFAULT_STRENGTH = 1;

const layer = (texture: LayerTexture): GroundLayer => ({
  texture,
  file: "",
  tileSize: String(DEFAULT_TILE_SIZE),
  strength: String(DEFAULT_STRENGTH),
});

export const defaultGroundDetail: GroundDetail = {
  layers: [layer("rock"), layer("pebbles"), layer("ground"), layer("shore")],
  closeUp: "",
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
export function groundChoices({ layers, closeUp }: GroundDetail) {
  return {
    layers: layers.map((l) => ({
      texture: l.texture,
      file: l.texture === "file" ? l.file : "",
      tileSize: tileSizeOf(l.tileSize),
      strength: strengthOf(l.strength),
    })),
    closeUp,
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
export function groundFiles({ layers, closeUp }: GroundDetail): string[] {
  return [
    ...layers.filter((l) => l.texture === "file").map((l) => l.file),
    closeUp,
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
  };
}
