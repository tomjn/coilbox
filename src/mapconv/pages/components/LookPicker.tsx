import { useLingui } from "@lingui/react/macro";
import { PictureChoice } from "@/components/PictureChoice";
import { LOOKS, type Look, lookCalled } from "../../looks";
import desert from "./looks/desert.jpg";
import metal from "./looks/metal.jpg";
import plain from "./looks/plain.jpg";
import snow from "./looks/snow.jpg";
import temperate from "./looks/temperate.jpg";

/** The 3D view's own picture of each Look, from the same place. The ground is the same too, but for
 *  Metal, which has decks where the others have hills. */
const PICTURES: Record<Look["id"], string> = {
  ...{ plain, temperate, desert, snow, metal },
};

/** The Looks that a map can be given, each with its picture (issue #7427). */
export function LookPicker({
  look,
  onPick,
  disabled,
  quiet,
  problem,
  error,
}: {
  /** The one that the map has, or undefined for none of them. */
  look: Look | undefined;
  onPick: (look: Look) => void;
  disabled?: boolean;
  /** The heading over it names it already. */
  quiet?: boolean;
  /** Why none can be picked. */
  problem?: string | null;
  /** Why the last one was not given. */
  error?: string | null;
}) {
  const { t, i18n } = useLingui();
  return (
    <div className="space-y-2">
      <PictureChoice
        legend={t({ message: "Look", context: "of a map" })}
        hideLegend={quiet}
        value={look?.id ?? ""}
        onValueChange={(id) => {
          const picked = lookCalled(id);
          if (picked) onPick(picked);
        }}
        disabled={disabled}
        options={LOOKS.map(({ id, name }) => ({
          value: id as string,
          label: i18n._(name),
          picture: (
            <img
              src={PICTURES[id]}
              alt=""
              className="aspect-[4/3] w-20 rounded-sm object-cover"
            />
          ),
        }))}
      />
      {problem && <p className="text-sm text-muted-foreground">{problem}</p>}
      {error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
