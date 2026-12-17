import { type RefObject, useLayoutEffect, useState } from "react";

/**
 * The room inside an element, without its border or scroll bars, kept current
 * as it resizes. Zero until measured, which is before the first paint.
 */
export function useClientSize(ref: RefObject<HTMLElement | null>): {
  width: number;
  height: number;
} {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setSize((was) =>
        was.width === width && was.height === height ? was : { width, height },
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [ref]);
  return size;
}
