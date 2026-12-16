/**
 * The Sea level control (issue #6074). A drag shows its heights on the 3D view
 * through `onPreview`, and they are written once, on release.
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { useMemo } from "react";

import { Slider } from "@/components/ui/slider";
import {
  heightsAtSeaLevel,
  seaLevelBounds,
  underWaterShare,
  waterCounts,
} from "../../seaLevel";

export interface HeightPair {
  minHeight: number;
  maxHeight: number;
}

export function SeaLevelControl({
  words,
  heights,
  preview,
  onPreview,
  onCommit,
  disabled,
}: {
  /** The heightmap's words as the compile will write them. */
  words: Uint16Array;
  /** The form's heights. */
  heights: HeightPair;
  /** The heights under the pointer during a drag. */
  preview: HeightPair | null;
  onPreview: (preview: HeightPair | null) => void;
  onCommit: (heights: HeightPair) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const counts = useMemo(() => waterCounts(words), [words]);
  const { minHeight: min, maxHeight: max } = heights;
  if (max <= min) return null;
  const shown = preview ?? heights;
  const [lowest, highest] = seaLevelBounds(counts, min, max);
  const share = (
    underWaterShare(counts, shown.minHeight, shown.maxHeight) * 100
  ).toFixed(1);
  const at = (level: number) => heightsAtSeaLevel(level, min, max);

  return (
    <div className="space-y-2 text-sm">
      <span className="font-medium leading-none">
        <Trans>Sea level</Trans>
      </span>
      <Slider
        thumbLabel={t`Sea level`}
        className="py-1"
        min={lowest}
        max={highest}
        step={1}
        value={[-shown.minHeight]}
        disabled={disabled}
        onValueChange={([level]) => onPreview(at(level))}
        onValueCommit={([level]) => {
          onPreview(null);
          onCommit(at(level));
        }}
        // A drag that ends where it began, or is cut off, writes nothing.
        onLostPointerCapture={() => onPreview(null)}
      />
      <p className="text-xs text-muted-foreground">
        <Trans>{share}% of the map is under water</Trans>
      </p>
    </div>
  );
}
