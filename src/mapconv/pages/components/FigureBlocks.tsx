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
 * The same figures as a table, in a form for each width (issue #6699): under
 * 560 pixels every row is a block. The width is that of the nearest
 * `@container`, which the caller has round it.
 */
export function FiguresByWidth({
  label,
  blocks,
  children,
}: {
  label: string;
  blocks: FigureBlock[];
  /** The table. */
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border/50 bg-card">
      <div className="hidden @min-[560px]:block">{children}</div>
      <ul
        aria-label={label}
        className="divide-y divide-border/50 text-sm @min-[560px]:hidden"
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
