import { Trans, useLingui } from "@lingui/react/macro";
import { Button, useDrawer } from "@picoframe/frame";
import { Plus, Trash2 } from "lucide-react";
import type { LoadedCampaign } from "../../campaigns";
import { campaignGame, campaignGameLabel } from "../../listing";
import {
  type Campaign,
  type CampaignRequirement,
  campaignLineage,
} from "../../model";
import { leadsBackTo } from "../../unlock";

/**
 * The campaigns that can be added to this one's requirements. One that already
 * leads back here through `requires` would make a loop, and one already
 * required has nothing left to add.
 */
function requirable(
  campaign: Campaign,
  campaigns: readonly LoadedCampaign[],
): LoadedCampaign[] {
  const self = campaignLineage(campaign);
  const required = new Set(campaign.requires?.map((r) => r.id));
  return campaigns.filter((l) => {
    const lineage = campaignLineage(l.campaign);
    return (
      l.campaign.id !== campaign.id &&
      !required.has(lineage) &&
      !leadsBackTo(lineage, self, campaigns)
    );
  });
}

/** The campaigns a player must finish before this one opens (issue #6033). */
export function CampaignRequires({
  campaign,
  campaigns,
  onAdd,
  onRemove,
}: {
  campaign: Campaign;
  campaigns: readonly LoadedCampaign[];
  onAdd: (requirement: CampaignRequirement) => void;
  onRemove: (id: string) => void;
}) {
  const { t } = useLingui();
  const drawer = useDrawer();

  const openPicker = () =>
    drawer.open({
      title: t`Add required campaign`,
      width: "32rem",
      content: (
        <RequirementPickerDrawer
          campaigns={requirable(campaign, campaigns)}
          onPick={onAdd}
        />
      ),
    });

  return (
    <div className="flex flex-col items-start gap-2">
      <span className="text-sm font-medium">
        <Trans>Requires</Trans>
      </span>
      {campaign.requires && (
        <ul className="flex w-full flex-col gap-1.5">
          {campaign.requires.map((req) => {
            const installed = campaigns.find(
              (l) => campaignLineage(l.campaign) === req.id,
            );
            const title = installed?.campaign.title ?? (req.title || req.id);
            return (
              <li
                key={req.id}
                className="flex items-center gap-2 rounded-md border border-border/50 py-1 pl-3 pr-1"
              >
                <span className="min-w-0 flex-1 truncate text-sm">
                  {title}
                  {!installed && (
                    <span className="text-muted-foreground">
                      {" "}
                      <Trans>(not installed)</Trans>
                    </span>
                  )}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t`Remove required campaign ${title}`}
                  onClick={() => onRemove(req.id)}
                >
                  <Trash2 className="size-4" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <Button
        size="sm"
        variant="outline"
        className="gap-1.5"
        onClick={openPicker}
      >
        <Plus className="size-4" /> <Trans>Add campaign</Trans>
      </Button>
    </div>
  );
}

function RequirementPickerDrawer({
  campaigns,
  onPick,
}: {
  campaigns: readonly LoadedCampaign[];
  onPick: (requirement: CampaignRequirement) => void;
}) {
  const { t } = useLingui();
  const drawer = useDrawer();

  if (campaigns.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>No other campaign can be added.</Trans>
      </p>
    );
  }

  const sources = {
    local: t`Yours`,
    bundled: t`Bundled`,
    game: t`From a game`,
  };

  return (
    <ul className="flex flex-col gap-1.5">
      {campaigns.map((l) => {
        // A campaign spanning games has no one game, so it says how many.
        const game =
          campaignGame(l) ?? campaignGameLabel(l.campaign) ?? t`No game`;
        return (
          <li key={l.campaign.id}>
            <button
              type="button"
              onClick={() => {
                onPick({
                  id: campaignLineage(l.campaign),
                  title: l.campaign.title,
                });
                drawer.close();
              }}
              className="flex w-full flex-col gap-0.5 rounded-md border border-border/50 bg-card p-3 text-left hover:border-border hover:bg-muted/40"
            >
              <span className="truncate text-sm font-medium">
                {l.campaign.title}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {game} · {sources[l.source]}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
