// @vitest-environment happy-dom
/**
 * The cover and the required campaigns in the editor's Presentation section
 * (issue #6033), and its accent colour (issue #6215). Kept apart from `CampaignEditPage.dom.test.tsx` because that
 * file stubs the image field out, and setting a cover needs the real one.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { drawerOpen } = vi.hoisted(() => ({ drawerOpen: vi.fn() }));
vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useDrawer: () => ({ open: drawerOpen, close: () => {}, isOpen: false }),
}));

const {
  campaignSave,
  campaignMediaDelete,
  campaignImageImport,
  useCampaigns,
  openDialog,
} = vi.hoisted(() => ({
  campaignSave: vi.fn(async (_args: { id: string; json: string }) => ({})),
  campaignMediaDelete: vi.fn(async () => ({ deleted: true })),
  campaignImageImport: vi.fn(async () => ({ file: "front.jpg" })),
  useCampaigns: vi.fn(),
  openDialog: vi.fn(async () => "/tmp/front.png"),
}));
vi.mock("../bindings", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../bindings")),
  campaignSave,
  campaignMediaDelete,
  campaignImageImport,
  campaignImageRead: async () => ({ dataUrl: "data:image/jpeg;base64," }),
}));
vi.mock("../campaigns", () => ({
  getCachedCampaign: () => undefined,
  useCampaigns,
  refreshCampaigns: async () => [],
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: openDialog }));
// Rust keeps the window open while the page holds it, and hands the page its
// close request. See `src-tauri/src/before_exit.rs`.
const { closeHandlers, tauriInvoke, destroy } = vi.hoisted(() => ({
  closeHandlers: [] as Array<() => Promise<void>>,
  tauriInvoke: vi.fn(async (command: string, _args?: object) =>
    command === "before_exit_hold" ? 7 : undefined,
  ),
  destroy: vi.fn(async () => {}),
}));
vi.mock("@tauri-apps/api/core", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@tauri-apps/api/core")),
  invoke: tauriInvoke,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (event: string, handler: () => Promise<void>) => {
    if (event === "coilbox://before-exit") closeHandlers.push(handler);
    return () => {};
  },
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ destroy }),
}));
const closeRequested = async () => {
  for (const handler of closeHandlers) await handler();
};
const holdCalls = (command: string) =>
  tauriInvoke.mock.calls.filter(([name]) => name === command);
vi.mock("@/scenario/scenarios", () => ({
  useScenarios: () => ({ scenarios: [], loading: false }),
}));
vi.mock("@/play/presets", () => ({
  useSkirmishPresets: () => ({ presets: [] }),
}));
vi.mock("../../general/display", () => ({ useReduceMotion: () => true }));
vi.mock("@/play/config", () => ({ usePreferredTarget: () => ({}) }));
vi.mock("@/content/config", () => ({
  useUnitsyncThumbnails: () => ({ thumbs: new Map() }),
  useScanEpoch: () => 0,
}));
vi.mock("./components/CampaignUnits", () => ({ CampaignUnits: () => null }));
vi.mock("./components/CampaignMapSection", () => ({
  CampaignMapSection: () => null,
}));

import { resetCampaignDocuments } from "../campaignDocuments";
import type { LoadedCampaign } from "../campaigns";
import type { Campaign } from "../model";
import CampaignEditPage from "./CampaignEditPage";

function campaign(
  id: string,
  title: string,
  extra: Partial<Campaign> = {},
): Campaign {
  return {
    schemaVersion: 1,
    id,
    type: "ta",
    title,
    description: "",
    missions: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...extra,
  };
}

/** Show the editor on `c1`, with `others` installed beside it. A campaign with
 *  no missions starts with Presentation open. */
