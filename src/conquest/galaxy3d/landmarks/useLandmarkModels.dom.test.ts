// @vitest-environment happy-dom
/**
 * The landmarks a map waits for while a worker makes them (issue #7219).
 */
import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LandmarkModel, LandmarkModelInput } from "./models";

type Job = {
  input: LandmarkModelInput;
  resolve: (models: LandmarkModel[]) => void;
  reject: (err: Error) => void;
};
const h = vi.hoisted(() => ({
  jobs: [] as unknown[],
  build: vi.fn(),
}));
const jobs = h.jobs as Job[];

vi.mock("../../landJobs", () => ({
  landmarkModelsOffThread: (input: LandmarkModelInput) =>
    new Promise((resolve, reject) => h.jobs.push({ input, resolve, reject })),
}));
vi.mock("./models", () => ({ buildLandmarkModels: h.build }));

const { forgetLandmarkModels, useLandmarkModels } = await import(
  "./useLandmarkModels"
);

const input = (seed: number) =>
  ({ plans: [{ node: seed }] }) as unknown as LandmarkModelInput;
const models = (node: number) => [{ node }] as unknown as LandmarkModel[];

const show = (first: LandmarkModelInput) =>
  renderHook(({ made }) => useLandmarkModels(made), {
    initialProps: { made: first },
  });

beforeEach(() => {
  forgetLandmarkModels();
  jobs.length = 0;
  h.build.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("useLandmarkModels", () => {
  it("is pending until the worker answers", async () => {
    const view = show(input(1));
    expect(view.result.current).toEqual({ pending: true });
    await act(async () => jobs[0].resolve(models(1)));
    expect(view.result.current).toEqual({ pending: false, result: models(1) });
    expect(h.build).not.toHaveBeenCalled();
  });

  it("asks once when React runs the effect twice", async () => {
    const made = input(1);
    const view = renderHook(() => useLandmarkModels(made), {
      wrapper: StrictMode,
    });
    expect(jobs).toHaveLength(1);
    await act(async () => jobs[0].resolve(models(1)));
    expect(view.result.current.result).toEqual(models(1));
  });

  it("answers a second view of the same map at once", async () => {
    const view = show(input(1));
    await act(async () => jobs[0].resolve(models(1)));
    view.unmount();
    expect(show(input(1)).result.current).toEqual({
      pending: false,
      result: models(1),
    });
    expect(jobs).toHaveLength(1);
  });

  it("makes them again when they were let go in between", async () => {
    vi.stubGlobal(
      "WeakRef",
      class {
        deref() {}
      },
    );
    const view = show(input(1));
    await act(async () => jobs[0].resolve(models(1)));
    // The view that shows them holds on to them itself.
    view.rerender({ made: jobs[0].input });
    expect(view.result.current.result).toEqual(models(1));
    view.unmount();
    expect(show(input(1)).result.current).toEqual({ pending: true });
    expect(jobs).toHaveLength(2);
    vi.unstubAllGlobals();
  });

  it("never hands a view the landmarks of the map it has left", async () => {
    const view = show(input(1));
    view.rerender({ made: input(2) });
    await act(async () => jobs[0].resolve(models(1)));
    expect(view.result.current).toEqual({ pending: true });
    await act(async () => jobs[1].resolve(models(2)));
    expect(view.result.current).toEqual({ pending: false, result: models(2) });
  });

  it("does nothing about a failure for a map that was closed", async () => {
    const view = show(input(1));
    view.unmount();
    await act(async () => jobs[0].reject(new Error("the worker stopped")));
    expect(h.build).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("makes them on the page when the worker fails, and says so", async () => {
    h.build.mockReturnValue(models(1));
    const view = show(input(1));
    const err = new Error("the worker stopped");
    await act(async () => jobs[0].reject(err));
    expect(view.result.current).toEqual({ pending: false, result: models(1) });
    expect(console.warn).toHaveBeenCalledWith(expect.any(String), err);
  });

  it("lets the map open without them when they cannot be made at all", async () => {
    const err = new Error("cannot be built");
    h.build.mockImplementation(() => {
      throw err;
    });
    const view = show(input(1));
    await act(async () => jobs[0].reject(new Error("the worker stopped")));
    expect(view.result.current).toEqual({ pending: false });
    expect(console.warn).toHaveBeenLastCalledWith(expect.any(String), err);
  });
});
