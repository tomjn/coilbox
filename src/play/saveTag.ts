import { t } from "@lingui/core/macro";
import type { SaveTag } from "./saves";

/** What a card says started its match. */
export function tagLabel(tag: SaveTag): string {
  switch (tag) {
    case "skirmish":
      return t`Skirmish`;
    case "campaign":
      return t`Campaign`;
    case "conquest":
      return t`Conquest`;
    case "warpath":
      return t`Warpath`;
    case "multiplayer":
      return t`Multiplayer`;
  }
}

/** The link back to where a game was started, named by what it was. */
export function backLabel(tag: SaveTag | undefined): string {
  switch (tag) {
    case "skirmish":
      return t`Back to Singleplayer`;
    case "campaign":
      return t`Back to the campaign`;
    case "conquest":
      return t`Back to the conquest`;
    case "warpath":
      return t`Back to the warpath`;
    case "multiplayer":
      return t`Back to the battle`;
    default:
      return t`Back to where it started`;
  }
}
