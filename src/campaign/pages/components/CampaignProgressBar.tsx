import { accentHex } from "../../accent";
import type { Campaign } from "../../model";

/**
 * How far through a campaign the player is, in the campaign's own colour when
 * its author gave it one. Decoration beside text that says the same thing.
 */
export function CampaignProgressBar({
  campaign,
  completed,
  total,
}: {
  campaign: Campaign;
  completed: number;
  /** The missions that count. */
  total: number;
}) {
  const share = completed / Math.max(total, 1);
  return (
    <div
      aria-hidden
      data-testid="campaign-progress"
      className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/25"
    >
      <div
        className="h-full rounded-full"
        style={{
          width: `${share * 100}%`,
          backgroundColor: accentHex(campaign.accent) ?? "hsl(var(--primary))",
        }}
      />
    </div>
  );
}
