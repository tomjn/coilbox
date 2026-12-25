import { useLingui } from "@lingui/react/macro";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { WORLDS, type World, worldOf } from "../../worlds";

/** Gives the map the sky, fog and water of a world. */
export function WorldSelect({
  world,
  onPick,
  disabled,
  problem,
}: {
  /** The one that the map has the look of. */
  world: World | undefined;
  onPick: (world: World) => void;
  disabled?: boolean;
  /** Why none can be picked, in place of the help. */
  problem: string | null;
}) {
  const { t, i18n } = useLingui();
  return (
    <Field
      label={t`World`}
      hint={
        problem ??
        t`Sets the sky, fog, clouds, sun colour and water. A world with no sea leaves your water as it is.`
      }
    >
      <OptionSelect
        ariaLabel={t`World`}
        placeholder={t`Choose a world`}
        value={world?.look.planet ?? ""}
        onValueChange={(planet) => {
          const picked = worldOf(planet);
          if (picked) onPick(picked);
        }}
        disabled={disabled}
        options={WORLDS.map(({ game, name, ground, look }) => {
          const kind = i18n._(ground);
          return {
            value: look.planet,
            label: name
              ? `${name}, ${kind}`
              : kind.charAt(0).toLocaleUpperCase() + kind.slice(1),
            group: game,
          };
        })}
      />
    </Field>
  );
}
