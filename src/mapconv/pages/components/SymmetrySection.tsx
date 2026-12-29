import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { type ReactNode, useMemo, useState } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { leftOutCopies } from "../../leftOutCopies";
import type { MapDoc } from "../../mapDoc";
import {
  asSymmetry,
  copiesTiles,
  isLine,
  isRing,
  LEAST_SIDES,
  type Line,
  lineAngle,
  lineOf,
  MOST_SIDES,
  type Ring,
  ringOf,
  ringSides,
  SYMMETRIES,
  type Symmetry,
  usable,
} from "../../symmetry";
import { squareReason, symmetryLabel } from "../../symmetryText";
import { useMirror } from "../../useMirror";
import { ToolField } from "./ToolField";

interface CopiesOn {
  /** Whether what is placed gets copies. */
  mirror: boolean;
  doc: MapDoc;
  worldWidth: number;
  worldHeight: number;
}

/** What gets no copies in a ring or across a line. */
function NoCopies({
  symmetry,
  mirror,
  doc,
  worldWidth,
  worldHeight,
}: CopiesOn & { symmetry: Ring | Line }) {
  const leftOut = useMemo(
    () =>
      mirror
        ? leftOutCopies(doc, { symmetry, worldWidth, worldHeight, on: true })
        : 0,
    [doc, symmetry, worldWidth, worldHeight, mirror],
  );
  return (
    <>
      {!copiesTiles(symmetry) && (
        <p>
          <Trans>Terrain tiles get no copies.</Trans>
        </p>
      )}
      {leftOut > 0 && (
        <p>
          <Plural
            value={leftOut}
            one="# copy is outside the map and left out."
            other="# copies are outside the map and left out."
          />
        </p>
      )}
    </>
  );
}

/** What a line has below the choice of kind: its angle, and what gets no copies. */
function LineFields({
  line,
  onAngle,
  disabled,
  ...copies
}: CopiesOn & {
  line: Line;
  onAngle: (angle: number) => void;
  disabled: boolean;
}) {
  const { t } = useLingui();
  return (
    <div className="space-y-2">
      <div className="flex">
        <ToolField
          label={t`Angle`}
          unit="°"
          value={String(lineAngle(line))}
          disabled={disabled}
          onCommit={onAngle}
        />
      </div>
      <div className="space-y-1 text-sm text-muted-foreground">
        <NoCopies symmetry={line} {...copies} />
      </div>
    </div>
  );
}

/** What a ring has below the choice of kind: its sides, and what gets no copies. */
function RingFields({
  ring,
  onSides,
  disabled,
  ...copies
}: CopiesOn & {
  ring: Ring;
  onSides: (sides: number) => void;
  disabled: boolean;
}) {
  const { worldWidth, worldHeight } = copies;
  const { t } = useLingui();
  // Two sides are no ring. The author is told what to use, and the ring stays.
  const [typedTwo, setTypedTwo] = useState(false);
  const sides = ringSides(ring);
  const better = typedTwo
    ? "centre"
    : sides === 4 && usable("quarterTurn", worldWidth, worldHeight)
      ? "quarterTurn"
      : null;
  const count = typedTwo ? 2 : 4;
  const kind = better && symmetryLabel(better);
  return (
    <div className="space-y-2">
      <div className="flex">
        <ToolField
          label={t({ message: "Sides", context: "of a symmetry" })}
          value={String(sides)}
          disabled={disabled}
          onType={() => setTypedTwo(false)}
          onCommit={(typed) => {
            const whole = Math.round(typed);
            if (whole === 2) setTypedTwo(true);
            else onSides(Math.min(MOST_SIDES, Math.max(LEAST_SIDES, whole)));
          }}
        />
      </div>
      <div className="space-y-1 text-sm text-muted-foreground">
        <p role="status" className="empty:hidden">
          {kind && t`For ${count} sides, use ${kind}.`}
        </p>
        <NoCopies symmetry={ring} {...copies} />
      </div>
    </div>
  );
}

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
  const kinds: Symmetry[] = [
    ...SYMMETRIES,
    isLine(chosen) ? chosen : lineOf(0),
    isRing(chosen) ? chosen : ringOf(LEAST_SIDES),
  ];

  return (
    <div className="space-y-4">
      <TooltipProvider>
        <div
          role="radiogroup"
          aria-label={t`Symmetry`}
          className="flex flex-wrap gap-1.5"
        >
          {kinds.map((symmetry) => {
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
            // One key for all rings and one for all lines, so that a change of Sides or of
            // Angle keeps the focus.
            const key = isRing(symmetry)
              ? "ring"
              : isLine(symmetry)
                ? "line"
                : symmetry;
            if (fits) return <span key={key}>{button}</span>;
            return (
              <Tooltip key={key}>
                <TooltipTrigger asChild>{button}</TooltipTrigger>
                <TooltipContent side="bottom">
                  {squareReason(worldWidth, worldHeight)}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      </TooltipProvider>
      {isLine(chosen) && (
        <LineFields
          line={chosen}
          onAngle={(angle) => choose(lineOf(angle))}
          mirror={mirror}
          doc={doc}
          disabled={disabled}
          worldWidth={worldWidth}
          worldHeight={worldHeight}
        />
      )}
      {isRing(chosen) && (
        <RingFields
          ring={chosen}
          onSides={(sides) => choose(ringOf(sides))}
          mirror={mirror}
          doc={doc}
          disabled={disabled}
          worldWidth={worldWidth}
          worldHeight={worldHeight}
        />
      )}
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
