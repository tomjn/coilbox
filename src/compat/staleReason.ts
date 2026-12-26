import { t } from "@lingui/core/macro";
import type { CompatStale } from "./bindings";

/** One line for why a built mutator is out of date. */
export function staleReason(why: CompatStale): string {
  switch (why.kind) {
    case "manifest": {
      const { built, now } = why;
      return t`built from compatibility version ${built}, now ${now}`;
    }
    case "writer": {
      const { built, now } = why;
      return t`written by an older coilbox (writer ${built}, now ${now})`;
    }
    case "baseChecksum":
      return t`the game has changed since it was built`;
    case "palette":
      return t`the palette its models take their colours from has changed`;
    case "noMarker":
      return t`its record of what it was built from is missing`;
  }
}
