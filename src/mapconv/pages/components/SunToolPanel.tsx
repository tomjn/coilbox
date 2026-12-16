/** The Sun tool's panel (issue #6073): the sun's direction and height, typed. */

import { useLingui } from "@lingui/react/macro";
import { createContext, useContext } from "react";

import { CommitField, parseNumber } from "./CommitField";
import type { SunState } from "./useSunTool";

const SunContext = createContext<SunState>({
  angles: { direction: 0, height: 90 },
  set: () => {},
});

export const SunToolProvider = SunContext.Provider;

export function SunToolPanel() {
  const { t } = useLingui();
  const { angles, set } = useContext(SunContext);
  const field = (name: keyof typeof angles, text: string) => {
    const value = parseNumber(text);
    if (value === null) return;
    const next =
      name === "height"
        ? Math.max(0, Math.min(90, value))
        : ((value % 360) + 360) % 360;
    set({ ...angles, [name]: next });
  };
  return (
    <div className="grid grid-cols-2 gap-3">
      <CommitField
        label={t`Direction (degrees)`}
        value={String(angles.direction)}
        onCommit={(text) => field("direction", text)}
      />
      <CommitField
        label={t`Height (degrees)`}
        value={String(angles.height)}
        onCommit={(text) => field("height", text)}
      />
    </div>
  );
}
