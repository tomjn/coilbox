import { useLingui } from "@lingui/react/macro";
import { ArrowDown, ArrowUp } from "lucide-react";
import { landformsOf } from "../../landformEdits";
import type { Landform, MapDoc } from "../../mapDoc";
import type { RampToolState } from "./rampToolContext";
import { ListRow, ToolButton } from "./ToolButtons";

interface NamedLandform {
  landform: Landform;
  name: string;
}

/** The ramps and paths, each with its name, which is its number from the bottom. */
export function useNamedLandforms(doc: MapDoc): NamedLandform[] {
  const { t } = useLingui();
  return landformsOf(doc).map((landform, n) => {
    const number = n + 1;
    const name =
      landform.kind === "ramp" ? t`Ramp ${number}` : t`Path ${number}`;
    return { landform, name };
  });
}

/** The ramps and paths with the top one first, in the panels of both tools. */
export function LandformList({
  landforms,
  tool,
}: {
  landforms: readonly NamedLandform[];
  tool: Pick<RampToolState, "selected" | "pick" | "canReorder" | "reorder">;
}) {
  const { t } = useLingui();
  if (landforms.length === 0) return null;
  return (
    <ul
      aria-label={t`Ramps and paths, the top one first`}
      className="max-h-48 overflow-auto"
    >
      {landforms.toReversed().map(({ landform: { id }, name }) => (
        <li key={id} className="flex items-center gap-1">
          <ListRow
            on={id === tool.selected}
            className="w-auto min-w-0 flex-1"
            onClick={() => tool.pick(id)}
          >
            <span className="truncate">{name}</span>
          </ListRow>
          <ToolButton
            icon={ArrowUp}
            label={t`Move ${name} up`}
            plain
            disabled={!tool.canReorder(id, 1)}
            onClick={() => tool.reorder(id, 1)}
          />
          <ToolButton
            icon={ArrowDown}
            label={t`Move ${name} down`}
            plain
            disabled={!tool.canReorder(id, -1)}
            onClick={() => tool.reorder(id, -1)}
          />
        </li>
      ))}
    </ul>
  );
}
