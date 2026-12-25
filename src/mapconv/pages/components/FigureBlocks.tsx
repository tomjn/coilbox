import { cn } from "@picoframe/frame";
import type { ReactNode } from "react";

/** One row of a table of figures, where there is no width for its columns. */
export interface FigureBlock {
  key: string;
  name: string;
  /** The name is one of a game's own, and not a word. */
  code?: boolean;
  /** The figure that people compare, on the right. */
  figure?: ReactNode;
  lines: string[];
}

/**
 * The same figures in a form for each width (issue #6699): a table where its
 * columns fit, and a block for each row where they do not. The width is that of
 * the nearest `@container`, which the caller has round it.
 */
export function FiguresByWidth({
  label,
  blocks,
  many = false,
  children,
}: {
  label: string;
  blocks: FigureBlock[];
  /** The table has many columns: that of the movement classes needs 815 pixels. */
  many?: boolean;
  /** The table. */
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border/50 bg-card">
      <div
        className={
          many ? "hidden @min-[820px]:block" : "hidden @min-[560px]:block"
        }
      >
        {children}
      </div>
      <ul
        aria-label={label}
        className={cn(
          "divide-y divide-border/50 text-sm",
          many ? "@min-[820px]:hidden" : "@min-[560px]:hidden",
        )}
      >
        {blocks.map(({ key, name, code, figure, lines }) => (
          <li key={key} className="px-3 py-2">
            <div className="flex items-baseline justify-between gap-3">
              <span
                className={
                  code
                    ? "min-w-0 font-mono text-xs [overflow-wrap:anywhere]"
                    : "min-w-0"
                }
              >
                {name}
              </span>
              {figure != null && (
                <span className="shrink-0 tabular-nums">{figure}</span>
              )}
            </div>
            {lines.map((line) => (
              <p
                key={line}
                className="text-xs text-muted-foreground tabular-nums"
              >
                {line}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}
