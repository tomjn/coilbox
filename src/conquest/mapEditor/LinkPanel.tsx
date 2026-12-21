import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import type { ResolvedManifest } from "../handmade/manifest";
import {
  type LinkChoice,
  linkChoice,
  linkChoices,
  type Pair,
  removeLink,
  setLinkChoice,
  touches,
} from "./links";
import { findLocation } from "./locations";
import type { MapEditing } from "./useMapEditing";

/**
 * The selected link's fields, in the editor's side panel. A land map's link
 * has a Kind, and a Remove button when its two locations do not touch. A
 * starmap's lane has only a Remove button.
 */
export function LinkPanel({
  manifest,
  borders,
  a,
  b,
  editing,
}: {
  manifest: ResolvedManifest;
  /** The pairs of provinces that touch. */
  borders: readonly Pair[];
  a: string;
  b: string;
  editing: MapEditing;
}) {
  const { t } = useLingui();
  const first = findLocation(manifest, a)?.item.name ?? a;
  const second = findLocation(manifest, b)?.item.name ?? b;
  const labels: Record<LinkChoice, string> = {
    border: t`Border`,
    crossing: t`Crossing`,
    road: t`Road`,
    blocked: t`Blocked`,
  };
  const land = manifest.kind === "land";
  const offered = linkChoices(borders, a, b);
  const current = linkChoice(manifest, borders, a, b);
  // A block left between regions that no longer touch is not a choice.
  const shown = current && offered.includes(current) ? current : "";

  return (
    <section className="flex flex-col gap-4" aria-labelledby="link-panel">
      <h2 id="link-panel" className="text-sm font-semibold">
        {t`Link`}
      </h2>
      <p className="text-sm">{t`${first} to ${second}`}</p>
      {land && (
        <Field label={t`Kind`}>
          <OptionSelect
            ariaLabel={t`Kind`}
            value={shown}
            placeholder={t`Not a link`}
            options={offered.map((choice) => ({
              value: choice,
              label: labels[choice],
            }))}
            onValueChange={(value) =>
              editing.change((m) =>
                setLinkChoice(m, borders, a, b, value as LinkChoice),
              )
            }
          />
        </Field>
      )}
      {(!land || !touches(borders, a, b)) && (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => editing.change((m) => removeLink(m, a, b))}
        >
          {t`Remove`}
        </Button>
      )}
    </section>
  );
}
