import { cn, Input } from "@picoframe/frame";
import {
  type ChangeEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { Field } from "@/components/Field";

/** The number a field holds, or null when it holds none. */
export function parseNumber(text: string): number | null {
  if (text.trim() === "") return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** What a field needs to keep what is typed until Enter or the field loses focus. The
 *  props are for its input, and the ref for what holds that. */
export function useCommitDraft<T extends HTMLElement>({
  value,
  onCommit,
  focusSignal,
}: {
  value: string;
  /** Called with the typed text when it differs from `value`. */
  onCommit: (text: string) => void;
  /** Focus the field whenever this changes from its first value. */
  focusSignal?: number;
}) {
  const [draft, setDraft] = useState(value);
  const wrap = useRef<T>(null);
  // The value under the field changes when another spot is selected or an undo
  // changes it.
  useEffect(() => setDraft(value), [value]);
  const first = useRef(focusSignal);
  useEffect(() => {
    if (focusSignal !== first.current)
      wrap.current?.querySelector("input")?.focus();
  }, [focusSignal]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
    // Whatever the commit made of it, the field shows the value it is given.
    setDraft(value);
  };
  const input = {
    value: draft,
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setDraft(e.target.value),
    onBlur: commit,
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commit();
      }
    },
  };
  return { wrap, input };
}

/**
 * A text field that keeps what is typed until Enter or the field loses focus,
 * so a number typed digit by digit is one change and one undo step. A value that
 * is not a number goes back to what the field held.
 */
export function CommitField({
  label,
  value,
  onCommit,
  invalid,
  disabled,
  focusSignal,
  inputMode = "decimal",
}: {
  label: string;
  value: string;
  /** Called with the typed text when it differs from `value`. */
  onCommit: (text: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  /** Focus the field whenever this changes from its first value. */
  focusSignal?: number;
  /** The on screen keyboard, "text" for a name. */
  inputMode?: "decimal" | "text";
}) {
  const { wrap, input } = useCommitDraft<HTMLDivElement>({
    value,
    onCommit,
    focusSignal,
  });
  return (
    <div ref={wrap}>
      <Field label={label}>
        <Input
          {...input}
          inputMode={inputMode}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          className={cn(invalid && "border-destructive")}
        />
      </Field>
    </div>
  );
}
