import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { useId, useState } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { allyPaletteColor } from "@/lib/allyPalette";
import { deleteBox, renameBox, spadsCommands } from "../../boxEdits";
import type { StartBox } from "../../mapDoc";
import type { MirrorRule } from "../../metalEdits";
import { useMirror } from "../../useMirror";
import { useBoxTool } from "./boxToolContext";
import { CommitField } from "./CommitField";
import type { MapToolPanelProps } from "./mapTools";

/**
 * The Start boxes tool's panel: the boxes, the selected one's names, corners and
 * start points, and what is written from them. Every change to the document goes
 * through `change`, so the rail's undo takes it back.
 */
export function BoxToolPanel({ doc, change }: MapToolPanelProps) {
  const { t } = useLingui();
  const id = useId();
  const tool = useBoxTool();
  const { selected, select, drawing, addingPoint, offer } = tool;
  const { symmetry, worldWidth, worldHeight, mirror } = useMirror();
  const rule: MirrorRule = { symmetry, worldWidth, worldHeight, on: mirror };
  const boxes = doc.startBoxes;
  const box = selected ? boxes[selected.box] : undefined;
  const corners = box?.boxes.reduce((n, shape) => n + shape.length, 0) ?? 0;
  const setBoxes = (startBoxes: StartBox[]) => change({ ...doc, startBoxes });
  const starts = boxes.map((b) => b.startPoints[0] ?? null);
  // Kept with the list it was copied from, so the line goes once that changes.
  const [copy, setCopy] = useState<{
    boxes: StartBox[];
    reshaped: number;
    failed: boolean;
  } | null>(null);
  const copied = copy?.boxes === boxes ? copy : null;
  const copyCommands = () => {
    const { lines, reshaped } = spadsCommands(boxes, worldWidth, worldHeight);
    navigator.clipboard.writeText(lines.join("\n")).then(
      () => setCopy({ boxes, reshaped, failed: false }),
      () => setCopy({ boxes, reshaped, failed: true }),
    );
  };

  return (
    <div className="space-y-4">
      {boxes.length === 0 && offer.length > 0 && (
        <Button size="sm" variant="outline" onClick={() => setBoxes(offer)}>
          <Plural
            value={offer.length}
            one="Use the box in map_startboxes.lua"
            other="Use the # boxes in map_startboxes.lua"
          />
        </Button>
      )}
      {tool.offerError && (
        <p className="break-words text-xs text-destructive">
          {tool.offerError}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant={drawing ? "default" : "outline"}
          aria-pressed={drawing}
          onClick={() => tool.setDrawing(!drawing)}
        >
          <Trans>Add box</Trans>
        </Button>
        {drawing && (
          <p className="text-sm">
            <Plural
              value={tool.draftCorners}
              one="# corner"
              other="# corners"
            />
          </p>
        )}
      </div>
      {boxes.length > 0 && (
        <ul aria-label={t`Start boxes`} className="max-h-48 overflow-auto">
          {boxes.map((b, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: boxes have no id, and the list is replaced as a whole on every change
            <li key={i}>
              <Button
                size="sm"
                variant={i === selected?.box ? "default" : "ghost"}
                className="w-full justify-start gap-2 font-normal"
                aria-pressed={i === selected?.box}
                onClick={() => select({ kind: "box", box: i })}
              >
                <span
                  aria-hidden
                  className="size-3 shrink-0 rounded-sm"
                  style={{ background: allyPaletteColor(i) }}
                />
                {b.nameLong || t`Box ${i + 1}`}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {box && selected && (
        <>
          <CommitField
            key={`long-${selected.box}`}
            label={t`Long name`}
            inputMode="text"
            value={box.nameLong}
            onCommit={(name) =>
              setBoxes(renameBox(boxes, selected.box, "nameLong", name))
            }
          />
          <CommitField
            key={`short-${selected.box}`}
            label={t`Short name`}
            inputMode="text"
            value={box.nameShort}
            onCommit={(name) =>
              setBoxes(renameBox(boxes, selected.box, "nameShort", name))
            }
          />
          <p className="text-sm">
            <Plural value={corners} one="# corner" other="# corners" />
          </p>
          {box.startPoints.length > 0 && (
            <ul aria-label={t`Start points`}>
              {box.startPoints.map((p, i) => {
                const on = selected.kind === "point" && selected.point === i;
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: points have no id, and the list is replaced as a whole on every change
                  <li key={i}>
                    <Button
                      size="sm"
                      variant={on ? "default" : "ghost"}
                      className="w-full justify-start font-normal"
                      aria-pressed={on}
                      onClick={() =>
                        select({ kind: "point", box: selected.box, point: i })
                      }
                    >
                      {t`Start point ${i + 1}: X ${Math.round(p.x)}, Z ${Math.round(p.z)}`}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={addingPoint ? "default" : "outline"}
              aria-pressed={addingPoint}
              onClick={() => tool.setAddingPoint(!addingPoint)}
            >
              <Trans>Add start point</Trans>
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const next = deleteBox(boxes, selected.box, rule);
                setBoxes(next.boxes);
                select(next.selected);
                tool.setAddingPoint(false);
              }}
            >
              <Trans>Delete box</Trans>
            </Button>
          </div>
          {tool.refused && (
            <p className="text-xs text-destructive">
              <Trans>That point is outside the box.</Trans>
            </p>
          )}
        </>
      )}
      {boxes.length > 0 && (
        <Button
          size="sm"
          variant="outline"
          className="h-auto whitespace-normal py-1"
          disabled={starts.every((s) => s === null)}
          onClick={() => tool.fillStartPositions(starts)}
        >
          <Trans>Use the start points as start positions</Trans>
        </Button>
      )}
      {boxes.length > 0 && (
        <div className="space-y-1">
          <Button size="sm" variant="outline" onClick={copyCommands}>
            <Trans>Copy as SPADS commands</Trans>
          </Button>
          <output className="block text-xs">
            {copied?.failed === false && (
              <>
                <Plural
                  value={boxes.length}
                  one="Copied # box."
                  other="Copied # boxes."
                />{" "}
                <Plural
                  value={copied.reshaped}
                  one="# was not a rectangle."
                  other="# were not rectangles."
                />
              </>
            )}
            {copied?.failed && (
              <span className="text-destructive">
                <Trans>The commands could not be copied.</Trans>
              </span>
            )}
          </output>
        </div>
      )}
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={id} className="font-normal">
          <Trans>Write the Zero-K start box file</Trans>
        </Label>
        <Switch
          id={id}
          checked={doc.outputs.startBoxes === true}
          onCheckedChange={(on) =>
            change({ ...doc, outputs: { ...doc.outputs, startBoxes: on } })
          }
        />
      </div>
    </div>
  );
}
