import { cn } from "@picoframe/frame";
import { contrastRatio } from "../../../lib/teamColor";
import { accentHex } from "../../accent";
import type { BriefingLine, CastMember } from "../../model";
import { useCampaignImage } from "../../panorama";

/**
 * How big a line is drawn. `caption` sits under the player, `transcript` fills
 * the drawer and a list of lines, and `large` is for the Transmission layout.
 */
export type SpeakerLineSize = "caption" | "transcript" | "large";

const SIZES: Record<
  SpeakerLineSize,
  { portrait: string; name: string; text: string }
> = {
  caption: { portrait: "size-10", name: "text-sm", text: "text-sm" },
  transcript: { portrait: "size-8", name: "text-xs", text: "text-sm" },
  large: { portrait: "size-16", name: "text-base", text: "text-lg" },
};

/** First letter of the first and last words of a name. One word gives one letter. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  const first = [...words[0]][0];
  const last = words.length > 1 ? [...words[words.length - 1]][0] : "";
  return `${first}${last}`.toUpperCase();
}

/** Black or white, whichever reads better on `hex`. */
function onColour(hex: string): string {
  return contrastRatio(hex, "#000000") >= contrastRatio(hex, "#ffffff")
    ? "#000000"
    : "#ffffff";
}

function Portrait({
  campaignId,
  member,
  colour,
  className,
}: {
  campaignId: string;
  member: CastMember;
  colour: string | null;
  className: string;
}) {
  const src = useCampaignImage(campaignId, member.portrait);
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-md border-2 border-border",
        className,
      )}
      style={colour ? { borderColor: colour } : undefined}
    >
      {src ? (
        // The name is written beside the portrait, so the picture adds nothing
        // for a screen reader.
        <img src={src} alt="" className="size-full object-cover" />
      ) : (
        <span
          className="flex size-full items-center justify-center bg-muted text-xs font-semibold"
          style={
            colour
              ? { backgroundColor: colour, color: onColour(colour) }
              : undefined
          }
          aria-hidden
        >
          {initials(member.name)}
        </span>
      )}
    </div>
  );
}

/**
 * One line of a script, drawn with whoever speaks it. The name is in the normal
 * text colour. The cast member's colour is a bar beside the name and a border on
 * the portrait, so two speakers differ by more than colour. A line with no
 * speaker, or whose speaker is not in the cast, is the text alone.
 */
export function SpeakerLine({
  line,
  cast,
  campaignId,
  size,
}: {
  line: BriefingLine;
  cast: CastMember[] | undefined;
  campaignId: string;
  size: SpeakerLineSize;
}) {
  const member = line.speaker
    ? cast?.find((c) => c.id === line.speaker)
    : undefined;
  const look = SIZES[size];
  if (!member) return <p className={cn("min-w-0", look.text)}>{line.text}</p>;

  const colour = accentHex(member.colour);
  return (
    <div className="flex min-w-0 items-start gap-3">
      <Portrait
        campaignId={campaignId}
        member={member}
        colour={colour}
        className={look.portrait}
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex items-center gap-2">
          <span
            className="h-4 w-1 shrink-0 rounded-full bg-muted-foreground"
            style={colour ? { backgroundColor: colour } : undefined}
            aria-hidden
          />
          <span className={cn("font-semibold", look.name)}>{member.name}</span>
        </div>
        <p className={look.text}>{line.text}</p>
      </div>
    </div>
  );
}
