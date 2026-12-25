import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { BarTip } from "./BarTip";

/**
 * The box in the panel of a tool for what is in hand or selected (issue #6697): what it is,
 * and `end`, the button that puts it down. Its fields and buttons are inside, with Delete at
 * the end of the last row.
 */
export function ToolPart({
  name,
  size,
  light,
  end,
  children,
}: {
  name: string;
  size?: string;
  /** What is wrong with the light painted in a tile. */
  light?: string | null;
  end: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={name}
      className="space-y-1.5 rounded-md border border-border p-2"
    >
      <div className="flex items-center gap-2">
        <p className="min-w-0 truncate text-sm font-medium" title={name}>
          {name}
        </p>
        {size && (
          <span className="shrink-0 text-xs text-muted-foreground">{size}</span>
        )}
        {light && (
          <BarTip tip={light}>
            <TriangleAlert
              size={15}
              role="img"
              aria-label={light}
              className="shrink-0 text-amber-600 dark:text-amber-400"
            />
          </BarTip>
        )}
        <span className="-my-1 -mr-1 ml-auto shrink-0">{end}</span>
      </div>
      {children}
    </section>
  );
}
