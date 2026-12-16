/**
 * The action bar's buttons that shrink to their icon on a narrow page, so the
 * bar stays one row (issue #6134).
 */

import type { ReactNode } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

/** A button's name, still read by a screen reader where only the icon shows. */
export function BarLabel({ children }: { children: ReactNode }) {
  return <span className="sr-only @7xl:not-sr-only">{children}</span>;
}

export function BarTip({
  tip,
  children,
}: {
  /** The button's name, or why it is off. */
  tip: string;
  children: ReactNode;
}) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        {/* A disabled button takes no pointer, so what holds it does. */}
        <TooltipTrigger asChild>
          <span className="inline-flex">{children}</span>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">{tip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
