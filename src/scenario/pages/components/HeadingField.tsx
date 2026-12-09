import { useLingui } from "@lingui/react/macro";
import { Input } from "@picoframe/frame";
import { RotateCw } from "lucide-react";
import {
  headingDegrees,
  headingFromDegrees,
} from "@/lib/scenarioEditing/heading";
import { useFieldText } from "@/lib/useFieldText";

/**
 * Which way a thing faces, to any angle, typed in degrees (issue #5844).
 *
 * The document stores radians, and this shows and takes degrees, because that
 * is what an author thinks in. Any number is taken and put inside one turn, so
 * -90 reads back as 270. Written when the field is left or Enter is pressed,
 * because every change to the document is saved. A field left empty or holding
 * something that is not a number goes back to the heading it had.
 *
 * Built for any heading rather than for a feature's, so a unit's heading can use
 * the same field (issue #5845).
 */
export function HeadingField({
  heading,
  onChange,
  ariaLabel,
}: {
  /** In radians, 0 facing south and positive toward east. */
  heading: number;
  onChange: (heading: number) => void;
  ariaLabel?: string;
}) {
  const { t } = useLingui();
  const shown = String(headingDegrees(heading));
  const [text, setText] = useFieldText(shown);
  const commit = () => {
    const degrees = Number(text);
    if (text.trim() === "" || !Number.isFinite(degrees)) {
      setText(shown);
      return;
    }
    const next = headingFromDegrees(degrees);
    if (headingDegrees(next) === headingDegrees(heading)) {
      setText(shown);
      return;
    }
    onChange(next);
  };
  return (
    <div className="flex items-center gap-1">
      <RotateCw aria-hidden className="size-3.5 text-muted-foreground" />
      <Input
        aria-label={ariaLabel ?? t`Heading in degrees`}
        type="number"
        step="any"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        className="h-7 w-20 text-xs"
      />
      <span aria-hidden className="text-xs text-muted-foreground">
        °
      </span>
    </div>
  );
}
