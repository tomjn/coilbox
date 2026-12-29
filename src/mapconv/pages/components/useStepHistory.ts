import { useCallback, useRef, useState } from "react";
import { HISTORY_LIMIT } from "@/lib/scenarioEditing/history";
import type { SculptedGround } from "../../useStrokes";

/** One change the page can take back and make again. */
export interface Step {
  undo: () => void;
  redo: () => void;
}

interface KeptStep extends Step {
  field?: string;
}

interface Stack {
  past: KeptStep[];
  future: KeptStep[];
}

const EMPTY: Stack = { past: [], future: [] };

/**
 * The Compile page's undo and redo, in the order the changes were made.
 *
 * The page changes two things a step can undo: fields of the form, such as the
 * start positions and the heights, and the map document in `coilbox-map.json`, which keeps its own history in `useMapDoc`. Each change
 * pushes a step that knows which one to call, so the rail undoes the last
 * change whichever it was.
 *
 * It keeps as many steps as the document does. With more, an old step would take
 * back what it changed on the form and find nothing to take back in the document.
 *
 * A stroke of the Sculpt tool is a step only once its files are written. An undo or a redo
 * before that waits for it, or it would be of the step before.
 */
export function useStepHistory(
  strokes?: Pick<SculptedGround, "inTurn" | "saving" | "undoing">,
) {
  const stack = useRef<Stack>(EMPTY);
  const [, setVersion] = useState(0);
  const set = useCallback((next: Stack) => {
    stack.current = next;
    setVersion((v) => v + 1);
  }, []);

  /** Whether the last step has this `field` and can still be added to. */
  const goesOn = useCallback((field: string | undefined) => {
    const { past, future } = stack.current;
    return (
      field !== undefined &&
      future.length === 0 &&
      past[past.length - 1]?.field === field
    );
  }, []);

  /** Steps in a row with the same `field` are one, so that a number typed is not a step
   *  for each of its digits. */
  const push = useCallback(
    (step: Step, field?: string) => {
      const { past } = stack.current;
      const last = past[past.length - 1];
      const next = goesOn(field)
        ? [...past.slice(0, -1), { ...step, field, undo: last.undo }]
        : [...past, { ...step, field }];
      set({ past: next.slice(-HISTORY_LIMIT), future: [] });
    },
    [set, goesOn],
  );

  const undoNow = useCallback(() => {
    const { past, future } = stack.current;
    const step = past[past.length - 1];
    if (!step) return;
    set({ past: past.slice(0, -1), future: [step, ...future] });
    step.undo();
  }, [set]);

  const redoNow = useCallback(() => {
    const { past, future } = stack.current;
    const step = future[0];
    if (!step) return;
    set({ past: [...past, step], future: future.slice(1) });
    step.redo();
  }, [set]);

  const inTurn = strokes?.inTurn;
  const undo = useCallback(
    () => (inTurn ? inTurn("undo", undoNow) : undoNow()),
    [inTurn, undoNow],
  );
  const redo = useCallback(
    () => (inTurn ? inTurn("redo", redoNow) : redoNow()),
    [inTurn, redoNow],
  );

  const clear = useCallback(() => {
    if (stack.current !== EMPTY) set(EMPTY);
  }, [set]);

  return {
    push,
    goesOn,
    undo,
    redo,
    clear,
    canUndo: stack.current.past.length > 0 || strokes?.saving === true,
    canRedo: stack.current.future.length > 0 || strokes?.undoing === true,
  };
}
