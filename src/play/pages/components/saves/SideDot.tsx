import { cn } from "@picoframe/frame";
import type { SaveSide } from "../../../../content/bindings";
import { sideColour } from "../../../saveFacts";

/** A side's colour as a dot. Decorative, because the faction's name is beside it. */
export function SideDot({
  side,
  className,
}: {
  side: SaveSide;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-testid="side-dot"
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full ring-1 ring-foreground/30",
        className,
      )}
      style={{ backgroundColor: sideColour(side) }}
    />
  );
}
