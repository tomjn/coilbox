import { Trans, useLingui } from "@lingui/react/macro";
import { Target } from "lucide-react";
import type { ReactNode } from "react";
import { currentLine, scriptIsTimed } from "../../briefing";
import type { CampaignGameOrigin } from "../../gameCampaigns";
import type {
  BriefingFact,
  BriefingLine,
  Campaign,
  CampaignMission,
} from "../../model";
import { BriefingProse } from "./Briefing";
import { BriefingFacts } from "./BriefingFacts";
import { MissionMediaPlayer } from "./MissionMediaFields";
import { SpeakerLine } from "./SpeakerLine";
import { linesWithText, TranscriptLink } from "./TranscriptDrawer";
import type { Voiceover } from "./useVoiceover";
import { VoiceoverPlayer } from "./VoiceoverPlayer";

/**
 * The line to caption now: the one being spoken, only while the voiceover plays
 * (a line paused on screen would read as stuck), when the script is timed and
 * the player has captions on.
 */
export function shownCaption(
  mission: CampaignMission,
  voiceover: Voiceover | undefined,
  captions: boolean,
): BriefingLine | undefined {
  const script = mission.script ?? [];
  return voiceover?.playing && scriptIsTimed(script) && captions
    ? currentLine(script, voiceover.time)
    : undefined;
}

/**
 * What a briefing says in words, for every layout that has a panel: the
 * mission's title and subtitle, the briefing text (or the script's lines in its
 * place), the voiceover player, the cutscene, the objectives and the facts. A
 * layout adds its own parts through `afterObjectives`, and takes the caption
 * out of the panel with `captionInPanel={false}` to draw it elsewhere.
 */
export function BriefingPanel({
  campaign,
  gameOrigin,
  mission,
  voiceover,
  captions,
  onCaptionsChange,
  captionInPanel = true,
  afterObjectives,
  omitFacts,
}: {
  campaign: Campaign;
  gameOrigin?: CampaignGameOrigin;
  mission: CampaignMission;
  /** Absent when the mission has no voiceover. */
  voiceover?: Voiceover;
  captions: boolean;
  onCaptionsChange: (on: boolean) => void;
  captionInPanel?: boolean;
  afterObjectives?: ReactNode;
  omitFacts?: BriefingFact[];
}) {
  const { t } = useLingui();
  const lines = linesWithText(mission.script);
  const timed = scriptIsTimed(mission.script ?? []);
  const caption = shownCaption(mission, voiceover, captions);
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{mission.title}</h1>
        {mission.subtitle && (
          <p className="text-sm text-muted-foreground">{mission.subtitle}</p>
        )}
      </div>

      {mission.briefing?.trim() ? (
        <BriefingProse
          campaignId={campaign.id}
          gameOrigin={gameOrigin}
          files={campaign.briefingFiles}
        >
          {mission.briefing}
        </BriefingProse>
      ) : (
        // A script with no briefing text is the briefing: its lines stand
        // where the text would be.
        lines.length > 0 && (
          <ol className="flex flex-col gap-3">
            {lines.map((line) => (
              <li key={line.id}>
                <SpeakerLine
                  line={line}
                  cast={campaign.cast}
                  campaignId={campaign.id}
                  size="transcript"
                />
              </li>
            ))}
          </ol>
        )
      )}

      {voiceover ? (
        <VoiceoverPlayer
          voiceover={voiceover}
          label={t`Briefing voiceover`}
          campaignId={campaign.id}
          cast={campaign.cast}
          script={mission.script}
          captions={captions}
          onCaptionsChange={onCaptionsChange}
        />
      ) : (
        <div className="flex">
          <TranscriptLink
            campaignId={campaign.id}
            cast={campaign.cast}
            script={mission.script}
          />
        </div>
      )}

      {captionInPanel && voiceover && timed && captions && (
        // Held at the height of a portrait, so the card does not move as
        // each line comes and goes.
        <div className="min-h-10">
          {caption && (
            <SpeakerLine
              line={caption}
              cast={campaign.cast}
              campaignId={campaign.id}
              size="caption"
            />
          )}
        </div>
      )}

      <MissionMediaPlayer
        campaignId={campaign.id}
        cutscene={mission.cutscene}
        cutscenePlayback={mission.cutscenePlayback}
      />

      {/* A blank row is kept in the stored mission so the editor never
          deletes a placeholder out from under whoever is typing (issue
          #2264). That is an editor concern only: a player reading this
          screen gets nothing from an empty bullet, so blank rows are
          skipped here rather than shown. */}
      {mission.objectives.some((o) => o.trim() !== "") && (
        <div className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">
            <Trans>Objectives</Trans>
          </h2>
          <ul className="flex flex-col gap-1.5">
            {mission.objectives.map(
              (o, i) =>
                o.trim() !== "" && (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a plain ordered string list with no stable id, and a blank objective (issue #2264) can repeat
                  <li key={i} className="flex items-start gap-2 text-sm">
                    <Target className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <span>{o}</span>
                  </li>
                ),
            )}
          </ul>
        </div>
      )}

      {afterObjectives}

      <BriefingFacts campaign={campaign} mission={mission} omit={omitFacts} />
    </>
  );
}
