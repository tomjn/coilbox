// @vitest-environment happy-dom
/**
 * New operation, on a conquest, opens on the game it was last used with, as
 * long as that game is still installed and still offered. Without one it opens
 * on the first game in the list, as the Generate a map form always did.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "conquest.generate.lastGame";

const h = vi.hoisted(() => ({
  installed: [] as string[],
  onlyOwnMaps: [] as string[],
  maps: [] as { id: string; game: { shortname: string } }[],
  preset: null as string | null,
  factsLoading: false,
}));

const ALL_GAMES: Record<string, { shortname: string }> = {
  "Alpha Game v1": { shortname: "AG" },
  "Cool Game v1": { shortname: "CG" },
  "Zed Game v1": { shortname: "ZG" },
};

// The frame's `useSetting` is stood in for by the installed storage, so a
// value written by one form is read by the next, as in the app.
vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  useDrawer: () => ({ open: vi.fn(), close: vi.fn() }),
  useSetting: (key: string, fallback: unknown) => [
    readStoredSetting(key, fallback),
    (next: unknown) => storage.set(key, JSON.stringify(next)),
  ],
}));
vi.mock("@/components/OptionSelect", () => ({
  OptionSelect: ({
    value,
    onValueChange,
    options,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    options: { value: string; label: string }[];
  }) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("../../content/config", () => ({
  useUnitsyncGameHeaders: () => ({ headers: new Map() }),
  useUnitsyncGameInfo: () => ({ info: null, loading: false }),
  useUnitsyncUnitDataset: () => ({
    dataset: null,
    status: "ok",
    loading: false,
  }),
  useUnitsyncScan: () => ({
    data: {
      games: h.installed.map((name) => ({
        name,
        info: { shortname: ALL_GAMES[name].shortname, version: "v1" },
        primaryArchive: { name },
      })),
      maps: [{ name: "Comet Catcher Remake", width: 16, height: 16 }],
      errors: [],
    },
    error: null,
    loading: false,
    cancelled: false,
    unvouched: null,
    run: vi.fn(),
    cancel: vi.fn(),
  }),
}));
vi.mock("../../content/branding", () => ({
  resolveBranding: () => null,
  useBrandingCatalog: () => [],
}));
vi.mock("../../content/mapEligibility", () => {
  const eligible = (m: unknown[]) => m;
  return { useMapEligibility: () => ({ eligible }) };
});
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/engine", dataDir: "/data" },
  }),
  useSkirmishAis: () => ({
    ais: [{ shortName: "NullAI", version: "1", name: "NullAI" }],
    loading: false,
    loaded: true,
  }),
}));
vi.mock("../conquests", () => ({
  refreshGalaxies: vi.fn(),
  useConquestState: () => ({ saveFor: vi.fn(async () => {}) }),
}));
vi.mock("../../profile/profile", async (orig) => ({
  ...(await orig<typeof import("../../profile/profile")>()),
  getProfile: () => ({}),
}));
vi.mock("../handmade/useHandmadeMaps", () => ({
  refreshHandmadeMaps: vi.fn(),
  useHandmadeMaps: () => ({
    maps: h.maps,
    unreadable: [],
    onlyOwnMaps: h.onlyOwnMaps,
    loading: false,
    savedLoading: false,
    error: null,
  }),
  useGameMapFacts: () => ({
    loading: h.factsLoading,
    facts: { maps: h.maps, onlyOwnMaps: h.onlyOwnMaps },
    error: undefined,
  }),
}));
vi.mock("../bindings", () => ({
  conquestDelete: vi.fn(),
  conquestSave: vi.fn(async () => {}),
}));
vi.mock("@/factions/logos", () => ({
  useFactionLogo: () => null,
  useFactionLogos: () => ({}),
}));
vi.mock("../useUnlocks", () => {
  const unlocks = {};
  return {
    useConquestUnlocks: () => ({ unlocks, award: vi.fn() }),
    useAwardFinishedConquest: () => {},
  };
});

import {
  installSettingsStorage,
  memorySettingsStorage,
  readStoredSetting,
} from "../../lib/storedSetting";

vi.mock("@/play/pages/components/GamePickerButton", async () =>
  (await import("../../operations/pages/newOperationTestStubs")).gamePicker(),
);
// The backdrop reads the game's banner, which these tests are not about.
vi.mock("@/campaign/pages/components/StageBackdrop", () => ({
  StageBackdrop: () => null,
}));
vi.mock("@/operations/useOperationArt", () => ({
  useGameArt: () => undefined,
}));
// The previews need WebGL, and the forms of other sources are not under test.
vi.mock(
  "../../operations/pages/components/newOperation/ConquestPreview",
  () => ({
    ConquestPreview: () => null,
  }),
);
vi.mock(
  "../../operations/pages/components/newOperation/WarpathPreview",
  () => ({
    WarpathPreview: () => null,
  }),
);
vi.mock("../mapEditor/NewMapForm", () => ({ NewMapForm: () => null }));
vi.mock("@/campaign/pages/components/StartingUnits", () => ({
  StartingUnits: () => null,
}));
vi.mock("../../runlite/runs", async () =>
  (await import("../../operations/pages/newOperationTestStubs")).runsModule(),
);

import NewOperationPage from "../../operations/pages/NewOperationPage";

let storage = memorySettingsStorage();

function openForm() {
  cleanup();
  const game = h.preset ? `&game=${encodeURIComponent(h.preset)}` : "";
  render(
    <MemoryRouter initialEntries={[`/operations/new?mode=conquest${game}`]}>
      <Address />
      <NewOperationPage />
    </MemoryRouter>,
  );
}

function Address() {
  const { search } = useLocation();
  return <output data-testid="search">{search}</output>;
}

/** The game the switcher has pressed. */
const chosenGame = () =>
  screen
    .getAllByRole("button", { pressed: true })
    .map((b) => b.textContent ?? "")
    .find((t) => t.startsWith("Pick "))
    ?.slice("Pick ".length);

