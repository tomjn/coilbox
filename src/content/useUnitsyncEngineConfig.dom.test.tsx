// @vitest-environment happy-dom
/**
 * Engine settings belong to the engine they were read from or saved to, however
 * late the answer comes (issue #7109).
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Answer = { resolve: (v: unknown) => void; reject: (e: unknown) => void };
const h = vi.hoisted(() => ({
  reads: [] as { engine: string; answer: Answer }[],
  writes: [] as Answer[],
}));

vi.mock("./bindings", async (original) => ({
  ...(await original<typeof import("./bindings")>()),
  unitsyncEngineConfig: ({ enginePath }: { enginePath: string }) =>
    new Promise((resolve, reject) =>
      h.reads.push({ engine: enginePath, answer: { resolve, reject } }),
    ),
  unitsyncEngineConfigSet: () =>
    new Promise((resolve, reject) => h.writes.push({ resolve, reject })),
}));

import { useUnitsyncEngineConfig } from "./config";

// The session cache outlives a test, so each has engines of its own.
let run = 0;
let A = "";
let B = "";
beforeEach(() => {
  run += 1;
  A = `/a${run}`;
  B = `/b${run}`;
  h.reads = [];
  h.writes = [];
});
afterEach(cleanup);

const config = (name: string) => ({
  configPath: `/${name}/springsettings.cfg`,
  writable: true,
  errors: [],
  settings: [
    { key: "Shadows", value: `${name} shadows` },
    { key: "Water", value: `${name} water` },
  ],
});

const open = (engine: string) =>
  renderHook(({ engine }) => useUnitsyncEngineConfig(engine, "/data"), {
    initialProps: { engine },
  });
type Hook = ReturnType<typeof open>["result"];

const values = (result: Hook) =>
  result.current.data?.settings.map((s) => s.value);

const answer = (engine: string, name: string) =>
  act(async () =>
    h.reads
      .filter((r) => r.engine === engine)
      .at(-1)
      ?.answer.resolve(config(name)),
  );

it("keeps a save that lands late to the engine it was for", async () => {
  const { result, rerender } = open(B);
  await answer(B, "b");
  rerender({ engine: A });
  await answer(A, "a");

  let saved: Promise<unknown> = Promise.resolve();
  act(() => {
    saved = result.current.write("Shadows", "new");
  });
  rerender({ engine: B });
  await act(async () => {
    h.writes[0].resolve({ ok: true, errors: [] });
    await saved;
  });
  expect(values(result)).toEqual(["b shadows", "b water"]);

  rerender({ engine: A });
  expect(values(result)).toEqual(["new", "a water"]);
});

it("shows a save on the engine that is still selected", async () => {
  const { result } = open(A);
  await answer(A, "a");
  await act(async () => {
    const saved = result.current.write("Water", "new");
    h.writes[0].resolve({ ok: true, errors: [] });
    await saved;
  });
  expect(values(result)).toEqual(["a shadows", "new"]);
});

it("shows nothing of one engine while another is read, or after", async () => {
  const { result, rerender } = open(A);
  rerender({ engine: B });
  await answer(A, "a");
  expect(values(result)).toBeUndefined();
  expect(result.current.loading).toBe(true);
  await answer(B, "b");
  expect(values(result)).toEqual(["b shadows", "b water"]);
  expect(result.current.loading).toBe(false);

  // The late answer was kept for the engine it was about.
  rerender({ engine: A });
  expect(values(result)).toEqual(["a shadows", "a water"]);
});

it("drops the values of the last engine as soon as another is picked", async () => {
  const { result, rerender } = open(A);
  await answer(A, "a");
  rerender({ engine: B });
  expect(values(result)).toBeUndefined();
  expect(result.current.loading).toBe(true);
});

it("keeps a rescan that lands late to the engine it was for", async () => {
  const { result, rerender } = open(B);
  await answer(B, "b");
  rerender({ engine: A });
  await answer(A, "a");
  act(() => void result.current.run(true));
  expect(values(result)).toEqual(["a shadows", "a water"]);
  rerender({ engine: B });
  await answer(A, "a2");
  expect(values(result)).toEqual(["b shadows", "b water"]);
  expect(result.current.loading).toBe(false);
});

it("does not show a failed read of one engine on another", async () => {
  const { result, rerender } = open(B);
  await answer(B, "b");
  rerender({ engine: A });
  const read = h.reads.filter((r) => r.engine === A)[0].answer;
  rerender({ engine: B });
  await act(async () => read.reject(new Error("no worker")));
  expect(result.current.error).toBeNull();
  expect(values(result)).toEqual(["b shadows", "b water"]);
});
