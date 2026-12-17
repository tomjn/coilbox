import { Trans } from "@lingui/react/macro";
import { Button, useDrawer } from "@picoframe/frame";
import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useSkirmishPresets } from "@/play/presets";
import { snapshotPreset } from "../../missionScenario";
import type { CampaignMission } from "../../model";
import { PresetPickerList } from "./PresetPickerDrawer";

/**
 * Give a mission with no scenario the setup from a preset (issue #6235). Only
 * the launch snapshot changes, so everything written about the mission stays.
 */
export function MissionPresetButton({
  mission,
  onChange,
}: {
  mission: CampaignMission;
  onChange: (mission: CampaignMission) => void;
}) {
  const { presets } = useSkirmishPresets();
  const drawer = useDrawer();
  const [open, setOpen] = useState(false);
  const { gameName, mapName } = mission.snapshot;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1.5">
          <SlidersHorizontal className="size-4" /> <Trans>Use preset</Trans>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 p-3">
        <PresetPickerList
          presets={presets}
          inMission
          replacing={gameName !== "" || mapName !== ""}
          listClassName="max-h-80 overflow-auto"
          onNavigate={() => drawer.close()}
          onPick={(preset) => {
            setOpen(false);
            onChange({ ...mission, snapshot: snapshotPreset(preset) });
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
