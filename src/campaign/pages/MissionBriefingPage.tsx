import { Trans, useLingui } from "@lingui/react/macro";
import { Button, buttonVariants, cn, useHideSidebar } from "@picoframe/frame";
import {
  Loader2,
  Lock,
  Play,
  RotateCcw,
  Skull,
  Target,
  Trophy,
} from "lucide-react";
import { useEffect, useMemo } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { invalidateMapPreview } from "../../content/config";
import { usePreferredTarget } from "../../play/config";
import { isReady } from "../../scenario/release";
import { accentProps } from "../accent";
import { currentLine, scriptIsTimed } from "../briefing";
import { useCampaignProgress, useCampaigns } from "../campaigns";
import { useStoredCaptions } from "../captionsSetting";
import type { CampaignGameOrigin } from "../gameCampaigns";
import { CampaignMapView } from "../map/CampaignMapView";
import { useCampaignMap } from "../map/useCampaignMap";
import type { MissionNeed } from "../missionNeeds";
import type { Campaign, CampaignMission } from "../model";
import { useCampaignImage } from "../panorama";
import { activePlaythrough, missionStates } from "../progress";
import { shownMissions } from "../release";
import { cameFromMission } from "../returnState";
import { useMissionRun } from "../run";
import { canBypassLock } from "../unlock";
import { BackLink } from "./components/BackLink";
import { BriefingProse } from "./components/Briefing";
import { BriefingFacts } from "./components/BriefingFacts";
import { BriefingFrame } from "./components/BriefingFrame";
import { CampaignImage } from "./components/CampaignImage";
import {
  CampaignLockNotice,
  useBuilderOn,
  useCampaignLock,
} from "./components/CampaignLockNotice";
import {
  MissionMapBackground,
  MissionMapSideGraphic,
} from "./components/MissionMapPreview";
import { MissionMediaPlayer } from "./components/MissionMediaFields";
import { MissionNeedsPanel } from "./components/MissionNeedsPanel";
import { MissionUnfinishedGate } from "./components/MissionUnfinishedGate";
import {
  MissionUnitBackground,
  MissionUnitSideGraphic,
} from "./components/MissionUnitPreview";
import { PanoramaScroller } from "./components/PanoramaScroller";
import { PhaseCard } from "./components/PhaseCard";
import { ProgressUnreadable } from "./components/ProgressUnreadable";
import { SpeakerLine } from "./components/SpeakerLine";
import { linesWithText, TranscriptLink } from "./components/TranscriptDrawer";
import { useMissionUnit } from "./components/useMissionUnit";
import { useVoiceover, type Voiceover } from "./components/useVoiceover";
import { VoiceoverAudio } from "./components/VoiceoverAudio";
import { VoiceoverPlayer } from "./components/VoiceoverPlayer";

/**
 * The mission briefing and play flow. A full-bleed panorama (or a dark gradient
 * fallback) backs the page under a scrim; the overlaid content moves through the
 * phases {@link useMissionRun} exposes — briefing → checking → result →
 * victory/defeat, with "checking" and "result" both skippable when the replay's
 * winner can be auto-detected — without ever leaving the page, so the launch
 * promise and its exit code stay in one place.
 */
export default function MissionBriefingPage() {
  // The panorama is full-bleed. Held here, outside the keyed remount below, so
  // the sidebar does not flash back between missions.
  useHideSidebar();
  const { id, missionId } = useParams();
  // Key on the mission so navigating to the next mission's briefing (from the
  // victory screen) remounts with a fresh phase instead of inheriting "victory".
  return (
    <MissionBriefing key={`${id}:${missionId}`} id={id} missionId={missionId} />
  );
}

