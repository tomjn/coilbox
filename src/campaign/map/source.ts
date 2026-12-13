import {
  type HandmadeMapRef,
  parseHandmadeMapRef,
} from "../../challenge/mapRef";
import { MAP_SKINS, type MapSkin } from "../../conquest/model";
import { isPlanetId, type PlanetId } from "../../conquest/planets";

/**
 * How a campaign names the map its missions are placed on. A generated map is
 * stored as its settings, which build the same map every time, and a hand-made
 * one by its id in the library.
 */
export type CampaignMapSource = GeneratedMapSource | HandmadeMapRef;

export interface GeneratedMapSource {
  source: "generated";
  style: MapSkin;
  seed: number;
  nodeCount: number;
  /** A galaxy shape, a land layout or "realstars". */
  layout?: string;
  /** Land styles only. */
  planet?: PlanetId;
  /** Real stars only. */
  radiusLy?: number;
}

export interface CampaignMap {
  source: CampaignMapSource;
  /** Location id to the author's name for it. */
  names?: Record<string, string>;
}

function parseGeneratedSource(
  v: Record<string, unknown>,
): GeneratedMapSource | null {
  const style = MAP_SKINS.find((skin) => skin === v.style);
  const { seed, nodeCount, layout, planet, radiusLy } = v;
  if (!style) return null;
  if (typeof seed !== "number" || !Number.isFinite(seed)) return null;
  if (
    typeof nodeCount !== "number" ||
    !Number.isInteger(nodeCount) ||
    nodeCount <= 0
  ) {
    return null;
  }
  return {
    source: "generated",
    style,
    seed,
    nodeCount,
    ...(typeof layout === "string" ? { layout } : {}),
    ...(isPlanetId(planet) ? { planet } : {}),
    ...(typeof radiusLy === "number" &&
    Number.isFinite(radiusLy) &&
    radiusLy > 0
      ? { radiusLy }
      : {}),
  };
}

function parseSource(value: unknown): CampaignMapSource | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  return v.source === "generated"
    ? parseGeneratedSource(v)
    : parseHandmadeMapRef(v);
}

function parseNames(value: unknown): Record<string, string> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const names = Object.entries(value).filter(
    (entry): entry is [string, string] =>
      typeof entry[1] === "string" && entry[1].trim() !== "",
  );
  return names.length > 0 ? Object.fromEntries(names) : undefined;
}

/** Read a campaign's map from untrusted input, or undefined to drop it. */
export function parseCampaignMap(value: unknown): CampaignMap | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const source = parseSource(v.source);
  if (!source) return undefined;
  const names = parseNames(v.names);
  return { source, ...(names ? { names } : {}) };
}
