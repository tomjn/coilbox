import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useHideSidebar } from "@picoframe/frame";
import { ArrowLeft, ChevronRight, CircleCheck, Lock } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { FOCUS_MS } from "../../conquest/galaxy3d/focus";
import { HUD_CARD_CLASS } from "../../conquest/pages/components/hudChrome";
import { SkeletonList } from "../../content/pages/components/states";
import { useReduceMotion } from "../../general/display";
import { isReady } from "../../scenario/release";
import { accentProps } from "../accent";
import {
  type LoadedCampaign,
  useCampaignProgress,
  useCampaigns,
} from "../campaigns";
import { campaignSourceBadge } from "../listing";
import { CampaignMapView } from "../map/CampaignMapView";
import { missionAtLocation } from "../map/route";
import { useCampaignMap } from "../map/useCampaignMap";
import type { Campaign, CampaignMission, CampaignProgress } from "../model";
import {
  activePlaythrough,
  type MissionState,
  missionStates,
} from "../progress";
import { readyMissions, shownMissions } from "../release";
import { cameFromMission, missionCameFrom } from "../returnState";
import { campaignsPath } from "../status";
import { canBypassLock } from "../unlock";
import { CampaignIconBox, CampaignImage } from "./components/CampaignImage";
import {
  CampaignLockNotice,
  useBuilderOn,
  useCampaignLock,
} from "./components/CampaignLockNotice";
import { PlaythroughsButton } from "./components/PlaythroughsDrawer";
import { ProgressUnreadable } from "./components/ProgressUnreadable";
import { ReleaseBadge } from "./components/ReleaseBadge";

/**
 * A campaign's detail page: the title/description header and the mission sequence
 * as an ordered list. Each mission's row reflects its play state derived from
 * saved progress ({@link missionStates}) — complete and available missions link
 * to their briefing; locked ones are dimmed and inert.
 *
 * Progress is read through {@link useCampaignProgress}, which every consumer
 * shares, so a mission won or a playthrough switched shows here at once.
 *
 * A campaign with a map draws it in place of the list, with the list as a rail
 * beside it. A player coming back from a mission's briefing finds the camera on
 * that mission's location, easing out to the whole map.
 */
export default function CampaignDetailPage() {
  // Campaign play runs full width. The nav stays reachable from the top bar.
  useHideSidebar();
  const { id } = useParams();
  const { campaigns, loading } = useCampaigns();
  const {
    progress,
    loading: progressLoading,
    error: progressError,
  } = useCampaignProgress();

  const loaded = campaigns.find((c) => c.campaign.id === id);
  const unmet = useCampaignLock(loaded, campaigns, progress);

  if (loading || progressLoading) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <BackLink />
        <SkeletonList />
      </div>
    );
  }

  // Before the lock, which would otherwise read as nothing finished.
  if (progressError) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <BackLink />
        <ProgressUnreadable error={progressError} />
      </div>
    );
  }

  if (!loaded) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <BackLink />
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
          <p className="text-sm text-muted-foreground">
            <Trans>This campaign isn't installed.</Trans>
          </p>
        </div>
      </div>
    );
  }

  if (unmet) {
    return (
      <div
        className="flex flex-col gap-4 p-4"
        {...accentProps(loaded.campaign.accent)}
      >
        <BackLink />
        <CampaignLockNotice unmet={unmet} campaigns={campaigns} />
      </div>
    );
  }

  return (
    <LoadedPage
      key={loaded.campaign.id}
      loaded={loaded}
      record={activePlaythrough(progress, loaded.campaign.id)}
    />
  );
}

function campaignPath(campaignId: string): string {
  return `/campaign/${encodeURIComponent(campaignId)}`;
}

function missionPath(campaignId: string, missionId: string): string {
  return `${campaignPath(campaignId)}/${encodeURIComponent(missionId)}`;
}

