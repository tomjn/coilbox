/**
 * What a list calls an atlas. The atlases of the indoor library are the styles that the Rooms tool
 * of the map editor has, so both call them the same. Any other goes by the id of its pack.
 */

import type { I18n } from "@lingui/core";
import { STYLE_NAMES } from "@/mapconv/styleLight";
import type { LegoAtlas } from "./atlas";

const INDOOR = "coilbox-indoor";

const NAMES = new Map(
  Object.entries(STYLE_NAMES).map(([style, name]) => [
    // The library's own atlas is the military style.
    style === "military" ? INDOOR : `${INDOOR}-${style}`,
    name,
  ]),
);

export function atlasName(
  { packId }: Pick<LegoAtlas, "packId">,
  i18n: I18n,
): string {
  const name = NAMES.get(packId);
  return name ? i18n._(name) : packId;
}
