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

it("takes back a number typed in one field at once, and no other step with it", () => {
  const { result } = renderHook(() => useStepHistory());
  let value = "";
  const type = (next: string, field?: string) => {
    const from = value;
    const put = (to: string) => () => {
      value = to;
    };
    value = next;
    act(() => result.current.push({ undo: put(from), redo: put(next) }, field));
  };
  const undo = () => act(() => result.current.undo());
  type("other");
  type("1", "x");
  type("12", "x");
  type("12 5", "z");
  undo();
  expect(value).toBe("12");
  undo();
  expect(value).toBe("other");
  act(() => result.current.redo());
  expect(value).toBe("12");
  // What was taken back is not added to.
  type("7", "x");
  undo();
  expect(value).toBe("12");
});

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
