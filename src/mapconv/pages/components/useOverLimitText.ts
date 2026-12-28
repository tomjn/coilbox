import { useLingui } from "@lingui/react/macro";
import type { OverlayFile } from "../../bindings";
import { overLimit } from "../../overlayFiles";

/** Why the points of a file are not taken in for their number, as text. */
export function useOverLimitText() {
  const { t } = useLingui();
  return ({ key, overlay }: OverlayFile): string | undefined => {
    const name = `${key}.lua`;
    switch (overlay && overLimit(overlay)) {
      case "points":
        return t`${name} has too many points.`;
      case "features":
        return t`${name} has too many different features.`;
    }
  };
}
