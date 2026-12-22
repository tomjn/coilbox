import type { ReactNode } from "react";
import { GROUP_HEADING_CLASS } from "../cardShell";

/**
 * One group of the card grid: its heading, one line on what it is for, and its
 * cards. Hidden while nothing in it has drawn a `data-nav-item`.
 */
export default function CardGroup({
  label,
  description,
  children,
}: {
  label?: string;
  /**
   * Absent for the link groups a distribution injects, which Coilbox cannot
   * describe. See `../groupDescription`.
   */
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="hidden has-[[data-nav-item]]:block">
      {label && (
        <div className="mb-3">
          <h2 className={GROUP_HEADING_CLASS}>{label}</h2>
          {description && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {description}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-3">{children}</div>
    </section>
  );
}