/** Press a game's chip. */
function pickGame(name: string) {
  fireEvent.click(screen.getByRole("button", { name: `Pick ${name}` }));
}

beforeEach(() => {
  storage = memorySettingsStorage();
  installSettingsStorage(storage);
  h.installed = ["Alpha Game v1", "Cool Game v1"];
  h.onlyOwnMaps = [];
  h.maps = [];
  h.preset = null;
  h.factsLoading = false;
});
afterEach(cleanup);

describe("New operation: the last game of a conquest", () => {
  it("opens on the first game when nothing is remembered", () => {
    openForm();
    expect(chosenGame()).toBe("Alpha Game v1");
    expect(storage.get(KEY)).toBeNull();
  });

  it("remembers the game the player picks and opens on it next time", () => {
    openForm();
    pickGame("Cool Game v1");
    expect(storage.get(KEY)).toContain("cg|");
    openForm();
    expect(chosenGame()).toBe("Cool Game v1");
  });

  it("falls back to the first game when the remembered one is not installed", () => {
    openForm();
    pickGame("Cool Game v1");
    h.installed = ["Alpha Game v1", "Zed Game v1"];
    openForm();
    expect(chosenGame()).toBe("Alpha Game v1");
  });

  it("shows the game switcher, usable, before any game's maps are known", () => {
    h.factsLoading = true;
    openForm();
    expect(chosenGame()).toBe("Alpha Game v1");
    pickGame("Cool Game v1");
    expect(chosenGame()).toBe("Cool Game v1");
    expect(
      screen.getByText("Checking which maps this game carries…"),
    ).toBeTruthy();
  });

  it("opens on the remembered game even when it asks for its own maps only, and offers its maps instead of Generate a world", () => {
    openForm();
    pickGame("Cool Game v1");
    // Whether a game asks for its own maps only is read for the selected game
    // alone, so the game is offered and its sources follow from it.
    h.onlyOwnMaps = ["Cool Game v1"];
    h.maps = [{ id: "cool-map", game: { shortname: "CG" } }];
    openForm();
    expect(chosenGame()).toBe("Cool Game v1");
    expect(
      screen.queryByRole("button", { name: /Generate a world/ }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: /Play a map/ })).toBeTruthy();
    // Another game can still be picked, and generates.
    pickGame("Alpha Game v1");
    expect(chosenGame()).toBe("Alpha Game v1");
    expect(
      screen.getByRole("button", { name: /Generate a world/ }),
    ).toBeTruthy();
  });

  it("writes the chosen game into the address, so a reload opens on it", () => {
    openForm();
    pickGame("Cool Game v1");
    expect(screen.getByTestId("search").textContent).toContain(
      "game=Cool+Game+v1",
    );
  });

  it("prefers a game named by the caller over the remembered one", () => {
    openForm();
    pickGame("Cool Game v1");
    h.preset = "Alpha Game v1";
    openForm();
    expect(chosenGame()).toBe("Alpha Game v1");
  });

  it("remembers the game a map was created for, even when it was never picked", async () => {
    h.preset = "Cool Game v1";
    openForm();
    expect(storage.get(KEY)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Generate a world/ }));
    fireEvent.click(screen.getByRole("button", { name: "Begin conquest" }));
    await waitFor(() => expect(storage.get(KEY)).not.toBeNull());
    h.preset = null;
    openForm();
    expect(chosenGame()).toBe("Cool Game v1");
  });
});
