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
export function BarLabel({
  keep = false,
  children,
}: {
  /** One of the bar's main actions, the last to lose its name. */
  keep?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={
        keep
          ? "sr-only @3xl:not-sr-only @3xl:whitespace-nowrap"
          : "sr-only @4xl:not-sr-only @4xl:whitespace-nowrap"
      }
    >
      {children}
    </span>
  );
}

export function BarTip({
  tip,
  children,
}: {
  /** The button's name, or why it is off. */
  tip: ReactNode;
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
