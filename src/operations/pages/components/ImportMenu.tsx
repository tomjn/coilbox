import { Trans } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { ChevronDown, Dices, Download, MapPlus, Rocket } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * Import, with today's three ways in until one Import drawer replaces them: a
 * conquest challenge, a warpath challenge and a map zip. A mode a distribution
 * hides has no challenge entry.
 */
export function ImportMenu({
  onConquestChallenge,
  onWarpathChallenge,
  onMap,
}: {
  onConquestChallenge?: () => void;
  onWarpathChallenge?: () => void;
  onMap?: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="bg-background/65">
          <Download className="mr-1.5 size-4" aria-hidden />
          <Trans>Import</Trans>
          <ChevronDown className="ml-1.5 size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {onConquestChallenge && (
          <DropdownMenuItem onSelect={onConquestChallenge}>
            <Dices className="size-4" aria-hidden />{" "}
            <Trans>Conquest challenge</Trans>
          </DropdownMenuItem>
        )}
        {onWarpathChallenge && (
          <DropdownMenuItem onSelect={onWarpathChallenge}>
            <Rocket className="size-4" aria-hidden />{" "}
            <Trans>Warpath challenge</Trans>
          </DropdownMenuItem>
        )}
        {onMap && (
          <DropdownMenuItem onSelect={onMap}>
            <MapPlus className="size-4" aria-hidden /> <Trans>Map zip</Trans>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