function LoadedPage({
  loaded,
  record,
}: {
  loaded: LoadedCampaign;
  record: CampaignProgress | undefined;
}) {
  const { campaign } = loaded;
  // An author is also listed the hidden missions, and may open any that is not
  // released (issue #6214).
  const author = canBypassLock(loaded, useBuilderOn());
  // What the map draws. Held, because the map rebuilds its overlay whenever the
  // campaign object changes.
  const drawn = useMemo(
    () => ({ ...campaign, missions: shownMissions(campaign) }),
    [campaign],
  );
  const map = useCampaignMap(campaign);
  const states = useMemo(
    () => missionStates(campaign, record),
    [campaign, record],
  );
  const navigate = useNavigate();
  const reduceMotion = useReduceMotion();
  const { state: historyState } = useLocation();
  // The mission whose briefing the player is coming back from. It is read once
  // and then dropped from history, so a later visit opens as any other does.
  const [cameFrom] = useState(() => missionCameFrom(historyState));
  useEffect(() => {
    if (cameFrom) navigate(campaignPath(campaign.id), { replace: true });
  }, [cameFrom, campaign.id, navigate]);
  // The mission the camera is easing in on, before its briefing opens.
  const [opening, setOpening] = useState<{
    missionId: string;
    location: string;
  } | null>(null);

  // How far in from the left the side panel reaches over the map.
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const [panelRight, setPanelRight] = useState(0);
  useLayoutEffect(() => {
    if (!panel) return;
    const measure = () => setPanelRight(panel.offsetLeft + panel.offsetWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [panel]);

  // Marks this page's own history entry first, so the browser's back finds the
  // mission there. The briefing frames its map beside the same panel, so the
  // location stays where this page leaves it.
  const openBriefing = useCallback(
    (missionId: string) => {
      navigate(campaignPath(campaign.id), {
        replace: true,
        state: cameFromMission(missionId),
      });
      navigate(missionPath(campaign.id, missionId), {
        state: { frameLeft: panelRight },
      });
    },
    [campaign.id, navigate, panelRight],
  );

  useEffect(() => {
    if (!opening) return;
    const timer = setTimeout(() => openBriefing(opening.missionId), FOCUS_MS);
    return () => clearTimeout(timer);
  }, [opening, openBriefing]);

  const openMission = (mission: CampaignMission) => {
    if (!canOpen(mission, states, author)) return;
    const placed =
      map.state === "ready" &&
      map.doc.nodes.some((n) => n.id === mission.location);
    if (reduceMotion || !placed || !mission.location) {
      openBriefing(mission.id);
    } else {
      setOpening({ missionId: mission.id, location: mission.location });
    }
  };

  const accent = accentProps(campaign.accent);

  if (map.state === "ready" || map.state === "loading") {
    return (
      // Dark under the canvas on either theme, as the other maps are.
      <div className="relative h-full overflow-hidden bg-[#05070f]" {...accent}>
        {map.state === "ready" && (
          <CampaignMapView
            doc={map.doc}
            campaign={drawn}
            states={states}
            mode="play"
            selectedId={opening?.location ?? null}
            onSelect={(location) => {
              const mission =
                location && missionAtLocation(drawn, states, location);
              if (mission) openMission(mission);
            }}
            focusId={opening?.location ?? null}
            frameLeft={panelRight}
            easeOutFrom={
              campaign.missions.find((m) => m.id === cameFrom)?.location
            }
            className="absolute inset-0"
          />
        )}
        <div
          ref={setPanel}
          className={`absolute bottom-4 left-4 top-4 z-10 flex w-80 max-w-[calc(100%-2rem)] flex-col gap-3 overflow-y-auto p-4 backdrop-blur-sm ${HUD_CARD_CLASS}`}
        >
          <BackLink />
          <CampaignSummary loaded={loaded} states={states} />
          <MissionList
            campaign={campaign}
            states={states}
            author={author}
            onOpen={openMission}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-full" {...accent}>
      {/* Campaign backdrop (if any), dimmed for text contrast. A video backdrop
          renders reachable pause/mute controls, so the wrapper isn't aria-hidden;
          the empty-alt image and the dimming layer are decorative on their own. */}
      {campaign.background && (
        <div className="absolute inset-0">
          <CampaignImage
            campaignId={campaign.id}
            image={campaign.background}
            alt=""
            className="size-full object-cover"
            playback={campaign.backgroundPlayback}
            controls
            videoVariant="background"
          />
          <div
            className="pointer-events-none absolute inset-0 bg-background/85"
            aria-hidden
          />
        </div>
      )}

      <div className="relative z-10 flex flex-col gap-5 p-4">
        <BackLink />

        <div className="grid gap-5 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <aside className="flex flex-col gap-3 rounded-xl border border-border/50 bg-card/80 p-4 backdrop-blur-sm lg:sticky lg:top-4 lg:self-start">
            <CampaignSummary loaded={loaded} states={states} />
          </aside>

          <div className="flex min-w-0 flex-col gap-3">
            {map.state === "missing" && (
              <MissingMapNotice campaign={campaign} title={map.title} />
            )}
            <MissionList campaign={campaign} states={states} author={author} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** The campaign's icon, title, description and how far through it the player is. */
function CampaignSummary({
  loaded,
  states,
}: {
  loaded: LoadedCampaign;
  states: Map<string, MissionState>;
}) {
  const { campaign } = loaded;
  const badge = campaignSourceBadge(loaded);
  const total = readyMissions(campaign).length;
  const completed = campaign.missions.filter(
    (m) => states.get(m.id) === "complete",
  ).length;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;

  return (
    <>
      <div className="flex items-start gap-3">
        <CampaignIconBox campaignId={campaign.id} icon={campaign.icon} />
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-semibold">{campaign.title}</h1>
            {badge && (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                {badge}
              </span>
            )}
          </div>
        </div>
      </div>

      {campaign.description && (
        <p className="text-sm text-muted-foreground">{campaign.description}</p>
      )}

      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground">
          {plural(total, {
            one: `${completed}/# mission complete`,
            other: `${completed}/# missions complete`,
          })}
        </span>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-emerald-500 transition-[width]"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <PlaythroughsButton
        campaign={campaign}
        variant="outline"
        size="sm"
        className="self-start"
      />
    </>
  );
}

/** Says why a campaign with a map is showing as a list. */
function MissingMapNotice({
  campaign,
  title,
}: {
  campaign: Campaign;
  title: string | undefined;
}) {
  const source = campaign.map?.source;
  const name = title ?? (source?.source === "handmade" ? source.id : undefined);
  return (
    <p className={`max-w-xl p-3 text-sm ${HUD_CARD_CLASS}`}>
      {source?.source === "handmade" ? (
        <Trans>
          This campaign needs the map{" "}
          <span className="font-medium">{name}</span>, which is not installed.
          Import it on the{" "}
          <Link
            className="font-medium underline underline-offset-4"
            to="/operations"
          >
            Conquest
          </Link>{" "}
          page to see it here.
        </Trans>
      ) : (
        <Trans>This version of Coilbox cannot draw this campaign's map.</Trans>
      )}
    </p>
  );
}

/**
 * Whether a mission's row and place on the map open its briefing. One that is
 * not released is always locked, and opens for its author alone.
 */
function canOpen(
  mission: CampaignMission,
  states: Map<string, MissionState>,
  author: boolean,
): boolean {
  if (!isReady(mission)) return author;
  return (states.get(mission.id) ?? "locked") !== "locked";
}

/** The missions in play order. */
function MissionList({
  campaign,
  states,
  author,
  onOpen,
}: {
  campaign: Campaign;
  states: Map<string, MissionState>;
  author: boolean;
  /** Given on a map, where opening a mission moves the camera first. */
  onOpen?: (mission: CampaignMission) => void;
}) {
  // Numbered as a player's list is, so a hidden mission has no number.
  const numbered = shownMissions(campaign);
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h2 className="text-sm font-medium text-muted-foreground">
        <Trans>Missions</Trans>
      </h2>
      {/* The rail: a vertical connector through the mission badges,
          masked by each badge's solid background. */}
      <ol className="relative flex flex-col gap-2 before:absolute before:bottom-6 before:left-[25px] before:top-6 before:w-px before:bg-border/60">
        {shownMissions(campaign, author).map((mission) => (
          <MissionRow
            key={mission.id}
            campaignId={campaign.id}
            mission={mission}
            number={numbered.indexOf(mission) + 1}
            state={states.get(mission.id) ?? "locked"}
            open={canOpen(mission, states, author)}
            onOpen={onOpen}
          />
        ))}
      </ol>
    </section>
  );
}

/** Back to the Campaigns page, with this campaign still selected. */
function BackLink() {
  const { id } = useParams();
  return (
    <Link
      to={campaignsPath(id)}
      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
    >
      <ArrowLeft className="size-3.5" /> <Trans>Campaigns</Trans>
    </Link>
  );
}

/** One mission in the sequence; links to the briefing unless it's locked. */
function MissionRow({
  campaignId,
  mission,
  number,
  state,
  open,
  onOpen,
}: {
  campaignId: string;
  mission: CampaignMission;
  /** Zero for a hidden mission, which has none. */
  number: number;
  state: MissionState;
  open: boolean;
  onOpen?: (mission: CampaignMission) => void;
}) {
  const inner = (
    <>
      <span
        className={`z-10 flex size-7 shrink-0 items-center justify-center rounded-full border bg-card text-xs font-medium ${
          state === "complete"
            ? "border-emerald-500/70 text-emerald-600 dark:text-emerald-400"
            : state === "available"
              ? "border-primary-ink/70 text-primary-ink"
              : "border-border/60 text-muted-foreground"
        }`}
        aria-hidden
      >
        {number || null}
      </span>
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium">{mission.title}</span>
        {mission.subtitle && (
          <span className="truncate text-xs text-muted-foreground">
            {mission.subtitle}
          </span>
        )}
        {/* Under the title, which beside it is cut short in the map's panel. */}
        {mission.release && (
          <div className="mt-1">
            <ReleaseBadge release={mission.release} />
          </div>
        )}
      </div>
      <span className="ml-auto flex shrink-0 items-center">
        <MissionStateIcon state={open && state === "locked" ? null : state} />
      </span>
    </>
  );

  if (!open) {
    return (
      <li
        aria-disabled
        className="flex items-center gap-3 rounded-lg border border-border/50 bg-card p-3 opacity-50"
      >
        {inner}
      </li>
    );
  }

  return (
    <li>
      <Link
        to={missionPath(campaignId, mission.id)}
        onClick={
          onOpen &&
          ((e) => {
            e.preventDefault();
            onOpen(mission);
          })
        }
        className="flex items-center gap-3 rounded-lg border border-border/50 bg-card p-3 transition-colors hover:border-border hover:bg-accent/50"
      >
        {inner}
      </Link>
    </li>
  );
}

/** `null` is a mission that opens without being released, so shows no state. */
function MissionStateIcon({ state }: { state: MissionState | null }) {
  const { t } = useLingui();
  if (state === "complete") {
    return (
      <CircleCheck
        className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
        aria-label={t`Completed`}
      />
    );
  }
  if (state === "locked") {
    return (
      <Lock
        className="size-4 shrink-0 text-muted-foreground"
        aria-label={t`Locked`}
      />
    );
  }
  return (
    <ChevronRight
      className="size-4 shrink-0 text-muted-foreground"
      aria-hidden
    />
  );
}
