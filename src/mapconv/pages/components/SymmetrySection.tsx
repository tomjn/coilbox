import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { MapDoc } from "../../mapDoc";
import { asSymmetry, SYMMETRIES, type Symmetry, usable } from "../../symmetry";
import { squareReason, symmetryLabel } from "../../symmetryText";
import { useMirror } from "../../useMirror";

/**
 * The map's symmetry, chosen from a list of kinds, and the switch that makes the
 * placing tools mirror what they place. A kind that needs a square map is off on
 * any other, and its tooltip says why. The chips stay focusable, as the layer
 * switches do, so the reason is reachable without a mouse.
 */
export function SymmetrySection({
  doc,
  change,
  disabled,
  worldWidth,
  worldHeight,
  children,
}: {
  /** What the chosen kind can do, below the choice. */
  children?: ReactNode;
  doc: MapDoc;
  change: (next: MapDoc) => void;
  /** No project folder to save the choice in, or it has not been read yet. */
  disabled: boolean;
  worldWidth: number;
  worldHeight: number;
}) {
  const { t } = useLingui();
  const { mirror, setMirror } = useMirror();
  const chosen = asSymmetry(doc.symmetry);
  const choose = (symmetry: Symmetry) => {
    if (symmetry !== chosen) change({ ...doc, symmetry });
  };

  return (
    <div className="space-y-4">
      <TooltipProvider>
        <div
          role="radiogroup"
          aria-label={t`Symmetry`}
          className="flex flex-wrap gap-1.5"
        >
          {SYMMETRIES.map((symmetry) => {
            const fits = usable(symmetry, worldWidth, worldHeight);
            const off = disabled || !fits;
            const button = (
              <Button
                size="sm"
                variant={chosen === symmetry ? "default" : "outline"}
                className={cn(
                  chosen !== symmetry && "bg-card",
                  !fits && "opacity-60",
                )}
                role="radio"
                aria-checked={chosen === symmetry}
                aria-disabled={off ? true : undefined}
                onClick={() => {
                  if (!off) choose(symmetry);
                }}
              >
                {symmetryLabel(symmetry)}
              </Button>
            );
            if (fits) return <span key={symmetry}>{button}</span>;
            return (
              <Tooltip key={symmetry}>
                <TooltipTrigger asChild>{button}</TooltipTrigger>
                <TooltipContent side="bottom">
                  {squareReason(worldWidth, worldHeight)}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      </TooltipProvider>
      <div className="flex items-center gap-2">
        <Switch
          id="mapconv-mirror"
          checked={mirror}
          onCheckedChange={setMirror}
        />
        <Label htmlFor="mapconv-mirror" className="text-sm font-normal">
          <Trans>Mirror what I place</Trans>
        </Label>
      </div>
      {children}
    </div>
  );
}
