import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { ArrowDown, ArrowUp, ImagePlus, Loader2, Mountain } from "lucide-react";
import { patchesOf } from "../../patchEdits";
import { useMirror } from "../../useMirror";
import { CommitField, parseNumber } from "./CommitField";
import type { MapToolPanelProps } from "./mapTools";
import { usePatchTool } from "./patchToolContext";

const round = (n: number) => String(Math.round(n * 100) / 100);

/**
 * The Patches tool's panel (issue #6655): Add picture, the patches with the top one first,
 * and the place, size, angle, blend width and heightmap of the selected one.
 */
export function PatchToolPanel({ doc }: MapToolPanelProps) {
  const { t } = useLingui();
  const tool = usePatchTool();
  const { symmetry, mirror } = useMirror();
  const patches = patchesOf(doc);
  const one = patches.find((patch) => patch.id === tool.selected);
  const off = tool.whyNot !== null || tool.adding;

  const field = (
    label: string,
    key: "x" | "z" | "sizeX" | "sizeZ" | "angle" | "blend" | "low" | "high",
    /** Whether a number can be this. */
    fits: (n: number) => boolean = () => true,
  ) =>
    one && (
      <CommitField
        label={label}
        value={round(one[key] ?? 0)}
        onCommit={(text) => {
          const n = parseNumber(text);
          if (n !== null && fits(n)) tool.edit({ [key]: n });
        }}
      />
    );
  const positive = (n: number) => n > 0;
  const noHeights = off || tool.noHeights !== null;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Button
          size="sm"
          variant="outline"
          aria-disabled={off || undefined}
          className={off ? "opacity-60" : undefined}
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
              A picture goes on the ground at one pixel for each elmo. The
              ground keeps its height, and shows where the picture is
              transparent.
            </Trans>
          </p>
        )}
      </div>
      {symmetry !== "none" && mirror && (
        <p className="text-xs text-muted-foreground">
          <Trans>
            Patches are not mirrored. Add one for each side of the map.
          </Trans>
        </p>
      )}
      {patches.length > 0 && (
        <ul
          aria-label={t`Patches, the top one first`}
          className="max-h-48 overflow-auto"
        >
          {patches.toReversed().map((patch, n) => {
            const { id, name } = patch;
            const fault = tool.faults.find((one) => one.patch.id === id);
            const [first, last] = [n === 0, n === patches.length - 1];
            return (
              <li key={id}>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant={id === one?.id ? "default" : "ghost"}
                    className="min-w-0 flex-1 justify-start font-normal"
                    aria-pressed={id === one?.id}
                    onClick={() => tool.pick(id)}
                  >
                    <span className="truncate">{name}</span>
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    disabled={first}
                    aria-label={t`Move ${name} up`}
                    onClick={() => tool.reorder(id, 1)}
                  >
                    <ArrowUp className="size-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    disabled={last}
                    aria-label={t`Move ${name} down`}
                    onClick={() => tool.reorder(id, -1)}
                  >
                    <ArrowDown className="size-4" />
                  </Button>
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
        <>
          <div className="grid grid-cols-2 gap-3">
            {field(t`X`, "x")}
            {field(t`Z`, "z")}
            {field(t`Width`, "sizeX", positive)}
            {field(t`Depth`, "sizeZ", positive)}
            {field(t`Angle in degrees`, "angle")}
            {field(t`Blend width`, "blend", (n) => n >= 0)}
          </div>
          {one.heights === undefined ? (
            <div className="space-y-2">
              <Button
                size="sm"
                variant="outline"
                aria-disabled={noHeights || undefined}
                className={noHeights ? "opacity-60" : undefined}
                onClick={() => {
                  if (!noHeights) tool.addHeights();
                }}
              >
                <Mountain />
                <Trans>Add heightmap</Trans>
              </Button>
              {tool.noHeights && (
                <p className="text-xs text-muted-foreground">
                  {tool.noHeights}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-3">
                {field(t`Low`, "low")}
                {field(t`High`, "high")}
              </div>
              <p className="text-xs text-muted-foreground">
                <Trans>
                  How far above the sea the darkest and the brightest of the
                  heightmap are, in elmos.
                </Trans>
              </p>
              <Button size="sm" variant="outline" onClick={tool.removeHeights}>
                <Trans>Remove heightmap</Trans>
              </Button>
            </div>
          )}
          <Button size="sm" variant="outline" onClick={tool.remove}>
            <Trans>Delete patch</Trans>
          </Button>
        </>
      )}
    </div>
  );
}
