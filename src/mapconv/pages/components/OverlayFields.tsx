import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { useEffect, useId, useRef, useState } from "react";
import { ConfirmPopover } from "@/components/ConfirmPopover";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { OverlayFile } from "../../bindings";
import type { PointOverlay } from "../../mapDoc";
import {
  changeOverlay,
  keyProblem,
  renameOverlay,
  takeOverlay,
} from "../../overlayEdits";
import { overlayTakenIn } from "../../overlayFiles";
import { fileInWay, freeKeys } from "../../overlayRecords";
import { useCommitDraft } from "./CommitField";
import type { MapToolPanelProps } from "./mapTools";
import { OverlayKeyField } from "./OverlayKeyField";
import { usePointTool } from "./pointToolContext";
import { ToolField } from "./ToolField";
import { asStep } from "./toolKeys";

/** A short text of an overlay, saved on Enter or when the field is left. */
function TextField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: string;
  onCommit: (text: string) => void;
}) {
  const id = useId();
  const { wrap, input } = useCommitDraft<HTMLDivElement>({ value, onCommit });
  return (
    <div ref={wrap} className="min-w-0 space-y-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input {...input} id={id} className="h-7 text-xs" />
    </div>
  );
}

/** Counts the uses of the colour picker, so that no two are joined. */
let pickers = 0;

/** The overlay's colour. WebKit sends `change` for each colour that is passed
 *  over, so all from one use of the picker are one undo step. */
function ColourSwatch({
  value,
  onCommit,
}: {
  value: string;
  onCommit: (colour: string) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const shown = /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000";
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const input = useRef<HTMLInputElement>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  // A use of the picker starts with a press on the swatch.
  const use = useRef(0);
  useEffect(() => {
    const element = input.current;
    if (!element) return;
    const start = () => {
      use.current = ++pickers;
    };
    const done = () =>
      asStep(`colour ${use.current}`, () => commit.current(element.value));
    start();
    element.addEventListener("click", start);
    element.addEventListener("change", done);
    return () => {
      element.removeEventListener("click", start);
      element.removeEventListener("change", done);
    };
  }, []);
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id} className="text-xs">
        {t`Colour`}
      </Label>
      <input
        ref={input}
        id={id}
        type="color"
        className="h-7 w-full rounded border border-input"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
    </div>
  );
}

/** What can be changed about the selected overlay, and the value of the next
 *  point in it. */
export function OverlayFields({
  doc,
  change,
  index,
  overlay,
}: MapToolPanelProps & { index: number; overlay: PointOverlay }) {
  const { t } = useLingui();
  const {
    files,
    records,
    nextValue,
    setNextValue,
    carryOver,
    selectOverlay,
    folder,
    outDir,
    replaceFile,
    noteFile,
    writeBusy,
    writeError,
  } = usePointTool();
  const descriptionId = useId();
  const set = (next: Parameters<typeof changeOverlay>[2]) =>
    change(changeOverlay(doc, index, next));
  const description = useCommitDraft<HTMLDivElement>({
    value: overlay.description ?? "",
    onCommit: (text) => set({ description: text }),
  });
  const inWay = files && fileInWay(overlay, files, records);
  const file = inWay ? `${inWay.key}.lua` : "";
  const use = (key: string, used: OverlayFile) => {
    if (!used.overlay) return;
    const read = overlayTakenIn(key, used.overlay, overlay.color);
    carryOver(overlay.key, key);
    noteFile(used, read.fileId);
    change(takeOverlay(doc, index, read));
    selectOverlay(index);
  };
  return (
    <>
      <div className="grid grid-cols-2 items-start gap-1.5">
        <OverlayKeyField
          current={overlay.key}
          others={(doc.overlays ?? [])
            .filter((_, i) => i !== index)
            .map((one) => one.key)}
          free={freeKeys(files ?? [], records, overlay.fileId)}
          points={overlay.points.length}
          onTake={(key, replaced) => {
            carryOver(overlay.key, key);
            if (replaced?.own) noteFile(replaced);
            change(renameOverlay(doc, index, key));
            // With no point there is nothing to write yet, and the yes is not
            // kept: the button below asks again.
            if (replaced && !replaced.own && overlay.points.length > 0)
              void replaceFile({ ...overlay, key }, replaced);
          }}
          onUse={use}
        />
        <TextField
          label={t`Name`}
          value={overlay.name ?? ""}
          onCommit={(name) => set({ name })}
        />
      </div>
      <div ref={description.wrap} className="space-y-1">
        <Label htmlFor={descriptionId} className="text-xs">
          <Trans>Description</Trans>
        </Label>
        <Textarea
          id={descriptionId}
          rows={2}
          className="min-h-0 px-2 py-1 text-xs md:text-xs"
          value={description.input.value}
          // Enter starts a new line, so only leaving the field saves.
          onChange={description.input.onChange}
          onBlur={description.input.onBlur}
        />
      </div>
      <div className="grid grid-cols-2 items-start gap-1.5">
        <ColourSwatch
          value={overlay.color}
          onCommit={(color) => {
            if (color !== overlay.color) set({ color });
          }}
        />
        <TextField
          label={t`Value name`}
          value={overlay.valueName ?? ""}
          onCommit={(valueName) => set({ valueName })}
        />
      </div>
      <div className="flex">
        <ToolField
          label={t`Next value`}
          value={nextValue === undefined ? "" : String(nextValue)}
          onCommit={setNextValue}
          onEmpty={() => setNextValue(undefined)}
        />
      </div>
      {inWay && (
        <div className="space-y-1.5">
          <p className="break-words text-xs text-destructive">
            {inWay.own ? (
              <Trans>
                {file} in this map is not from this project. Changes made here
                do not reach the game while that file is there.
              </Trans>
            ) : (
              <Trans>
                {file} in this map was not written by coilbox. Changes made here
                do not reach the game while that file is there.
              </Trans>
            )}
          </p>
          {inWay.own && inWay.overlay && !keyProblem(overlay.key, []) && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2"
              onClick={() => use(overlay.key, inWay)}
            >
              <Trans>Use its points</Trans>
            </Button>
          )}
          {!keyProblem(overlay.key, []) && (
            <ConfirmPopover
              // A question about one file is not an answer about another.
              key={`${folder}|${outDir}|${file}`}
              triggerProps={{
                size: "sm",
                variant: "outline",
                className: "h-7 px-2",
                disabled: writeBusy || overlay.points.length === 0,
              }}
              heading={t`Replace ${file}?`}
              description={
                inWay.own
                  ? t`The points in the file will be lost.`
                  : t`Any other fields and any Lua in the file will be lost.`
              }
              confirmLabel={t`Replace`}
              busyLabel={t`Replacing…`}
              onConfirm={() => replaceFile(overlay, inWay)}
            >
              <Trans>Replace the file</Trans>
            </ConfirmPopover>
          )}
          {writeError && (
            <p className="break-words text-xs text-destructive">{writeError}</p>
          )}
        </div>
      )}
    </>
  );
}
