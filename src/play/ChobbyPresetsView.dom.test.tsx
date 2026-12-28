// @vitest-environment happy-dom

/**
 * The sheet's face for BYAR-Chobby's presets (issue #1297): records listed from
 * the file, picked ones imported under the selected game, a preset written in
 * after asking about a name clash, a record removed after asking, and a file
 * Chobby could not decode reported rather than touched.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChobbyPresetsView } from "./ChobbyPresetsView";
import type { SkirmishPreset } from "./presets";

const FILE = "/data/optionsPresets.json";
const RECORDS = {
  "Skirmish 2v2": {
    Map: "Supreme Isthmus v2.1",
    Modoptions: { ruins: "disabled", startmetal: 0 },
    Bots: {
      "BARb(1)": { aiLib: "BARb", allyNumber: 1, side: 1 },
    },
    "Start Boxes": [{ left: 0, top: 0, right: 100, bottom: 200 }],
  },
  "Multiplayer coop": {
    Map: "Full Metal Plate 1.7",
    "Multiplayer Battle Settings": { locked: false, teamSize: 8 },
  },
};

const read = vi.fn();
const write = vi.fn();
vi.mock("./bindings", () => ({
  playChobbyPresetsRead: (args: unknown) => read(args),
  playChobbyPresetsWrite: (args: unknown) => write(args),
}));

const savePreset = vi.fn();
const stored: SkirmishPreset[] = [];
vi.mock("./presets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./presets")>()),
  useSkirmishPresets: () => ({ presets: stored, savePreset }),
}));

// What the game's AI list and info reads say, which a test changes to see the
// view while they load or after they fail.
const aiRead = vi.fn();
const infoRead = vi.fn();
vi.mock("./config", () => ({ useSkirmishAis: () => aiRead() }));
vi.mock("@/content/config", () => ({
  useUnitsyncGameInfo: () => infoRead(),
}));
const settledReads = () => {
  aiRead.mockReturnValue({
    ais: [{ shortName: "BARb", kind: "native", name: "BARb" }],
    loaded: true,
    failed: false,
  });
  infoRead.mockReturnValue({
    info: { sides: [{ name: "Armada" }, { name: "Cortex" }] },
    status: "ready",
  });
};

const notify = vi.fn();
vi.mock("@/notify/notify", () => ({ notify: (n: unknown) => notify(n) }));

function mine(id: string, name: string): SkirmishPreset {
  return {
    id,
    name,
    createdAt: "",
    lastUsedAt: "",
    participants: [],
    gameName: "BAR test",
    mapName: "Some Map",
    startPosType: 0,
    modOptionValues: {},
  };
}

function renderView(
  over: {
    disabled?: boolean;
    game?: string;
    files?: string[];
    /** Give the view a resolved game, so it waits on the game's reads. */
    resolved?: boolean;
  } = {},
) {
  render(
    <ChobbyPresetsView
      files={over.files ?? [FILE]}
      currentGameName={over.game ?? "BAR test"}
      disabled={over.disabled}
      {...(over.resolved
        ? { enginePath: "/engine", dataDir: "/data", archive: "bar.sdz" }
        : {})}
    />,
  );
}

const asFile = (records: object) => ({ json: JSON.stringify(records) });

