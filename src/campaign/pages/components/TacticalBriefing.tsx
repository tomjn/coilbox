import { Trans, useLingui } from "@lingui/react/macro";
import { Loader2 } from "lucide-react";
import type { CSSProperties } from "react";
import {
  NOT_INSTALLED_PICTURE_CLASS,
  NotInstalledStripes,
} from "@/hub/assets/NotInstalledStripes";
import {
  useMapPictureLadder,
  useMapPictureRung,
} from "@/hub/assets/useMapPicture";
import { StartBoxOverlay } from "@/startbox/StartBoxOverlay";
import { useUnitsyncMinimap } from "../../../content/config";
import { usePreferredTarget } from "../../../play/config";
import { type Participant, RANDOM_SIDE } from "../../../play/participants";
import type { CampaignGameOrigin } from "../../gameCampaigns";
import type { Campaign, CampaignMission } from "../../model";
import { BriefingPanel, shownCaption } from "./BriefingPanel";
import { SpeakerLine } from "./SpeakerLine";
import type { Voiceover } from "./useVoiceover";

/**
 * The participants a mission's forces list shows: everyone but a spectating
 * player and an empty AI slot, with the player's own ally team first.
 */
function forcesOf(mission: CampaignMission): Participant[] {
  const all = mission.snapshot.participants;
  const you = all[0];
  const present = all.filter(
    (p) => !(p.kind === "you" && p.spectator) && !(p.kind === "ai" && !p.ai),
  );
  const mine = you && !you.spectator ? you.allyTeam : undefined;
  return [
    ...present.filter((p) => p.allyTeam === mine),
    ...present.filter((p) => p.allyTeam !== mine),
  ];
}

/**
 * The side a participant plays, or nothing when it is empty or random. An empty
 * side means the engine picks the game's first side, and the briefing does not
 * look that up.
 */
function sideOf(p: Participant): string | undefined {
  const side = p.side.trim();
  return side === "" || p.side === RANDOM_SIDE ? undefined : side;
}

/** A team colour (0..1 per channel) as a CSS colour. */
function cssColour([r, g, b]: Participant["color"]): string {
  return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
}

