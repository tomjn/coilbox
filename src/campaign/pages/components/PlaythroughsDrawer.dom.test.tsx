// @vitest-environment happy-dom
/**
 * The playthrough drawer (issue #6034): what it lists, and what starting,
 * switching and deleting write to the progress file.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  file: {} as object,
  play: { running: false, starting: false },
  launching: false,
  load: vi.fn(),
  save: vi.fn(async (_args: { json: string }) => ({})),
}));

vi.mock("../../bindings", () => ({
  campaignList: vi.fn(),
  campaignProgressLoad: h.load,
  campaignProgressSave: h.save,
}));
vi.mock("../../../content/config", () => ({ useUnitsyncScan: vi.fn() }));
vi.mock("../../../play/config", () => ({ usePreferredTarget: vi.fn() }));
vi.mock("../../../play/PlayProvider", () => ({ usePlay: () => h.play }));
vi.mock("../../run", () => ({ useCampaignLaunching: () => h.launching }));

import { newScenario } from "../../../scenario/create";
import { useCampaignProgress } from "../../campaigns";
import type { Campaign, ProgressFile } from "../../model";
import { PlaythroughsButton } from "./PlaythroughsDrawer";

const campaign = {
  schemaVersion: 1,
  id: "c1",
  type: "ta",
  title: "The long road",
  missions: ["m1", "m2"].map((id) => ({ id, title: id })),
} as unknown as Campaign;

/** The same campaign with a second mission that plays by difficulty. */
function varying(): Campaign {
  const scenario = newScenario("Landing");
  scenario.actors = [
    { difficulty: { min: "hard" } },
  ] as unknown as typeof scenario.actors;
  return {
    ...campaign,
    missions: [campaign.missions[0], { ...campaign.missions[1], scenario }],
  };
}

/** One finished on Normal, and the active one part way on Hard, played since. */
const two = () => ({
  campaigns: {
    c1: {
      activeId: "new",
      playthroughs: [
        {
          id: "old",
          completedMissionIds: ["m1", "m2"],
          difficulty: "normal",
          updatedAt: "2026-01-01T00:00:00Z",
        },
        {
          id: "new",
          completedMissionIds: ["m1"],
          difficulty: "hard",
          updatedAt: "2026-02-01T00:00:00Z",
        },
      ],
    },
  },
});

async function open(of: Campaign = campaign) {
  const store = renderHook(() => useCampaignProgress());
  await act(() => store.result.current.refresh());
  const view = render(<PlaythroughsButton campaign={of} />);
  fireEvent.click(screen.getByRole("button", { name: "Playthroughs" }));
  return { ...view, store };
}

const rows = () =>
  within(screen.getByRole("dialog"))
    .queryAllByRole("listitem")
    .map((li) => li.querySelector("button") as HTMLButtonElement);
const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => fireEvent.click(button(name));
const saved = () =>
  JSON.parse(h.save.mock.calls.at(-1)?.[0].json ?? "") as ProgressFile;
const runs = () => saved().campaigns.c1;
const remove = (row: number) =>
  fireEvent.click(
    screen.getAllByRole("button", { name: "Delete playthrough" })[row],
  );

beforeEach(() => {
  h.file = two();
  h.play = { running: false, starting: false };
  h.launching = false;
  h.load.mockImplementation(async () => ({ json: JSON.stringify(h.file) }));
  h.save.mockClear();
});
afterEach(cleanup);

