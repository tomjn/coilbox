// @vitest-environment happy-dom
/**
 * The breadcrumb trail and sidebar highlight of the Mapping tools pages, and
 * the ways into Compile, through the real frame and the plugin's own routes
 * (issue #6051).
 */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./pages/components/TestPlayButton", () => ({
  TestPlayButton: () => null,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: () => Promise.resolve(() => {}),
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
// Mapping tools is off until a player switches it on.
vi.mock("../general/features", () => ({
  featureVisible: () => () => true,
  gateFeature: (_: string, loader: unknown) => loader,
}));
vi.mock("./bindings", () => ({
  mcCardPicture: async () => ({ thumbFile: null, thumb: null }),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcListMaps: async () => ({ maps: [] }),
}));
vi.mock("./config", () => ({
  useMapconvConfig: () => [{ lastSmfDir: "" }, () => {}],
}));
// A finished decompile, so the Decompile page shows its Recompile button.
vi.mock("./useCompileFeatures", () => {
  const none = {
    placed: [],
    errors: [],
    loading: false,
    games: [],
    gameName: "",
    chooseGame: () => {},
    set: null,
    unmodelled: [],
    fromFiles: [],
    types: [],
    typesLoading: false,
    source: null,
  };
  return { useCompileFeatures: () => none };
});
vi.mock("./drafts", () => ({
  useDecompileDraft: () => [
    { inputPath: "/maps/a.smf", result: { directory: "/maps/a.sdd" } },
    () => {},
  ],
}));
vi.mock("./projects", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMapProjects: () => ({
    projects: [
      {
        id: "1",
        name: "Decompiled map",
        kind: "decompiled",
        folderPath: "/maps/b.sdd",
      },
      {
        id: "2",
        name: "Compiled map",
        kind: "compile",
        folderPath: "/maps/c.sdd",
        compileOpts: { maintexture: "/maps/c.png" },
      },
      {
        id: "3",
        name: "Started map",
        kind: "compile",
        folderPath: "/maps/d",
        outDir: "/maps/d/maps",
        compileOpts: { maintexture: "/maps/d/texture.png" },
      },
    ],
    upsertProject: () => {},
    removeProject: () => {},
  }),
}));
vi.mock("./pages/components/MapPreview3D", () => ({
  MapPreview3D: () => null,
}));
vi.mock("./pages/components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./pages/components/PathField", () => ({ PathField: () => null }));
// Compile only needs to show the navigation state it was handed.
vi.mock("./pages/CompilePage", () => ({
  default: function CompileStub() {
    const { state } = useLocation();
    return <output data-testid="compile">{JSON.stringify(state)}</output>;
  },
}));

const { LocalisedAppFrame } = await import("../i18n/LocalisedAppFrame");
const { default: mapconvPlugin } = await import("./index");
const { setCompileTitle } = await import("./compileTitle");
// The routes load these when they are opened. Loaded here, so that no test's wait for a
// page counts the time it takes to load it.
await import("./pages/DecompilePage");
await import("./pages/ProjectsPage");

function open(path: string) {
  window.location.hash = `#${path}`;
  render(
    <I18nProvider i18n={i18n}>
      <LocalisedAppFrame plugins={[mapconvPlugin]} title="Test" />
    </I18nProvider>,
  );
}

const trail = () =>
  document.querySelector('[data-slot="breadcrumbs"]')?.textContent;
const highlighted = () =>
  [...document.querySelectorAll('a[aria-current="page"]')].map(
    (a) => a.textContent,
  );
const compileState = async () =>
  JSON.parse((await screen.findByTestId("compile")).textContent ?? "null");

i18n.loadAndActivate({ locale: "en", messages: {} });

// The longest wait here took 0.37 seconds on a free machine and 0.82 at macOS's background
// priority, where the slowest of the Compile page's tests took 5.3. Testing Library gives
// up after 1. This is what the page's other tests use.
configure({ asyncUtilTimeout: 15_000 });

