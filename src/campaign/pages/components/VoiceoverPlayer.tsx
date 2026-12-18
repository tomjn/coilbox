import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import {
  Captions,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { scriptIsTimed } from "../../briefing";
import type { BriefingLine, CastMember } from "../../model";
import { TranscriptLink } from "./TranscriptDrawer";
import type { Voiceover } from "./useVoiceover";

/** `m:ss`, as a clock shows it. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const rest = whole % 60;
  return `${Math.floor(whole / 60)}:${rest < 10 ? "0" : ""}${rest}`;
}

/**
 * The briefing's voiceover controls: play or pause, restart, mute, a bar to seek
 * with, a Captions button when the script is timed and a Transcript button when
 * it has a line with text. When the webview would not start the sound, Play is a
 * labelled button so the player can see what to press.
 */
export function VoiceoverPlayer({
  voiceover,
  label,
  campaignId,
  cast,
  script,
  captions,
  onCaptionsChange,
}: {
  voiceover: Voiceover;
  label: string;
  campaignId: string;
  cast: CastMember[] | undefined;
  script: BriefingLine[] | undefined;
  captions?: boolean;
  /** Without it the Captions button is not drawn. A layout whose lines are the
   * briefing has no captions to switch. */
  onCaptionsChange?: (on: boolean) => void;
}) {
  const { t } = useLingui();
  const { playing, muted, time, duration, blocked } = voiceover;
  const elapsed = clock(time);
  const total = clock(duration);

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-border/50 bg-muted/30 p-1.5">
      {blocked && !playing ? (
        <Button type="button" onClick={voiceover.toggle}>
          <Play className="size-4 fill-current" aria-hidden />
          {t`Play voiceover`}
        </Button>
      ) : (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-9"
          onClick={voiceover.toggle}
          aria-label={playing ? t`Pause ${label}` : t`Play ${label}`}
        >
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </Button>
      )}
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-9"
        onClick={voiceover.restart}
        aria-label={t`Restart ${label}`}
      >
        <RotateCcw className="size-4" />
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-9"
        onClick={() => voiceover.setMuted(!muted)}
        aria-label={muted ? t`Unmute ${label}` : t`Mute ${label}`}
      >
        {muted ? (
          <VolumeX className="size-4" />
        ) : (
          <Volume2 className="size-4" />
        )}
      </Button>
      <Slider
        className="min-w-24 flex-1"
        min={0}
        max={duration > 0 ? duration : 1}
        step={0.1}
        value={[Math.min(time, Math.max(duration, 0))]}
        disabled={duration <= 0}
        onValueChange={([next]) => voiceover.seek(next)}
        thumbLabel={t`Seek ${label}`}
        thumbValueText={t`${elapsed} of ${total}`}
      />
      <span className="text-xs tabular-nums text-muted-foreground">
        {elapsed} / {total}
      </span>
      {onCaptionsChange && scriptIsTimed(script ?? []) && (
        <Button
          type="button"
          variant={captions ? "secondary" : "ghost"}
          aria-pressed={!!captions}
          onClick={() => onCaptionsChange(!captions)}
        >
          <Captions className="size-4" aria-hidden />
          {t`Captions`}
        </Button>
      )}
      <TranscriptLink campaignId={campaignId} cast={cast} script={script} />
    </div>
  );
}