describe("the list", () => {
  it("shows the most recently played first and marks the active one", async () => {
    await open();
    const [first, second] = rows();

    expect(first.textContent).toContain("1 of 2 missions");
    expect(first.textContent).toContain("Hard");
    expect(first.textContent).toContain("Last played");
    expect(first.textContent).toContain("Active");
    expect(first.getAttribute("aria-current")).toBe("true");
    expect(second.textContent).toContain("Complete");
    expect(second.textContent).toContain("Normal");
    expect(second.textContent).not.toContain("Active");
  });

  it("leaves out a level and a date it cannot read", async () => {
    h.file = {
      campaigns: {
        c1: {
          activeId: "a",
          playthroughs: [
            {
              id: "a",
              completedMissionIds: [],
              lastPlayedMissionId: "m1",
              difficulty: "brutal",
            },
          ],
        },
      },
    };
    await open();
    expect(rows()[0].textContent).toBe("0 of 2 missionsActive");
  });

  it("gives no date played to a run with no mission played", async () => {
    await open();
    await act(async () => press("New playthrough"));

    expect(rows()[0].textContent).not.toContain("Last played");
    expect(rows()[1].textContent).toContain("Last played");
  });

  it("gives the date of a run that has only lost", async () => {
    const file = two();
    Object.assign(file.campaigns.c1.playthroughs[1], {
      completedMissionIds: [],
      lastPlayedMissionId: "m1",
    });
    h.file = file;
    await open();

    expect(rows()[0].textContent).toContain("Last played");
  });

  it("has no button for a campaign nobody has played", async () => {
    h.file = {};
    const store = renderHook(() => useCampaignProgress());
    await act(() => store.result.current.refresh());
    render(<PlaythroughsButton campaign={campaign} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("a mission that is not Ready (issue #6214)", () => {
  it("is in no count", async () => {
    const release = { status: "soon", players: "locked" } as const;
    const [first, second] = campaign.missions;
    await open({ ...campaign, missions: [first, { ...second, release }] });

    for (const row of rows()) expect(row.textContent).toContain("Complete");
  });
});

describe("switching", () => {
  it("saves the other playthrough as active, with the drawer still open", async () => {
    await open();
    fireEvent.click(rows()[1]);

    await waitFor(() => expect(runs().activeId).toBe("old"));
    expect(rows()[1].getAttribute("aria-current")).toBe("true");
    expect(rows()[0].getAttribute("aria-current")).toBeNull();
  });

  it("writes nothing for the active one", async () => {
    await open();
    await act(async () => {
      fireEvent.click(rows()[0]);
    });
    expect(h.save).not.toHaveBeenCalled();
  });
});

describe("a new playthrough", () => {
  it("is added and made active at once when no mission varies", async () => {
    await open();
    press("New playthrough");

    await waitFor(() => expect(rows()).toHaveLength(3));
    const added = runs().playthroughs[2];
    expect(runs().activeId).toBe(added.id);
    expect(added.difficulty).toBeUndefined();
  });

  it("asks for a difficulty first, and saves Normal when accepted", async () => {
    await open(varying());
    press("New playthrough");

    expect(screen.getByText("Difficulty")).toBeTruthy();
    expect(h.save).not.toHaveBeenCalled();
    press("Start");
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(runs().playthroughs[2].difficulty).toBe("normal");
  });

  it("saves the difficulty picked", async () => {
    await open(varying());
    press("New playthrough");
    fireEvent.click(screen.getByRole("radio", { name: "Easy" }));
    press("Start");
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(runs().playthroughs[2].difficulty).toBe("easy");
  });

  it("saves nothing when the difficulty step is cancelled", async () => {
    await open(varying());
    press("New playthrough");
    press("Cancel");

    expect(screen.queryByText("Difficulty")).toBeNull();
    expect(button("New playthrough")).toBeTruthy();
    expect(h.save).not.toHaveBeenCalled();
  });

  it("is added once when pressed twice while the write is pending", async () => {
    let finish = () => {};
    h.save.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({});
        }),
    );
    await open();
    await act(async () => press("New playthrough"));
    await act(async () => press("New playthrough"));
    await act(async () => finish());

    expect(h.save).toHaveBeenCalledTimes(1);
    expect(rows()).toHaveLength(3);
  });
});

describe("deleting", () => {
  it("asks first, with the number of missions won", async () => {
    await open();
    remove(1);

    expect(
      screen.getByText("It has won 2 missions. This can't be undone."),
    ).toBeTruthy();
    press("Cancel");
    expect(h.save).not.toHaveBeenCalled();

    remove(1);
    press("Delete");
    await waitFor(() =>
      expect(runs().playthroughs.map((p) => p.id)).toEqual(["new"]),
    );
    expect(rows()).toHaveLength(1);
  });

  it("makes the most recently played one active after the active one", async () => {
    await open();
    remove(0);
    press("Delete");

    await waitFor(() => expect(runs().activeId).toBe("old"));
    expect(rows()[0].getAttribute("aria-current")).toBe("true");
    // Focus stays in the drawer, so the page behind does not read the keys.
    await waitFor(() =>
      expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(
        true,
      ),
    );
  });

  it("leaves the drawer open with nothing left", async () => {
    await open();
    remove(0);
    press("Delete");
    await waitFor(() => expect(rows()).toHaveLength(1));
    remove(0);
    press("Delete");

    await waitFor(() => expect(rows()).toHaveLength(0));
    expect(saved().campaigns.c1).toBeUndefined();
    expect(screen.getByText("No playthroughs.")).toBeTruthy();
    expect(button("New playthrough")).toBeTruthy();
  });

  it("keeps the campaign finished when the run that finished it goes", async () => {
    await open();
    remove(1);
    press("Delete");

    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(saved().finished.c1).toBeTruthy();
  });
});

describe.each([
  [
    "a game is running",
    () => {
      h.play = { running: true, starting: false };
    },
  ],
  [
    "a game is starting",
    () => {
      h.play = { running: false, starting: true };
    },
  ],
  [
    "a mission of the campaign is being launched",
    () => {
      h.launching = true;
    },
  ],
])("while %s", (_, block) => {
  it("disables every action and says why", async () => {
    block();
    await open();

    expect(
      screen.getByText(
        "Playthroughs cannot change while a game is starting or running.",
      ),
    ).toBeTruthy();
    const actions = [
      ...rows(),
      ...screen.getAllByRole("button", { name: "Delete playthrough" }),
      button("New playthrough"),
    ] as HTMLButtonElement[];
    expect(actions).toHaveLength(5);
    expect(actions.every((a) => a.disabled)).toBe(true);
  });
});

describe("a game starting with the drawer open", () => {
  // happy-dom leaves focus on a disabled button. The webview moves it to the
  // body, so both are tried.
  it.each([
    ["has focus", () => {}],
    ["has lost focus", () => (document.activeElement as HTMLElement).blur()],
  ])("takes focus from a row that %s", async (_, lose) => {
    const view = await open();
    const row = rows()[1];
    row.focus();
    lose();

    h.play = { running: false, starting: true };
    view.rerender(<PlaythroughsButton campaign={campaign} />);

    expect(row.disabled).toBe(true);
    const focused = document.activeElement as HTMLElement;
    expect(focused).not.toBe(row);
    expect(screen.getByRole("dialog").contains(focused)).toBe(true);
  });
});

describe("a save that fails", () => {
  it("shows the error and puts the list back", async () => {
    h.save.mockRejectedValueOnce(new Error("disk full"));
    await open();
    remove(1);
    press("Delete");

    await waitFor(() => expect(screen.getByText(/disk full/)).toBeTruthy());
    expect(rows()).toHaveLength(2);
  });
});
