import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { ArrowDown, ArrowUp, ImagePlus, Loader2, Mountain } from "lucide-react";
import { patchesOf } from "../../patchEdits";
import type { MapToolPanelProps } from "./mapTools";
import { usePatchTool } from "./patchToolContext";
import {
  DeleteButton,
  ListRow,
  PutDownButton,
  ToolButton,
} from "./ToolButtons";
import { ToolField } from "./ToolField";
import { ToolPart } from "./ToolPart";
import { TurnButtons } from "./TurnButtons";

const round = (n: number) => String(Math.round(n * 100) / 100);

/**
 * The Patches tool's panel (issue #6655): Add picture, the patches with the top one first,
 * and the place, size, angle, blend width and heightmap of the selected one.
 */
export function PatchToolPanel({ doc }: MapToolPanelProps) {
  const { t } = useLingui();
  const tool = usePatchTool();
  const patches = patchesOf(doc);
  const one = patches.find((patch) => patch.id === tool.selected);
  const off = tool.whyNot !== null || tool.adding;

  const field = (
    label: string,
    key: "x" | "z" | "sizeX" | "sizeZ" | "angle" | "blend" | "low" | "high",
    unit?: string,
    /** Whether a number can be this. */
    fits: (n: number) => boolean = () => true,
  ) =>
    one && (
      <ToolField
        label={label}
        unit={unit}
        value={round(one[key] ?? 0)}
        onCommit={(n) => {
          if (fits(n)) tool.edit({ [key]: n });
        }}
      />
    );
  const isSide = (n: number) => n > 0 && n <= tool.largest;
  const noHeights = off || tool.noHeights !== null;

  return (
    <div className="space-y-2">
      <Button
        size="sm"
        variant="outline"
        aria-disabled={off || undefined}
        className={cn("h-7 px-2", off && "opacity-60")}
        onClick={() => {
          if (!off) tool.add();
        }}
      >
        {tool.adding ? <Loader2 className="animate-spin" /> : <ImagePlus />}
        <Trans>Add picture</Trans>
      </Button>
      {tool.whyNot && (
        <p className="text-xs text-muted-foreground">{tool.whyNot}</p>
      )}
      {tool.error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {tool.error}
        </p>
      )}
      {patches.length === 0 && !tool.whyNot && (
        <p className="text-xs text-muted-foreground">
          <Trans>
            A picture goes on the ground at one pixel for each elmo. The ground
            keeps its height, and shows where the picture is transparent.
          </Trans>
        </p>
      )}
      {patches.length > 0 && (
        <ul
          aria-label={t`Patches, the top one first`}
          className="max-h-48 overflow-auto"
        >
          {patches.toReversed().map((patch) => {
            const { id, name } = patch;
            const fault = tool.faults.find((one) => one.patch.id === id);
            return (
              <li key={id}>
                <div className="flex items-center gap-1">
                  <ListRow
                    on={id === one?.id}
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
                </div>
                {fault && (
                  <p className="break-words px-2 pb-1 text-xs text-destructive">
                    {fault.why}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {one && (
        <ToolPart
          name={one.name}
          end={<PutDownButton label={t`Clear selection`} onClick={tool.drop} />}
        >
          <div className="flex flex-wrap gap-1">
            {field(t`X`, "x")}
            {field(t`Z`, "z")}
          </div>
          <div className="flex flex-wrap gap-1">
            {field(t`Width`, "sizeX", t`elmos`, isSide)}
            {field(t`Depth`, "sizeZ", t`elmos`, isSide)}
          </div>
          <div className="flex">
            {field(t`Blend width`, "blend", t`elmos`, (n) => n >= 0)}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {field(t`Angle`, "angle", "°")}
            <TurnButtons
              name={t`Turn the selected patch`}
              noKeys
              onTurn={tool.turn}
            />
          </div>
          {one.heights !== undefined && (
            <>
              <div className="flex flex-wrap gap-1">
                {field(t`Low`, "low", t`elmos`)}
                {field(t`High`, "high", t`elmos`)}
              </div>
              <p className="text-xs text-muted-foreground">
                <Trans>
                  How far above the sea the darkest and the brightest of the
                  heightmap are, in elmos.
                </Trans>
              </p>
            </>
          )}
          {one.heights === undefined && tool.noHeights && (
            <p className="text-xs text-muted-foreground">{tool.noHeights}</p>
          )}
          <div className="flex flex-wrap gap-1.5">
            {one.heights === undefined ? (
              <Button
                size="sm"
                variant="outline"
                aria-disabled={noHeights || undefined}
                className={cn("h-7 px-2", noHeights && "opacity-60")}
                onClick={() => {
                  if (!noHeights) tool.addHeights();
                }}
              >
                <Mountain />
                <Trans>Add heightmap</Trans>
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2"
                onClick={tool.removeHeights}
              >
                <Trans>Remove heightmap</Trans>
              </Button>
            )}
            <span className="ml-auto">
              <DeleteButton onClick={tool.remove} />
            </span>
          </div>
        </ToolPart>
      )}
    </div>
  );
}
