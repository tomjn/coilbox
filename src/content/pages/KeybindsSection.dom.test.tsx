// @vitest-environment happy-dom
/**
 * The keymap editor's game picker when the scan failed. The picker is disabled
 * because there are no games, and the page has to say that the scan failed
 * rather than leave a dead picker.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SavedKeymap } from "../keymap";

const REASON = "no space left on device";

const h = vi.hoisted(() => ({
  scan: { data: null as unknown, error: null as string | null, loading: false },
  offered: [] as { name: string }[],
  file: { data: null as unknown, error: null as string | null },
  code: null as string | null,
  findingFile: false,
  configDir: undefined as string | undefined,
  gameFileLoading: false,
  gameFile: null as unknown,
  write: vi.fn(async (_: string) => null),
}));

vi.mock("../config", () => ({
  useScanTargetSelection: () => ({
    targets: [{ enginePath: "/engine", rootPath: "/data" }],
    selected: { enginePath: "/engine", rootPath: "/data" },
    selectedKey: "k",
    setSelectedKey: vi.fn(),
    loading: false,
    refresh: vi.fn(),
  }),
  useUnitsyncEngineConfig: () => ({ data: null, loading: h.findingFile }),
  useUnitsyncScan: () => ({ ...h.scan, run: vi.fn() }),
  useUnitsyncGameHeaders: () => ({ headers: {} }),
  useUnitsyncArchiveFile: () => ({
    data: h.gameFile,
    loading: h.gameFileLoading,
  }),
  useKeybinds: (configDir?: string) => {
    h.configDir = configDir;
    return { ...h.file, write: h.write };
  },
}));
vi.mock("../../deeplink/useImportParam", () => ({
  useImportParam: () => ({ code: h.code }),
}));
vi.mock("../../play/drafts", () => ({
  useSkirmishDraft: () => [{ gameName: "" }],
}));
vi.mock("../../play/pages/components/GamePickerButton", () => ({
  GamePickerField: ({ games }: { games: { name: string }[] }) => {
    h.offered = games;
    return null;
  },
}));
vi.mock("./components/BrowserToolbar", () => ({
  BrowserToolbar: () => null,
}));
vi.mock("./components/KeyboardMap", () => ({ KeyboardMap: () => null }));
vi.mock("./components/BindingList", () => ({
  BindingList: ({
    keymap,
  }: {
    keymap: { bindings: { keys: string; action: string }[] };
  }) => (
    <ul aria-label="bindings">
      {keymap.bindings.map((b) => (
        <li key={`${b.keys} ${b.action}`}>{`${b.keys} ${b.action}`}</li>
      ))}
    </ul>
  ),
}));
vi.mock("./components/KeyBindingEditor", () => ({
  KeyBindingEditor: () => null,
}));
vi.mock("./components/KeymapsPanel", () => ({
  KeymapsPanel: () => null,
  applyContainerText: (_: string, onApply: (k: SavedKeymap) => void) => {
    onApply({
      bindings: [{ keys: "q", action: "linked" }],
      fakeMeta: null,
      keysyms: [],
    });
    return null;
  },
}));

import KeybindsSection from "./KeybindsSection";

afterEach(cleanup);

function renderSection() {
  return render(
    <MemoryRouter>
      <KeybindsSection />
    </MemoryRouter>,
  );
}

describe("KeybindsSection with a failed scan", () => {
  it("gives the reason the game picker has nothing to offer", () => {
    h.scan = { data: null, error: REASON, loading: false };
    renderSection();
    expect(screen.getByText(new RegExp(REASON))).toBeTruthy();
  });

  it("shows no scan failure when the scan answered", () => {
    h.scan = {
      data: { maps: [], games: [], errors: [] },
      error: null,
      loading: false,
    };
    renderSection();
    expect(screen.queryByText(/The scan failed/)).toBeNull();
  });

  it("does not offer a game coilbox generated for itself", () => {
    const game = (name: string, archive: string) => ({
      name,
      primaryArchive: { name: archive, path: `/data/games/${archive}` },
      dependencyArchives: [],
      info: {},
    });
    h.scan = {
      data: {
        maps: [],
        errors: [],
        games: [
          game("Real Game", "realgame.sdd"),
          game("Replay playback", "coilbox-replay-playback.sdd"),
        ],
      },
      error: null,
      loading: false,
    };
    renderSection();
    expect(h.offered.map((g) => g.name)).toEqual(["Real Game"]);
  });
});

describe("KeybindsSection saving", () => {
  const save = () =>
    screen.getByRole<HTMLButtonElement>("button", {
      name: "Save to uikeys.txt",
    });

  // The linked keymap is a change, so only the state of the file can hold the
  // button back.
  it("waits until the file has been read", () => {
    h.code = "a-code";
    h.file = { data: null, error: null };
    renderSection();
    expect(save().disabled).toBe(true);
  });

  it("reads no file until the engine has said where it keeps it", () => {
    h.findingFile = true;
    renderSection();
    expect(h.configDir).toBeUndefined();
    cleanup();
    h.findingFile = false;
    renderSection();
    expect(h.configDir).toBe("/data");
  });

  it("stays off when the file could not be read", () => {
    h.code = "a-code";
    h.file = { data: null, error: "could not read uikeys.txt" };
    renderSection();
    expect(screen.getByText(/could not read uikeys.txt/)).toBeTruthy();
    expect(save().disabled).toBe(true);
  });

  // The first file has to carry the game's keys, because the engine stops
  // reading the game's own once there is one.
  it("waits for the game's keys when the player has no file", () => {
    h.code = "a-code";
    const file = { path: "/data/uikeys.txt", text: "", ours: false };
    const scan = (loading: boolean) => ({ data: null, error: null, loading });
    try {
      for (const [scanLoading, gameFileLoading] of [
        [true, false],
        [false, true],
      ] as const) {
        h.scan = scan(scanLoading);
        h.gameFileLoading = gameFileLoading;
        h.file = { data: { ...file, exists: false }, error: null };
        renderSection();
        expect(save().disabled).toBe(true);
        cleanup();

        // The player's own file does not need them.
        h.file = { data: { ...file, exists: true }, error: null };
        renderSection();
        expect(save().disabled).toBe(false);
        cleanup();
      }
    } finally {
      h.scan = scan(false);
      h.gameFileLoading = false;
    }
  });

  it("is on once there is a file to change", () => {
    h.code = "a-code";
    h.file = {
      data: { path: "/data/uikeys.txt", exists: false, text: "", ours: false },
      error: null,
    };
    renderSection();
    expect(save().disabled).toBe(false);
  });
});

describe("KeybindsSection putting back all keys", () => {
  const button = (name: string) =>
    screen.getByRole<HTMLButtonElement>("button", { name });
  const save = () => button("Save to uikeys.txt");
  const shown = () =>
    within(screen.getByRole("list", { name: "bindings" }))
      .getAllByRole("listitem")
      .map((li) => li.textContent);

  const missing = {
    kind: "binary",
    failure: "could not read member uikeys.txt",
    errors: [],
  };
  const setUp = (userText: string, gameFile: unknown) => {
    h.code = null;
    h.write.mockClear();
    h.scan = {
      data: {
        maps: [],
        errors: [],
        games: [
          {
            name: "Real Game",
            primaryArchive: { name: "real.sdd", path: "/data/games/real.sdd" },
            dependencyArchives: [],
            info: {},
          },
        ],
      },
      error: null,
      loading: false,
    };
    h.gameFile = gameFile;
    h.gameFileLoading = false;
    h.file = {
      data: {
        path: "/data/uikeys.txt",
        exists: true,
        text: userText,
        ours: true,
      },
      error: null,
    };
  };
  afterEach(() => {
    h.gameFile = null;
    h.gameFileLoading = false;
  });

  // `unbindall` leaves the engine's own "enter chat".
  it("loads the engine's when the game has no key file, and writes nothing", () => {
    setUp("unbindall\nkeyload extra.txt\nbind q mine\n", missing);
    renderSection();
    expect(shown()).toEqual(["enter chat", "q mine"]);
    expect(save().disabled).toBe(true);

    fireEvent.click(button("Put back the engine's keys"));
    expect(shown()).toContain("Any+tab toggleoverview");
    expect(shown()).not.toContain("q mine");
    expect(screen.queryByText(/extra.txt/)).toBeNull();
    expect(save().disabled).toBe(false);
    expect(button("Put back the engine's keys").disabled).toBe(true);
    expect(h.write).not.toHaveBeenCalled();

    fireEvent.click(button("Revert"));
    expect(shown()).toEqual(["enter chat", "q mine"]);
    expect(save().disabled).toBe(true);
  });

  it("loads the game's when it has a key file", () => {
    setUp("unbindall\nbind q mine\n", {
      kind: "text",
      text: "unbindall\nbind w theirs\n",
      errors: [],
    });
    renderSection();
    fireEvent.click(button("Put back the game's keys"));
    expect(shown()).toEqual(["enter chat", "w theirs"]);
    fireEvent.click(save());
    expect(h.write.mock.calls[0][0]).toContain("w  theirs");
    expect(h.write.mock.calls[0][0]).not.toContain("mine");
  });

  it("is off once the file holds those keys", async () => {
    setUp("unbindall\nbind q mine\n", missing);
    renderSection();
    fireEvent.click(button("Put back the engine's keys"));
    fireEvent.click(save());
    const written = h.write.mock.calls[0][0];
    cleanup();
    setUp(written, missing);
    renderSection();
    expect(button("Put back the engine's keys").disabled).toBe(true);
  });

  it("waits until the game's own keys have been read", () => {
    setUp("unbindall\nbind q mine\n", null);
    h.gameFileLoading = true;
    renderSection();
    expect(button("Put back the engine's keys").disabled).toBe(true);
    cleanup();
    // A read that failed outright says nothing about the game's keys.
    h.gameFileLoading = false;
    renderSection();
    expect(button("Put back the engine's keys").disabled).toBe(true);
  });
});
