/**
 * Which of three layouts a one-row toolbar uses: the widest that fits (#7522).
 *
 * What a layout needs depends on the language, so it is measured rather than
 * written down. The row is drawn in each layout once, before the browser
 * paints, and the widths are kept. After that only the row's own width
 * decides, and that never depends on what is in the row, so a layout cannot
 * change the width that chose it.
 *
 * A new width is drawn in the frame after the one that measured it. Changing
 * the row in the same frame fills the console with ResizeObserver errors
 * (#4538).
 */

import { type RefObject, useLayoutEffect, useState } from "react";

import { useClientSize } from "@/lib/useClientSize";

export type RowLayout = "wide" | "medium" | "narrow";

/** For the one element that takes the space left over, down to its min-width. */
export const SLACK = { "data-slack": "" };

interface Needs {
  contents: string;
  wide?: number;
  medium?: number;
}

/**
 * `ref` is the row, and `contents` names what changes how wide the controls
 * are, such as the language. While `measuring`, the row must hold all the
 * controls it can have, so the answer is the same whichever are showing.
 */
export function useRowLayout(
  ref: RefObject<HTMLElement | null>,
  contents: string,
): { layout: RowLayout; measuring: boolean } {
  const { width } = useClientSize(ref);
  const [needs, setNeeds] = useState<Needs>({ contents });
  const { wide, medium }: Needs =
    needs.contents === contents ? needs : { contents };
  const trying =
    width === 0
      ? null
      : wide === undefined
        ? "wide"
        : medium === undefined
          ? "medium"
          : null;

  useLayoutEffect(() => {
    const row = ref.current;
    if (!trying || !row) return;
    const need = rowNeed(row);
    setNeeds((was) => ({
      ...(was.contents === contents ? was : { contents }),
      [trying]: need,
    }));
  }, [ref, trying, contents]);

  if (trying) return { layout: trying, measuring: true };
  const layout =
    width === 0 || width >= (wide ?? 0)
      ? "wide"
      : width >= (medium ?? 0)
        ? "medium"
        : "narrow";
  return { layout, measuring: false };
}

/** The least width that holds the row's children side by side. */
function rowNeed(row: HTMLElement): number {
  const px = (value: string) => Number.parseFloat(value) || 0;
  const style = getComputedStyle(row);
  // A Radix select puts a hidden native one beside itself when it first draws,
  // which is laid over the row and takes no room in it.
  const children = [...row.children].filter(
    (child) => getComputedStyle(child).position !== "absolute",
  );
  let need =
    px(style.paddingLeft) +
    px(style.paddingRight) +
    px(style.columnGap) * Math.max(0, children.length - 1);
  for (const child of children) {
    need += child.hasAttribute("data-slack")
      ? px(getComputedStyle(child).minWidth)
      : child.getBoundingClientRect().width;
  }
  return Math.ceil(need);
}
