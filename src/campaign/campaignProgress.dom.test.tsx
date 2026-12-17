// @vitest-environment happy-dom
/**
 * The progress file is shared by every consumer, so a change made through one
 * shows in the others and a later change builds on it.
 */
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProgressFile } from "./model";
import { applyVictory } from "./results";

const hoisted = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn() }));

vi.mock("./bindings", () => ({
  campaignList: vi.fn(),
  campaignProgressLoad: hoisted.load,
  campaignProgressSave: hoisted.save,
}));

afterEach(cleanup);

beforeEach(() => {
  hoisted.load.mockReset().mockResolvedValue({ json: "{}" });
  hoisted.save.mockReset().mockResolvedValue(undefined);
});

type Api = ReturnType<typeof import("./campaigns").useCampaignProgress>;

function Probe({
  useProgress,
  onApi,
}: {
  useProgress: () => Api;
  onApi: (api: Api) => void;
}) {
  onApi(useProgress());
  return null;
}

/** Two consumers of a fresh store. */
async function load() {
  vi.resetModules();
  const { useCampaignProgress } = await import("./campaigns");
  const apis: Api[] = [];
  render(
    [0, 1].map((i) => (
      <Probe
        key={i}
        useProgress={useCampaignProgress}
        onApi={(api) => {
          apis[i] = api;
        }}
      />
    )),
  );
  return [() => apis[0], () => apis[1]] as const;
}

/** Record that a campaign was finished, leaving the rest of the file. */
const finish =
  (id: string) =>
  (file: ProgressFile): ProgressFile => ({
    ...file,
    finished: { ...file.finished, [id]: "now" },
  });

const lastSaved = () => JSON.parse(hoisted.save.mock.calls.at(-1)?.[0].json);

describe("campaign progress", () => {
  const path = "/data/campaign/progress.json";

  it.each([
    ["is damaged", { path, json: "not json" }, "is not valid JSON"],
    [
      "cannot be read",
      { path, json: null, error: "could not read progress.json: denied" },
      "could not read progress.json: denied",
    ],
  ])(
    "says where a file that %s is and how to start again",
    async (_, answer, reason) => {
      hoisted.load.mockResolvedValue(answer);
      const [one] = await load();

      await waitFor(() => expect(one().error).not.toBeNull());
      expect(one().error).toContain(reason);
      expect(one().error).toContain(`move ${path} somewhere else`);
    },
  );

  it("shows an update made through one consumer in the other", async () => {
    const [one, two] = await load();
    await waitFor(() => expect(one().loading).toBe(false));
    await act(() => one().update(finish("a")));

    expect(two().progress.finished).toEqual({ a: "now" });
    expect(lastSaved().finished).toEqual({ a: "now" });
  });

  it("saves both of two updates started together", async () => {
    const [one, two] = await load();
    await waitFor(() => expect(one().loading).toBe(false));
    await act(async () => {
      await Promise.all([one().update(finish("a")), two().update(finish("b"))]);
    });

    expect(lastSaved().finished).toEqual({ a: "now", b: "now" });
  });

  it("rejects and writes nothing after a failed load", async () => {
    hoisted.load.mockRejectedValue(new Error("disk unreadable"));
    const [one] = await load();
    await waitFor(() => expect(one().error).not.toBeNull());

    await expect(one().update(finish("a"))).rejects.toThrow(/disk unreadable/);
    expect(hoisted.save).not.toHaveBeenCalled();
  });

  it("shows an error for a damaged file and writes no mission result over it", async () => {
    hoisted.load.mockResolvedValue({ json: '{"campaigns":{"c":' });
    const [one] = await load();
    await waitFor(() => expect(one().error).toMatch(/progress\.json/));

    await expect(
      one().update((file) => applyVictory(file, "c", "m")),
    ).rejects.toThrow(/not been changed/);
    expect(hoisted.save).not.toHaveBeenCalled();
  });

  it("keeps the earlier progress when a write fails and is tried again", async () => {
    hoisted.load.mockResolvedValue({
      json: JSON.stringify({ campaigns: {}, finished: { old: "then" } }),
    });
    const [one, two] = await load();
    await waitFor(() => expect(one().loading).toBe(false));
    // A write that fails part way leaves the file empty on disk.
    hoisted.load.mockResolvedValue({ json: "{}" });
    hoisted.save.mockRejectedValueOnce(new Error("disk full"));

    await act(async () => {
      await expect(one().update(finish("a"))).rejects.toThrow("disk full");
    });
    expect(two().progress.finished).toEqual({ old: "then" });

    await act(() => one().update(finish("a")));
    expect(lastSaved().finished).toEqual({ old: "then", a: "now" });
  });

  it("starts a write only once the one before it has finished", async () => {
    const written: object[] = [];
    const release: (() => void)[] = [];
    hoisted.save.mockImplementation(
      ({ json }: { json: string }) =>
        new Promise<void>((resolve) => {
          release.push(() => {
            written.push(JSON.parse(json).finished);
            resolve();
          });
        }),
    );
    const [one, two] = await load();
    await waitFor(() => expect(one().loading).toBe(false));
    let both: Promise<unknown> = Promise.resolve();
    await act(async () => {
      both = Promise.all([
        one().update(finish("a")),
        two().update(finish("b")),
      ]);
    });
    expect(release).toHaveLength(1);

    await act(async () => release[0]());
    expect(release).toHaveLength(2);
    await act(async () => {
      release[1]();
      await both;
    });
    expect(written).toEqual([{ a: "now" }, { a: "now", b: "now" }]);
  });

  it("keeps a later update when the one before it fails to write", async () => {
    hoisted.save.mockRejectedValueOnce(new Error("disk full"));
    const [one, two] = await load();
    await waitFor(() => expect(one().loading).toBe(false));

    await act(async () => {
      const first = one().update(finish("a"));
      const second = two().update(finish("b"));
      await expect(first).rejects.toThrow("disk full");
      await second;
    });
    expect(lastSaved().finished).toEqual({ b: "now" });
    expect(one().progress.finished).toEqual({ b: "now" });
  });
});
