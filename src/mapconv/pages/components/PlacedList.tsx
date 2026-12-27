import type { ReactNode } from "react";
import type { MapPoint } from "../../mapDoc";
import { ListRow } from "./ToolButtons";

/** What a map tool has placed, as a scrolling list. A press on a row picks
 *  that one. Nothing is shown while there is nothing placed. */
export function PlacedList<T extends MapPoint>({
  label,
  items,
  selected,
  onPick,
  children,
}: {
  /** The list's accessible name. */
  label: string;
  items: T[];
  selected: number | null;
  onPick: (index: number) => void;
  /** A row's text. */
  children: (item: T, index: number) => ReactNode;
}) {
  if (items.length === 0) return null;
  return (
    <ul aria-label={label} className="max-h-48 overflow-auto">
      {items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placed things have no id, and the list is replaced as a whole on every change
        <li key={i}>
          <ListRow on={i === selected} onClick={() => onPick(i)}>
            {children(item, i)}
          </ListRow>
        </li>
      ))}
    </ul>
  );
}
