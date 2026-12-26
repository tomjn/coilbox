import { cn } from "@picoframe/frame";
import type { ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

/**
 * A labelled form field. Wrapping the control in the <label> associates them.
 * `help` takes a pre-built element (e.g. a popover trigger), not raw text, so
 * Field stays agnostic to what "help" looks like in a given plugin rather than
 * depending on one plugin's components.
 */
export function Field({
  label,
  hint,
  help,
  unit,
  className,
  children,
}: {
  label: string;
  hint?: string;
  /** What the number in the field counts, shown after it. */
  unit?: string;
  /** Optional element shown beside the label, e.g. a "?" tooltip trigger. */
  help?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const field = (
    <>
      {unit ? (
        <span className="flex items-center gap-2">
          {children}
          <span className="shrink-0 text-xs text-muted-foreground">{unit}</span>
        </span>
      ) : (
        children
      )}
      {hint && (
        <span className="text-xs leading-snug text-muted-foreground">
          {hint}
        </span>
      )}
    </>
  );
  if (help) {
    // A <label> belongs to the first control in it, which would be the one that `help`
    // is. So `help` is beside the <label>, whose parts are placed as if it were not there.
    return (
      <div
        className={cn(
          "grid grid-cols-[auto_minmax(1.5rem,1fr)] gap-1.5 text-sm",
          className,
        )}
      >
        <span className="col-start-2 row-start-1 flex items-center">
          {help}
        </span>
        <Label className="contents font-normal">
          <span className="col-start-1 row-start-1 self-center font-medium">
            {label}
          </span>
          <span className="col-span-2 flex min-w-0 flex-col items-stretch gap-1.5">
            {field}
          </span>
        </Label>
      </div>
    );
  }
  return (
    <Label
      className={cn(
        "flex flex-col items-stretch gap-1.5 text-sm font-normal",
        className,
      )}
    >
      <span className="font-medium leading-none">{label}</span>
      {field}
    </Label>
  );
}

/** A checkbox + label row, for booleans like tls / allowSelfSigned. */
export function CheckField({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: wraps the <Checkbox> control (implicit label association)
    <label
      // 24 pixels high to press on, in a row that is as high as before.
      className="relative isolate flex items-start gap-2.5 text-sm before:absolute before:inset-x-0 before:-inset-y-1 before:-z-1"
    >
      <Checkbox
        checked={checked}
        onCheckedChange={(v) => onChange(v === true)}
        disabled={disabled}
        className="mt-0.5"
      />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium leading-none">{label}</span>
        {hint && (
          <span className="text-xs leading-snug text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
    </label>
  );
}
