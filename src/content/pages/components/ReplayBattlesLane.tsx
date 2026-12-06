import { useLingui } from "@lingui/react/macro";
import { formatDuration } from "@/lib/format";
import type { BattleSpan } from "../../replayBattles";
import type { MatchRange } from "../../useMatchClock";

/**
 * Where a stretch of the match sits on the dock's axis, as percentages of the
 * lanes' width. A stretch shorter than the axis can show still has a width, set
 * by the bar's own minimum.
 */
export function spanPlace(
  range: Pick<MatchRange, "firstFrame" | "lastFrame">,
  start: number,
  end: number,
): { left: number; width: number } {
  const length = range.lastFrame - range.firstFrame;
  if (!(length > 0)) return { left: 0, width: 0 };
  const at = (frame: number) =>
    Math.min(1, Math.max(0, (frame - range.firstFrame) / length));
  const left = at(start);
  return { left: left * 100, width: Math.max(0, at(end) - left) * 100 };
}

/**
 * The timeline dock's Battles lane (#5656): a bar for each battle from its
 * start to its end. Pressing one chooses it, which moves the match clock to its
 * start and zooms the map to it. A lane of stretches rather than marks, so a
 * later lane of stretches, as stalls are, can copy it.
 */
export function BattlesLanePlot({
  spans,
  range,
  chosen,
  labelId,
  onChoose,
}: {
  spans: readonly BattleSpan[];
  range: MatchRange;
  chosen: number | null;
  labelId: string;
  onChoose: (index: number) => void;
}) {
  const { t } = useLingui();
  const time = (frame: number) =>
    formatDuration(
      Math.max(0, frame - range.firstFrame) / range.framesPerSecond,
    );
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of buttons laid out on the axis, which a fieldset's box would not allow.
    <div
      role="group"
      aria-labelledby={labelId}
      data-testid="battles-lane"
      className="relative h-5"
    >
      {spans.map((span) => {
        const { left, width } = spanPlace(range, span.start, span.end);
        const number = span.index + 1;
        const from = time(span.start);
        const to = time(span.end);
        const words = t`Battle ${number}, ${from} to ${to}`;
        return (
          <button
            key={span.index}
            type="button"
            // Reached from the keyboard with [ and ], as the marks are.
            tabIndex={-1}
            data-battle={span.index}
            data-start={span.start}
            data-end={span.end}
            aria-label={words}
            aria-current={chosen === span.index ? "true" : undefined}
            title={words}
            onClick={() => onChoose(span.index)}
            className="absolute inset-y-1 min-w-1 rounded-sm bg-amber-500/70 outline-none ring-inset hover:bg-amber-500 focus-visible:ring-2 focus-visible:ring-ring aria-[current=true]:bg-amber-500 aria-[current=true]:ring-2 aria-[current=true]:ring-foreground/60 dark:bg-amber-400/60 dark:hover:bg-amber-400"
            style={{ left: `${left}%`, width: `${width}%` }}
          />
        );
      })}
    </div>
  );
}
