// @vitest-environment happy-dom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  list: vi.fn(),
  stateLoad: vi.fn(),
  stateSave: vi.fn(),
  discardUnits: vi.fn(),
  discardPictures: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("./bindings", () => ({
  conquestDelete: hoisted.remove,
  conquestList: hoisted.list,
  conquestStateLoad: hoisted.stateLoad,
  conquestStateSave: hoisted.stateSave,
}));
vi.mock("../campaign/units", () => ({ discardUnits: hoisted.discardUnits }));
vi.mock("../operations/pictures", () => ({
  discardOperationPictures: hoisted.discardPictures,
}));

afterEach(cleanup);

beforeEach(() => {
  hoisted.stateLoad.mockReset();
  hoisted.stateSave.mockReset().mockResolvedValue(undefined);
  hoisted.discardUnits.mockReset().mockResolvedValue(undefined);
  hoisted.discardPictures.mockReset().mockResolvedValue(undefined);
  hoisted.remove.mockReset().mockResolvedValue(undefined);
  hoisted.list.mockReset().mockResolvedValue({ items: [] });
});

function Probe({
  useState,
  onApi,
}: {
  useState: typeof import("./conquests").useConquestState;
  onApi: (
    api: ReturnType<typeof import("./conquests").useConquestState>,
  ) => void;
}) {
  onApi(useState());
  return null;
}

async function load() {
  vi.resetModules();
  const mod = await import("./conquests");
  let api: ReturnType<typeof mod.useConquestState>;
  render(
    <Probe
      useState={mod.useConquestState}
      onApi={(a) => {
        api = a;
      }}
    />,
  );
  return () => api;
}

describe("conquest run state", () => {
  it("writes nothing after the state failed to load, and rejects", async () => {
    hoisted.stateLoad.mockRejectedValue(new Error("disk unreadable"));
    const get = await load();
    await waitFor(() => expect(get().error).not.toBeNull());
    await expect(get().saveFor("g1", undefined)).rejects.toThrow(
      /disk unreadable/,
    );
    expect(hoisted.stateSave).not.toHaveBeenCalled();
  });

  it("keeps saving on a good load", async () => {
    hoisted.stateLoad.mockResolvedValue({
      json: JSON.stringify({ schemaVersion: 1, conquests: {} }),
    });
    const get = await load();
    await waitFor(() => expect(get().loading).toBe(false));
    await act(async () => {
      await get().saveFor("g1", undefined);
    });
    expect(hoisted.stateSave).toHaveBeenCalledTimes(1);
  });
});

describe("a conquest that could not be saved (issue #7041)", () => {
  const onTurn = (turn: number) => ({
    seed: 1,
    turn,
    playerFactionId: "player",
    owners: {},
    incursions: [],
    status: "active" as const,
    history: [],
    updatedAt: "t",
  });
  const load1 = async () => {
    hoisted.stateLoad.mockResolvedValue({
      json: JSON.stringify({ schemaVersion: 1, conquests: { g1: onTurn(1) } }),
    });
    const get = await load();
    await waitFor(() => expect(get().loading).toBe(false));
    return get;
  };

  it("shows the conquest as it is on disk, and passes the error on", async () => {
    const get = await load1();
    hoisted.stateSave.mockRejectedValueOnce(new Error("disk full"));
    await act(async () => {
      await expect(get().saveFor("g1", onTurn(2))).rejects.toThrow("disk full");
    });
    expect(get().file.conquests.g1.turn).toBe(1);
  });

  it("keeps the good saves on both sides of a failed one", async () => {
    const get = await load1();
    hoisted.stateSave
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("disk full"));
    await act(async () => {
      const saves = [2, 3, 4].map((turn) => get().saveFor("g1", onTurn(turn)));
      const ends = await Promise.allSettled(saves);
      expect(ends.map((e) => e.status)).toEqual([
        "fulfilled",
        "rejected",
        "fulfilled",
      ]);
    });
    expect(get().file.conquests.g1.turn).toBe(4);
    const last = hoisted.stateSave.mock.calls.at(-1)?.[0].json;
    expect(JSON.parse(last).conquests.g1.turn).toBe(4);
  });
});

// Issue #4518. Abandoning or starting again removes the conquest's units first.
describe("a conquest carrying units from the unit builder", () => {
  const saved = (units: boolean) => ({
    seed: 1,
    turn: 1,
    playerFactionId: "player",
    owners: {},
    incursions: [],
    status: "active",
    history: [],
    updatedAt: "t",
    ...(units
      ? {
          units: [
            {
              unitName: "skyfort",
              projectId: "p-skyfort",
              name: "Skyfort",
              builtBy: [],
              copiedAt: "t",
            },
          ],
        }
      : {}),
  });
  beforeEach(() => {
    hoisted.stateLoad.mockResolvedValue({
      json: JSON.stringify({
        schemaVersion: 1,
        conquests: { g1: saved(true), g2: saved(false) },
      }),
    });
  });

  it("removes its units before the conquest, and nothing for one without", async () => {
    const get = await load();
    await waitFor(() => expect(get().loading).toBe(false));
    await act(async () => {
      await get().saveFor("g1", undefined);
    });
    expect(hoisted.discardUnits).toHaveBeenCalledWith({
      scope: "conquest",
      id: "g1",
    });
    expect(hoisted.discardUnits.mock.invocationCallOrder[0]).toBeLessThan(
      hoisted.stateSave.mock.invocationCallOrder[0],
    );
    await act(async () => {
      await get().saveFor("g2", undefined);
    });
    expect(hoisted.discardUnits).toHaveBeenCalledTimes(1);
  });

  it("keeps the conquest when its units could not be removed", async () => {
    hoisted.discardUnits.mockRejectedValue(new Error("refused"));
    const get = await load();
    await waitFor(() => expect(get().loading).toBe(false));
    await expect(get().saveFor("g1", undefined)).rejects.toThrow("refused");
    expect(hoisted.stateSave).not.toHaveBeenCalled();
  });
});

