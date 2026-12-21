// @vitest-environment happy-dom
/**
 * New operation, on Generate a world for a conquest, and its four map styles
 * (issue #3507): the order of the fields, which of them belong to the Galaxy
 * style alone, the wording for a map that is not a galaxy, and when the preview
 * is built.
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

const h = vi.hoisted(() => ({
  generated: [] as {
    id?: string;
    skin?: string;
    seed: number;
    projection?: string;
  }[],
  saved: [] as { id: string; json: string }[],
  onlyOwnMaps: [] as string[],
  maps: [] as { id: string; game: { shortname: string } }[],
  profile: {} as Record<string, unknown>,
  /** The game archives are still being searched for maps they carry. */
  searching: false,
}));

vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  useDrawer: () => ({ open: vi.fn(), close: vi.fn() }),
  // The frame's settings need its provider. The form reads a last game from them.
  useSetting: (_key: string, fallback: unknown) => [fallback, () => {}],
}));
// The registry select opens a popover, which is more than these tests need to
// drive. A native one takes the same props.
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
vi.mock("../../content/mapEligibility", () => {
  const eligible = (m: unknown[]) => m;
  return { useMapEligibility: () => ({ eligible }) };
});
vi.mock("../../play/config", () => {
  const ais = [{ shortName: "NullAI", version: "1", name: "NullAI" }];
  return {
    usePreferredTarget: () => ({
      target: { enginePath: "/engine", dataDir: "/data" },
    }),
    useSkirmishAis: () => ({ ais, loading: false, loaded: true }),
  };
});
vi.mock("../conquests", () => ({
  refreshGalaxies: vi.fn(),
  useConquestState: () => ({ saveFor: vi.fn(async () => {}) }),
}));
vi.mock("../../profile/profile", async (orig) => ({
  ...(await orig<typeof import("../../profile/profile")>()),
  getProfile: () => h.profile,
}));
vi.mock("../handmade/useHandmadeMaps", () => ({
  refreshHandmadeMaps: vi.fn(),
  useHandmadeMaps: () => ({
    maps: h.maps,
    unreadable: [],
    onlyOwnMaps: h.onlyOwnMaps,
    loading: h.searching,
    savedLoading: false,
    error: null,
  }),
  useGameMapFacts: () => ({
    loading: h.searching,
    facts: { maps: h.maps, onlyOwnMaps: h.onlyOwnMaps },
    error: undefined,
  }),
}));
vi.mock("../bindings", () => ({
  conquestDelete: vi.fn(),
  conquestSave: vi.fn(async (args: { id: string; json: string }) => {
    h.saved.push(args);
  }),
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
// The real generator, with every call written down.
vi.mock("../mapStyle", async (orig) => {
  const actual = await orig<typeof import("../mapStyle")>();
  return {
    ...actual,
    generateMap: (...args: Parameters<typeof actual.generateMap>) => {
      const [opts] = args;
      const { id, skin, seed } = opts;
      h.generated.push({
        id,
        skin,
        seed,
        ...("projection" in opts ? { projection: opts.projection } : {}),
      });
      return actual.generateMap(...args);
    },
  };
});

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

/** The page on a generated conquest, with More options open. */
function openForm() {
  render(
    <MemoryRouter
      initialEntries={["/operations/new?mode=conquest&game=Cool%20Game%20v1"]}
    >
      <NewOperationPage />
    </MemoryRouter>,
  );
  const generate = screen.queryByRole("button", { name: /Generate a world/ });
  if (generate) fireEvent.click(generate);
  const more = screen.queryByRole("button", { name: "More options" });
  if (more) fireEvent.click(more);
}

/** The select that offers `value` as one of its choices. */
function selectOffering(value: string): HTMLSelectElement {
  const found = [...document.querySelectorAll("select")].find((s) =>
    [...s.options].some((o) => o.value === value),
  );
  if (!found) throw new Error(`no select offers ${value}`);
  return found;
}

const choose = (select: HTMLSelectElement, value: string) =>
  fireEvent.change(select, { target: { value } });

const optionLabels = (select: HTMLSelectElement) =>
  [...select.options].map((o) => o.textContent);

/** The form's field headings, top to bottom. */
const headings = () =>
  [...document.querySelectorAll("span.font-medium")].map((e) =>
    e.textContent?.trim(),
  );

/** Let the wait before a land preview run out, and the preview arrive. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(1000));

beforeEach(() => {
  h.generated = [];
  h.saved = [];
  h.onlyOwnMaps = [];
  h.maps = [];
  h.profile = {};
  h.searching = false;
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("New operation, generated conquest: order and wording", () => {
  it("puts the map style first, then the seed, who you play as and More options", () => {
    openForm();
    expect(headings()).toEqual([
      "Map style",
      "Shape",
      "Map size",
      "Opposition",
      "Threat level",
      "Fog of war",
      "Seed",
      "Play as",
      "Start position",
      "Starting territory",
    ]);
    expect(optionLabels(selectOffering("territories"))).toEqual([
      "Galaxy (starfield)",
      "Theatre (flat chart)",
      "Cities (roads across generated land)",
      "Territories (provinces on generated land)",
    ]);
    expect(screen.getByLabelText("Map seed")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Begin conquest" })).toBeTruthy();
  });

  it("offers real stars and the radius for the Galaxy style only", () => {
    openForm();
    choose(selectOffering("realstars"), "realstars");
    expect(headings()).toContain("Radius from Sol");
    expect(headings()).not.toContain("Map size");

    for (const style of ["theatre", "cities", "territories"]) {
      choose(selectOffering("territories"), style);
      // The land styles also have a Planet select offering "random".
      const shape = selectOffering(style === "theatre" ? "ring" : "landlocked");
      expect(optionLabels(shape)).not.toContain(
        "Real stars (the solar neighbourhood)",
      );
      // Leaving Galaxy with real stars chosen puts the shape back.
      expect(shape.value).toBe("random");
      expect(headings()).toContain("Map size");
      expect(headings()).not.toContain("Radius from Sol");

      choose(selectOffering("territories"), "galaxy");
      choose(selectOffering("realstars"), "realstars");
    }
  });

  it("offers land shapes for the land styles and puts a galaxy shape back", () => {
    openForm();
    choose(selectOffering("spiral"), "spiral");
    choose(selectOffering("territories"), "cities");
    // The Planet select also offers "random", so find Shape by a shape.
    const shape = selectOffering("landlocked");
    expect(optionLabels(shape)).toEqual([
      "Surprise me",
      "One continent",
      "Coast",
      "Two continents",
      "Archipelago",
      "Inland sea",
      "Landlocked",
    ]);
    // Spiral is not a land shape, so the shape goes back to the default.
    expect(shape.value).toBe("random");
    // A land shape carries over between the two land styles.
    choose(shape, "archipelago");
    choose(selectOffering("territories"), "territories");
    expect(selectOffering("archipelago").value).toBe("archipelago");
    // And a land shape is not a Theatre shape.
    choose(selectOffering("territories"), "theatre");
    expect(selectOffering("random").value).toBe("random");
    expect(optionLabels(selectOffering("random"))).toContain("Spiral");
  });

  it("counts a map in the chosen style's own locations", () => {
    openForm();
    const cases = [
      ["galaxy", "systems", "system", "jumps"],
      ["theatre", "locations", "location", "moves"],
      ["cities", "cities", "city", "moves"],
      ["territories", "provinces", "province", "moves"],
    ];
    for (const [style, many, one, step] of cases) {
      choose(selectOffering("territories"), style);
      expect(optionLabels(selectOffering("18"))).toContain(
        `Medium (18 ${many})`,
      );
      expect(optionLabels(selectOffering("auto"))).toEqual([
        "Full frontier (default)",
        "Capital only",
        `Capital + 1 ${one}`,
        `Capital + 2 ${many}`,
        `Capital + 3 ${many}`,
      ]);
      expect(
        screen.getByText(
          `Hide ${many} more than two ${step} from your territory.`,
        ),
      ).toBeTruthy();
      expect(
        screen.getByText("The same seed always builds the same map."),
      ).toBeTruthy();
    }
  });
});

describe("New operation, generated conquest: a game that wants its own maps", () => {
  it("offers no generated style and offers the game's maps instead", () => {
    h.onlyOwnMaps = ["Cool Game v1"];
    h.maps = [{ id: "m", game: { shortname: "CG" } }];
    openForm();
    expect(
      screen.queryByRole("button", { name: /Generate a world/ }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: /Play a map/ })).toBeTruthy();
    expect(headings()).not.toContain("Map style");
    expect(document.querySelectorAll("select")).toHaveLength(0);
  });

  it("leaves the styles alone when another game asks for it", () => {
    h.onlyOwnMaps = ["Some Other Game v3"];
    openForm();
    expect(optionLabels(selectOffering("galaxy"))).toEqual([
      "Galaxy (starfield)",
      "Theatre (flat chart)",
      "Cities (roads across generated land)",
      "Territories (provinces on generated land)",
    ]);
  });
});

describe("New operation, generated conquest: before the selected game's maps are known", () => {
  it("shows the wait and offers no source, so no generated style is offered then taken away", () => {
    h.searching = true;
    openForm();
    expect(
      screen.getByText("Checking which maps this game carries…"),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Generate a world/ }),
    ).toBeNull();
    expect(() => selectOffering("galaxy")).toThrow();
    expect(screen.queryByRole("button", { name: "Begin conquest" })).toBeNull();
  });
});

describe("New operation, generated conquest: a profile that wants hand-made maps only", () => {
  const STYLES = [
    "Galaxy (starfield)",
    "Theatre (flat chart)",
    "Cities (roads across generated land)",
    "Territories (provinces on generated land)",
  ];

  it("offers no generated style once the game has a hand-made map", () => {
    h.profile = { onlyOwnMaps: true };
    h.maps = [{ id: "m", game: { shortname: "CG" } }];
    openForm();
    expect(
      screen.queryByRole("button", { name: /Generate a world/ }),
    ).toBeNull();
    expect(document.querySelectorAll("select")).toHaveLength(0);
  });

  it("keeps the styles when the game has no hand-made map", () => {
    h.profile = { onlyOwnMaps: true };
    openForm();
    expect(optionLabels(selectOffering("galaxy"))).toEqual(STYLES);
  });

  it("keeps the styles when the only map is for another game", () => {
    h.profile = { onlyOwnMaps: true };
    h.maps = [{ id: "m", game: { shortname: "OTHER" } }];
    openForm();
    expect(optionLabels(selectOffering("galaxy"))).toEqual(STYLES);
  });

  it("changes nothing when the key is absent, false or not a boolean", () => {
    h.maps = [{ id: "m", game: { shortname: "CG" } }];
    for (const profile of [
      {},
      { onlyOwnMaps: false },
      { onlyOwnMaps: "yes" },
    ]) {
      h.profile = profile;
      openForm();
      expect(optionLabels(selectOffering("galaxy"))).toEqual(STYLES);
      cleanup();
    }
  });
});

/** The maps built so far. A preview and the saved map are built the same way. */
const builds = () => [...h.generated];

describe("New operation, generated conquest: the preview", () => {
  it("builds a galaxy as soon as the page renders", () => {
    openForm();
    expect(builds().length).toBeGreaterThan(0);
    expect(builds().at(-1)).toMatchObject({ skin: "galaxy" });
  });

  it("builds a land preview once the page has been still, not per keystroke", async () => {
    openForm();
    choose(selectOffering("territories"), "territories");
    h.generated = [];

    // Five digits typed one after another, each inside the wait.
    const seed = screen.getByLabelText("Map seed");
    for (const value of ["4", "42", "424", "4242", "42421"]) {
      fireEvent.change(seed, { target: { value } });
      act(() => vi.advanceTimersByTime(100));
    }
    expect(builds()).toHaveLength(0);

    await settle();
    expect(builds()).toEqual([
      {
        id: expect.stringMatching(/^generated-/),
        skin: "territories",
        seed: 42421,
      },
    ]);
  });

  it("builds a globe preview when the world is Globe, so the preview is the map that opens", async () => {
    openForm();
    choose(selectOffering("territories"), "territories");
    await settle();
    h.generated = [];
    choose(selectOffering("globe"), "globe");
    await settle();
    expect(builds().at(-1)).toMatchObject({ projection: "globe" });
  });
});

describe("New operation, generated conquest: Begin and a preview that is behind", () => {
  it("is off until the land preview matches the options, so the faction and picture are the ones shown", async () => {
    openForm();
    choose(selectOffering("territories"), "cities");
    await settle();
    const begin = () =>
      screen.getByRole("button", {
        name: /Begin conquest|Building the map/,
      }) as HTMLButtonElement;
    expect(begin().textContent).toContain("Begin conquest");
    expect(begin().disabled).toBe(false);

    // A change leaves the old preview up for a moment. Begin waits for the new.
    choose(selectOffering("3"), "3");
    expect(begin().textContent).toContain("Building the map");
    expect(begin().disabled).toBe(true);
    fireEvent.click(begin());
    expect(h.saved).toHaveLength(0);

    await settle();
    expect(begin().textContent).toContain("Begin conquest");
    expect(begin().disabled).toBe(false);
  });
});

describe("New operation, generated conquest: beginning", () => {
  for (const style of ["galaxy", "theatre", "cities", "territories"]) {
    it(`saves a ${style} map as the map the preview showed`, async () => {
      openForm();
      choose(selectOffering("territories"), style);
      fireEvent.change(screen.getByLabelText("Map seed"), {
        target: { value: "31" },
      });
      await settle();
      const shown = builds().at(-1);
      vi.useRealTimers();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Begin conquest" }));
      });

      expect(h.saved).toHaveLength(1);
      const doc = JSON.parse(h.saved[0].json);
      expect(doc.generated.skin).toBe(style);
      expect(doc.generated.seed).toBe(31);
      expect(doc.theme?.skin).toBe(style === "galaxy" ? undefined : style);
      expect(Boolean(doc.terrain)).toBe(
        style === "cities" || style === "territories",
      );
      expect(doc.nodes).toHaveLength(18);
      // The preview was built under the id the map is saved under, because a
      // galaxy map's colours come from it.
      expect(shown).toEqual({ id: h.saved[0].id, skin: style, seed: 31 });
    });
  }
});

describe("New operation, generated conquest: the world (issue #5950)", () => {
  const worldSelect = () => selectOffering("globe");
  const create = async () => {
    // Begin waits for a preview that matches the options.
    await settle();
    const before = builds().length;
    vi.useRealTimers();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Begin conquest" }));
    });
    expect(h.saved).toHaveLength(1);
    return {
      doc: JSON.parse(h.saved[0].json),
      options: builds().slice(before),
    };
  };

  it("is offered for the two land styles only, flat by default", () => {
    openForm();
    for (const style of ["galaxy", "theatre"]) {
      choose(selectOffering("territories"), style);
      expect(headings()).not.toContain("World");
    }
    for (const style of ["cities", "territories"]) {
      choose(selectOffering("territories"), style);
      expect(headings()).toContain("World");
      expect(worldSelect().value).toBe("flat");
      expect(optionLabels(worldSelect())).toEqual(["Flat map", "Globe"]);
    }
  });

  for (const style of ["cities", "territories"]) {
    it(`makes a globe ${style} map when Globe is picked`, async () => {
      openForm();
      choose(selectOffering("territories"), style);
      choose(worldSelect(), "globe");
      const { doc, options } = await create();
      expect(options).toMatchObject([{ projection: "globe" }]);
      expect(doc.terrain.projection).toBe("globe");
      expect(doc.generated.projection).toBe("globe");
    });

    it(`passes no projection for a flat ${style} map`, async () => {
      openForm();
      choose(selectOffering("territories"), style);
      const { doc, options } = await create();
      expect(options).toHaveLength(1);
      expect(options[0]).not.toHaveProperty("projection");
      expect(doc.generated).not.toHaveProperty("projection");
    });
  }

  it("passes no projection once the style has no world to pick", async () => {
    openForm();
    choose(selectOffering("territories"), "cities");
    choose(worldSelect(), "globe");
    choose(selectOffering("territories"), "theatre");
    const { options } = await create();
    expect(options[0]).not.toHaveProperty("projection");
  });
});
