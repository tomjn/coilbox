import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { Target } from "lucide-react";
import { useEffect, useRef } from "react";
import { isTypingTarget } from "../../../lib/scenarioEditing/history";
import type { Campaign, CampaignMission } from "../../model";
import { SpeakerLine } from "./SpeakerLine";
import { TranscriptLink } from "./TranscriptDrawer";
import type { Transmission } from "./useTransmission";
import type { Voiceover } from "./useVoiceover";
import { VoiceoverPlayer } from "./VoiceoverPlayer";

/** Anything the player can press or drag, which handles its own Space and Enter. */
const CONTROLS =
  "button, a, summary, [role=button], [role=link], [role=slider], [role=switch], [role=checkbox], [role=dialog]";

/** The cross-fade between lines. `motion-safe` drops it under reduced motion. */
const FADE =
  "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300";

/**
 * Space and Enter move a paced briefing on, except where they mean something
 * else: while the player types, and on a button, link, slider or open drawer.
 */
function useAdvanceKeys(active: boolean, advance: () => boolean) {
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== " " && event.key !== "Enter") return;
      if (event.defaultPrevented || event.repeat) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
        return;
      const target = event.target;
      if (target instanceof Element) {
        if (isTypingTarget(target as HTMLElement)) return;
        if (target.closest(CONTROLS)) return;
      }
      // Space scrolls the page unless it is stopped, but only when there was a
      // line to move to.
      if (advance()) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, advance]);
}

/**
 * The Transmission briefing layout. The frame's backdrop fills the page, the
 * mission's title and objectives sit small at the top right, and the briefing
 * arrives at the bottom left a line at a time from whoever speaks it. How the
 * lines advance is {@link Transmission}'s `mode`: with the voice, all at once,
 * or by the player.
 *
 * The line's region is polite only when the player paces it. While a voice is
 * playing it is off, so a screen reader does not talk over the recording. The
 * Captions switch has no say here, because the lines are the briefing.
 */
export function TransmissionPanel({
  campaign,
  mission,
  voiceover,
  transmission,
}: {
  campaign: Campaign;
  mission: CampaignMission;
  /** Absent when the mission has no voiceover. */
  voiceover?: Voiceover;
  transmission: Transmission;
}) {
  const { t } = useLingui();
  const { mode, lines, line, index, next, back } = transmission;
  const last = lines.length - 1;
  const pager = useRef<HTMLDivElement>(null);

  // A button that disables itself under the player's finger drops focus to the
  // page body, so hand it to the other one first.
  const handFocus = (from: "back" | "next", to: "back" | "next") => {
    const buttons = pager.current;
    if (buttons?.querySelector(`[data-${from}]`) === document.activeElement)
      buttons?.querySelector<HTMLElement>(`[data-${to}]`)?.focus();
  };
  const goNext = () => {
    if (index + 1 >= last) handFocus("next", "back");
    next();
  };
  const goBack = () => {
    if (index - 1 <= 0) handFocus("back", "next");
    back();
  };
  useAdvanceKeys(mode === "paced", () => {
    if (index >= last) return false;
    goNext();
    return true;
  });

  const objectives = mission.objectives.filter((o) => o.trim() !== "");

  return (
    <div className="flex h-full min-h-0 w-full flex-col justify-between gap-4 self-stretch">
      <aside className="flex max-h-[40%] min-h-0 max-w-sm flex-col gap-2 self-end overflow-y-auto rounded-xl border border-border/50 bg-card/80 p-4 backdrop-blur-sm">
        <h1 className="text-lg font-semibold">{mission.title}</h1>
        {objectives.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {objectives.map((o, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a plain string list with no stable id, and an objective can repeat
              <li key={i} className="flex items-start gap-2 text-sm">
                <Target className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span>{o}</span>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <div className="flex max-h-[60%] min-h-0 w-full max-w-3xl flex-col gap-3 rounded-xl bg-background/70 p-4 backdrop-blur-sm">
        {mode === "list" ? (
          <ol
            aria-live="off"
            data-testid="transmission-lines"
            className="flex min-h-0 flex-col gap-3 overflow-y-auto"
          >
            {lines.map((l) => (
              <li key={l.id}>
                <SpeakerLine
                  line={l}
                  cast={campaign.cast}
                  campaignId={campaign.id}
                  size="transcript"
                />
              </li>
            ))}
          </ol>
        ) : (
          <div
            aria-live={mode === "paced" ? "polite" : "off"}
            aria-atomic="true"
            data-testid="transmission-line"
            className="flex min-h-16 flex-col"
          >
            <div key={line.id} className={cn("min-h-0 overflow-y-auto", FADE)}>
              <SpeakerLine
                line={line}
                cast={campaign.cast}
                campaignId={campaign.id}
                size="large"
              />
            </div>
          </div>
        )}

        {voiceover ? (
          <VoiceoverPlayer
            voiceover={voiceover}
            label={t`Briefing voiceover`}
            campaignId={campaign.id}
            cast={campaign.cast}
            script={mission.script}
          />
        ) : (
          <div ref={pager} className="flex flex-wrap items-center gap-2">
            <Button
              data-back
              type="button"
              variant="outline"
              onClick={goBack}
              disabled={index <= 0}
            >
              <Trans>Back</Trans>
            </Button>
            <Button
              data-next
              type="button"
              onClick={goNext}
              disabled={index >= last}
            >
              <Trans>Next</Trans>
            </Button>
            <span
              data-testid="transmission-count"
              className="text-sm tabular-nums text-muted-foreground"
            >
              <Trans>
                {index + 1} of {lines.length}
              </Trans>
            </span>
            <TranscriptLink
              campaignId={campaign.id}
              cast={campaign.cast}
              script={mission.script}
            />
          </div>
        )}
      </div>
    </div>
  );
}
