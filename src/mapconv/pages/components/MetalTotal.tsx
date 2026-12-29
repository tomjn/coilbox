import { Plural, Trans } from "@lingui/react/macro";

import { incomeOf } from "../../extractors";
import type { MetalSpot } from "../../mapDoc";
import { amountText } from "../../metalEdits";
import { useMetalTool } from "./metalToolContext";

/** What all the placed spots hold together, and what they earn with the chosen
 *  extractor (issue #7369). */
export function MetalTotal({ spots }: { spots: MetalSpot[] }) {
  const chosen = useMetalTool().extractor?.chosen;
  if (spots.length === 0) return null;
  const total = spots.reduce((sum, s) => sum + s.metal, 0);
  const amount = amountText(total);
  return (
    <div className="space-y-1 text-sm">
      <p>
        <Plural
          value={spots.length}
          one={`${amount} metal in # spot`}
          other={`${amount} metal in # spots`}
        />
      </p>
      {chosen && (
        <p>
          <Trans>
            {amountText(incomeOf(total, chosen.extractsMetal))} metal a second
            from all of them with {chosen.name}
          </Trans>
        </p>
      )}
    </div>
  );
}
