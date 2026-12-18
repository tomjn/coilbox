import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Captions, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { Dialog } from "radix-ui";
import { useRef } from "react";
import { Slider } from "@/components/ui/slider";
import { playableMediaUrl } from "../../../lib/mediaStream";
import { accentProps } from "../../accent";
import { currentLine, scriptIsTimed } from "../../briefing";
import type { Campaign, CampaignMission } from "../../model";
import { SpeakerLine } from "./SpeakerLine";
import { useCueMedia } from "./useVoiceover";
import { clock } from "./VoiceoverPlayer";

interface CutsceneProps {
  campaign: Campaign;
  mission: CampaignMission;
  /** The cutscene's resolved address. */
  src: string;
  captions: boolean;
  onCaptionsChange: (on: boolean) => void;
  onClose: () => void;
}

/**
 * A mission's cutscene over the whole window, with its captions. It is mounted
 * only while open. Skip, Esc and the end of the video all close it.
 */
export function CutscenePlayer(props: CutsceneProps) {
  const { t } = useLingui();
  const content = useRef<HTMLDivElement>(null);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && props.onClose()}>
      <Dialog.Portal>
        <Dialog.Content
          ref={content}
          {...accentProps(props.campaign.accent)}
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col bg-black text-foreground"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            content.current?.querySelector<HTMLElement>("[data-skip]")?.focus();
          }}
          // Whatever had focus is often the page body, because a webview does
          // not focus a button that is clicked.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            document
              .querySelector<HTMLElement>("[data-watch-cutscene]")
              ?.focus();
          }}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <Dialog.Title className="sr-only">{t`Intro cutscene`}</Dialog.Title>
          {/* A child of the content, so the video is there when its hook runs. */}
          <Screen {...props} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Screen({
  campaign,
  mission,
  src,
  captions,
  onCaptionsChange,
  onClose,
}: CutsceneProps) {
  const { t } = useLingui();
  // Opening it is always a request to play it.
  const media = useCueMedia<HTMLVideoElement>(src, {
    ...mission.cutscenePlayback,
    autoplay: true,
  });
  const { playing, muted, time, duration } = media;
  const label = t`Intro cutscene`;
  const elapsed = clock(time);
  const total = clock(duration);
  const script = mission.cutsceneScript ?? [];
  const timed = scriptIsTimed(script);
  const caption =
    playing && timed && captions ? currentLine(script, time) : undefined;

  return (
    <>
      <div className="relative min-h-0 flex-1">
        {/* biome-ignore lint/a11y/useMediaCaption: coilbox draws the cutscene's captions from the mission's script */}
        <video
          ref={media.ref}
          src={playableMediaUrl(src)}
          preload="auto"
          playsInline
          onEnded={onClose}
          className="absolute inset-0 size-full object-contain"
        />
        {media.blocked && !playing && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Button type="button" onClick={media.toggle}>
              <Play className="size-4 fill-current" aria-hidden />
              {t`Play cutscene`}
            </Button>
          </div>
        )}
        {caption && (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-4">
            <div className="max-w-2xl rounded-lg bg-background/80 p-3 backdrop-blur-sm">
              <SpeakerLine
                line={caption}
                cast={campaign.cast}
                campaignId={campaign.id}
                size="caption"
              />
            </div>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border/50 bg-background px-4 py-3">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-9"
          onClick={media.toggle}
          aria-label={playing ? t`Pause ${label}` : t`Play ${label}`}
        >
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-9"
          onClick={() => media.setMuted(!muted)}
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
          onValueChange={([next]) => media.seek(next)}
          thumbLabel={t`Seek ${label}`}
          thumbValueText={t`${elapsed} of ${total}`}
        />
        <span className="text-xs tabular-nums text-muted-foreground">
          {elapsed} / {total}
        </span>
        {timed && (
          <Button
            type="button"
            variant={captions ? "secondary" : "ghost"}
            aria-pressed={captions}
            onClick={() => onCaptionsChange(!captions)}
          >
            <Captions className="size-4" aria-hidden />
            {t`Captions`}
          </Button>
        )}
        <Button data-skip type="button" onClick={onClose}>
          {t`Skip`}
        </Button>
      </div>
    </>
  );
}
