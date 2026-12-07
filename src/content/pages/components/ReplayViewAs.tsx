import { useLingui } from "@lingui/react/macro";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import type { ReplayTrackHandle } from "../../replayTrack";
import { teamLabel } from "../../replaySideLabel";
import {
  setViewAs,
  useTrackHasSight,
  useViewAs,
} from "../../unitMapViewAs";

const EVERYONE = "everyone";

/**
 * The rail's "View as" choice (#5748): the whole match, or what one side could
 * see of it. The flat map and the 3D view share it. Not shown for a track that
 * does not say who saw what. With a side chosen, the key says what a radar dot
 * is.
 */
export function ViewAsChoice({ handle }: { handle: ReplayTrackHandle }) {
  const { t } = useLingui();
  const sight = useTrackHasSight(handle);
  const viewAs = useViewAs(handle);
  if (!sight) return null;
  const { teams } = handle.header;
  const sides = [...new Set(teams.map((team) => team.allyTeam))].sort(
    (a, b) => a - b,
  );
  const options = [
    { value: EVERYONE, label: t`Everyone` },
    ...sides.map((side) => ({
      value: String(side),
      label: teamLabel(side),
      description: teams
        .filter((team) => team.allyTeam === side)
        .map((team) => team.leader || (team.isAi ? t`AI` : t`player`))
        .join(", "),
    })),
  ];
  return (
    <div data-view-as className="flex flex-col gap-1.5">
      <Field label={t`View as`} className="text-xs">
        <OptionSelect
          size="sm"
          value={viewAs === null ? EVERYONE : String(viewAs)}
          onValueChange={(next) =>
            setViewAs(next === EVERYONE ? null : Number(next))
          }
          options={options}
        />
      </Field>
      {viewAs !== null && (
        <p data-radar-key className="flex items-center gap-1.5 text-xs">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full border border-foreground/40 bg-muted-foreground"
          />
          {t`On radar, out of sight`}
        </p>
      )}
    </div>
  );
}
