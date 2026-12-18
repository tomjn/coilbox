import { useCallback, useState } from "react";

/**
 * The width of the topbar around a slot item, kept current as it resizes. The
 * window's width will not do, because the sidebar takes a share of it. Returns
 * the width, undefined until measured, and the ref to put on the item.
 */
export function useTopbarWidth() {
  const [width, setWidth] = useState<number>();
  const measure = useCallback((node: HTMLElement | null) => {
    const topbar = node?.closest("header");
    if (!topbar) return;
    const update = () => setWidth(topbar.clientWidth || undefined);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(topbar);
    return () => observer.disconnect();
  }, []);
  return [width, measure] as const;
}
