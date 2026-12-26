import { cn } from "@picoframe/frame";
import type { ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

/**
 * A labelled form field. Wrapping the control in the <label> associates them.
 * `help` and `learnMore` take pre-built elements (e.g. a tooltip trigger or a
 * link), not raw text, so Field stays agnostic to what "help" looks like in a
 * given plugin rather than depending on one plugin's tooltip/link components.
 */
export function Field({
  label,
  hint,
  help,
  learnMore,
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
  /** Optional element shown in the hint row, e.g. a "Learn more" link. */
  learnMore?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Label
      className={cn(
        "flex flex-col items-stretch gap-1.5 text-sm font-normal",
        className,
      )}
    >
      <span className="flex items-center gap-1.5 font-medium leading-none">
        {label}
        {help}
      </span>
      {unit ? (
        <span className="flex items-center gap-2">
          {children}
          <span className="shrink-0 text-xs text-muted-foreground">{unit}</span>
        </span>
      ) : (
        children
      )}
      {(hint || learnMore) && (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs leading-snug text-muted-foreground">
          {hint && <span>{hint}</span>}
          {learnMore}
        </span>
      )}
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
