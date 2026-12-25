import { type RefObject, useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";

/**
 * The room inside an element, without its border or scroll bars, kept current
 * as it resizes. Zero until measured, which is before the first paint.
 *
 * With `sameFrame` a new size is drawn in the frame that has it. Without, React
 * draws it in the next one, and a layout that depends on it is wrong for a frame.
 */
export function useClientSize(
  ref: RefObject<HTMLElement | null>,
  sameFrame = false,
): {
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
    const observer = new ResizeObserver(
      sameFrame ? () => flushSync(measure) : measure,
    );
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [ref, sameFrame]);
  return size;
}
