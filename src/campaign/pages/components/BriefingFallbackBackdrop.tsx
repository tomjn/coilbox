import { cn } from "@picoframe/frame";
import { useHomeBackdropStyle } from "../../../home/useHomeBackdropStyle";
import { useMapArt } from "../../../scenario/useMapArt";
import { useCampaignMediaFailed } from "../../mediaProbe";
import type { Campaign } from "../../model";
import { CampaignArtImage } from "./CampaignArtImage";
import { CampaignImage } from "./CampaignImage";
import { SharpMap } from "./StageBackdrop";

/** The scrim over a picture, darkest at the foot where the briefing sits. */
export const PICTURE_SCRIM =
  "from-background via-background/85 to-background/40";
/** The scrim over a backdrop that is faint already, or is the subject. */
export const LIGHT_SCRIM =
  "from-background/70 via-background/10 to-transparent";

/**
 * What stands behind a briefing whose mission sets no backdrop of its own and
 * is not on the campaign's map: the campaign's own background, else a picture
 * of the mission's map, else the home page's drawing. Each one that cannot be
 * read or loaded gives way to the next, and the drawing is under all of them,
 * so a picture still loading shows it rather than a blank page.
 *
 * A picture of the map rather than the live 3D map. The 3D map needs the map
 * installed and costs a render, and an author who wants it sets it on the
 * mission. A picture comes from the installed map or, when it is not installed,
 * from the hub, striped as every hub picture of a map is.
 */
export function BriefingFallbackBackdrop({
  campaign,
  mapName,
}: {
  campaign: Campaign;
  /** The map the mission plays on. Empty or undefined when it names none. */
  mapName: string | undefined;
}) {
  const generic = useHomeBackdropStyle(undefined);
  const backgroundFailed = useCampaignMediaFailed(
    campaign.id,
    campaign.background,
  );
  const background = !!campaign.background && !backgroundFailed;
  const map = useMapArt(background ? undefined : mapName || undefined);
  const art = background ? undefined : map.art;

  return (
    <div className="absolute inset-0 bg-background">
      <div
        data-testid="generic-backdrop"
        className="absolute inset-0"
        style={generic ?? undefined}
        aria-hidden
      />
      {background ? (
        // As the campaign's page draws it. Not aria-hidden, because a video
        // has pause and mute controls.
        <div data-testid="campaign-backdrop" className="absolute inset-0">
          <CampaignImage
            campaignId={campaign.id}
            image={campaign.background}
            alt=""
            className="size-full object-cover"
            playback={campaign.backgroundPlayback}
            controls
            videoVariant="background"
          />
        </div>
      ) : art ? (
        <div
          data-testid="map-backdrop"
          className="absolute inset-0 overflow-hidden"
          aria-hidden
        >
          <CampaignArtImage art={art} onError={map.onError} largeStripes />
          {art.mapName && <SharpMap art={art} />}
        </div>
      ) : null}
      <div
        className={cn(
          "pointer-events-none absolute inset-0 bg-gradient-to-t",
          background || art ? PICTURE_SCRIM : LIGHT_SCRIM,
        )}
        aria-hidden
      />
    </div>
  );
}
