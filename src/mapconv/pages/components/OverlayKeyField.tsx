import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn, Input } from "@picoframe/frame";
import { useEffect, useId, useRef, useState } from "react";
import { Label } from "@/components/ui/label";
import { keyProblem, LONGEST_KEY } from "../../overlayEdits";
import { fileTaking } from "../../overlayFiles";
import { usePointTool } from "./pointToolContext";

/**
 * The key of an overlay, which becomes its file's name. It says why a key is
 * refused as it is typed. With `current` it renames: Enter or leaving the field
 * takes the key, and leaving it with a refused one puts the old key back.
 * Without, it names a new overlay, which only Enter and Add make.
 */
export function OverlayKeyField({
  current,
  others,
  removed,
  onTake,
}: {
  current?: string;
  /** The keys of the other overlays. */
  others: string[];
  /** The keys whose files are this project's to replace. */
  removed: string[];
  onTake: (key: string) => void;
}) {
  const { t } = useLingui();
  const { files, filesError, askedForKey, setAdding } = usePointTool();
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
  const taken = files && fileTaking(draft, files, removed);
  const canTake = changed && !form && !!files && !taken;
  const file = taken ? `${taken.key}.lua` : "";
  const why = !changed
    ? null
    : form === "form"
      ? // An empty field of a new overlay has nothing to be told yet.
        isNew && draft === ""
        ? null
        : t`Use small letters, digits and _, start with a letter, and use at most ${LONGEST_KEY} characters.`
      : form === "reserved"
        ? t`Windows does not allow this name for a file.`
        : form === "used"
          ? t`Another overlay has this key.`
          : taken
            ? t`This map already has an overlay file called ${file}.`
            : null;
  const take = () => {
    if (canTake) onTake(draft);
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
          if (isNew || !changed) return;
          if (canTake) onTake(draft);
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
