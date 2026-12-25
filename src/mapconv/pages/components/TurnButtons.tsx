import { useLingui } from "@lingui/react/macro";
import {
  FlipHorizontal2,
  FlipVertical2,
  RotateCcw,
  RotateCw,
} from "lucide-react";
import {
  ANTICLOCKWISE,
  CLOCKWISE,
  NORTH_TO_SOUTH,
  type TileWay,
  WEST_TO_EAST,
} from "../../tileTurn";
import { ToolButton } from "./ToolButtons";

/** Buttons that turn and mirror what is in hand or selected. `why` says why one of them
 *  is off. */
export function TurnButtons({
  name,
  noKeys,
  disabled,
  why = () => null,
  onTurn,
}: {
  /** What they turn, for a screen reader. */
  name: string;
  /** For what `[` and `]` turn by less than a quarter. */
  noKeys?: boolean;
  disabled?: boolean;
  why?: (way: TileWay) => string | null;
  onTurn: (way: TileWay) => void;
}) {
  const { t } = useLingui();
  const ways = [
    {
      way: ANTICLOCKWISE,
      icon: RotateCcw,
      label: t`Turn anticlockwise`,
      keyName: "]",
    },
    {
      way: CLOCKWISE,
      icon: RotateCw,
      label: t`Turn clockwise`,
      keyName: "[",
    },
    {
      way: WEST_TO_EAST,
      // Named after its line, which goes from north to south.
      icon: FlipVertical2,
      label: t`Mirror west to east`,
    },
    {
      way: NORTH_TO_SOUTH,
      icon: FlipHorizontal2,
      label: t`Mirror north to south`,
    },
  ];
  return (
    <fieldset className="flex gap-0.5" aria-label={name}>
      {ways.map(({ way, keyName, ...button }) => {
        const off = why(way);
        return (
          <ToolButton
            key={button.label}
            {...button}
            keyName={noKeys ? undefined : keyName}
            what={off}
            disabled={disabled || off !== null}
            onClick={() => onTurn(way)}
          />
        );
      })}
    </fieldset>
  );
}