function MissionBriefing({
  id,
  missionId,
}: {
  id?: string;
  missionId?: string;
}) {
  const { campaigns, loading } = useCampaigns();
  const {
    progress,
    loading: progressLoading,
    error: progressError,
  } = useCampaignProgress();
  const loaded = campaigns.find((c) => c.campaign.id === id);
  const mission = loaded?.campaign.missions.find((m) => m.id === missionId);
  const unmet = useCampaignLock(loaded, campaigns, progress);
  const builderOn = useBuilderOn();

  if (loading || progressLoading) {
    return (
      <div className="flex h-full flex-col p-4">
        <BackLink campaignId={id} missionId={missionId} />
      </div>
    );
  }

  // No Start: a result could not be saved. Before the lock, which would
  // otherwise read as nothing finished.
  if (progressError) {
    return (
      <div className="flex h-full flex-col gap-4 p-4">
        <BackLink campaignId={id} missionId={missionId} />
        <ProgressUnreadable error={progressError} />
      </div>
    );
  }

  if (!loaded || !mission) {
    return (
      <div className="flex h-full flex-col gap-4 p-4">
        <BackLink campaignId={id} missionId={missionId} />
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
          <p className="text-sm text-muted-foreground">
            <Trans>This mission isn't part of the campaign.</Trans>
          </p>
        </div>
      </div>
    );
  }

  // What keeps a player out of a mission that is not released (issue #6214).
  // Its author gets the briefing, to playtest it.
  const release = canBypassLock(loaded, builderOn)
    ? undefined
    : mission.release;

  if (release?.players === "hidden") {
    return (
      <Navigate
        to={`/campaign/${encodeURIComponent(loaded.campaign.id)}`}
        replace
      />
    );
  }

  if (unmet) {
    return (
      <div
        className="flex h-full flex-col gap-4 p-4"
        {...accentProps(loaded.campaign.accent)}
      >
        <BackLink campaignId={id} missionId={missionId} />
        <CampaignLockNotice unmet={unmet} campaigns={campaigns} />
      </div>
    );
  }

  if (release) {
    return (
      <div
        className="flex h-full flex-col gap-4 p-4"
        {...accentProps(loaded.campaign.accent)}
      >
        <BackLink campaignId={id} missionId={missionId} />
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-10 text-center">
          <Lock className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-sm">
            <Trans>This mission is not released yet.</Trans>
          </p>
        </div>
      </div>
    );
  }

  return (
    <MissionStage
      campaign={loaded.campaign}
      gameOrigin={loaded.origin}
      mission={mission}
    />
  );
}

