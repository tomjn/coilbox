/**
 * Stand-ins for the parts of the New operation page that the setup rule tests
 * are not about, for use in a `vi.mock` factory. A factory cannot read a
 * top-level import, so a test reaches each with a dynamic `import` of this
 * file inside the factory.
 */
import { vi } from "vitest";

function GamePickerStub({
  value,
  games,
  onValueChange,
}: {
  value: string;
  games: { name: string }[];
  onValueChange: (name: string) => void;
}) {
  return (
    <div>
      {games.map((g) => (
        <button
          key={g.name}
          type="button"
          aria-pressed={g.name === value}
          onClick={() => onValueChange(g.name)}
        >
          Pick {g.name}
        </button>
      ))}
    </div>
  );
}

/** A button per game in place of the picker, whose art reads the frame. */
export const gamePicker = () => ({ GamePickerField: GamePickerStub });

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
