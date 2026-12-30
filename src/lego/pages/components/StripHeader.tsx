/**
 * The header of the builder's drawer: its tabs, the inventory's filters, and
 * the buttons that hide it and fill the window with it. Always one row, which
 * turns words into icons and menus as it gets narrower (#7522).
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import {
  ChartNoAxesGantt,
  ChevronDown,
  ChevronUp,
  FileCode,
  Maximize2,
  Minimize2,
  ToyBrick,
} from "lucide-react";
import { useRef } from "react";

import { TipButton } from "@/components/TipButton";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { InventoryView } from "../../inventory";
import type { LegoProject } from "../../model";
import type { LoadedPack } from "../../pack";
import { InventoryControls, packCount } from "./Inventory";
import { Tip } from "./Tip";
import { SLACK, useRowLayout } from "./useRowLayout";

export type StripTab = "inventory" | "script" | "timeline";

const ICONS = {
  inventory: ToyBrick,
  script: FileCode,
  timeline: ChartNoAxesGantt,
};

interface Props {
  tab: StripTab;
  /** Opens the drawer on this tab. */
  onTab: (tab: StripTab) => void;
  /** An imported unit has no parts to reach for, so it has no Inventory. */
  hasInventory: boolean;
  /** The unit runs its own script, so it has no actions to show. */
  timelineOff: boolean;
  open: boolean;
  onToggleOpen: () => void;
  full: boolean;
  onToggleFull: () => void;
  view: InventoryView;
  /** Null until it has loaded, and the filters wait for it. */
  pack: LoadedPack | null;
  compounds: LegoProject[];
  onLoadModuleFile: () => void;
}

export function StripHeader({
  tab,
  onTab,
  hasInventory,
  timelineOff,
  open,
  onToggleOpen,
  full,
  onToggleFull,
  view,
  pack,
  compounds,
  onLoadModuleFile,
}: Props) {
  const { t, i18n } = useLingui();
  const ref = useRef<HTMLDivElement>(null);
  const filterPack = hasInventory ? pack : null;
  const { layout, measuring } = useRowLayout(
    ref,
    `${i18n.locale} ${hasInventory} ${filterPack ? packCount(filterPack) : 0}`,
  );

  const names = {
    inventory: t`Inventory`,
    script: t`Script`,
    timeline: t`Timeline`,
  };
  const tabs: StripTab[] = hasInventory
    ? ["inventory", "script", "timeline"]
    : ["script", "timeline"];
  const timelineReason = timelineOff ? (
    <Trans>
      This unit runs its own script, so it has no actions to show. Its motion is
      in the Script tab.
    </Trans>
  ) : null;
  const toggleName = open
    ? tab === "script"
      ? t`Hide the script`
      : tab === "timeline"
        ? t`Hide the timeline`
        : t`Hide the parts`
    : tab === "script"
      ? t`Show the script`
      : tab === "timeline"
        ? t`Show the timeline`
        : t`Show the parts`;
  const fullName = full
    ? t`Bring the model back`
    : t`Fill the window with this panel`;
  const TabIcon = ICONS[tab];

  return (
    <div
      ref={ref}
      data-layout={layout}
      // Clipped for the one frame before a narrower layout is drawn.
      className="flex items-center gap-2 overflow-x-clip px-2 py-1"
    >
      <Tip label={toggleName}>
        <Button
          size="icon"
          variant="ghost"
          className="shrink-0"
          onClick={onToggleOpen}
          aria-expanded={open}
          aria-label={toggleName}
        >
          {open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </Button>
      </Tip>

      {layout === "narrow" ? (
        <DropdownMenu>
          <Tip label={names[tab]}>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                className="shrink-0 gap-1 px-2"
                aria-label={names[tab]}
              >
                <TabIcon size={16} />
                <ChevronDown size={14} className="opacity-50" />
              </Button>
            </DropdownMenuTrigger>
          </Tip>
          <DropdownMenuContent align="start" className="max-w-64">
            <DropdownMenuRadioGroup
              value={tab}
              onValueChange={(value) => onTab(value as StripTab)}
            >
              {tabs.map((value) => {
                const Icon = ICONS[value];
                const reason = value === "timeline" ? timelineReason : null;
                return (
                  <DropdownMenuRadioItem
                    key={value}
                    value={value}
                    disabled={reason !== null}
                  >
                    <Icon />
                    <span className="flex flex-col">
                      {names[value]}
                      {reason ? (
                        <span className="text-xs">{reason}</span>
                      ) : null}
                    </span>
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <ButtonGroup className="shrink-0">
          {tabs.map((value) => {
            const Icon = ICONS[value];
            const words = layout === "wide";
            const reason = value === "timeline" ? timelineReason : null;
            return (
              <Tip key={value} label={reason ?? (words ? null : names[value])}>
                <TipButton
                  size={words ? "sm" : "icon"}
                  className={cn(!words && "size-8")}
                  variant={tab === value ? "default" : "outline"}
                  disabled={reason !== null}
                  onClick={() => onTab(value)}
                  aria-pressed={tab === value}
                  aria-label={words ? undefined : names[value]}
                >
                  {words ? names[value] : <Icon size={16} />}
                </TipButton>
              </Tip>
            );
          })}
        </ButtonGroup>
      )}

      {filterPack && ((open && tab === "inventory") || measuring) ? (
        <InventoryControls
          layout={layout}
          view={view}
          pack={filterPack}
          compounds={compounds}
          onLoadModuleFile={onLoadModuleFile}
          showGameUnits
        />
      ) : (
        <span {...SLACK} className="flex-1" />
      )}

      {open || measuring ? (
        <Tip label={fullName}>
          <Button
            size="icon"
            variant="ghost"
            className="shrink-0"
            onClick={onToggleFull}
            aria-pressed={full}
            aria-label={fullName}
          >
            {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </Button>
        </Tip>
      ) : null}
    </div>
  );
}
