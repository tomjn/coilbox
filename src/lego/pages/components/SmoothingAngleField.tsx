import { Trans } from "@lingui/react/macro";
import { Input } from "@picoframe/frame";
import { useState } from "react";

/**
 * The angle a recalculation of normals smooths up to, in degrees. The field
 * holds what is typed until it is left, so a half-typed "22." stays as it is.
 */
export function SmoothingAngleField({
  value,
  onCommit,
}: {
  value: number;
  onCommit: (degrees: number) => void;
}) {
  const shown = String(value);
  /** What is being typed, or null while nothing is. */
  const [typed, setTyped] = useState<string | null>(null);

  function commit() {
    setTyped(null);
    const degrees = Number(typed);
    if (typed?.trim() && Number.isFinite(degrees)) {
      onCommit(Math.min(180, Math.max(0, degrees)));
    }
  }

  return (
    <div className="mt-1.5 flex items-center gap-2">
      <label
        htmlFor="lego-normals-angle"
        className="text-xs text-muted-foreground"
      >
        <Trans>Smoothing angle</Trans>
      </label>
      <Input
        id="lego-normals-angle"
        inputMode="decimal"
        value={typed ?? shown}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") setTyped(null);
        }}
        className="h-6 w-16 text-right"
      />
      <span className="text-xs text-muted-foreground">
        <Trans>degrees, for the next recalculation</Trans>
      </span>
    </div>
  );
}