function MissionStage({
  campaign,
  gameOrigin,
  mission,
}: {
  campaign: Campaign;
  gameOrigin?: CampaignGameOrigin;
  mission: CampaignMission;
}) {
  const run = useMissionRun(campaign, mission);
  // The panorama's unit, if it has one. A player whose install cannot draw it
  // (an older version of the game, a unit renamed since) gets the slot's image
  // or the gradient instead, rather than an empty backdrop.
  const unit = useMissionUnit(mission.snapshot.gameName, mission.panoramaUnit);
  // A live 3D backdrop, of either kind. Suppressed while either gate is showing:
  // there is nothing to read a map or a unit out of when the mission's game or
  // map is missing, and nothing at all when it never named one.
  const gated = run.needs.length > 0 || !!run.unfinished;
  const live3d =
    !gated &&
    !!(mission.panoramaMap || (mission.panoramaUnit && !unit.unavailable));
  // The campaign's map, on the mission's location, when nothing above it in
  // the order is set. Not behind a gate, for the same reason as the 3D ones.
  const map = useCampaignMap(campaign);
  // As the campaign page draws it, without the hidden missions.
  const drawn = useMemo(
    () => ({ ...campaign, missions: shownMissions(campaign) }),
    [campaign],
  );
  const { progress } = useCampaignProgress();
  const record = activePlaythrough(progress, campaign.id);
  const states = useMemo(
    () => missionStates(campaign, record),
    [campaign, record],
  );
  const mapDoc =
    !gated &&
    !live3d &&
    !mission.panorama &&
    map.state === "ready" &&
    map.doc.nodes.some((n) => n.id === mission.location)
      ? map.doc
      : null;
  // The width of the campaign page's side panel, when that page opened this one.
  const frameLeft = (useLocation().state as { frameLeft?: number } | null)
    ?.frameLeft;

  return (
    <div
      className="relative flex h-full flex-col overflow-hidden"
      {...accentProps(campaign.accent)}
    >
      {/* Background: the mission map or its chosen unit as a spinning backdrop,
          else a full-bleed panorama, else the campaign's map on the mission's
          location, else a dark gradient. The 3D and campaign map backdrops are
          suppressed while the game or map is missing (the gate below shows
          instead, and there is nothing to render). The wrapper is NOT
          aria-hidden: a video panorama renders reachable pause/mute controls, so
          each purely-decorative branch hides itself. */}
      <div className="absolute inset-0">
        {live3d && mission.panoramaMap ? (
          <div className="h-full w-full" aria-hidden>
            <MissionMapBackground
              mapName={mission.snapshot.mapName}
              gameName={mission.snapshot.gameName}
              config={mission.panoramaMap}
            />
          </div>
        ) : live3d && mission.panoramaUnit ? (
          <div className="h-full w-full" aria-hidden>
            <MissionUnitBackground
              model={unit.model}
              config={mission.panoramaUnit}
            />
          </div>
        ) : mission.panorama ? (
          <PanoramaScroller
            fill
            campaignId={campaign.id}
            panorama={mission.panorama}
            playback={mission.panoramaPlayback}
            className="h-full w-full rounded-none"
          />
        ) : mapDoc && mission.location ? (
          // Dark under the canvas on either theme, as the campaign page is.
          <div className="h-full w-full bg-[#05070f]" aria-hidden>
            <CampaignMapView
              doc={mapDoc}
              campaign={drawn}
              states={states}
              mode="play"
              // As the campaign page left it when it opened the briefing.
              selectedId={mission.location}
              focusId={mission.location}
              startFocused
              // The location sits right of centre, clear of the briefing
              // card, and where the campaign page had it if it came from there.
              frameLeft={frameLeft}
              focusBiasX={frameLeft ? 0 : -0.13}
              inert
              className="absolute inset-0"
            />
          </div>
        ) : (
          <div
            className="h-full w-full bg-gradient-to-br from-slate-900 to-slate-950"
            aria-hidden
          />
        )}
      </div>
      {/* Scrim: darken for text contrast, heaviest at the bottom. A live 3D
          backdrop is the subject rather than a texture behind text, so it gets a
          much lighter scrim (the briefing card carries its own contrast) — the
          image-panorama design keeps the heavier one. `pointer-events-none` so it
          doesn't swallow clicks meant for the background video's controls beneath it. */}
      <div
        className={cn(
          "pointer-events-none absolute inset-0 bg-gradient-to-t",
          live3d || mapDoc
            ? "from-background/70 via-background/10 to-transparent"
            : "from-background via-background/85 to-background/40",
        )}
        aria-hidden
      />

      <div className="relative z-10 flex h-full min-h-0 flex-col">
        {/* Two hard blocks, and they are not the same block. A mission that
            names no game or map was never finished, so it says so and offers
            nothing to install. A mission naming content this machine does not
            have withholds the briefing until the requirement is installed. */}
        {run.unfinished || run.needs.length > 0 || run.phase !== "briefing" ? (
          <div className="flex h-full min-h-0 flex-col p-4">
            <BackLink campaignId={campaign.id} missionId={mission.id} />

            <div className="flex min-h-0 flex-1 items-end">
              {run.unfinished ? (
                <MissionUnfinishedGate
                  campaignId={campaign.id}
                  reason={run.unfinished}
                />
              ) : run.needs.length > 0 ? (
                <MissionRequiredGate mission={mission} run={run} />
              ) : (
                <>
                  {run.phase === "checking" && <Checking />}
                  {run.phase === "result" && (
                    <ResultPrompt mission={mission} run={run} />
                  )}
                  {run.phase === "victory" && (
                    <Victory
                      campaign={campaign}
                      gameOrigin={gameOrigin}
                      mission={mission}
                      run={run}
                    />
                  )}
                  {run.phase === "defeat" && (
                    <Defeat mission={mission} run={run} />
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <BriefingPhase
            campaign={campaign}
            gameOrigin={gameOrigin}
            mission={mission}
            run={run}
          />
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- *
 * Phases
 * -------------------------------------------------------------------------- */

/**
 * The briefing and its frame. The voiceover is owned here, above both, so the
 * page has one audio element and one clock. Leaving the briefing for another
 * phase unmounts it, which pauses it, and Start pauses it before the mission
 * begins.
 */
function BriefingPhase({
  campaign,
  gameOrigin,
  mission,
  run,
}: {
  campaign: Campaign;
  gameOrigin?: CampaignGameOrigin;
  mission: CampaignMission;
  run: ReturnType<typeof useMissionRun>;
}) {
  const url = useCampaignImage(campaign.id, mission.voiceover);
  const voiceover = useVoiceover(url, mission.voiceoverPlayback);
  const [captions, setCaptions] = useStoredCaptions();
  // The launching panel takes the briefing's place, and the sound must not
  // play behind it. The audio element stays, so the player picks up where it
  // was if the launch fails.
  const { pause } = voiceover;
  const busy = run.launching || run.running;
  useEffect(() => {
    if (busy) pause();
  }, [busy, pause]);
  return (
    <BriefingFrame
      campaign={campaign}
      mission={mission}
      run={run}
      onStart={pause}
      kept={url ? <VoiceoverAudio voiceover={voiceover} src={url} /> : null}
    >
      <Briefing
        campaign={campaign}
        gameOrigin={gameOrigin}
        mission={mission}
        voiceover={url ? voiceover : undefined}
        captions={captions}
        onCaptionsChange={setCaptions}
      />
    </BriefingFrame>
  );
}

function Briefing({
  campaign,
  gameOrigin,
  mission,
  voiceover,
  captions,
  onCaptionsChange,
}: {
  campaign: Campaign;
  gameOrigin?: CampaignGameOrigin;
  mission: CampaignMission;
  /** Absent when the mission has no voiceover. */
  voiceover?: Voiceover;
  captions: boolean;
  onCaptionsChange: (on: boolean) => void;
}) {
  const { t } = useLingui();
  // As for the panorama: a unit the player's install cannot draw falls back to
  // the slot's still image, or to no side graphic at all.
  const unit = useMissionUnit(
    mission.snapshot.gameName,
    mission.sideGraphicUnit,
  );
  const unitGraphic = mission.sideGraphicUnit && !unit.unavailable;
  const lines = linesWithText(mission.script);
  const timed = scriptIsTimed(mission.script ?? []);
  // Only while the voiceover plays: a line paused on screen would read as stuck.
  const caption =
    voiceover?.playing && timed && captions
      ? currentLine(mission.script ?? [], voiceover.time)
      : undefined;
  return (
    <div className="flex max-h-full min-h-0 w-full items-end gap-4">
      <div className="flex max-h-full min-h-0 w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-xl border border-border/50 bg-card/80 p-5 backdrop-blur-sm">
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

        {voiceover && timed && captions && (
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

        <BriefingFacts campaign={campaign} mission={mission} />
      </div>

      {/* Optional side graphic: a spinning 3D map preview, a spinning unit, or a
          still image, centered (both axes) in the space between the briefing card
          and the page's right edge. `self-stretch` overrides the row's bottom
          alignment so the region spans the card height and can centre vertically.
          Hidden on narrow screens. */}
      {mission.sideGraphicMap ? (
        <div className="hidden flex-1 items-stretch self-stretch lg:flex">
          <MissionMapSideGraphic
            mapName={mission.snapshot.mapName}
            gameName={mission.snapshot.gameName}
            config={mission.sideGraphicMap}
          />
        </div>
      ) : unitGraphic && mission.sideGraphicUnit ? (
        <div className="hidden flex-1 items-stretch self-stretch lg:flex">
          <MissionUnitSideGraphic
            model={unit.model}
            config={mission.sideGraphicUnit}
          />
        </div>
      ) : mission.sideGraphic ? (
        <div className="hidden flex-1 items-center justify-center self-stretch lg:flex">
          <CampaignImage
            campaignId={campaign.id}
            image={mission.sideGraphic}
            alt=""
            className="max-h-[60vh] w-72 max-w-full object-contain drop-shadow-xl"
            playback={mission.sideGraphicPlayback}
            controls
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * The hard gate shown in place of the briefing when the engine, the mission's
 * game or its map is not installed. Each downloads in place (the map by name or
 * the mission's `mapDownload` override), and once the rescan clears what was
 * short the briefing takes over.
 */
function MissionRequiredGate({
  mission,
  run,
}: {
  mission: CampaignMission;
  run: ReturnType<typeof useMissionRun>;
}) {
  const { target } = usePreferredTarget();

  const installed = async (need: MissionNeed) => {
    // A new engine changes which engine is preferred, and the install is read
    // through it, so reading the engines again is what brings the rescan.
    if (need.kind === "engine") {
      await run.refreshTarget();
      return;
    }
    // The queue forgot the scans when the download finished. The map preview
    // is this page's to drop.
    if (need.kind === "map" && target?.enginePath && target?.dataDir)
      invalidateMapPreview(target.enginePath, target.dataDir, need.name);
    await run.recheck();
  };

  return (
    <MissionNeedsPanel
      mission={mission}
      needs={run.needs}
      onInstalled={installed}
    />
  );
}

/** Shown briefly while the just-finished replay is being decoded for its winner. */
function Checking() {
  return (
    <PhaseCard>
      <div className="flex items-center gap-2">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
        <h2 className="text-lg font-semibold">
          <Trans>Checking result…</Trans>
        </h2>
      </div>
      <p className="text-sm text-muted-foreground">
        <Trans>Reading the replay to see how the mission went.</Trans>
      </p>
      <div className="checking-shimmer h-1.5 w-full rounded-full" aria-hidden />
    </PhaseCard>
  );
}

function ResultPrompt({
  mission,
  run,
}: {
  mission: CampaignMission;
  run: ReturnType<typeof useMissionRun>;
}) {
  return (
    <PhaseCard>
      <h2 className="text-xl font-semibold">
        <Trans>How did it go?</Trans>
      </h2>
      {isReady(mission) && (
        <p className="text-sm text-muted-foreground">
          <Trans>Report the outcome to record your progress.</Trans>
        </p>
      )}
      {run.error && (
        <Alert variant="destructive" className="p-3">
          <AlertDescription className="text-destructive">
            {run.error}
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-3">
        <Button onClick={run.recordVictory} disabled={run.saving}>
          <Trophy className="size-4" /> <Trans>Victory</Trans>
        </Button>
        <Button
          variant="outline"
          onClick={run.recordDefeat}
          disabled={run.saving}
        >
          <Skull className="size-4" /> <Trans>Defeat</Trans>
        </Button>
      </div>
    </PhaseCard>
  );
}

function Victory({
  campaign,
  gameOrigin,
  mission,
  run,
}: {
  campaign: Campaign;
  gameOrigin?: CampaignGameOrigin;
  mission: CampaignMission;
  run: ReturnType<typeof useMissionRun>;
}) {
  const next = run.nextMission;
  return (
    <PhaseCard className="result-stamp">
      <div className="flex items-center gap-2">
        <Trophy className="size-6 text-amber-500" />
        <h2 className="text-xl font-semibold">
          <Trans>Victory</Trans>
        </h2>
      </div>
      <p className="text-sm text-muted-foreground">
        {!isReady(mission) ? (
          <Trans>
            Mission complete. The win was not saved, because this mission is not
            released.
          </Trans>
        ) : next ? (
          <Trans>Mission complete. The next mission is ready.</Trans>
        ) : (
          <Trans>Mission complete. You finished the campaign.</Trans>
        )}
      </p>
      {mission.debrief?.trim() && (
        // The author's words for after a win. Scrolls inside the card, so a
        // long one cannot push the buttons off the page.
        <div className="max-h-[40vh] overflow-y-auto">
          <BriefingProse
            campaignId={campaign.id}
            gameOrigin={gameOrigin}
            files={campaign.briefingFiles}
          >
            {mission.debrief}
          </BriefingProse>
        </div>
      )}
      {run.autoDetected && <AutoDetectedNote />}
      <div className="flex flex-wrap gap-3">
        {next ? (
          <Link
            to={`/campaign/${encodeURIComponent(campaign.id)}/${encodeURIComponent(
              next.id,
            )}`}
            className={cn(buttonVariants())}
          >
            <Play className="size-4 fill-current" /> <Trans>Continue</Trans>
          </Link>
        ) : null}
        <Link
          to={`/campaign/${encodeURIComponent(campaign.id)}`}
          state={cameFromMission(mission.id)}
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          <Trans>Back to campaign</Trans>
        </Link>
      </div>
    </PhaseCard>
  );
}

function Defeat({
  mission,
  run,
}: {
  mission: CampaignMission;
  run: ReturnType<typeof useMissionRun>;
}) {
  const { id } = useParams();
  return (
    <PhaseCard className="result-stamp">
      <div className="flex items-center gap-2">
        <Skull className="size-6 text-muted-foreground" />
        <h2 className="text-xl font-semibold">
          <Trans>Defeat</Trans>
        </h2>
      </div>
      <p className="text-sm text-muted-foreground">
        <Trans>No progress lost — regroup and try again.</Trans>
      </p>
      {run.autoDetected && <AutoDetectedNote />}
      <div className="flex flex-wrap gap-3">
        <Button onClick={run.reset}>
          <RotateCcw className="size-4" /> <Trans>Retry</Trans>
        </Button>
        <Link
          to={`/campaign/${encodeURIComponent(id ?? "")}`}
          state={cameFromMission(mission.id)}
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          <Trans>Back to campaign</Trans>
        </Link>
      </div>
    </PhaseCard>
  );
}

/** Small aside on an auto-resolved Victory/Defeat screen, so it's clear the
 * result came from the replay rather than a manual report. */
function AutoDetectedNote() {
  return (
    <p className="text-xs text-muted-foreground">
      <Trans>Result detected from the replay.</Trans>
    </p>
  );
}
