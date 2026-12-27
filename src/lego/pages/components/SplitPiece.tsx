/**
 * Making a new piece out of part of an imported one: the groups of its mesh
 * that are not joined, listed with the largest first, to be picked here or by a
 * click in the view (#7280).
 */

import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Check, SplitSquareHorizontal } from "lucide-react";

import { groupHue } from "./groupHue";
import { type HoverStore, useIsHovered } from "./hoverStore";

export function SplitPiece({
  triangles,
  picked,
  hover,
  disabled,
  busy,
  onActiveChange,
  onToggle,
  onSplit,
}: {
  /** How many triangles each group has, or null while the tool is off. */
  triangles: number[] | null;
  picked: ReadonlySet<number>;
  /** The group under the pointer, shared with the view. */
  hover: HoverStore;
  /** While a script plays or a pose is held, which own the pieces. */
  disabled?: boolean;
  /** While the new meshes are being written. */
  busy: boolean;
  onActiveChange: (active: boolean) => void;
  onToggle: (group: number) => void;
  onSplit: () => void;
}) {
  const active = triangles !== null;

  return (
    <div className="mt-2">
      <Button
        size="sm"
        variant={active ? "default" : "outline"}
        className="w-full"
        disabled={disabled || busy}
        onClick={() => onActiveChange(!active)}
        aria-pressed={active}
      >
        <SplitSquareHorizontal size={14} /> <Trans>Split piece</Trans>
      </Button>
      {triangles === null ? null : triangles.length < 2 ? (
        <p className="mt-1 text-xs text-muted-foreground" role="status">
          <Trans>This piece is all one group.</Trans>
        </p>
      ) : (
        <>
          <ul className="mt-1 max-h-56 overflow-y-auto rounded-md border border-border">
            {triangles.map((count, group) => (
              <GroupRow
                // biome-ignore lint/suspicious/noArrayIndexKey: a group has no name but its place in the order
                key={group}
                group={group}
                triangles={count}
                picked={picked.has(group)}
                hover={hover}
                disabled={busy}
                onToggle={onToggle}
              />
            ))}
          </ul>
          <Button
            size="sm"
            variant="outline"
            className="mt-1 w-full"
            // One group has to stay behind, or there would be nothing to split.
            disabled={
              busy || picked.size === 0 || picked.size === triangles.length
            }
            onClick={onSplit}
          >
            <Trans>Make a new piece</Trans>
          </Button>
        </>
      )}
    </div>
  );
}

/** One group, looking the way a piece does in the tree. */
function GroupRow({
  group,
  triangles,
  picked,
  hover,
  disabled,
  onToggle,
}: {
  group: number;
  triangles: number;
  picked: boolean;
  hover: HoverStore;
  disabled: boolean;
  onToggle: (group: number) => void;
}) {
  const { t } = useLingui();
  const id = String(group);
  const hovered = useIsHovered(hover, id);
  const number = group + 1;

  return (
    <li>
      <button
        type="button"
        aria-pressed={picked}
        disabled={disabled}
        onClick={() => onToggle(group)}
        onMouseEnter={() => hover.set(id)}
        onMouseLeave={() => hover.set(null)}
        onFocus={() => hover.set(id)}
        onBlur={() => hover.set(null)}
        className={`flex w-full items-center gap-2 px-2 py-1 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
          picked
            ? "bg-primary/15 text-foreground"
            : hovered
              ? "bg-accent text-accent-foreground"
              : "hover:bg-muted/50"
        }`}
      >
        <span
          aria-hidden
          className="size-2.5 shrink-0 rounded-full"
          style={{ background: `hsl(${groupHue(group)} 70% 50%)` }}
        />
        <span className="min-w-0 flex-1 truncate">{t`Group ${number}`}</span>
        {picked ? <Check size={14} aria-hidden className="shrink-0" /> : null}
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {plural(triangles, { one: "# triangle", other: "# triangles" })}
        </span>
      </button>
    </li>
  );
}
