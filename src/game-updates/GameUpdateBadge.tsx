import { plural, t } from "@lingui/core/macro";
import { Download } from "lucide-react";
import { Link } from "react-router";
import { useTopbarWidth } from "@/lib/useTopbarWidth";
import { useGameUpdates } from "./GameUpdatesProvider";

/** The pill's text: the first thing with an update, and how many others. */
export function badgeLabel(names: readonly string[], count: number): string {
  const [first] = names;
  if (!first) return plural(count, { one: "# update", other: "# updates" });
  const others = count - 1;
  return count > 1 ? t`Update ${first} +${others}` : t`Update ${first}`;
}

/** The widest the pill gets, in pixels: `max-w-64` below. */
const PILL_MAX = 256;

/**
 * topbar.right slot: a pill naming what has a newer version, shown only when
 * there is at least one. The tooltip lists every one. In a topbar too narrow
 * to give it a third, it shows the count instead of the name (issue #6261).
 */
export default function GameUpdateBadge() {
  const { updateCount, updateNames, updateTo } = useGameUpdates();
  const [topbarWidth, measure] = useTopbarWidth();
  if (updateCount === 0) return null;
  const compact = topbarWidth !== undefined && topbarWidth < PILL_MAX * 3;
  return (
    <Link
      ref={measure}
      to={updateTo}
      title={updateNames.join("\n") || undefined}
      className="flex max-w-64 items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary hover:bg-primary/20"
    >
      <Download size={14} aria-hidden className="shrink-0" />
      {compact && <span aria-hidden>{updateCount}</span>}
      <span className={compact ? "sr-only" : "truncate"}>
        {badgeLabel(updateNames, updateCount)}
      </span>
    </Link>
  );
}
