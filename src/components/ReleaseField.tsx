import { useLingui } from "@lingui/react/macro";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { defaultRelease, type Release } from "@/scenario/release";

/**
 * The status of a scenario or a campaign mission, and what players see of one
 * that is not Ready (issue #6214). Ready is `undefined`, as the document stores
 * it. Picking a status starts on that status's own answer for players.
 */
export function ReleaseField({
  release,
  onChange,
}: {
  release: Release | undefined;
  onChange: (next: Release | undefined) => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-wrap gap-3">
      <Field label={t`Status`} className="w-44">
        <OptionSelect
          value={release?.status ?? "ready"}
          onValueChange={(status) =>
            onChange(
              status === "draft" || status === "soon"
                ? defaultRelease(status)
                : undefined,
            )
          }
          options={[
            {
              value: "ready",
              label: t({ message: "Ready", context: "release state" }),
            },
            { value: "draft", label: t`Draft` },
            { value: "soon", label: t`Coming soon` },
          ]}
        />
      </Field>
      {release && (
        <Field label={t`What players see`} className="w-44">
          <OptionSelect
            value={release.players}
            onValueChange={(players) =>
              onChange({
                status: release.status,
                players: players === "hidden" ? "hidden" : "locked",
              })
            }
            options={[
              { value: "locked", label: t`Locked` },
              { value: "hidden", label: t`Hidden` },
            ]}
          />
        </Field>
      )}
    </div>
  );
}
