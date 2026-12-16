/** The Measure tool's panel (issue #6071): what lies between the two points. */

import { Trans } from "@lingui/react/macro";
import { createContext, useContext } from "react";

import { measureBetween } from "../../measure";
import type { MeasureState } from "./useMeasureTool";

const MeasureContext = createContext<MeasureState>({
  points: [],
  groundAt: null,
});

export const MeasureToolProvider = MeasureContext.Provider;

export function MeasureToolPanel() {
  const { points, groundAt } = useContext(MeasureContext);
  const [from, to] = points;
  if (!from || !to || !groundAt) {
    return (
      <p className="text-xs text-muted-foreground">
        {from ? (
          <Trans>Click the ground to set the second point.</Trans>
        ) : (
          <Trans>Click the ground to set the first point.</Trans>
        )}
      </p>
    );
  }
  const { distance, rise, slope } = measureBetween(groundAt, from, to);
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
      <dt className="text-muted-foreground">
        <Trans>Distance</Trans>
      </dt>
      <dd>
        <Trans>{Math.round(distance)} elmos</Trans>
      </dd>
      <dt className="text-muted-foreground">
        <Trans>Height difference</Trans>
      </dt>
      <dd>
        <Trans>{Math.round(rise) || 0} elmos</Trans>
      </dd>
      <dt className="text-muted-foreground">
        <Trans>Average slope</Trans>
      </dt>
      <dd>{Math.round(slope)}°</dd>
    </dl>
  );
}