afterEach(() => {
  cleanup();
  localStorage.clear();
  setCompileTitle("");
});

describe.each([
  ["/mapconv/decompile", "Decompile", "Decompile"],
  ["/mapconv/projects", "Mapping projects", "Projects"],
])("%s", (path, crumb, navLabel) => {
  it("has its own crumb and is the one page the sidebar highlights", async () => {
    open(path);
    await waitFor(() => expect(trail()).toBe(`Mapping tools/${crumb}`));
    expect(highlighted()).toEqual([navLabel]);
  });
});

describe("Compile", () => {
  it("is named for its map rather than the tool, with no sidebar item", async () => {
    open("/mapconv/compile");
    await waitFor(() => expect(trail()).toBe("Mapping tools/Untitled map"));
    act(() => setCompileTitle("AcidicQuarry"));
    expect(trail()).toBe("Mapping tools/AcidicQuarry");
    expect(highlighted()).toEqual([]);
    expect(screen.queryByRole("link", { name: "Compile" })).toBeNull();
  });
});

describe("ways into Compile", () => {
  it("sends the old /mapconv address on to Compile with its query", async () => {
    open("/mapconv?from=bookmark");
    await screen.findByTestId("compile");
    expect(window.location.hash).toBe("#/mapconv/compile?from=bookmark");
  });

  it("opens Compile from the Mapping tools crumb", async () => {
    open("/mapconv/projects");
    fireEvent.click(
      await screen.findByRole("button", { name: "Mapping tools" }),
    );
    await screen.findByTestId("compile");
    expect(trail()).toBe("Mapping tools/Untitled map");
  });

  it("keeps the state through the /mapconv redirect", async () => {
    window.history.pushState(
      { usr: { recompileDir: "/maps/old.sdd" }, key: "old" },
      "",
      "#/mapconv",
    );
    render(
      <I18nProvider i18n={i18n}>
        <LocalisedAppFrame plugins={[mapconvPlugin]} title="Test" />
      </I18nProvider>,
    );
    expect(await compileState()).toEqual({ recompileDir: "/maps/old.sdd" });
  });

  it("carries the folder from Recompile on Decompile", async () => {
    open("/mapconv/decompile");
    fireEvent.click(await screen.findByRole("button", { name: /^Recompile$/ }));
    expect(await compileState()).toEqual({ recompileDir: "/maps/a.sdd" });
    expect(window.location.hash).toBe("#/mapconv/compile");
  });

  it.each([
    [0, { openProject: true, recompileDir: "/maps/b.sdd" }],
    [
      1,
      {
        openProject: true,
        seedOpts: { maintexture: "/maps/c.png" },
        seedOutDir: "/maps/c.sdd",
      },
    ],
    [
      2,
      {
        openProject: true,
        seedOpts: { maintexture: "/maps/d/texture.png" },
        seedOutDir: "/maps/d/maps",
      },
    ],
  ])("carries project %i's state from Projects", async (index, state) => {
    open("/mapconv/projects");
    const buttons = await screen.findAllByRole("button", { name: /^Open$/ });
    fireEvent.click(buttons[index]);
    expect(await compileState()).toEqual(state);
    expect(window.location.hash).toBe("#/mapconv/compile");
  });

  it("opens a project from its name", async () => {
    open("/mapconv/projects");
    fireEvent.click(await screen.findByRole("link", { name: "Compiled map" }));
    expect(await compileState()).toEqual({
      openProject: true,
      seedOpts: { maintexture: "/maps/c.png" },
      seedOutDir: "/maps/c.sdd",
    });
  });

  it("opens a started project from its name into its maps folder", async () => {
    open("/mapconv/projects");
    fireEvent.click(await screen.findByRole("link", { name: "Started map" }));
    expect(await compileState()).toEqual({
      openProject: true,
      seedOpts: { maintexture: "/maps/d/texture.png" },
      seedOutDir: "/maps/d/maps",
    });
  });
});
