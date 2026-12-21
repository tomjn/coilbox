// @vitest-environment happy-dom
/**
 * The New operation page (issue #6369): which sources, modes and fields it
 * offers, and what Begin does. The setup rules behind the fields are tested
 * with them in `ConquestGenerate*.dom.test.tsx` and `WarpathSetup*.dom.test.tsx`.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  maps: [] as Record<string, unknown>[],
  onlyOwnMaps: [] as string[],
  profile: {} as Record<string, unknown>,
  saveState: vi.fn(async (_id: string, _state: unknown) => {}),
  saveRun: vi.fn(async (_id: string, _run: unknown) => {}),
  saved: [] as { id: string; json: string }[],
  capture: vi.fn(async () => new Blob(["x"], { type: "image/jpeg" })),
  pictures: [] as { key: string; image: string }[],
}));

vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  useDrawer: () => ({ open: vi.fn(), close: vi.fn() }),
  useSetting: (_key: string, fallback: unknown) => [fallback, () => {}],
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
vi.mock("@/play/pages/components/GamePickerButton", async () =>
  (await import("./newOperationTestStubs")).gamePicker(),
);
// The backdrop reads the game's banner, which these tests are not about.
vi.mock("@/campaign/pages/components/StageBackdrop", () => ({
  StageBackdrop: () => null,
}));
vi.mock("@/operations/useOperationArt", () => ({
  useGameArt: () => undefined,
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
      games: [
        {
          name: "Cool Game v1",
          info: { shortname: "CG", version: "v1" },
          primaryArchive: { name: "Cool Game v1" },
        },
      ],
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
vi.mock("../../content/mapEligibility", () => ({
  useMapEligibility: () => ({ eligible: (m: unknown[]) => m }),
}));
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
vi.mock("../../conquest/conquests", () => ({
  refreshGalaxies: vi.fn(),
  useConquestState: () => ({ saveFor: h.saveState }),
}));
vi.mock("../../profile/profile", async (orig) => ({
  ...(await orig<typeof import("../../profile/profile")>()),
  getProfile: () => h.profile,
}));
vi.mock("../../conquest/handmade/useHandmadeMaps", () => ({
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
    loading: false,
    facts: { maps: h.maps, onlyOwnMaps: h.onlyOwnMaps },
    error: undefined,
  }),
}));
vi.mock("../../conquest/bindings", () => ({
  conquestDelete: vi.fn(),
  conquestSave: vi.fn(async (args: { id: string; json: string }) => {
    h.saved.push(args);
  }),
  operationPictureSave: vi.fn(async (args: { key: string; image: string }) => {
    h.pictures.push(args);
  }),
  operationPictureRead: vi.fn(async () => ({ picture: null })),
  operationPictureDelete: vi.fn(async () => {}),
}));
vi.mock("@/factions/logos", () => ({
  useFactionLogo: () => null,
  useFactionLogos: () => ({}),
}));
vi.mock("../../conquest/useUnlocks", () => ({
  useConquestUnlocks: () => ({ unlocks: {}, award: vi.fn() }),
  useAwardFinishedConquest: () => {},
}));
vi.mock("../../runlite/runs", async () => {
  const { emptyMeta } = await import("../../runlite/model");
  return {
    useRuns: () => ({ saveRun: h.saveRun }),
    useRunMeta: () => ({ meta: emptyMeta, loading: false, error: null }),
  };
});
vi.mock("../../conquest/mapEditor/NewMapForm", () => ({
  NewMapForm: () => null,
}));
vi.mock("@/campaign/pages/components/StartingUnits", () => ({
  StartingUnits: () => null,
}));
// The previews need WebGL. The conquest one hands over a way to take a picture,
// as the real view does.
vi.mock("./components/newOperation/ConquestPreview", () => ({
  ConquestPreview: ({
    captureRef,
  }: {
    captureRef: (c: { capture: typeof h.capture } | null) => void;
  }) => {
    useEffect(() => {
      captureRef({ capture: h.capture });
      return () => captureRef(null);
    }, [captureRef]);
    return null;
  },
}));
vi.mock("./components/newOperation/WarpathPreview", () => ({
  WarpathPreview: ({
    captureRef,
  }: {
    captureRef: (c: { capture: typeof h.capture } | null) => void;
  }) => {
    useEffect(() => {
      captureRef({ capture: h.capture });
      return () => captureRef(null);
    }, [captureRef]);
    return null;
  },
}));

import NewOperationPage from "./NewOperationPage";

const GAME = "Cool Game v1";

function show(search = "") {
  return render(
    <MemoryRouter initialEntries={[`/operations/new${search}`]}>
      <Routes>
        <Route path="/operations/new" element={<NewOperationPage />} />
        <Route
          path="/operations/conquest/:id"
          element={<p>The conquest opened</p>}
        />
        <Route
          path="/operations/warpath/:runId"
          element={<p>The run opened</p>}
        />
        <Route path="*" element={<p>Somewhere else</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const press = (name: RegExp | string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const has = (name: RegExp | string) =>
  screen.queryByRole("button", { name }) !== null;

const handmade = (more: Record<string, unknown> = {}) => ({
  id: "two-shores",
  title: "Two Shores",
  game: { shortname: "CG" },
  source: "imported",
  kind: "land",
  warpath: true,
  conquest: true,
  ...more,
});

beforeEach(() => {
  h.maps = [];
  h.onlyOwnMaps = [];
  h.profile = {};
  h.saved = [];
  h.pictures = [];
  h.saveState.mockReset();
  h.saveState.mockResolvedValue(undefined);
  h.saveRun.mockReset();
  h.saveRun.mockResolvedValue(undefined);
  h.capture.mockClear();
});
afterEach(cleanup);

describe("New operation: modes", () => {
  it("asks which mode when both are offered, and opens no options until one is chosen", () => {
    show();
    expect(has(/Conquest/)).toBe(true);
    expect(has(/Warpath/)).toBe(true);
    expect(screen.queryByRole("button", { name: /Begin/ })).toBeNull();
  });

  it("takes the mode from the address", () => {
    show("?mode=warpath");
    expect(
      screen
        .getByRole("button", { name: /Warpath/ })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("does not ask when a distribution hides one mode", () => {
    h.profile = { hide: ["runlite.list"] };
    show();
    expect(screen.queryByRole("group", { name: "Mode" })).toBeNull();
    expect(has(/Warpath/)).toBe(false);
    // With one source left as well, the options are already there.
    expect(
      screen.getByRole("button", { name: /Generate a world/ }),
    ).toBeTruthy();
  });
});

describe("New operation: sources", () => {
  it("skips the choice when there is one source", () => {
    h.profile = { hide: ["runlite.list", "conquest.mapEditor"] };
    show();
    expect(has(/Generate a world/)).toBe(false);
    expect(screen.getByRole("button", { name: "Begin conquest" })).toBeTruthy();
  });

  it("offers Draw a map unless the profile hides the map editor", () => {
    show("?mode=conquest");
    expect(has(/Draw a map/)).toBe(true);
    cleanup();
    h.profile = { hide: ["conquest.mapEditor"] };
    show("?mode=conquest");
    expect(has(/Draw a map/)).toBe(false);
  });

  it("offers Play a map only when the game has a map, and Generate a world unless it wants its own", () => {
    show("?mode=conquest");
    expect(has(/Play a map/)).toBe(false);
    expect(has(/Generate a world/)).toBe(true);
    cleanup();
    h.maps = [handmade()];
    h.onlyOwnMaps = [GAME];
    show("?mode=conquest");
    expect(has(/Play a map/)).toBe(true);
    expect(has(/Generate a world/)).toBe(false);
  });

  it("goes straight to the map named in the address", () => {
    h.maps = [handmade()];
    show("?map=two-shores&mode=warpath");
    expect(
      screen
        .getByRole("button", { name: "Two Shores" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    // The map sets the length, and the run begins on it.
    expect(screen.queryByText("Length")).toBeNull();
    expect(screen.getByRole("button", { name: "Begin warpath" })).toBeTruthy();
  });

  it("plays a map in a conquest by opening it, where the faction is asked as before", () => {
    h.maps = [handmade()];
    show("?mode=conquest");
    press(/Play a map/);
    press("Two Shores");
    press("Open map");
    expect(screen.getByText("The conquest opened")).toBeTruthy();
  });

  it("offers a map that is not for Conquest, and does not let it be chosen", () => {
    h.maps = [handmade({ conquest: false })];
    show("?mode=conquest");
    press(/Play a map/);
    expect(
      (screen.getByRole("button", { name: "Two Shores" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

describe("New operation: the options", () => {
  /** The words that name each field, which every option the drawer had. */
  const text = () => document.body.textContent ?? "";

  it("has every field the Generate a map drawer had, and the three asked on the map", () => {
    show("?mode=conquest");
    press(/Generate a world/);
    press("More options");
    for (const label of [
      "Map style",
      "Shape",
      "Map size",
      "Opposition",
      "Threat level",
      "Start position",
      "Starting territory",
      "Fog of war",
      "Seed",
      "Play as",
    ]) {
      expect(text(), label).toContain(label);
    }
    expect(screen.getByRole("button", { name: "Reroll seed" })).toBeTruthy();
  });

  it("has every field the New warpath drawer had, and a Seed", () => {
    show("?mode=warpath");
    press(/Generate a world/);
    press("More options");
    for (const label of ["Length", "Difficulty", "Map style", "Seed"]) {
      expect(text(), label).toContain(label);
    }
    expect(screen.getByRole("button", { name: "Reroll seed" })).toBeTruthy();
  });

  it("shows the threat level and the centre start locked", () => {
    show("?mode=conquest");
    press(/Generate a world/);
    press("More options");
    expect(
      (screen.getByRole("radio", { name: /Level 1/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("radio", { name: /Centre/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("keeps Start position, Starting territory and Units under More options, closed at first", () => {
    show("?mode=conquest");
    press(/Generate a world/);
    expect(screen.queryByText("Starting territory")).toBeNull();
    press("More options");
    expect(screen.getByText("Starting territory")).toBeTruthy();
  });
});

describe("New operation: Begin a conquest", () => {
  const begin = async () => {
    await act(async () => {
      press("Begin conquest");
    });
  };

  it("saves the map, starts the conquest on it and opens it, so the map shows no setup panel", async () => {
    show("?mode=conquest");
    press(/Generate a world/);
    await begin();
    await screen.findByText("The conquest opened");
    expect(h.saved).toHaveLength(1);
    const id = h.saved[0].id;
    expect(id).toMatch(/^generated-/);
    expect(JSON.parse(h.saved[0].json).id).toBe(id);
    // The map page asks for a faction and side only when the map has no state.
    expect(h.saveState).toHaveBeenCalledTimes(1);
    const [savedId, state] = h.saveState.mock.calls[0] as [
      string,
      { status: string; playerFactionId: string },
    ];
    expect(savedId).toBe(id);
    expect(state.status).toBe("active");
    expect(state.playerFactionId).toBe(
      JSON.parse(h.saved[0].json).playerFactionId,
    );
  });

  it("starts as the faction picked under Play as", async () => {
    show("?mode=conquest");
    press(/Generate a world/);
    // The map choices are radios too, and only the factions are not pictures.
    const others = screen
      .getAllByRole("radio")
      .filter((r) => !r.closest('[data-slot="radio-group"]'))
      .filter((r) => r.getAttribute("aria-checked") === "false");
    const other = others.find(
      (r) => !/Level|Edge|Centre/.test(r.textContent ?? ""),
    );
    if (!other) throw new Error("no second faction to pick");
    fireEvent.click(other);
    await begin();
    await screen.findByText("The conquest opened");
    const state = h.saveState.mock.calls[0][1] as unknown as {
      playerFactionId: string;
    };
    expect(state.playerFactionId).not.toBe(
      JSON.parse(h.saved[0].json).playerFactionId,
    );
  });

  it("keeps the player on the page, and says the map was saved, when the conquest cannot be started", async () => {
    h.saveState.mockRejectedValue(new Error("disk full"));
    show("?mode=conquest");
    press(/Generate a world/);
    await begin();
    await screen.findByText(
      /The map was saved, but the conquest was not started\. .*disk full/,
    );
    expect(screen.queryByText("The conquest opened")).toBeNull();
    expect(h.saved).toHaveLength(1);
  });

  it("takes the picture from the preview as the operation's picture, under the id it saved", async () => {
    show("?mode=conquest");
    press(/Generate a world/);
    await begin();
    await screen.findByText("The conquest opened");
    expect(h.capture).toHaveBeenCalledTimes(1);
    // Saved before the map page opens, so its first read finds it.
    expect(h.pictures).toHaveLength(1);
    expect(h.pictures[0].key).toBe(`conquest:${h.saved[0].id}`);
  });

  it("opens the map without waiting for ever on a picture that never arrives", async () => {
    h.capture.mockImplementation(() => new Promise<Blob>(() => {}));
    show("?mode=conquest");
    press(/Generate a world/);
    await begin();
    await screen.findByText("The conquest opened", {}, { timeout: 5000 });
    expect(h.pictures).toHaveLength(0);
    h.capture.mockImplementation(
      async () => new Blob(["x"], { type: "image/jpeg" }),
    );
  }, 10000);
});

describe("New operation: Begin a warpath", () => {
  it("saves a run and opens it", async () => {
    show("?mode=warpath");
    press(/Generate a world/);
    await act(async () => {
      press("Begin warpath");
    });
    await screen.findByText("The run opened");
    expect(h.saveRun).toHaveBeenCalledTimes(1);
    const [id, run] = h.saveRun.mock.calls[0] as unknown as [
      string,
      { settings: { seed: number } },
    ];
    expect(id).toMatch(/^run-/);
    expect(run.settings.seed).toBeGreaterThan(0);
  });

  it("begins with the seed that is shown, so the same seed makes the same run", async () => {
    show("?mode=warpath");
    press(/Generate a world/);
    fireEvent.change(screen.getByLabelText("Run seed"), {
      target: { value: "4242" },
    });
    await act(async () => {
      press("Begin warpath");
    });
    await screen.findByText("The run opened");
    const run = h.saveRun.mock.calls[0][1] as unknown as {
      settings: { seed: number };
    };
    expect(run.settings.seed).toBe(4242);
  });

  it("saves the preview's picture as the run's, once the preview matches the options", async () => {
    show("?mode=warpath");
    press(/Generate a world/);
    // The run preview is built a moment after the page has been still.
    await new Promise((r) => setTimeout(r, 600));
    await act(async () => {
      press("Begin warpath");
    });
    await screen.findByText("The run opened");
    expect(h.capture).toHaveBeenCalledTimes(1);
    expect(h.pictures[0].key).toMatch(/^warpath:run-/);
  });

  it("does not keep the preview's picture while the preview is behind the options", async () => {
    show("?mode=warpath");
    press(/Generate a world/);
    await new Promise((r) => setTimeout(r, 600));
    fireEvent.change(screen.getByLabelText("Run seed"), {
      target: { value: "777" },
    });
    // Pressed inside the wait before the next preview is built.
    await act(async () => {
      press("Begin warpath");
    });
    await screen.findByText("The run opened");
    expect(h.capture).not.toHaveBeenCalled();
    expect(h.pictures).toHaveLength(0);
    // The run is still made from the options.
    const run = h.saveRun.mock.calls[0][1] as unknown as {
      settings: { seed: number };
    };
    expect(run.settings.seed).toBe(777);
  });

  it("keeps the player on the page with the reason when the run cannot be saved", async () => {
    h.saveRun.mockRejectedValue(new Error("disk full"));
    show("?mode=warpath");
    press(/Generate a world/);
    await act(async () => {
      press("Begin warpath");
    });
    await screen.findByText(/The warpath was not started\. .*disk full/);
    expect(screen.queryByText("The run opened")).toBeNull();
  });
});
