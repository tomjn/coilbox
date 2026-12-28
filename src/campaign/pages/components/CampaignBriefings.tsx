import { Trans, useLingui } from "@lingui/react/macro";
import { CheckField, Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import {
  BRIEFING_FACTS,
  BRIEFING_LAYOUTS,
  type BriefingFact,
  type BriefingLayout,
  type Campaign,
} from "../../model";

/**
 * The campaign's briefing layout and the facts a briefing states (issue #6272).
 * Dossier and an empty list are the defaults, so choosing either takes the
 * field off the document rather than writing it.
 */
export function CampaignBriefings({
  campaign,
  onChange,
}: {
  campaign: Campaign;
  /** Change the campaign as it is now and write it. */
  onChange: (change: (c: Campaign) => Campaign) => void;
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
  const shown = campaign.briefingFacts ?? [];

  const setFact = (fact: BriefingFact, on: boolean) => {
    // Kept in the order of `BRIEFING_FACTS`, so the file does not depend on
    // which box was ticked first.
    onChange((c) => {
      const next = BRIEFING_FACTS.filter((f) =>
        f === fact ? on : c.briefingFacts?.includes(f),
      );
      return { ...c, briefingFacts: next.length > 0 ? next : undefined };
    });
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">
        <Trans>Briefings</Trans>
      </h2>
      <div className="max-w-xs">
        <Field label={t`Layout`}>
          <OptionSelect
            value={campaign.briefingLayout ?? "dossier"}
            onValueChange={(value) => {
              const layout = BRIEFING_LAYOUTS.find((l) => l === value);
              onChange((c) => ({
                ...c,
                briefingLayout: layout === "dossier" ? undefined : layout,
              }));
            }}
            options={BRIEFING_LAYOUTS.map((layout) => ({
              value: layout,
              label: layouts[layout],
            }))}
          />
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">
          <Trans>Facts</Trans>
        </legend>
        {BRIEFING_FACTS.map((fact) => (
          <CheckField
            key={fact}
            label={facts[fact]}
            checked={shown.includes(fact)}
            onChange={(on) => setFact(fact, on)}
          />
        ))}
      </fieldset>
    </section>
  );
}
