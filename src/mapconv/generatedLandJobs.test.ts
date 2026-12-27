import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BuiltLand, LandRequest } from "./generatedLand";

/** Stands in for the browser's Worker and answers only when a test says so. */
class FakeWorker {
  static made: FakeWorker[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  sent: { id: number; job: LandRequest }[] = [];
  terminated = false;

  constructor() {
    FakeWorker.made.push(this);
  }

  postMessage(message: { id: number; job: LandRequest }) {
    this.sent.push(message);
  }

  terminate() {
    this.terminated = true;
  }
}

const job = {} as LandRequest;
const land = (name: string) => ({ name }) as unknown as BuiltLand;

describe("buildLandOffThread with a worker", () => {
  let build: (job: LandRequest) => Promise<BuiltLand>;

  beforeEach(async () => {
    FakeWorker.made = [];
    vi.stubGlobal("Worker", FakeWorker);
    vi.resetModules();
    build = (await import("./generatedLandJobs")).buildLandOffThread;
  });

  afterEach(() => vi.unstubAllGlobals());

  it("gives each job its own answer when they come back out of order", async () => {
    const first = build(job);
    const second = build(job);
    expect(FakeWorker.made).toHaveLength(1);
    const [worker] = FakeWorker.made;
    const [a, b] = worker.sent;
    worker.onmessage?.({ data: { id: b.id, result: land("second") } });
    worker.onmessage?.({ data: { id: a.id, result: land("first") } });
    await expect(first).resolves.toEqual(land("first"));
    await expect(second).resolves.toEqual(land("second"));
  });

  it("rejects the job the worker reports an error for", async () => {
    const failed = build(job);
    const [worker] = FakeWorker.made;
    worker.onmessage?.({ data: { id: worker.sent[0].id, error: "no land" } });
    await expect(failed).rejects.toThrow("no land");
  });

  it("rejects what was waiting when the worker stops, then starts another", async () => {
    const lost = [build(job), build(job)];
    const [dead] = FakeWorker.made;
    dead.onerror?.({ message: "" });
    for (const one of lost) {
      await expect(one).rejects.toThrow("the map worker stopped");
    }
    expect(dead.terminated).toBe(true);

    const next = build(job);
    expect(FakeWorker.made).toHaveLength(2);
    const fresh = FakeWorker.made[1];
    fresh.onmessage?.({
      data: { id: fresh.sent[0].id, result: land("again") },
    });
    await expect(next).resolves.toEqual(land("again"));
  });
});
