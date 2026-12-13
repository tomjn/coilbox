import { cn } from "@picoframe/frame";
import { Star } from "lucide-react";

/**
 * The star toggle for a favourite, filled when on. The 24px hit area (glyph
 * stays small) meets the WCAG target size. With `revealOnHover`, a star that is
 * off only appears on hover of the nearest `group` or on keyboard focus, to
 * avoid clutter in a list.
 */
export function FavStar({
  label,
  active,
  onToggle,
  revealOnHover,
  className,
}: {
  label: string;
  active: boolean;
  onToggle: () => void;
  revealOnHover?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted-foreground/10 hover:text-foreground",
        revealOnHover && "focus-visible:opacity-100 group-hover:opacity-100",
        revealOnHover && !active && "opacity-0",
        className,
      )}
    >
      <Star className={cn("size-4", active && "fill-current text-amber-400")} />
    </button>
  );
}
