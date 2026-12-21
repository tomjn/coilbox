/**
 * Stand-ins for the parts of the New operation page that the setup rule tests
 * are not about, for use in a `vi.mock` factory. A factory cannot read a
 * top-level import, so a test reaches each with a dynamic `import` of this
 * file inside the factory.
 */
import { vi } from "vitest";

/** A button per game in place of the switcher, whose icons read the frame. */
export function switcher() {
  return {
    GameSwitcher: ({
      chips,
      selectedKey,
      onSelect,
    }: {
      chips: { key: string; game: string }[];
      selectedKey: string | undefined;
      onSelect: (key: string) => void;
    }) => (
      <div>
        {chips.map((c) => (
          <button
            key={c.key}
            type="button"
            aria-pressed={c.key === selectedKey}
            onClick={() => onSelect(c.key)}
          >
            Pick {c.game}
          </button>
        ))}
      </div>
    ),
  };
}

/** The Warpath records, which the page reads for both modes. */
export async function runsModule(saved: unknown[] = []) {
  const { emptyMeta } = await import("../../runlite/model");
  return {
    useRuns: () => ({
      saveRun: async (id: string, run: unknown) => {
        saved.push({ id, run });
      },
    }),
    useRunMeta: () => ({ meta: emptyMeta, loading: false, error: null }),
  };
}

/** The drawer, which needs the frame's provider. */
export const noDrawer = () => ({ open: vi.fn(), close: vi.fn() });
