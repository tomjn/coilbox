// @vitest-environment happy-dom

/**
 * Issue #7528. A skirmish on a map with rooms starts with the map's own metal
 * spots in a game that would scatter them, the options panel shows that value,
 * and the saved setup does not hold it.
 *
 * The page is rendered for real with the same stand-ins as
 * `SkirmishPage.userWidgets.dom.test.tsx`.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigOption } from "@/content/bindings";
import type { Participant } from "../config";

type PanelProps = {
  options: ConfigOption[];
  optionValues: Record<string, string>;
  onOptionChange: (key: string, value: string | undefined) => void;
};

const GAME = {
  name: "Splinter Faction 0.2.26",
  primaryArchive: { name: "sf.sdz", path: "/data/games/sf.sdz" },
  dependencyArchives: [],
  info: {},
};
const MAP = {
  name: "Base 1",
  archives: [{ name: "Base 1", path: "/data/maps/base.sd7" }],
  info: {},
};
const OPTION = {
  key: "placementalgo",
  name: "Placement Algorithm",
  type: "list",
  default: "stratified_random",
  listItems: [
    { key: "stratified_random", name: "Stratified Random" },
    { key: "map_defined", name: "Map Defined" },
  ],
};

const h = vi.hoisted(() => ({
  launch: vi.fn(async (_kind: string, _opts: unknown) => ({ exitCode: 0 })),
  map: {} as Record<string, unknown>,
  drafts: [] as { modOptionValues?: unknown }[],
  panel: null as PanelProps | null,
}));

const person = (
  id: string,
  kind: Participant["kind"],
  ai?: Participant["ai"],
): Participant => ({
  id,
  kind,
  name: id,
  side: "",
  color: [0.9, 0.24, 0.2],
  allyTeam: kind === "you" ? 0 : 1,
  spectator: false,
  ai,
});

const SAVED = {
  participants: [
    person("p0", "you"),
    person("p1", "ai", { kind: "native", shortName: "NullAI" }),
  ],
  gameName: GAME.name,
  mapName: MAP.name,
  startPosType: 0,
  modOptionValues: {},
};

vi.mock("@picoframe/frame", async (importOriginal) => {
  const react = await import("react");
  return {
    ...(await importOriginal<object>()),
    usePersistentValue: <T,>(_key: string, initial: T) =>
      react.useState<T>(initial),
    useSetting: <T,>(key: string, initial: T) => {
      const isDraft = key === "play.skirmish";
      const [value, set] = react.useState<T>(isDraft ? (SAVED as T) : initial);
      const save = react.useCallback(
        (next: T) => {
          if (isDraft) h.drafts.push(next as object);
          set(next);
        },
        [isDraft],
      );
      return [value, save] as const;
    },
  };
});

vi.mock("@/content/bindings", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  contentWidgetStatus: async () => ({ installed: false }),
}));

vi.mock("@/content/config", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useUnitsyncScan: () => ({
    data: { games: [GAME], maps: [MAP] },
    unvouched: null,
    error: null,
    loading: false,
    cancelled: false,
    run: vi.fn(),
    cancel: vi.fn(),
  }),
  useUnitsyncThumbnails: () => ({ thumbs: new Map() }),
  useUnitsyncMapMeta: () => ({ meta: new Map() }),
  useUnitsyncMapInfo: (_engine: string, _data: string, map?: string) => ({
    info: map === MAP.name ? h.map : null,
  }),
  useUnitsyncGameHeaders: () => ({ headers: new Map() }),
  useUnitsyncGameInfo: () => ({
    info: { checksum: "1234abcd", options: [OPTION] },
    loading: false,
  }),
  useUnitsyncMinimap: () => ({
    url: null,
    startPositions: [],
    loading: false,
    env: undefined,
  }),
  useReplays: () => ({ replays: [], refresh: vi.fn() }),
  primeGameInfo: async () => ({ checksum: "1234abcd", options: [OPTION] }),
  primeMapInfo: async () => h.map,
  primeScan: async () => ({ games: [GAME], maps: [MAP] }),
}));

vi.mock("../config", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePreferredTarget: () => ({
    targets: [],
    target: {
      enginePath: "/engine",
      dataDir: "/data",
      executable: "/engine/spring",
    },
    loading: false,
    refresh: vi.fn(),
  }),
  useSkirmishAis: () => ({
    ais: [{ kind: "native", shortName: "NullAI" }],
    loaded: true,
  }),
}));

vi.mock("@/multiplayer/store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMultiplayer: () => ({ connections: new Map(), activeKey: null }),
  useProtocolServers: () => [],
}));

vi.mock("../PlayProvider", () => ({
  usePlay: () => ({
    running: false,
    relayed: false,
    cancel: vi.fn(),
    launch: h.launch,
  }),
}));

vi.mock("./components/GameSelectCard", () => ({ GameSelectCard: () => null }));
vi.mock("./components/MapCard", () => ({ MapCard: () => null }));
vi.mock("./components/ParticipantsTable", () => ({
  ParticipantsTable: () => null,
}));
vi.mock("../useAiBonusSuggestions", () => ({
  useAiBonusSuggestions: () => ({ rows: {}, all: null }),
}));
vi.mock("./components/GameOptionsPanel", () => ({
  GameOptionsPanel: (props: PanelProps) => {
    h.panel = props;
    return null;
  },
}));
vi.mock("./components/PresetsDrawer", () => ({ PresetsDrawer: () => null }));
vi.mock("./components/DebriefDrawer", () => ({ DebriefDrawer: () => null }));

import SkirmishPage from "./SkirmishPage";

beforeEach(() => {
  h.launch.mockClear();
  h.map = { options: [], hasRooms: true, hasMetal: true };
  h.drafts = [];
  h.panel = null;
});
afterEach(cleanup);

const open = () =>
  render(
    <MemoryRouter>
      <SkirmishPage />
    </MemoryRouter>,
  );

type LaunchConfig = { modOptions?: Record<string, string> };

async function launched() {
  fireEvent.click(screen.getByRole("button", { name: /Start game/ }));
  await vi.waitFor(() => expect(h.launch).toHaveBeenCalledTimes(1));
  const opts = h.launch.mock.calls[0][1] as { config: LaunchConfig };
  return opts.config.modOptions;
}

const choose = (value: string | undefined) =>
  act(() => h.panel?.onOptionChange("placementalgo", value));

/** The value the panel shows. */
const shown = () =>
  h.panel?.optionValues.placementalgo ?? h.panel?.options[0].default;

describe("SkirmishPage and the metal spots of a map with rooms", () => {
  it("starts with the map's own spots, and shows that", async () => {
    open();
    expect(shown()).toBe("map_defined");
    expect(await launched()).toEqual({ placementalgo: "map_defined" });
  });

  it("goes back to the map's spots when a choice is taken back", async () => {
    open();
    choose("stratified_random");
    expect(shown()).toBe("stratified_random");
    choose(undefined);
    expect(shown()).toBe("map_defined");
  });

  it("starts with what the player chose, though it is the game's default", async () => {
    open();
    choose("stratified_random");
    expect(await launched()).toEqual({ placementalgo: "stratified_random" });
  });

  it("does not save the value with the setup", async () => {
    open();
    await vi.waitFor(() => expect(h.drafts.length).toBeGreaterThan(0));
    expect(h.drafts.at(-1)?.modOptionValues).toEqual({});
  });

  it("starts a map without rooms as before", async () => {
    h.map = { options: [], hasRooms: false };
    open();
    expect(shown()).toBe("stratified_random");
    expect(await launched()).toBeUndefined();
  });
});