function show(
  extra: Partial<Campaign> = {},
  others: LoadedCampaign[] = [],
): ReturnType<typeof render> {
  useCampaigns.mockReturnValue({
    campaigns: [
      { campaign: campaign("c1", "Landfall", extra), source: "local" },
      ...others,
    ],
    loading: false,
    error: null,
  });
  return render(
    <MemoryRouter initialEntries={["/campaign-builder/c1"]}>
      <Routes>
        <Route path="/campaign-builder/:id" element={<CampaignEditPage />} />
        <Route path="/campaign/:id" element={<p>The campaign's page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

function saved(): Campaign {
  const last = campaignSave.mock.calls.at(-1)?.[0];
  if (!last) throw new Error("nothing was saved");
  return JSON.parse(last.json) as Campaign;
}

/** Open the requirements drawer and draw what it was given. */
function openPicker() {
  fireEvent.click(screen.getByRole("button", { name: "Add campaign" }));
  const opened = drawerOpen.mock.calls.at(-1)?.[0] as {
    content: React.ReactElement;
  };
  return within(render(opened.content).container);
}

/** The block the Cover field draws. */
const coverField = () =>
  within(screen.getByText("Cover").parentElement as HTMLElement);

beforeEach(() => {
  resetCampaignDocuments();
  campaignSave.mockClear();
  campaignMediaDelete.mockClear();
  campaignImageImport.mockClear();
  drawerOpen.mockClear();
  tauriInvoke.mockClear();
  destroy.mockClear();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the campaign's cover", () => {
  it("imports a picture and saves it as the cover", async () => {
    show();

    fireEvent.click(coverField().getByRole("button", { name: "Choose image" }));

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().cover).toEqual({ kind: "file", file: "front.jpg" });
    expect(campaignImageImport).toHaveBeenCalledWith({
      campaignId: "c1",
      srcPath: "/tmp/front.png",
      kind: "background",
    });
    expect(screen.getByText(/· Cover set$/)).toBeTruthy();
  });

  it("clears the cover on Remove and deletes its file", async () => {
    show({ cover: { kind: "file", file: "old.jpg" } });

    fireEvent.click(coverField().getByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(campaignMediaDelete).toHaveBeenCalledWith({
        campaignId: "c1",
        file: "old.jpg",
      }),
    );
    expect(saved()).not.toHaveProperty("cover");
    expect(screen.getByText(/· No cover$/)).toBeTruthy();
  });
});

describe("the campaign's accent colour", () => {
  const swatch = () =>
    screen.getByLabelText<HTMLInputElement>(/^Accent colour/);
  const reset = () =>
    screen.queryByRole("button", { name: "Reset Accent colour" });

  it("saves a picked colour as a triple", async () => {
    show();
    expect(screen.getByText("Not set")).toBeTruthy();
    expect(reset()).toBeNull();

    fireEvent.change(swatch(), { target: { value: "#ff0000" } });

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().accent).toBe("0 100% 50%");
    expect(swatch().value).toBe("#ff0000");
    expect(screen.queryByText("Not set")).toBeNull();
  });

  const drag = (...colours: string[]) => {
    for (const value of colours) {
      fireEvent.change(swatch(), { target: { value } });
    }
  };

  it("writes once for a drag through many colours", async () => {
    vi.useFakeTimers();
    show();

    drag("#110000", "#220000", "#ff0000");
    expect(swatch().value).toBe("#ff0000");
    expect(campaignSave).not.toHaveBeenCalled();

    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(campaignSave).toHaveBeenCalledTimes(1);
    expect(saved().accent).toBe("0 100% 50%");
  });

  it("writes the last colour when the page is left straight away", async () => {
    const view = show();

    drag("#110000", "#ff0000");
    view.unmount();

    await waitFor(() => expect(campaignSave).toHaveBeenCalledTimes(1));
    expect(saved().accent).toBe("0 100% 50%");
  });

  // Quitting or reloading leaves the page mounted, so unmounting never runs.
  it("writes the last colour when the page is hidden for a reload", async () => {
    vi.useFakeTimers();
    show();

    drag("#110000", "#ff0000");
    expect(campaignSave).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("pagehide"));

    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(campaignSave).toHaveBeenCalledTimes(1);
    expect(saved().accent).toBe("0 100% 50%");
  });

  it("writes the last colour when the window is asked to close, then closes it", async () => {
    vi.useFakeTimers();
    show();

    drag("#ff0000");
    expect(campaignSave).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(() => closeRequested());

    expect(campaignSave).toHaveBeenCalledTimes(1);
    expect(saved().accent).toBe("0 100% 50%");
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  // Rust keeps the window open while it is held, so the page holds it only
  // while there is something to write.
  it("holds the window only while a colour is waiting to be written", async () => {
    vi.useFakeTimers();
    show();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(holdCalls("before_exit_hold")).toHaveLength(0);

    drag("#110000", "#ff0000");
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(holdCalls("before_exit_hold")).toHaveLength(1);
    expect(holdCalls("before_exit_release")).toHaveLength(0);

    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(campaignSave).toHaveBeenCalledTimes(1);
    expect(holdCalls("before_exit_release")).toEqual([
      ["before_exit_release", { page: 7 }],
    ]);
  });

  it("lets the window go once the page is left and the colour written", async () => {
    const view = show();

    drag("#ff0000");
    await waitFor(() => expect(holdCalls("before_exit_hold")).toHaveLength(1));
    view.unmount();

    await waitFor(() =>
      expect(holdCalls("before_exit_release")).toHaveLength(1),
    );
    expect(campaignSave).toHaveBeenCalledTimes(1);
  });

  it("writes the colour before opening the preview", async () => {
    // Preview needs a mission, and a campaign with one starts with Presentation
    // shut.
    show({
      missions: [
        {
          id: "m1",
          title: "Beach",
          briefing: "",
          objectives: [],
          disabledUnits: [],
          skippable: false,
          snapshot: {
            participants: [],
            gameName: "",
            mapName: "",
            startPosType: 0,
            modOptionValues: {},
          },
        },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: /^Presentation/ }));

    drag("#ff0000");
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));

    await screen.findByText("The campaign's page");
    expect(campaignSave).toHaveBeenCalledTimes(1);
    expect(saved().accent).toBe("0 100% 50%");
  });

  it("does not write the colour again after another edit has taken it", async () => {
    vi.useFakeTimers();
    show();

    drag("#ff0000");
    fireEvent.blur(screen.getByRole("textbox", { name: "Campaign title" }));
    await act(() => vi.advanceTimersByTimeAsync(400));

    expect(campaignSave).toHaveBeenCalledTimes(1);
    expect(saved().accent).toBe("0 100% 50%");
  });

  // The colour's write is made from the document as it was when the colour was
  // picked, so a title typed while it waits is not in it. Saying Saved once it
  // lands would leave the title off disk when the box is left.
  it("saves a title typed while a colour is waiting, once the colour is written", async () => {
    vi.useFakeTimers();
    show();

    drag("#ff0000");
    fireEvent.change(screen.getByRole("textbox", { name: "Campaign title" }), {
      target: { value: "Landfall II" },
    });
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(campaignSave).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/^Saved /)).toBeNull();

    fireEvent.blur(screen.getByRole("textbox", { name: "Campaign title" }));
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(campaignSave).toHaveBeenCalledTimes(2);
    expect(saved().title).toBe("Landfall II");
    expect(saved().accent).toBe("0 100% 50%");
  });

  it("drops the field on reset", async () => {
    show({ accent: "28 90% 55%" });

    fireEvent.click(reset() as HTMLElement);

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved()).not.toHaveProperty("accent");
    expect(screen.getByText("Not set")).toBeTruthy();
  });

  it("shows a value it cannot read, and can reset it", async () => {
    show({ accent: "#ff8800" });
    expect(screen.getByText("Not a colour: #ff8800")).toBeTruthy();

    fireEvent.click(reset() as HTMLElement);

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved()).not.toHaveProperty("accent");
  });

  it.each(["28 90% 55%", "#ff8800"])(
    "keeps %j when nothing is picked",
    async (accent) => {
      show({ accent });
      fireEvent.focus(swatch());
      fireEvent.change(swatch(), { target: { value: swatch().value } });
      fireEvent.blur(swatch());
      expect(campaignSave).not.toHaveBeenCalled();

      // A write from elsewhere on the page carries it as it was.
      const title = screen.getByRole("textbox", { name: "Campaign title" });
      fireEvent.change(title, { target: { value: "Landfall II" } });
      fireEvent.blur(title);
      await waitFor(() => expect(campaignSave).toHaveBeenCalled());
      expect(saved().accent).toBe(accent);
    },
  );
});