beforeEach(() => {
  stored.length = 0;
  settledReads();
  read.mockResolvedValue(asFile(RECORDS));
  write.mockImplementation(
    async ({ edits }: { edits: { op: string; name: string }[] }) => {
      const next: Record<string, unknown> = { ...RECORDS };
      for (const e of edits)
        if (e.op === "remove") delete next[e.name];
        else next[e.name] = {};
      return { json: JSON.stringify(next), backup: "/data/backup.json" };
    },
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the Chobby presets face", () => {
  it("lists the records in the file with what each holds", async () => {
    renderView();
    expect(await screen.findByText("Skirmish 2v2")).toBeTruthy();
    expect(screen.getByText("Multiplayer coop")).toBeTruthy();
    expect(
      screen.getByText("Supreme Isthmus v2.1 · 1 bot · 2 options"),
    ).toBeTruthy();
    expect(read).toHaveBeenCalledWith({ path: FILE });
  });

  it("imports the ticked records under the selected game and says what it left out", async () => {
    renderView();
    fireEvent.click(await screen.findByRole("checkbox", { name: /Skirmish/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Multiplayer/ }));
    fireEvent.click(screen.getByRole("button", { name: "Import 2 presets" }));

    expect(savePreset).toHaveBeenCalledTimes(2);
    const [name, draft] = savePreset.mock.calls[0];
    expect(name).toBe("Skirmish 2v2");
    expect(draft).toMatchObject({
      gameName: "BAR test",
      mapName: "Supreme Isthmus v2.1",
      modOptionValues: { ruins: "disabled", startmetal: "0" },
    });
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Imported 2 presets from Chobby",
        body: "Left out: Multiplayer Battle Settings",
      }),
    );
    expect(write).not.toHaveBeenCalled();
  });

  it("gives an imported record a new name rather than replacing a preset of that name", async () => {
    stored.push(mine("a", "Skirmish 2v2"));
    renderView();
    fireEvent.click(await screen.findByRole("checkbox", { name: /Skirmish/ }));
    fireEvent.click(screen.getByRole("button", { name: "Import 1 preset" }));
    expect(savePreset.mock.calls[0][0]).toBe("Skirmish 2v2 (2)");
  });

  it("cannot import with no game selected", async () => {
    renderView({ game: "" });
    fireEvent.click(await screen.findByRole("checkbox", { name: /Skirmish/ }));
    expect(
      (
        screen.getByRole("button", {
          name: "Import 1 preset",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("removes a record only after asking, and reads nothing else from the write", async () => {
    renderView();
    await screen.findByText("Skirmish 2v2");
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Skirmish 2v2 from Chobby" }),
    );
    expect(write).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(write).toHaveBeenCalledWith({
        path: FILE,
        edits: [{ op: "remove", name: "Skirmish 2v2" }],
      }),
    );
    await waitFor(() => expect(screen.queryByText("Skirmish 2v2")).toBeNull());
    expect(screen.getByText("Multiplayer coop")).toBeTruthy();
  });

  it("stops counting a ticked record once it is removed", async () => {
    renderView();
    fireEvent.click(await screen.findByRole("checkbox", { name: /Skirmish/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Skirmish 2v2 from Chobby" }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    });

    const button = screen.getByRole("button", { name: /^Import/ });
    expect(button.textContent?.trim()).toBe("Import");
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("writes a preset in as a record without Multiplayer Battle Settings", async () => {
    stored.push(mine("a", "Mine"));
    renderView();
    await screen.findByText("Skirmish 2v2");
    fireEvent.click(screen.getByRole("combobox", { name: "Preset to write" }));
    fireEvent.click(screen.getByRole("option", { name: "Mine" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Write" }));
    });

    const { edits } = write.mock.calls[0][0];
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({ op: "set", name: "Mine" });
    expect(edits[0].record).toMatchObject({
      Map: "Some Map",
      "Start Boxes": [],
    });
    expect(edits[0].record).not.toHaveProperty("Multiplayer Battle Settings");
  });

  it("asks before writing over a record with the same name", async () => {
    stored.push(mine("a", "Skirmish 2v2"));
    renderView();
    await screen.findByText("Multiplayer coop");
    fireEvent.click(screen.getByRole("combobox", { name: "Preset to write" }));
    fireEvent.click(screen.getByRole("option", { name: "Skirmish 2v2" }));
    fireEvent.click(screen.getByRole("button", { name: "Write" }));

    expect(write).not.toHaveBeenCalled();
    expect(
      screen.getByText('"Skirmish 2v2" is already in Chobby.'),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    });
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("reports a file Chobby could not decode and offers nothing to write over it", async () => {
    read.mockRejectedValue(
      "optionsPresets.json is not valid JSON: Unexpected end",
    );
    stored.push(mine("a", "Mine"));
    renderView();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("not valid JSON");
    expect(
      (screen.getByRole("button", { name: "Write" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(write).not.toHaveBeenCalled();
  });

  it("changes nothing while a game is running", async () => {
    stored.push(mine("a", "Mine"));
    renderView({ disabled: true });
    await screen.findByText("Skirmish 2v2");
    for (const button of [
      screen.getByRole("button", { name: "Write" }),
      screen.getByRole("button", { name: "Remove Skirmish 2v2 from Chobby" }),
      screen.getByRole("button", { name: "Import" }),
    ])
      expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByRole("checkbox", { name: /Skirmish/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("shows the error when the write itself is refused, and keeps the list", async () => {
    write.mockRejectedValue(
      "a game is running, so optionsPresets.json is left alone",
    );
    renderView();
    await screen.findByText("Skirmish 2v2");
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Skirmish 2v2 from Chobby" }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "a game is running",
    );
    expect(screen.getByText("Skirmish 2v2")).toBeTruthy();
  });
});

describe("while the game's factions and AIs are not known", () => {
  const importButton = () =>
    screen.getByRole("button", { name: /^Import( 1 preset)?$/ });

  it("waits for both reads before importing or writing", async () => {
    aiRead.mockReturnValue({ ais: [], loaded: false, failed: false });
    infoRead.mockReturnValue({ info: null, status: "loading" });
    stored.push(mine("a", "Mine"));
    renderView({ resolved: true });
    fireEvent.click(await screen.findByRole("checkbox", { name: /Skirmish/ }));
    expect((importButton() as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("combobox", { name: "Preset to write" }));
    fireEvent.click(screen.getByRole("option", { name: "Mine" }));
    expect(
      (screen.getByRole("button", { name: "Write" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("does not convert when a read failed, and says so", async () => {
    aiRead.mockReturnValue({ ais: [], loaded: true, failed: true });
    renderView({ resolved: true });
    fireEvent.click(await screen.findByRole("checkbox", { name: /Skirmish/ }));
    expect((importButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain(
      "Could not read this game's factions and AIs",
    );
  });

  it("imports once both have arrived", async () => {
    renderView({ resolved: true });
    fireEvent.click(await screen.findByRole("checkbox", { name: /Skirmish/ }));
    expect((importButton() as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("a preset written from another game", () => {
  const botPreset = (id: string, game: string): SkirmishPreset => ({
    ...mine(id, "Theirs"),
    gameName: game,
    participants: [
      {
        id: "b",
        kind: "ai",
        name: "AI 1",
        ai: { shortName: "BARb", kind: "native" },
        side: "Cortex",
        color: [1, 0, 0],
        allyTeam: 1,
        spectator: false,
      },
    ],
  });

  const writeIt = async () => {
    // The list is disabled until the file has been read.
    await screen.findByText("Skirmish 2v2");
    fireEvent.click(screen.getByRole("combobox", { name: "Preset to write" }));
    fireEvent.click(screen.getByRole("option", { name: "Theirs" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Write" }));
    });
    return write.mock.calls[0][0].edits[0].record.Bots["AI 1"];
  };

  it("gets no side, because the selected game's list is not its own", async () => {
    stored.push(botPreset("t", "Some other game"));
    renderView();
    expect(await writeIt()).not.toHaveProperty("side");
  });

  it("gets its side from the selected game's list when it is that game's", async () => {
    stored.push(botPreset("t", "BAR test"));
    renderView();
    expect((await writeIt()).side).toBe(1);
  });
});

describe("switching between two files", () => {
  const A = "/a/optionsPresets.json";
  const B = "/b/optionsPresets.json";

  it("shows no record of the old file while the new one loads, and ignores a late reply", async () => {
    let answerB: (v: { json: string }) => void = () => {};
    read.mockImplementation(({ path }: { path: string }) =>
      path === A
        ? Promise.resolve(asFile({ "From A": {} }))
        : new Promise((resolve) => {
            answerB = resolve;
          }),
    );
    renderView({ files: [A, B] });
    expect(await screen.findByText("From A")).toBeTruthy();

    fireEvent.click(screen.getByRole("combobox", { name: "Chobby file" }));
    fireEvent.click(screen.getByRole("option", { name: "/b" }));

    // File B has not answered, so file A's record must not be on offer.
    expect(screen.queryByText("From A")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Remove From A from Chobby" }),
    ).toBeNull();

    await act(async () => answerB(asFile({ "From B": {} })));
    expect(await screen.findByText("From B")).toBeTruthy();
    expect(screen.queryByText("From A")).toBeNull();
  });

  it("changes the file that was shown when the edit began, whichever is shown by the time it ends", async () => {
    read.mockImplementation(({ path }: { path: string }) =>
      Promise.resolve(asFile(path === A ? { "From A": {} } : { "From B": {} })),
    );
    renderView({ files: [A, B] });
    await screen.findByText("From A");
    fireEvent.click(
      screen.getByRole("button", { name: "Remove From A from Chobby" }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    });
    expect(write.mock.calls[0][0].path).toBe(A);
  });
});
