import { plural, t } from "@lingui/core/macro";
import { type MapWorld, offeredOr } from "../../generateChoices";
import { locationNounKey } from "../../mapStyle";
import { isLandSkin, type MapSkin } from "../../model";
import { isPlanetId, type PlanetId } from "../../planets";
import {
  DEFAULT_RADIUS_LY,
  RADIUS_CHOICES,
  systemCountWithin,
} from "../../realstars";
import { landLayoutsFor } from "../../terrainGen";
import { sizeOptions } from "../../unlocks";

/** An option whose label is read when the picker draws, so it follows the
 * language. */
export const option = (value: string, label: () => string) => ({
  value,
  get label() {
    return label();
  },
});

const LAYOUT_OPTIONS = [
  option("random", () => t`Surprise me`),
  option("scatter", () => t`Scattered disc`),
  option("spiral", () => t`Spiral arms`),
  option("clusters", () => t`Clusters`),
  option("ring", () => t`Ring`),
  option("loop", () => t({ message: "Loop", context: "map shape" })),
  option("line", () => t({ message: "Line", context: "map shape" })),
  option("grid", () => t({ message: "Grid", context: "map shape" })),
  option("realstars", () => t`Real stars (the solar neighbourhood)`),
];
// Real stars are a galaxy and nothing else, and a disc and arms are a galaxy's
// words, so every other style gets the same shapes under plainer names.
const PLAIN_LAYOUT_OPTIONS = [
  option("random", () => t`Surprise me`),
  option("scatter", () => t`Scattered`),
  option("spiral", () => t`Spiral`),
  option("clusters", () => t`Clusters`),
  option("ring", () => t`Ring`),
  option("loop", () => t({ message: "Loop", context: "map shape" })),
  option("line", () => t({ message: "Line", context: "map shape" })),
  option("grid", () => t({ message: "Grid", context: "map shape" })),
];
// The land styles describe the land rather than how points are scattered.
const LAND_LAYOUT_OPTIONS = [
  option("random", () => t`Surprise me`),
  option("continent", () => t`One continent`),
  option("coast", () => t`Coast`),
  option("continents", () => t`Two continents`),
  option("archipelago", () => t`Archipelago`),
  option("inlandsea", () => t`Inland sea`),
  option("landlocked", () => t`Landlocked`),
];

export const WORLD_OPTIONS = [
  option("flat", () => t`Flat map`),
  option("globe", () => t`Globe`),
];

/** The shapes a style offers. A land style on a planet whose sea cannot be
 * crossed offers only the single-mass shapes. */
export const layoutOptionsFor = (style: MapSkin, planet?: PlanetId) => {
  if (style === "galaxy") return LAYOUT_OPTIONS;
  if (!isLandSkin(style)) return PLAIN_LAYOUT_OPTIONS;
  if (!isPlanetId(planet)) return LAND_LAYOUT_OPTIONS;
  const offered: readonly string[] = landLayoutsFor(planet);
  return LAND_LAYOUT_OPTIONS.filter(
    (o) => o.value === "random" || offered.includes(o.value),
  );
};

// Real-star galaxies are sized by radius, not by node count: every system
// inside the radius is on the map. Counts come from the catalogue so they
// cannot drift from the data.
export const RADIUS_OPTIONS = RADIUS_CHOICES.map((ly) =>
  option(String(ly), () => {
    const count = systemCountWithin(ly);
    return t`${ly} light years (${plural(count, { one: "# system", other: "# systems" })})`;
  }),
);

/** The settings that decide what a generated map looks like. */
export interface MapShapeValue {
  style: MapSkin;
  nodeCount: number;
  /** A galaxy shape, a land layout, "random" or "realstars". */
  layout?: string;
  /** Land styles only. Absent means "Surprise me". */
  planet?: PlanetId;
  /** Land styles only. Absent means a flat map. */
  world?: MapWorld;
  /** Real stars only. */
  radiusLy?: number;
}

const DEFAULT_NODE_COUNT = "18";

/**
 * `value` as the fields show it: a shape, size or radius that is not offered
 * now goes back to its default. `ceiling` is the unlocked level, which decides
 * the sizes on offer.
 */
export function offeredMapShape(value: MapShapeValue, ceiling: number) {
  const { style, planet } = value;
  return {
    style,
    planet,
    world: value.world ?? "flat",
    layout: offeredOr(value.layout, layoutOptionsFor(style, planet), "random"),
    nodeCount: Number(
      offeredOr(
        String(value.nodeCount),
        sizeOptions(ceiling, locationNounKey(style)),
        DEFAULT_NODE_COUNT,
      ),
    ),
    radiusLy: Number(
      offeredOr(
        String(value.radiusLy),
        RADIUS_OPTIONS,
        String(DEFAULT_RADIUS_LY),
      ),
    ),
  };
}