function Forces({ mission }: { mission: CampaignMission }) {
  const forces = forcesOf(mission);
  if (forces.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">
        <Trans>Forces</Trans>
      </h2>
      <ul data-testid="forces" className="flex flex-col gap-1.5">
        {forces.map((p) => {
          const detail = [sideOf(p), p.ai?.name ?? p.ai?.shortName]
            .filter(Boolean)
            .join(" · ");
          return (
            <li key={p.id} className="flex items-center gap-2 text-sm">
              <span
                data-testid="force-colour"
                className="size-3 shrink-0 rounded-sm border border-border"
                style={{ backgroundColor: cssColour(p.color) }}
                aria-hidden
              />
              <span data-testid="force-name" className="font-medium">
                {p.kind === "you" ? <Trans>You</Trans> : p.name}
              </span>
              {detail && (
                <span
                  data-testid="force-detail"
                  className="text-muted-foreground"
                >
                  {detail}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * The mission's map at its own proportions, with each side's start area drawn
 * on it when the mission starts in boxes. Nothing else of the scenario is drawn,
 * because zones, units and triggers would give the mission away.
 */
function TacticalMap({
  mission,
  caption,
  campaign,
}: {
  mission: CampaignMission;
  campaign: Campaign;
  caption: ReturnType<typeof shownCaption>;
}) {
  const { t } = useLingui();
  const { target } = usePreferredTarget();
  const { mapName, startPosType, startRects } = mission.snapshot;
  const minimap = useUnitsyncMinimap(
    target?.enginePath,
    target?.dataDir,
    mapName,
  );
  const unreadable = !minimap.loading && !minimap.url;
  // The hub's picture of a map this machine cannot read, striped as everywhere
  // else a map picture is not from an installed archive. Asked for only once
  // the local read has failed.
  const ladder = useMapPictureLadder(unreadable ? mapName : undefined, null);
  const { picture: rung, onError } = useMapPictureRung(ladder);
  const hubUrl = unreadable && rung.from !== "placeholder" ? rung.url : null;

  const url = minimap.url ?? hubUrl;
  const size =
    minimap.url && minimap.widthElmos && minimap.heightElmos
      ? [minimap.widthElmos, minimap.heightElmos]
      : hubUrl && rung.from !== "placeholder" && rung.width && rung.height
        ? [rung.width, rung.height]
        : [1, 1];
  const ratio = size[0] / size[1];
  // Only over the picture of an installed map, the one the boxes were laid on.
  const boxes =
    minimap.url &&
    startPosType === 2 &&
    startRects &&
    Object.keys(startRects).length > 0
      ? startRects
      : undefined;

  return (
    <div className="relative flex min-w-0 shrink-0 flex-col overflow-hidden rounded-xl border border-border/50 bg-card/60 backdrop-blur-sm lg:min-h-0 lg:flex-1">
      {/* Above the map, because a start area's label can be in any part of it. */}
      {url && !minimap.loading && (
        <span
          data-testid="tactical-map-name"
          className="self-end px-3 py-1.5 text-xs text-muted-foreground"
        >
          {mapName}
        </span>
      )}
      <div className="flex min-h-64 items-center justify-center lg:min-h-0 lg:flex-1 lg:[container-type:size]">
        {url ? (
          <div
            data-testid="tactical-map"
            className="relative w-full lg:w-[min(100cqw,calc(var(--map-ratio)*100cqh))]"
            style={
              {
                "--map-ratio": ratio,
                aspectRatio: `${ratio}`,
              } as CSSProperties
            }
          >
            <img
              src={url}
              alt=""
              onError={hubUrl ? onError : undefined}
              className={`absolute inset-0 size-full object-fill${
                hubUrl ? ` ${NOT_INSTALLED_PICTURE_CLASS}` : ""
              }`}
            />
            {hubUrl && <NotInstalledStripes large />}
            {boxes && <StartBoxOverlay rects={boxes} />}
          </div>
        ) : minimap.loading ? (
          <div
            role="status"
            aria-label={t`Loading minimap`}
            className="flex items-center justify-center"
          >
            <Loader2
              className="size-8 animate-spin text-muted-foreground motion-reduce:animate-none"
              aria-hidden
            />
          </div>
        ) : (
          <span
            data-testid="tactical-map-name"
            className="px-4 text-center text-lg font-semibold"
          >
            {mapName}
          </span>
        )}
      </div>
      {caption && (
        <div
          data-testid="tactical-caption"
          className="absolute inset-x-0 bottom-0 bg-background/85 p-3 backdrop-blur-sm"
        >
          <SpeakerLine
            line={caption}
            cast={campaign.cast}
            campaignId={campaign.id}
            size="caption"
          />
        </div>
      )}
    </div>
  );
}

/**
 * The Tactical briefing layout: the mission's words in a panel, and its map
 * beside it with each side's start area drawn on it. The forces list and the map
 * already say the side, the opponents and the map, so those three facts are not
 * repeated. The caption of the line being spoken runs along the bottom of the
 * map, and the side graphic is not drawn. Below the `lg` width the two stack and
 * the page scrolls.
 */
export function TacticalBriefing({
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
  return (
    <div className="flex max-h-full min-h-0 w-full flex-col gap-4 overflow-y-auto lg:h-full lg:flex-row lg:overflow-visible">
      <div className="flex shrink-0 flex-col gap-4 rounded-xl border border-border/50 bg-card/80 p-5 backdrop-blur-sm lg:w-96 lg:overflow-y-auto">
        <BriefingPanel
          campaign={campaign}
          gameOrigin={gameOrigin}
          mission={mission}
          voiceover={voiceover}
          captions={captions}
          onCaptionsChange={onCaptionsChange}
          captionInPanel={false}
          afterObjectives={<Forces mission={mission} />}
          omitFacts={["side", "opponents", "map"]}
        />
      </div>
      <TacticalMap
        campaign={campaign}
        mission={mission}
        caption={shownCaption(mission, voiceover, captions)}
      />
    </div>
  );
}