describe("the campaigns this one requires", () => {
  const chapterOne: LoadedCampaign = {
    campaign: campaign("imported-id", "Chapter one", { lineageId: "first" }),
    source: "bundled",
  };

  it("adds one by its lineage, saying its game and source", async () => {
    show({}, [
      {
        ...chapterOne,
        source: "game",
        origin: {
          gameName: "BAR 1.0",
          archivePath: "/g.sdz",
          folder: "campaigns/one",
          loose: false,
        },
      },
    ]);
    const drawer = openPicker();

    const row = drawer.getByRole("button", { name: /Chapter one/ });
    expect(row.textContent).toContain("BAR 1.0 · From a game");
    fireEvent.click(row);

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().requires).toEqual([{ id: "first", title: "Chapter one" }]);
  });

  it("names one game for two versions of it, and counts different games", () => {
    const on = (
      id: string,
      title: string,
      games: string[],
    ): LoadedCampaign => ({
      campaign: campaign(id, title, {
        missions: games.map(
          (gameName, i) =>
            ({
              id: `m${i}`,
              snapshot: { gameName },
            }) as Campaign["missions"][number],
        ),
      }),
      source: "local",
    });
    show({}, [
      on("c2", "Versions", ["XTA 9.1", "XTA 9.2"]),
      on("c3", "Mixed", ["XTA 9.1", "BAR 1.0"]),
    ]);

    expect(
      openPicker()
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["VersionsXTA 9.1 · Yours", "Mixed2 games · Yours"]);
  });

  it("removes one, and drops the field with the last", async () => {
    show({ requires: [{ id: "first", title: "Old name" }] }, [chapterOne]);

    // The installed campaign's own title, not the stored one.
    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove required campaign Chapter one",
      }),
    );

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved()).not.toHaveProperty("requires");
  });

  it("leaves out a campaign that would make a loop, or is already required", () => {
    show({ requires: [{ id: "first", title: "Chapter one" }] }, [
      chapterOne,
      {
        campaign: campaign("c2", "Direct", {
          requires: [{ id: "c1", title: "Landfall" }],
        }),
        source: "local",
      },
      {
        campaign: campaign("c3", "Indirect", {
          requires: [{ id: "c2", title: "Direct" }],
        }),
        source: "local",
      },
      { campaign: campaign("c4", "Unrelated"), source: "local" },
    ]);
    const drawer = openPicker();

    expect(drawer.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "UnrelatedNo game · Yours",
    ]);
  });

  it("shows the stored title of one that is not installed", () => {
    show({ requires: [{ id: "gone", title: "Lost chapter" }] });

    const entry = screen.getByRole("listitem");
    expect(entry.textContent).toContain("Lost chapter");
    expect(entry.textContent).toContain("(not installed)");
  });
});

describe("the picture fields' file dialog", () => {
  it("offers only pictures the import can read (issue #6774)", async () => {
    show();
    openDialog.mockClear();
    const pick = screen.getAllByRole("button", { name: "Choose image" });
    for (const [i, button] of pick.entries()) {
      fireEvent.click(button);
      await waitFor(() => expect(openDialog).toHaveBeenCalledTimes(i + 1));
      const [options] = openDialog.mock.calls[i] as unknown as [
        { filters: { extensions: string[] }[] },
      ];
      expect(options.filters[0].extensions).toContain("png");
      expect(options.filters[0].extensions).not.toContain("webp");
    }
  });
});