// Issue #6363. A picture shows the conquest it was taken of.
describe("the picture of a conquest", () => {
  beforeEach(() => {
    hoisted.stateLoad.mockResolvedValue({
      json: JSON.stringify({ schemaVersion: 1, conquests: {} }),
    });
  });

  it("is deleted, under both of the id's keys, before the conquest is removed", async () => {
    const get = await load();
    await waitFor(() => expect(get().loading).toBe(false));
    await act(async () => {
      await get().saveFor("g1", undefined);
    });
    expect(hoisted.discardPictures).toHaveBeenCalledWith(
      "conquest:g1",
      "map:g1",
    );
    // An open map page takes a new picture of the bare map once the state
    // changes, and that one must not be deleted.
    expect(hoisted.discardPictures.mock.invocationCallOrder[0]).toBeLessThan(
      hoisted.stateSave.mock.invocationCallOrder[0],
    );
  });

  it("is kept when a conquest is saved", async () => {
    const get = await load();
    await waitFor(() => expect(get().loading).toBe(false));
    await act(async () => {
      await get().saveFor("g1", {
        seed: 1,
        turn: 1,
        playerFactionId: "player",
        owners: {},
        incursions: [],
        status: "active",
        history: [],
        updatedAt: "t",
      });
    });
    expect(hoisted.stateSave).toHaveBeenCalledTimes(1);
    expect(hoisted.discardPictures).not.toHaveBeenCalled();
  });

  it("is deleted with a generated map, after the map", async () => {
    vi.resetModules();
    const mod = await import("./conquests");
    await mod.deleteGalaxy("g1");
    expect(hoisted.remove).toHaveBeenCalledWith({ id: "g1" });
    expect(hoisted.discardPictures).toHaveBeenCalledWith("conquest:g1");
    expect(hoisted.remove.mock.invocationCallOrder[0]).toBeLessThan(
      hoisted.discardPictures.mock.invocationCallOrder[0],
    );
    // The list is read again once both are done.
    expect(hoisted.list).toHaveBeenCalledTimes(1);
  });

  it("is not deleted when its map could not be", async () => {
    hoisted.remove.mockRejectedValue(new Error("refused"));
    vi.resetModules();
    const mod = await import("./conquests");
    await expect(mod.deleteGalaxy("g1")).rejects.toThrow("refused");
    expect(hoisted.discardPictures).not.toHaveBeenCalled();
  });
});

describe("a damaged run state file", () => {
  const damaged: [string, string, RegExp][] = [
    [
      "text that is not JSON",
      '{"schemaVersion":1,"conquests":{"a":',
      /not valid JSON/,
    ],
    ["JSON of the wrong shape", "[]", /not a JSON object/],
    ["no conquests object", '{"schemaVersion":1}', /no conquests object/],
    [
      "a file made by a newer coilbox",
      JSON.stringify({ schemaVersion: 2, conquests: { g1: { seed: 1 } } }),
      /newer version of coilbox/,
    ],
  ];

  for (const [name, json, reason] of damaged) {
    it(`reads ${name} as a failed load and a save writes nothing`, async () => {
      hoisted.stateLoad.mockResolvedValue({ json });
      const get = await load();
      await waitFor(() => expect(get().error).toMatch(reason));
      await expect(get().saveFor("g1", undefined)).rejects.toThrow(reason);
      expect(hoisted.stateSave).not.toHaveBeenCalled();
    });
  }

  for (const json of ["", '{"schemaVersion":1,"conquests":{}}']) {
    it(`reads ${JSON.stringify(json)} as no conquests and a save writes`, async () => {
      hoisted.stateLoad.mockResolvedValue({ json });
      const get = await load();
      await waitFor(() => expect(get().loading).toBe(false));
      expect(get().error).toBeNull();
      await act(async () => {
        await get().saveFor("g1", undefined);
      });
      expect(hoisted.stateSave).toHaveBeenCalledTimes(1);
    });
  }

  it("writes back every saved conquest it read, including an odd one", async () => {
    hoisted.stateLoad.mockResolvedValue({
      json: JSON.stringify({
        schemaVersion: 1,
        conquests: { odd: { seed: "not a number" }, g2: { seed: 2 } },
      }),
    });
    const get = await load();
    await waitFor(() => expect(get().loading).toBe(false));
    await act(async () => {
      await get().saveFor("g1", undefined);
    });
    const saved = JSON.parse(hoisted.stateSave.mock.calls[0][0].json);
    expect(saved.conquests).toEqual({
      odd: { seed: "not a number" },
      g2: { seed: 2 },
    });
  });
});
