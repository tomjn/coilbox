import { Trans } from "@lingui/react/macro";
import { Button, cn, Input } from "@picoframe/frame";
import { useEffect, useId, useRef, useState } from "react";
import { Label } from "@/components/ui/label";
import type { OverlayFile } from "../../bindings";
import { keyProblem } from "../../overlayEdits";
import { canReplace } from "../../overlayPlan";
import { OverlayFileQuestion } from "./OverlayFileQuestion";
import { usePointTool } from "./pointToolContext";
import { useKeyProblemText } from "./useKeyProblemText";

/**
 * The key of an overlay, which becomes its file's name. It says why a key is
 * refused as it is typed. With `current` it renames: Enter or leaving the field
 * takes the key, and leaving it with a refused one puts the old key back.
 * Without, it names a new overlay, which only Enter and Add make. The key of a
 * file that the project does not use asks first what is to become of the file.
 */
export function OverlayKeyField({
  current,
  others,
  asks,
  points = 0,
  onTake,
  onUse,
}: {
  current?: string;
  /** The keys of the other overlays. */
  others: string[];
  /** The file that is in the way of the overlay with this key. */
  asks: (key: string) => OverlayFile | undefined;
  /** How many points the overlay has. */
  points?: number;
  /** With `replaced`, the author agreed to have that file replaced. */
  onTake: (key: string, replaced?: OverlayFile) => void;
  /** The author chose the points of this file, under the key typed. */
  onUse: (key: string, file: OverlayFile) => void;
}) {
  const { files, filesError, askedForKey, setAdding, folder, outDir } =
    usePointTool();
  // With the folders it was asked about, so that a yes is for no other.
  const [asked, setAsked] = useState<string | null>(null);
  const place = `${folder}|${outDir}`;
  const problemText = useKeyProblemText();
  const [draft, setDraft] = useState(current ?? "");
  useEffect(() => setDraft(current ?? ""), [current]);
  const holder = useRef<HTMLDivElement>(null);
  const id = useId();
  const isNew = current === undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: askedForKey is the trigger
  useEffect(() => {
    if (isNew) holder.current?.querySelector("input")?.focus();
  }, [isNew, askedForKey]);

  const changed = draft !== (current ?? "");
  const form = keyProblem(draft, others);
  const taken = files && !form && asks(draft);
  const canTake = changed && !form && !!files;
  const asking = taken && asked === place ? taken : null;
  // An empty field of a new overlay has nothing to be told yet.
  const why =
    !changed || !form || (isNew && draft === "") ? null : problemText(form);
  const take = () => {
    if (!canTake) return;
    if (taken) setAsked(place);
    else onTake(draft);
  };

  return (
    <div ref={holder} className="min-w-0 space-y-1">
      <Label htmlFor={id} className="text-xs">
        <Trans>Key</Trans>
      </Label>
      <Input
        id={id}
        value={draft}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={why !== null || undefined}
        aria-describedby={why ? `${id}-why` : undefined}
        className={cn("h-7 text-xs", why && "border-destructive")}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          take();
        }}
        onBlur={() => {
          if (isNew || !changed || asking) return;
          if (canTake) take();
          else setDraft(current);
        }}
      />
      {why && (
        <p id={`${id}-why`} className="text-xs text-destructive">
          {why}
        </p>
      )}
      {!files && !filesError && (
        <p className="text-xs text-muted-foreground">
          <Trans>Reading the map's folder…</Trans>
        </p>
      )}
      {filesError && (
        <p className="break-words text-xs text-destructive">{filesError}</p>
      )}
      {asking && (
        <OverlayFileQuestion
          file={asking}
          points={points}
          fixed={!canReplace(asking, files ?? [])}
          onCancel={() => {
            setAsked(null);
            if (!isNew) setDraft(current);
          }}
          onUse={() => {
            setAsked(null);
            onUse(draft, asking);
          }}
          onReplace={() => {
            setAsked(null);
            onTake(draft, asking);
          }}
        />
      )}
      {isNew && (
        <div className="flex gap-1.5">
          <Button
            size="sm"
            className="h-7 px-2"
            disabled={!canTake}
            onClick={take}
          >
            <Trans>Add</Trans>
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2"
            onClick={() => setAdding(false)}
          >
            <Trans>Cancel</Trans>
          </Button>
        </div>
      )}
    </div>
  );
}
