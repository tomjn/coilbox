import { useCallback, useRef, useState } from "react";

/** One change the page can take back and make again. */
export interface Step {
  undo: () => void;
  redo: () => void;
}

interface Stack {
  past: Step[];
  future: Step[];
}

const EMPTY: Stack = { past: [], future: [] };

/**
 * The Compile page's undo and redo, in the order the changes were made.
 *
 * The page changes two things a step can undo: the start positions, which are
 * the form's and go to mapinfo.lua, and the map document in
 * `coilbox-map.json`, which keeps its own history in `useMapDoc`. Each change
 * pushes a step that knows which one to call, so the rail undoes the last
 * change whichever it was.
 */
export function useStepHistory() {
  const stack = useRef<Stack>(EMPTY);
  const [, setVersion] = useState(0);
  const set = useCallback((next: Stack) => {
    stack.current = next;
    setVersion((v) => v + 1);
  }, []);

  const push = useCallback(
    (step: Step) => set({ past: [...stack.current.past, step], future: [] }),
    [set],
  );

  const undo = useCallback(() => {
    const { past, future } = stack.current;
    const step = past[past.length - 1];
    if (!step) return;
    set({ past: past.slice(0, -1), future: [step, ...future] });
    step.undo();
  }, [set]);

  const redo = useCallback(() => {
    const { past, future } = stack.current;
    const step = future[0];
    if (!step) return;
    set({ past: [...past, step], future: future.slice(1) });
    step.redo();
  }, [set]);

  const clear = useCallback(() => {
    if (stack.current !== EMPTY) set(EMPTY);
  }, [set]);

  return {
    push,
    undo,
    redo,
    clear,
    canUndo: stack.current.past.length > 0,
    canRedo: stack.current.future.length > 0,
  };
}
