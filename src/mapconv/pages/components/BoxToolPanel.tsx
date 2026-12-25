import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { useId, useState } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { allyPaletteColor } from "@/lib/allyPalette";
import { renameBox, spadsCommands } from "../../boxEdits";
import type { MapPoint, StartBox } from "../../mapDoc";
import { useMirror } from "../../useMirror";
import { useBoxTool } from "./boxToolContext";
import { CommitField } from "./CommitField";
import type { MapToolPanelProps } from "./mapTools";
import { CHOSEN, DeleteButton, ListRow, PutDownButton } from "./ToolButtons";
import { ToolPart } from "./ToolPart";

/**
 * The Start boxes tool's panel: the boxes, what is being added, or the selected
 * box's names, corners and start points, and what is written from them. Every change
 * to the document goes through `change`, so the rail's undo takes it back.
 */
export function BoxToolPanel({ doc, change }: MapToolPanelProps) {
  const { t } = useLingui();
  const id = useId();
  const tool = useBoxTool();
  const { selected, select, drawing, addingPoint, offer } = tool;
  const { worldWidth, worldHeight } = useMirror();
  const boxes = doc.startBoxes;
  const box = selected ? boxes[selected.box] : undefined;
  const corners = box?.boxes.reduce((n, shape) => n + shape.length, 0) ?? 0;
  const setBoxes = (startBoxes: StartBox[]) => change({ ...doc, startBoxes });
  const rename = (field: "nameLong" | "nameShort", name: string) => {
    if (!selected) return;
    setBoxes(renameBox(boxes, selected.box, field, name));
    select(selected);
  };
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

  const nameOf = (i: number) => boxes[i].nameLong || t`Box ${i + 1}`;
  const pointText = (p: MapPoint, i: number) =>
    t`Start point ${i + 1}: X ${Math.round(p.x)}, Z ${Math.round(p.z)}`;
  /** What Delete and the arrow keys act on. */
  const selectedName = () => {
    if (!selected) return "";
    const name = nameOf(selected.box);
    if (selected.kind === "corner")
      return t`${name}, corner ${selected.corner + 1}`;
    if (selected.kind === "point")
      return t`${name}, start point ${selected.point + 1}`;
    return name;
  };

  return (
    <div className="space-y-2">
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
      <Button
        size="sm"
        variant="outline"
        className={cn("h-7 px-2", drawing && CHOSEN)}
        aria-pressed={drawing}
        onClick={() => tool.setDrawing(!drawing)}
      >
        <Trans>Add box</Trans>
      </Button>
      {boxes.length > 0 && (
        <ul aria-label={t`Start boxes`} className="max-h-48 overflow-auto">
          {boxes.map((_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: boxes have no id, and the list is replaced as a whole on every change
            <li key={i}>
              <ListRow
                on={i === selected?.box}
                onClick={() => select({ kind: "box", box: i })}
              >
                <span
                  aria-hidden
                  className="size-3 shrink-0 rounded-sm"
                  style={{ background: allyPaletteColor(i) }}
                />
                <span className="truncate">{nameOf(i)}</span>
              </ListRow>
            </li>
          ))}
        </ul>
      )}
      {drawing && (
        <ToolPart
          name={t`New box`}
          end={
            <PutDownButton
              label={t`Stop adding`}
              keyName="Esc"
              onClick={() => tool.setDrawing(false)}
            />
          }
        >
          <p className="text-xs text-muted-foreground">
            <Plural
              value={tool.draftCorners}
              one="# corner"
              other="# corners"
            />
          </p>
        </ToolPart>
      )}
      {box && selected && addingPoint && (
        <ToolPart
          name={t`Start points of ${nameOf(selected.box)}`}
          end={
            <PutDownButton
              label={t`Stop adding`}
              keyName="Esc"
              onClick={() => tool.setAddingPoint(false)}
            />
          }
        >
          {box.startPoints.length > 0 && (
            <ul
              aria-label={t`Start points`}
              className="text-xs text-muted-foreground"
            >
              {box.startPoints.map((p, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: points have no id, and the list is replaced as a whole on every change
                <li key={i}>{pointText(p, i)}</li>
              ))}
            </ul>
          )}
          {tool.refused && (
            <p role="alert" className="text-xs text-destructive">
              <Trans>That point is outside the box.</Trans>
            </p>
          )}
        </ToolPart>
      )}
      {box && selected && !addingPoint && (
        <ToolPart
          name={selectedName()}
          end={
            <PutDownButton
              label={t`Clear selection`}
              onClick={() => select(null)}
            />
          }
        >
          <div className="grid grid-cols-2 gap-2">
            <CommitField
              key={`long-${selected.box}`}
              label={t`Long name`}
              inputMode="text"
              value={box.nameLong}
              onCommit={(name) => rename("nameLong", name)}
            />
            <CommitField
              key={`short-${selected.box}`}
              label={t`Short name`}
              inputMode="text"
              value={box.nameShort}
              onCommit={(name) => rename("nameShort", name)}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            <Plural value={corners} one="# corner" other="# corners" />
          </p>
          {box.startPoints.length > 0 && (
            <ul aria-label={t`Start points`}>
              {box.startPoints.map((p, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: points have no id, and the list is replaced as a whole on every change
                <li key={i}>
                  <ListRow
                    on={selected.kind === "point" && selected.point === i}
                    onClick={() =>
                      select({ kind: "point", box: selected.box, point: i })
                    }
                  >
                    {pointText(p, i)}
                  </ListRow>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2"
              onClick={() => tool.setAddingPoint(true)}
            >
              <Trans>Add start point</Trans>
            </Button>
            <span className="ml-auto">
              <DeleteButton onClick={tool.remove} />
            </span>
          </div>
        </ToolPart>
      )}
      {boxes.length > 0 && (
        <Button
          size="sm"
          variant="outline"
          className="h-auto min-h-7 whitespace-normal px-2 py-1"
          disabled={starts.every((s) => s === null)}
          onClick={() => tool.fillStartPositions(starts)}
        >
          <Trans>Use the start points as start positions</Trans>
        </Button>
      )}
      {boxes.length > 0 && (
        <div className="space-y-1">
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2"
            onClick={copyCommands}
          >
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
