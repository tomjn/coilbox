import { Trans, useLingui } from "@lingui/react/macro";
import { CheckField, Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  BRIEFING_FACTS,
  BRIEFING_LAYOUTS,
  type BriefingFact,
  type BriefingLayout,
  type Campaign,
  type CampaignMission,
} from "../../model";

/** A select value cannot be empty, so "no choice of its own" has a word. */
const SAME = "campaign";
const OWN = "own";

/**
 * A mission's own briefing layout, facts and debrief (issue #6273). Each of
 * layout and facts can be left to the campaign, which is the field being absent
 * from the mission.
 */
export function MissionBriefingSettings({
  mission,
  campaign,
  onPatch,
  onEdit,
  onCommit,
}: {
  mission: CampaignMission;
  campaign?: Campaign;
  /** A finished change, written at once. */
  onPatch: (change: Partial<CampaignMission>) => void;
  /** Text being typed, written when {@link onCommit} runs. */
  onEdit: (change: Partial<CampaignMission>) => void;
  onCommit: () => void;
}) {
  const { t } = useLingui();

  const layouts: Record<BriefingLayout, string> = {
    dossier: t`Dossier`,
    tactical: t`Tactical`,
    transmission: t`Transmission`,
  };
  const facts: Record<BriefingFact, string> = {
    side: t`Your side`,
    opponents: t`The opponents`,
    map: t`The map`,
    restrictions: t`Withheld units`,
  };
  const own = mission.briefingFacts;

  const setFact = (fact: BriefingFact, on: boolean) => {
    // Kept in the order of `BRIEFING_FACTS`, so the file does not depend on
    // which box was ticked first. None ticked is an empty list, which hides
    // every fact for this mission.
    onPatch({
      briefingFacts: BRIEFING_FACTS.filter((f) =>
        f === fact ? on : own?.includes(f),
      ),
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="max-w-xs">
        <Field label={t`Briefing layout`}>
          <OptionSelect
            value={mission.briefingLayout ?? SAME}
            onValueChange={(value) =>
              onPatch({
                briefingLayout: BRIEFING_LAYOUTS.find((l) => l === value),
              })
            }
            options={[
              { value: SAME, label: t`Same as the campaign` },
              ...BRIEFING_LAYOUTS.map((layout) => ({
                value: layout,
                label: layouts[layout],
              })),
            ]}
          />
        </Field>
      </div>

      <div className="flex flex-col gap-2">
        <div className="max-w-xs">
          <Field label={t`Briefing facts`}>
            <OptionSelect
              value={own ? OWN : SAME}
              onValueChange={(value) =>
                onPatch({
                  briefingFacts:
                    value === OWN
                      ? [...(campaign?.briefingFacts ?? [])]
                      : undefined,
                })
              }
              options={[
                { value: SAME, label: t`Same as the campaign` },
                { value: OWN, label: t`Choose for this mission` },
              ]}
            />
          </Field>
        </div>
        {own && (
          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">
              <Trans>Facts this briefing states</Trans>
            </legend>
            {BRIEFING_FACTS.map((fact) => (
              <CheckField
                key={fact}
                label={facts[fact]}
                checked={own.includes(fact)}
                onChange={(on) => setFact(fact, on)}
              />
            ))}
          </fieldset>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="mission-debrief" className="text-sm font-medium">
          <Trans>Debrief</Trans>
        </Label>
        <Textarea
          id="mission-debrief"
          value={mission.debrief ?? ""}
          className="min-h-20"
          onChange={(e) => onEdit({ debrief: e.target.value || undefined })}
          onBlur={onCommit}
        />
      </div>
    </div>
  );
}
