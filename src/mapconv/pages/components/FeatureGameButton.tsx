import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { useRef, useState } from "react";
import { GameIcon } from "@/components/GameIcon";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { GameItem } from "@/content/bindings";
import { useUnitsyncGameHeaders } from "@/content/config";
import { usePreferredTarget } from "@/play/config";
import { GamePickerDrawer } from "@/play/pages/components/GamePickerDrawer";
import { EndText } from "./LayerSwitches";

/**
 * The game the Features layer takes its models from, as a button the height of
 * the layers' own, opening the picker the rest of coilbox has.
 */
export function FeatureGameButton({
  games,
  value,
  onChange,
  textHidden,
}: {
  games: readonly GameItem[];
  value: string;
  onChange: (name: string) => void;
  textHidden: boolean;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { target } = usePreferredTarget();
  const { headers } = useUnitsyncGameHeaders(
    target?.enginePath,
    target?.dataDir,
  );
  const label = t`Game the feature models come from: ${value}`;
  return (
    <>
      <Tooltip>
        <TooltipTrigger ref={button} asChild>
          <Button
            size="sm"
            variant="outline"
            className="gap-0 bg-card px-1.5"
            aria-label={label}
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
          >
            <GameIcon name={value} size={20} className="rounded-sm" />
            <EndText hidden={textHidden}>
              {/* One long name must not cost the layers theirs. */}
              <span className="max-w-40 truncate">{value}</span>
            </EndText>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-sm">
          {label}
        </TooltipContent>
      </Tooltip>
      <GamePickerDrawer
        open={open}
        onOpenChange={setOpen}
        games={games}
        headers={headers}
        selectedName={value}
        onSelect={onChange}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          button.current?.focus();
        }}
      />
    </>
  );
}
