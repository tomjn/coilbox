// @vitest-environment happy-dom
/**
 * A save made in the game that just ended shows its time played without
 * Refresh (issue #6402). The real provider, list hook and page run together,
 * with Rust's answers stood in for. The record of the game's saves is written
 * after the run clears, so the page's first re-read can come before it.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SaveFile } from "../../content/bindings";
import type { SaveRecord } from "../bindings";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}

function defer<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const h = vi.hoisted(() => ({
  records: [] as unknown[],
  exit: null as unknown,
  write: null as unknown,
}));

vi.mock("@/content/contentState", () => ({
  useContentState: () => ({ state: { roots: [{ path: "/d" }] } }),
  refreshContentState: vi.fn(async () => {
    throw new Error("not read in these tests");
  }),
}));
vi.mock("../bindings", async (importActual) => ({
  ...(await importActual<object>()),
  playStatus: async () => ({ runs: [] as string[] }),
  playCancel: async () => ({ cancelled: true }),
  playSaveRecords: async () => ({ records: [...h.records] }),
  playLaunchSave: () => {
    (h.exit as Deferred<unknown>) = defer();
    return (h.exit as Deferred<unknown>).promise;
  },
  playRecordSaves: () => {
    (h.write as Deferred<unknown>) = defer();
    return (h.write as Deferred<unknown>).promise;
  },
}));
vi.mock("../../content/bindings", async (importActual) => ({
  ...(await importActual<object>()),
  contentListSaves: async () => ({ saves: [save] }),
  contentWidgetStatus: async () => ({
    installed: true,
    current: true,
    files: [],
    stale: [],
  }),
}));
vi.mock("../engineVersion", () => ({
  installedEngineVersion: async () => "2026.11.08",
}));
vi.mock("../useCrashTriage", () => ({
  useCrashTriage: () => ({
    triage: null,
    open: false,
    setOpen: () => {},
    inspect: async () => {},
  }),
}));
vi.mock("../pages/components/CrashDrawer", () => ({ CrashDrawer: () => null }));
vi.mock("../LaunchContentProvider", () => ({
  LaunchContentProvider: ({ children }: { children: React.ReactNode }) =>
    children,
  useLaunchContent: () => ({ ensureContent: async () => true }),
}));
vi.mock("../../multiplayer/bindings", () => ({
  mpRelayTraffic: async () => ({ relaying: false }),
}));
vi.mock("../../notify/notify", () => ({ notify: async () => {} }));
vi.mock("../config", () => {
  const target = {
    enginePath: "/d/e",
    executable: "/d/e/spring",
    dataDir: "/d",
    engineVersion: "2026.11.08",
    syncVersion: "2026.11.08",
  };
  return {
    usePreferredTarget: () => ({
      target,
      targets: [target],
      loading: false,
      refresh: async () => {},
    }),
  };
});
vi.mock("../useEngineConfirmation", () => ({
  useEngineConfirmation: (_requirements: unknown, targets: unknown) => ({
    conclusion: null,
    confirming: false,
    targets,
    reading: undefined,
  }),
}));
vi.mock("../../content/useResolveContent", () => ({
  useResolveContent: () => ({ loading: false, canDownload: () => true }),
}));
vi.mock("../../downloads/config", () => ({
  useWriteRoot: () => ({ loading: false, path: "/w" }),
}));
vi.mock("../../downloads/DownloadQueueProvider", () => ({
  useDownloadComplete: () => {},
}));
vi.mock("../../content/config", () => ({
  useUnitsyncScan: () => ({
    data: {
      games: [{ name: "Metal Factions v2.58", primaryArchive: { name: "a" } }],
      maps: [{ name: "Tumult" }],
    },
  }),
}));
vi.mock("../../factions/logos", () => ({ useFactionLogo: () => undefined }));
vi.mock("../../general/display", () => ({ useReduceMotion: () => true }));
vi.mock("./components/saves/useSavePicture", () => ({
  useSavePicture: () => ({ url: "map.png", map: true }),
}));
vi.mock("./components/saves/SaveBackdrop", () => ({
  SaveBackdrop: () => null,
}));
vi.mock("@/components/GameIcon", () => ({ GameIcon: () => null }));

import { PlayProvider } from "../PlayProvider";
import SavegamesPage from "./SavegamesPage";

const save: SaveFile = {
  filename: "a.ssf",
  path: "/d/Saves/a.ssf",
  sizeBytes: 100,
  modifiedMs: 1000,
  mapName: "Tumult",
  gameType: "Metal Factions v2.58",
  format: "ssf",
  engineVersion: "2026.11.08",
  sides: [{ name: "Tom", ai: false, team: 0, allyTeam: 0, side: "Loz" }],
  youTeam: 0,
};

const record: SaveRecord = {
  path: save.path,
  sizeBytes: save.sizeBytes,
  modifiedMs: save.modifiedMs,
  seconds: 2400,
  matchId: "run:a",
  kind: "skirmish",
  screen: "/play/skirmish",
  engineVersion: "2026.11.08",
};

const exit = () => h.exit as Deferred<unknown>;
const write = () => h.write as Deferred<unknown>;

/** Resume the save and end the game, which clears the run. */
async function playAndExit() {
  render(
    <MemoryRouter initialEntries={["/play/savegames"]}>
      <PlayProvider>
        <Routes>
          <Route path="/play/savegames" element={<SavegamesPage />} />
        </Routes>
      </PlayProvider>
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
  await waitFor(() => expect(h.exit).not.toBeNull());
  exit().resolve({ exitCode: 0, signal: null });
  // The record write has been asked for, so the run has ended.
  await waitFor(() => expect(h.write).not.toBeNull());
}

beforeEach(() => {
  h.records = [];
  h.exit = null;
  h.write = null;
  (
    globalThis as unknown as { window: Record<string, unknown> }
  ).window.__TAURI_INTERNALS__ = { transformCallback: (cb: unknown) => cb };
});
afterEach(cleanup);

describe("a save made in the game that just ended", () => {
  it("shows its time played once the record write settles, with no Refresh", async () => {
    await playAndExit();
    // The re-read for the game ending came before the record was written.
    expect(
      await screen.findByRole("button", { name: "Tumult, Loz" }),
    ).toBeTruthy();

    h.records = [record];
    write().resolve({ recorded: 1 });

    expect(
      await screen.findByRole("button", { name: "Tumult, Loz, 40 min" }),
    ).toBeTruthy();
  });

  it("still shows the save, with no time and no error, when the record write fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await playAndExit();
    write().reject(new Error("disk full"));

    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Tumult, Loz" })).toBeTruthy();
    expect(screen.queryByText(/disk full|Engine exited/)).toBeNull();
    warn.mockRestore();
  });
});
