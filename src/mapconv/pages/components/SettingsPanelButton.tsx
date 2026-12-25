import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import {
  PanelBottomClose,
  PanelBottomOpen,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

/** Hides and shows the Compile page's settings. */
export function SettingsPanelButton({
  open,
  below,
  onToggle,
}: {
  open: boolean;
  /** The settings go below the map, not beside it. */
  below: boolean;
  onToggle: () => void;
}) {
  const { t } = useLingui();
  const label = open ? t`Hide the settings` : t`Show the settings`;
  const [Close, Open] = below
    ? [PanelBottomClose, PanelBottomOpen]
    : [PanelRightClose, PanelRightOpen];
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon"
            variant="outline"
            className="size-8 shrink-0 bg-card"
            aria-label={label}
            aria-expanded={open}
            aria-controls="compile-panel"
            onClick={onToggle}
          >
            {open ? <Close /> : <Open />}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
