import { useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * A bot's name in a participants table, which turns into a field when pressed
 * (issue #5603). Enter or leaving the field keeps the name, Escape drops it. A
 * refused name stays in the field with the reason under it.
 */
export function BotNameField({
  name,
  refusal,
  onRename,
  disabled,
  className,
  textClassName,
  controlClassName = "h-8",
}: {
  /** The name as the row shows it. */
  name: string;
  /** Why the bot cannot take this name, or null when it can. */
  refusal: (next: string) => string | null;
  onRename: (next: string) => void;
  disabled?: boolean;
  className?: string;
  textClassName?: string;
  /** The height of the name and its field, to match the row's other controls. */
  controlClassName?: string;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  // Closing the field can blur it on the way out, which must not rename twice.
  const open = useRef(false);
  // A keyboard user is put back on the name they pressed.
  const refocus = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (draft !== null || !refocus.current) return;
    refocus.current = false;
    root.current?.querySelector("button")?.focus();
  }, [draft]);

  const close = () => {
    open.current = false;
    setDraft(null);
    setError(null);
  };
  const commit = () => {
    if (!open.current || draft === null) return;
    if (draft === name) return close();
    const reason = refusal(draft);
    if (reason) return setError(reason);
    close();
    onRename(draft);
  };

  return (
    <div ref={root} className={cn("flex min-w-0 flex-col", className)}>
      {draft === null ? (
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            "min-w-0 max-w-full justify-start px-1 font-normal",
            controlClassName,
          )}
          aria-label={t`Rename ${name}`}
          title={name}
          disabled={disabled}
          onClick={() => {
            open.current = true;
            setDraft(name);
          }}
        >
          <span className={cn("truncate", textClassName)}>{name}</span>
        </Button>
      ) : (
        <Input
          autoFocus
          className={cn("w-full min-w-0 px-1", controlClassName)}
          aria-label={t`Name for ${name}`}
          aria-invalid={!!error}
          aria-describedby={error ? errorId : undefined}
          value={draft}
          disabled={disabled}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key !== "Enter" && e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            refocus.current = true;
            if (e.key === "Escape") return close();
            commit();
          }}
        />
      )}
      {error && (
        <span
          id={errorId}
          role="alert"
          className="whitespace-normal text-[11px] text-destructive"
        >
          {error}
        </span>
      )}
    </div>
  );
}
