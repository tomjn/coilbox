import { useLingui } from "@lingui/react/macro";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { WORLDS, type World, worldOf } from "../../worlds";

const NONE = "none";

/** Gives the map the sky, fog and water of a world, or takes them out again. */
export function WorldSelect({
  world,
  onPick,
  disabled,
  problem,
}: {
  /** The one that the map has the look of, null for a map that was given none, and
   *  undefined for a look that the author has changed since. */
  world: World | null | undefined;
  onPick: (world: World | null) => void;
  disabled?: boolean;
  /** Why none can be picked. */
  problem: string | null;
}) {
  const { t, i18n } = useLingui();
  return (
    <Field label={t`World`} hint={problem ?? undefined}>
      <OptionSelect
        ariaLabel={t`World`}
        placeholder={t`Choose a world`}
        value={world === null ? NONE : (world?.look.planet ?? "")}
        onValueChange={(planet) => {
          const picked = worldOf(planet);
          if (picked || planet === NONE) onPick(picked ?? null);
        }}
        disabled={disabled}
        options={[
          { value: NONE, label: t`None` },
          ...WORLDS.map(({ game, name, ground, look }) => {
            const kind = i18n._(ground);
            return {
              value: look.planet,
              label: name
                ? `${name}, ${kind}`
                : kind.charAt(0).toLocaleUpperCase() + kind.slice(1),
              group: game,
            };
          }),
        ]}
      />
    </Field>
  );
}
