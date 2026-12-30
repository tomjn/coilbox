import { cn, Input } from "@picoframe/frame";
import { useId } from "react";
import { parseNumber, useCommitDraft } from "./CommitField";

/**
 * A number in the panel of a tool on the rail (issue #6695), one row high, with its label
 * before it and its unit after it. What is typed counts on Enter or when the field loses
 * focus, as in `CommitField`. Text that is not a number goes back to what the field held.
 *
 * It keeps room for its label, its unit and a number, so a row of them has to wrap.
 */
export function ToolField({
  label,
  unit,
  value,
  onCommit,
  onEmpty,
  onType,
  invalid,
  disabled,
  focusSignal,
}: {
  label: string;
  unit?: string;
  /** Empty for a number that is not set. */
  value: string;
  onCommit: (value: number) => void;
  /** For a number that can be left out: the field was emptied. */
  onEmpty?: () => void;
  /** Each change to the text, before it counts. */
  onType?: (text: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  /** Focus the field whenever this changes from its first value. */
  focusSignal?: number;
}) {
  const id = useId();
  const { wrap, input } = useCommitDraft<HTMLLabelElement>({
    value,
    onCommit: (text) => {
      const n = parseNumber(text);
      if (n !== null) onCommit(n);
      else if (text.trim() === "") onEmpty?.();
    },
    focusSignal,
  });
  return (
    <label
      ref={wrap}
      htmlFor={id}
      className={cn(
        "flex h-7 shrink-0 grow cursor-text items-center gap-1.5 rounded-md border border-input bg-background px-2 text-xs focus-within:ring-1 focus-within:ring-ring",
        invalid && "border-destructive",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      <span id={`${id}-label`} className="shrink-0 text-muted-foreground">
        {label}
      </span>
      <Input
        {...input}
        onChange={(e) => {
          input.onChange(e);
          onType?.(e.target.value);
        }}
        id={id}
        inputMode="decimal"
        disabled={disabled}
        // The unit is not part of its name.
        aria-labelledby={`${id}-label`}
        aria-describedby={unit && `${id}-unit`}
        aria-invalid={invalid || undefined}
        className="h-full w-10 grow rounded-none border-0 bg-transparent p-0 text-right text-xs tabular-nums shadow-none focus-visible:ring-0 disabled:opacity-100"
      />
      {unit && (
        <span id={`${id}-unit`} className="shrink-0 text-muted-foreground">
          {unit}
        </span>
      )}
    </label>
  );
}

/** A name in the panel of a tool, in the same row as the numbers. It can be emptied. */
export function NameField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: string;
  onCommit: (text: string) => void;
}) {
  const id = useId();
  const { wrap, input } = useCommitDraft<HTMLLabelElement>({ value, onCommit });
  return (
    <label
      ref={wrap}
      htmlFor={id}
      className="flex h-7 min-w-32 flex-1 cursor-text items-center gap-1.5 rounded-md border border-input bg-background px-2 text-xs focus-within:ring-1 focus-within:ring-ring"
    >
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <Input
        {...input}
        id={id}
        className="h-full w-10 grow rounded-none border-0 bg-transparent p-0 text-xs shadow-none focus-visible:ring-0"
      />
    </label>
  );
}
