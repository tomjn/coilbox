import { useCallback, useMemo, useState } from "react";
import { currentLine, scriptIsTimed } from "../../briefing";
import type { BriefingLine, CampaignMission } from "../../model";
import { linesWithText } from "./TranscriptDrawer";
import type { Voiceover } from "./useVoiceover";

/**
 * How the Transmission layout delivers its lines. `timed` follows the voiceover's
 * clock, `list` shows every line at once because the script has no times, and
 * `paced` lets the player move through them because there is no voice.
 */
export type TransmissionMode = "timed" | "list" | "paced";

/** What {@link useTransmission} gives the panel and the start bar. */
export interface Transmission {
  mode: TransmissionMode;
  /** Every line with text, in order. */
  lines: BriefingLine[];
  /** The line on screen. Never empty, because the page is never blank. */
  line: BriefingLine;
  /** Where {@link line} is among {@link lines}. */
  index: number;
  next: () => void;
  back: () => void;
  /** Stops the voiceover and shows the last line. */
  skip: () => void;
  /** Whether Skip briefing has anything left to do. */
  canSkip: boolean;
}

/** The last line whose start the clock has reached, or the first line. */
function lastStarted(lines: BriefingLine[], time: number): number {
  let found = 0;
  lines.forEach((line, i) => {
    if (line.start !== undefined && line.start <= time) found = i;
  });
  return found;
}

/**
 * The Transmission layout's state: which line is on screen and how the player
 * moves it. It lives above the layout because Skip briefing is in the start bar.
 *
 * In `timed` mode a line stays up through the pause after it and after the last
 * line ends, and the first line shows before the voice reaches it, so the page
 * is never blank and a refused autoplay still shows who will speak.
 */
export function useTransmission(
  mission: CampaignMission,
  voiceover: Voiceover | undefined,
): Transmission | undefined {
  const lines = useMemo(() => linesWithText(mission.script), [mission.script]);
  const [paced, setPaced] = useState(0);
  const mode: TransmissionMode = !voiceover
    ? "paced"
    : scriptIsTimed(lines)
      ? "timed"
      : "list";
  const last = lines.length - 1;
  const time = voiceover?.time ?? 0;

  let index = Math.min(paced, Math.max(last, 0));
  if (mode === "timed") {
    const spoken = currentLine(lines, time);
    index = spoken ? lines.indexOf(spoken) : lastStarted(lines, time);
  } else if (mode === "list") {
    index = 0;
  }

  const next = useCallback(
    () => setPaced((i) => Math.min(i + 1, Math.max(last, 0))),
    [last],
  );
  const back = useCallback(() => setPaced((i) => Math.max(i - 1, 0)), []);
  const pause = voiceover?.pause;
  const seek = voiceover?.seek;
  const skip = useCallback(() => {
    pause?.();
    if (mode === "timed") seek?.(lines[last]?.start ?? 0);
    else setPaced(Math.max(last, 0));
  }, [mode, pause, seek, lines, last]);

  if (lines.length === 0) return undefined;

  const playing = !!voiceover?.playing;
  const canSkip =
    mode === "paced"
      ? index < last
      : mode === "timed"
        ? index < last || playing
        : playing;

  return { mode, lines, line: lines[index], index, next, back, skip, canSkip };
}
