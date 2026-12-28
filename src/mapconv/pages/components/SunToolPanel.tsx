/** The Sun tool's panel (issue #6073): the sun's direction and height, typed. */

import { useLingui } from "@lingui/react/macro";
import { createContext, useContext } from "react";

import { normalRot } from "../../symmetry";
import { ToolField } from "./ToolField";
import type { SunState } from "./useSunTool";

const SunContext = createContext<SunState>({
  angles: { direction: 0, height: 90 },
  set: () => {},
});

export const SunToolProvider = SunContext.Provider;

export function SunToolPanel() {
  const { t } = useLingui();
  const { angles, set } = useContext(SunContext);
  const field = (name: keyof typeof angles, value: number) => {
    const next =
      name === "height" ? Math.max(0, Math.min(90, value)) : normalRot(value);
    set({ ...angles, [name]: next });
  };
  return (
    <div className="flex flex-wrap gap-1">
      <ToolField
        label={t`Direction`}
        unit="°"
        value={String(angles.direction)}
        onCommit={(value) => field("direction", value)}
      />
      <ToolField
        label={t`Height`}
        unit="°"
        value={String(angles.height)}
        onCommit={(value) => field("height", value)}
      />
    </div>
  );
}
