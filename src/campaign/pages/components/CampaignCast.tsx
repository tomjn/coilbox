import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Plus, Trash2 } from "lucide-react";
import { ConfirmPopover } from "@/components/ConfirmPopover";
import { Label } from "@/components/ui/label";
import { castLineCount, removeCastMember } from "../../cast";
import type { Campaign, CastMember } from "../../model";
import { CampaignAccentField } from "./CampaignAccentField";
import { CampaignImage, CampaignImageField } from "./CampaignImage";

/**
 * The characters who speak in this campaign's briefings (issue #6272). Each row
 * has a portrait, a name and a colour, as the campaign's icon and accent are
 * picked. A cast member the mission scripts still name is removed only after
 * asking, because their lines lose their speaker.
 */
export function CampaignCast({
  campaign,
  gameName,
  onType,
  onBlur,
  onPause,
  onPersist,
}: {
  campaign: Campaign;
  /** The game the portraits can be picked from, as for the campaign's icon. */
  gameName?: string;
  /** Change the document as text is typed, without writing it. */
  onType: (change: (c: Campaign) => Campaign) => void;
  /** Write after text was typed, when its box loses focus. */
  onBlur: () => void;
  /** Change the document now and write it after a pause, for a colour being
   *  dragged. */
  onPause: (change: (c: Campaign) => Campaign) => void;
  /** Change the document as it is now and write it, and take off disk whatever
   *  it stops naming. A portrait can take a while to import. */
  onPersist: (change: (c: Campaign) => Campaign) => Promise<void>;
}) {
  const { t } = useLingui();
  const cast = campaign.cast ?? [];

  const change =
    (id: string, patch: Partial<CastMember>) =>
    (c: Campaign): Campaign => ({
      ...c,
      cast: c.cast?.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    });

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-base font-semibold">
        <Trans>Cast</Trans>
      </h2>
      {cast.length > 0 && (
        <ul className="flex flex-col gap-3">
          {cast.map((member) => {
            const name = member.name.trim() || t`Unnamed`;
            const lines = castLineCount(campaign, member.id);
            const remove = () =>
              onPersist((c) => removeCastMember(c, member.id));
            return (
              <li
                key={member.id}
                className="grid gap-4 rounded-lg border border-border/50 bg-card p-4 sm:grid-cols-[auto_1fr_1fr_auto]"
              >
                <CampaignImageField
                  campaignId={campaign.id}
                  kind="icon"
                  value={member.portrait}
                  onChange={(portrait) =>
                    void onPersist(change(member.id, { portrait }))
                  }
                  label={t`Portrait`}
                  gameName={gameName}
                  preview={
                    <div className="size-20 overflow-hidden rounded-md border border-border/50 bg-muted">
                      <CampaignImage
                        campaignId={campaign.id}
                        image={member.portrait}
                        alt=""
                        className="size-full object-cover"
                      />
                    </div>
                  }
                />
                <div className="flex flex-col gap-2">
                  <Label
                    htmlFor={`cast-name-${member.id}`}
                    className="text-sm font-medium"
                  >
                    <Trans>Name</Trans>
                  </Label>
                  <Input
                    id={`cast-name-${member.id}`}
                    value={member.name}
                    onChange={(e) => {
                      const next = e.target.value;
                      onType((c) => ({
                        ...c,
                        cast: c.cast?.map((m) =>
                          m.id === member.id ? { ...m, name: next } : m,
                        ),
                      }));
                    }}
                    onBlur={onBlur}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                  />
                </div>
                <CampaignAccentField
                  label={t`Colour`}
                  accent={member.colour}
                  onChange={(colour) =>
                    colour === undefined
                      ? void onPersist(change(member.id, { colour }))
                      : onPause(change(member.id, { colour }))
                  }
                />
                <div className="flex items-start sm:pt-6">
                  {lines > 0 ? (
                    <ConfirmPopover
                      triggerProps={{
                        size: "icon",
                        variant: "ghost",
                        "aria-label": t`Remove ${name}`,
                      }}
                      heading={t`Remove ${name}?`}
                      description={plural(lines, {
                        one: "# line in a mission script names them. It keeps its text and loses its speaker.",
                        other:
                          "# lines in mission scripts name them. They keep their text and lose their speaker.",
                      })}
                      confirmLabel={t`Remove`}
                      busyLabel={t`Removing…`}
                      onConfirm={remove}
                    >
                      <Trash2 className="size-4" />
                    </ConfirmPopover>
                  ) : (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t`Remove ${name}`}
                      onClick={() => void remove()}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div>
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() => {
            const added = { id: crypto.randomUUID(), name: "" };
            void onPersist((c) => ({ ...c, cast: [...(c.cast ?? []), added] }));
          }}
        >
          <Plus className="size-4" /> <Trans>Add cast member</Trans>
        </Button>
      </div>
    </section>
  );
}
