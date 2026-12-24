// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import {
  type EditHistory,
  emptyHistory,
  HISTORY_LIMIT,
  recordEdit,
  undoEdit,
} from "@/lib/scenarioEditing/history";
import { useStepHistory } from "./useStepHistory";

afterEach(cleanup);

it("goes back no further than the document does, so the form never moves alone", () => {
  const { result } = renderHook(() => useStepHistory());
  let form = 0;
  let doc = { level: 0 };
  let history: EditHistory<typeof doc> = emptyHistory;
  const raise = () => {
    const before = form;
    const next = { level: doc.level + 1 };
    history = recordEdit(history, doc, next);
    doc = next;
    form += 1;
    result.current.push({
      undo: () => {
        form = before;
        const step = undoEdit(history, doc);
        if (step) ({ history, document: doc } = step);
      },
      redo: () => {},
    });
  };
  act(() => {
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) raise();
  });
  act(() => {
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) result.current.undo();
  });
  expect(form).toBe(5);
  expect(doc.level).toBe(form);
  expect(result.current.canUndo).toBe(false);
});
