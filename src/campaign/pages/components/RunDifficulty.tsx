import { Trans, useLingui } from "@lingui/react/macro";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DIFFICULTY_LABEL } from "@/play/scenarioDifficulty";
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  type Difficulty,
} from "@/scenario/model";

/**
 * The difficulty a campaign run is played at (issue #2220), shown on the
 * briefing of a mission that varies by it and directly above the button that
 * launches it.
 *
 * The level belongs to the run rather than to this mission, and the line under
 * the buttons says so: picking hard here is picking hard for the rest of the
 * campaign. It is still changeable at any briefing, because a player who finds
 * mission 4 too hard should not have to start the campaign again to say so.
 *
 * A run nobody has chosen for shows the middle of the ladder, which is what the
 * runtime plays when the launch says nothing.
 */
export function RunDifficulty({
  value,
  onChange,
  disabled,
  compact,
}: {
  value: Difficulty | undefined;
  onChange: (level: Difficulty) => void;
  disabled?: boolean;
  /**
   * One row of buttons for a bar: the label is read aloud but not drawn, and the
   * note about the rest of the campaign is a tooltip.
   */
  compact?: boolean;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-2">
      <span
        className={
          compact
            ? "sr-only"
            : "text-xs font-medium uppercase tracking-wide text-muted-foreground"
        }
        id="campaign-difficulty-label"
      >
        <Trans>Difficulty</Trans>
      </span>
      <ToggleGroup
        type="single"
        value={value ?? DEFAULT_DIFFICULTY}
        onValueChange={(v) => v && onChange(v as Difficulty)}
        aria-labelledby="campaign-difficulty-label"
        title={
          compact
            ? t`Applies to the rest of the campaign. Change it whenever you like.`
            : undefined
        }
        className="justify-start gap-2"
        disabled={disabled}
      >
        {DIFFICULTIES.map((level) => (
          <ToggleGroupItem
            key={level}
            value={level}
            className="rounded-md border border-border/60 px-4 data-[state=on]:border-primary-ink data-[state=on]:bg-primary/10"
          >
            {DIFFICULTY_LABEL[level]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {!compact && (
        <p className="text-xs text-muted-foreground">
          <Trans>
            Applies to the rest of the campaign. Change it whenever you like.
          </Trans>
        </p>
      )}
    </div>
  );
}
