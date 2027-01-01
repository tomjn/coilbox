// @vitest-environment happy-dom
/**
 * Publish on the Compile page (issue #6099): nothing leaves the machine before
 * the popover's button, the steps a press runs, and what the hub's refusals do.
 *
 * The hub, the 3D view, the file pickers, the scan and the engine are
 * stand-ins.
 */
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useEffect, useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ArchiveUploadOutcome,
  ArchiveUploadState,
} from "@/hub/archiveUploads";
import { forgetArchiveUploads } from "@/hub/upload/store";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const INSTALLED = "/spring/maps/m.sdz";

const m = vi.hoisted(() => ({
  signedIn: true,
  calls: [] as string[],
  versions: [] as string[],
  written: "",
  /** How the upload ends, or null to leave it running. */
  outcome: null as unknown,
  conflict: false,
  /** Why the hub did not take the map's pictures, or null when it did. */
  noPictures: null as string | null,
  sent: undefined as unknown,
  update: (_state: unknown) => {},
  listener: undefined as ((state: unknown) => void) | undefined,
  started: 0,
  /** Holds the map document's read back until it is released, or null. */
  docGate: null as Promise<void> | null,
  /** Makes the map document's read fail. */
  docFails: false,
  docReads: 0,
  /** Holds the read of the source files' stamps until it is released. */
  stampGate: null as Promise<void> | null,
}));

vi.mock("@picoframe/frame", async () => {
  const { useState } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
    useSetting: (_key: string, fallback: unknown) => useState(fallback),
  };
});

// The hub.
vi.mock("@/hub/account", () => ({
  useHubAccount: () => ({
    loading: false,
    signedIn: m.signedIn,
    unknown: false,
    account: m.signedIn ? { id: "1", name: "Ada", avatarUrl: null } : null,
  }),
}));
vi.mock("@/hub/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/hub/config")),
  useHubUrl: () => "https://hub.example",
}));
vi.mock("@/hub/maps/versions", () => ({
  fetchMapVersions: async () => m.versions,
}));
vi.mock("@/hub/manualSend/grant", () => ({
  beginManualSend: async () => {
    m.calls.push("grant");
    return "grant";
  },
  endManualSend: async () => {},
}));
vi.mock("@/hub/maps/catalogSweep", async () => ({
  ...(await vi.importActual<Record<string, unknown>>(
    "@/hub/maps/catalogSweep",
  )),
  sweepMapCatalog: async () => {
    m.calls.push("facts");
    // The popover has finished closing by the time a real hub answers.
    await new Promise((resolve) => setTimeout(resolve, 20));
    return {
      read: 1,
      problems: m.conflict ? [{ outcome: "conflict" }] : [],
      skipped: [],
      errors: [],
    };
  },
}));
vi.mock("@/hub/maps/pictureSweep", async () => ({
  ...(await vi.importActual<Record<string, unknown>>(
    "@/hub/maps/pictureSweep",
  )),
  sweepMapPictures: async (target: { only?: string }) => {
    m.calls.push(`pictures ${target.only}`);
    return {
      read: 1,
      left: m.noPictures ? 1 : 0,
      stopped: m.noPictures ?? undefined,
      skipped: [],
      errors: [],
    };
  },
}));
vi.mock("@/hub/archiveUploads", () => ({
  startArchiveUpload: async (
    hubUrl: string,
    path: string,
    facts: { filename: string; sha256: string },
  ) => {
    m.calls.push("upload");
    m.sent = { path, filename: facts.filename };
    m.started += 1;
    const state = {
      opId: `op${m.started}`,
      hubUrl,
      filename: facts.filename,
      kind: "map",
      sha256: `sha${m.started}`,
      phase: m.outcome ? "done" : "sending",
      sent: 1,
      size: 2,
      outcome: m.outcome,
    } as ArchiveUploadState;
    m.update = (next) =>
      m.listener?.({ ...state, ...(next as ArchiveUploadState) });
    return state;
  },
  cancelArchiveUpload: async (opId: string) => {
    m.calls.push(`cancel ${opId}`);
    m.update({ phase: "done", outcome: { kind: "cancelled" } });
  },
  onArchiveUploadChanged: async (
    listener: (state: ArchiveUploadState) => void,
  ) => {
    m.listener = listener as (state: unknown) => void;
    return () => {};
  },
  listArchiveUploads: async () => [],
}));
vi.mock("@/hub/maps/lookup", () => ({
  fetchMapFacts: async () => ({ ok: true, maps: [{ slug: "tumbledown" }] }),
}));
vi.mock("@/notify/notify", () => ({ notify: async () => {} }));

vi.mock("../bindings", () => ({
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  // The page reads these a moment after it opens. A read that is missing here adds an
  // error to the problems list, which turns Publish off.
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  mcImageInfo: async ({ path }: { path: string }) =>
    path === "/m/heightmap.png"
      ? { width: 129, height: 129 }
      : { width: 1024, height: 1024 },
  mcCleanPatches: async () => ({ removed: [] }),
  mcProjectTiles: async () => ({ sets: [] }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcFileStamps: async ({ paths }: { paths: string[] }) => {
    await m.stampGate;
    return { stamps: paths.map(() => "1:2048") };
  },
  mcCompile: async () => {
    m.calls.push("compile");
    return { smfPath: "/m/m.smf", outSuffix: "m" };
  },
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async ({ opts }: { opts: { info: { version: string } } }) => {
    m.calls.push("write");
    m.written = opts.info.version;
    return { path: "/m/mapinfo.lua", created: true, changed: true };
  },
  mcPackMap: async () => {
    m.calls.push("package");
    return { path: "/m/m.sdz", files: [] };
  },
  mcInstallMap: async () => {
    m.calls.push("install");
    return { installed: true, replaced: false, path: INSTALLED };
  },
  mcRemoveFeaturePlacer: async () => ({ written: [], removed: [] }),
  mcReadMapDoc: async () => {
    m.docReads += 1;
    await m.docGate;
    if (m.docFails) throw new Error("map.json cannot be read");
    return { text: null };
  },
  mcWriteMapDoc: async () => {},
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcInspectProject: async () => ({
    images: {},
    mapinfo: { entries: [], teams: [] },
    mirroredMetal: null,
    longFeatureNames: [],
  }),
  mcPackageList: async () => ({
    files: [{ size: 1024 }],
    missing: [],
    compiled: true,
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("../config", () => ({
  useMapconvConfig: () => [
    { defaultCompressionType: 1, lastTextureDir: "" },
    () => {},
  ],
}));
vi.mock("../useCompileFeatures", () => ({
  useCompileFeatures: () => ({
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
  }),
}));
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [] }),
}));
vi.mock("../drafts", () => ({
  useCompileDraft: () => [
    {
      maintexture: "/m/texture.png",
      // The field says how large the texture is.
      openSections: ["texture", "output", "playability"],
      outDir: "/m",
      outSuffix: "m",
      advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
      mapinfo: {
        name: "Tumbledown",
        version: "1",
        startRows: [
          { x: "100", z: "100" },
          { x: "900", z: "900" },
        ],
      },
    },
    () => {},
  ],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("../metalGrid", () => ({
  useImageMetalGrid: () => ({ grid: null, error: null, settled: false }),
}));
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: null, error: null }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring" }),
}));
vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
vi.mock("./components/useFeatureEditing", () => ({
  useFeatureEditing: () => {},
}));
vi.mock("./components/useFeatureSelectionLayer", () => ({
  useFeatureSelectionLayer: () => ({ preview: () => {} }),
}));
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/PlayabilityPanel", () => ({
  CompiledPlayability: () => null,
  PlayabilityPanel: () => null,
}));
vi.mock("./components/AssetPreview", () => ({ AssetThumb: () => null }));
vi.mock("./components/PathField", () => ({
  PathField: ({
    label,
    value,
    onInfo,
  }: {
    label: string;
    value: string;
    onInfo?: (info: { width: number; height: number }) => void;
  }) => {
    useEffect(() => {
      if (value) onInfo?.({ width: 1024, height: 1024 });
    }, [value, onInfo]);
    return <input aria-label={label} value={value} readOnly />;
  },
}));
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));
vi.mock("@/play/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/play/config")),
  usePreferredTarget: () => ({
    target: { enginePath: "/e", executable: "/e/spring", dataDir: "/spring" },
    loading: false,
  }),
}));
vi.mock("@/content/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/content/config")),
  useContentPrefs: () => [{}],
  primeScan: async () => ({
    maps: [
      {
        name: "Tumbledown 1",
        archives: [{ name: "Tumbledown 1", path: INSTALLED }],
        info: {},
      },
    ],
  }),
}));
vi.mock("@/content/bindings", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/content/bindings")),
  contentRescan: async () => {},
  unitsyncUploadFacts: async () => ({
    facts: {
      sha256: "a",
      size: 2048,
      filename: "m.sdz",
      kind: "map",
      internal_name: "Tumbledown 1",
      version: m.written,
    },
    path: INSTALLED,
    errors: [],
  }),
}));

// Publishing draws the whole Compile page again at each step, which is slow. The
// longest wait here took 0.11 seconds on a free machine and 7.4 at macOS's
// background priority. Testing Library gives up after 1. This is four times the 7.4.
configure({ asyncUtilTimeout: 30_000 });

afterEach(() => {
  cleanup();
  forgetArchiveUploads();
  m.signedIn = true;
  m.calls = [];
  m.versions = [];
  m.written = "";
  m.outcome = null;
  m.conflict = false;
  m.noPictures = null;
  m.sent = undefined;
  m.docGate = null;
  m.docFails = false;
  m.docReads = 0;
  m.stampGate = null;
});

function Shown() {
  const [shown] = useState("hub settings");
  return <p>{shown}</p>;
}

function show() {
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<CompilePage />} />
        <Route path="/settings/hub" element={<Shown />} />
      </Routes>
    </MemoryRouter>,
  );
}

const packageOptions = () =>
  screen.getByRole("button", { name: "Package options" });
/** Publish, which is in Package's menu. */
const publish = () =>
  screen.getByRole("button", { name: "Publish" }) as HTMLButtonElement;

/** Compile, then open the popover. */
async function openPopover() {
  const compile = screen.getByRole("button", { name: "Compile" });
  await waitFor(() => expect(compile.getAttribute("aria-disabled")).toBeNull());
  fireEvent.click(compile);
  fireEvent.click(packageOptions());
  await waitFor(() => expect(publish().disabled).toBe(false));
  m.calls = [];
  fireEvent.click(publish());
  const popover = screen.getByRole("dialog");
  within(popover).getByRole("textbox", { name: /Version/ });
  return popover;
}

async function press(popover: HTMLElement, name = "Publish Tumbledown 1") {
  const button = within(popover).getByRole("button", {
    name,
  }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
}

const listed: ArchiveUploadOutcome = { kind: "listed" };

describe("Compile before the map document is read (issue #6238)", () => {
  const compileButton = () =>
    screen.getByRole("button", { name: "Compile" }) as HTMLButtonElement;

  it("stays disabled until the document has been read", async () => {
    let release = () => {};
    m.docGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    show();
    await waitFor(() => expect(m.docReads).toBeGreaterThan(0));
    // Long enough for the rest of the page to be ready to compile.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(compileButton().getAttribute("aria-disabled")).toBe("true");

    release();
    await waitFor(() =>
      expect(compileButton().getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(compileButton());
    await waitFor(() => expect(m.calls).toContain("compile"));
  });

  it("stays off for a document that cannot be read, which may hold terrain tiles", async () => {
    m.docFails = true;
    show();
    await screen.findByText("map.json cannot be read");
    expect(compileButton().getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById("compile-why-not")?.textContent).toMatch(
      /^coilbox-map.json has to be mended first/,
    );
  });
});

describe("Author", () => {
  const author = () =>
    screen.getByRole("textbox", { name: "Author" }) as HTMLInputElement;

  it("offers the name of the hub account while it is empty", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /^Map info/ }));
    fireEvent.click(screen.getByRole("button", { name: "Use Ada" }));
    expect(author().value).toBe("Ada");
    expect(screen.queryByRole("button", { name: "Use Ada" })).toBeNull();
  });

  it("offers nothing while signed out", () => {
    m.signedIn = false;
    show();
    fireEvent.click(screen.getByRole("button", { name: /^Map info/ }));
    expect(author().value).toBe("");
    expect(screen.queryByRole("button", { name: /^Use / })).toBeNull();
  });
});

describe("Publish", () => {
  it("shows what would be sent and sends nothing until the inner press", async () => {
    m.versions = ["0.9"];
    m.outcome = listed;
    show();
    const popover = await openPopover();
    await within(popover).findByText("Version 0.9");
    expect(within(popover).getByText("m_1.sd7")).toBeTruthy();
    expect(within(popover).getByText("https://hub.example")).toBeTruthy();
    await within(popover).findByText(/before compression/);
    expect(m.calls).toEqual([]);

    await press(popover);
    await screen.findByRole("button", { name: "Show on hub" });
    // The hub takes a map's pictures and its file only once it has its facts.
    expect(m.calls).toEqual([
      "write",
      "package",
      "install",
      "grant",
      "facts",
      "pictures Tumbledown 1",
      "upload",
    ]);
    expect(m.sent).toEqual({ path: INSTALLED, filename: "m_1.sd7" });
    expect(screen.queryByText(/pictures/)).toBeNull();
  });

  it("publishes the map without its pictures, and says so", async () => {
    m.outcome = listed;
    m.noPictures = "The hub is busy.";
    show();
    await press(await openPopover());
    await screen.findByText(
      /The hub did not get all of the map's pictures\. The hub is busy\./,
    );
    expect(m.calls).toContain("upload");
  });

  // happy-dom has no container queries, so this reads the class that hides a
  // name on a narrow page (issue #6134).
  it("keeps the names of the buttons that shrink to icons", async () => {
    show();
    const hiddenName = (name: string) =>
      screen.getByRole("button", { name }).querySelector(".sr-only")
        ?.textContent;
    for (const name of ["Write", "Package", "Compile"]) {
      expect(hiddenName(name)).toBe(name);
    }

    fireEvent.focus(screen.getByRole("button", { name: "Write" }));
    expect((await screen.findByRole("tooltip")).textContent).toBe("Write");
  });

  it("keeps the format and what follows packaging in Package's menu", async () => {
    show();
    const group = packageOptions().parentElement as HTMLElement;
    expect(within(group).getByRole("button", { name: "Package" })).toBeTruthy();
    const items = ["Publish", "Install", "Show in folder"];
    for (const name of items) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    fireEvent.click(packageOptions());
    const menu = within(screen.getByRole("dialog"));
    expect(
      menu.getByRole("combobox", { name: "Package format" }).textContent,
    ).toBe(".sd7");
    for (const name of items) {
      expect(menu.getByRole("button", { name })).toBeTruthy();
    }

    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(packageOptions()));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("gives the focus to Publish's panel, then back to the arrow", async () => {
    show();
    const popover = await openPopover();
    // Past the menu's own focus return, which runs a tick after it shuts.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(popover.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(packageOptions()));
  });

  it("goes to the hub settings when signed out", async () => {
    m.signedIn = false;
    show();
    fireEvent.click(packageOptions());
    expect(publish().disabled).toBe(false);
    fireEvent.focus(publish());
    expect((await screen.findByRole("tooltip")).textContent).toBe(
      "Sign in to the hub to publish this map.",
    );
    fireEvent.click(publish());
    await screen.findByText("hub settings");
    expect(m.calls).toEqual([]);
  });

  it("writes the Version field to mapinfo.lua before packaging", async () => {
    m.outcome = listed;
    show();
    const popover = await openPopover();
    fireEvent.change(
      within(popover).getByRole("textbox", { name: /Version/ }),
      {
        target: { value: "1.3" },
      },
    );
    await press(popover, "Publish Tumbledown 1.3");
    await screen.findByRole("button", { name: "Show on hub" });
    expect(m.written).toBe("1.3");
    expect(m.calls.indexOf("write")).toBeLessThan(m.calls.indexOf("package"));
    expect(m.sent).toEqual({ path: INSTALLED, filename: "m_1.3.sd7" });
  });

  it("puts the focus in Version when the hub has the name and version", async () => {
    m.outcome = {
      kind: "stopped",
      source: "hub",
      code: "duplicate",
      status: 409,
      said: "",
      duplicate: { check: "name_version", url: null },
    };
    show();
    await press(await openPopover());
    const version = await screen.findByRole("textbox", { name: /Version/ });
    await waitFor(() => expect(document.activeElement).toBe(version));
    expect(screen.getByRole("alert").textContent).toContain(
      "Give it a new version and publish again.",
    );
  });

  it("stops before the file when the facts are a different map's", async () => {
    m.conflict = true;
    show();
    await press(await openPopover());
    const version = await screen.findByRole("textbox", { name: /Version/ });
    await waitFor(() => expect(document.activeElement).toBe(version));
    expect(m.calls).not.toContain("upload");
    expect(screen.getByRole("alert").textContent).toContain(
      "The hub already has Tumbledown 1",
    );
  });

  it("says the name must change when another account has the map", async () => {
    m.outcome = {
      kind: "stopped",
      source: "hub",
      code: "not_owner",
      status: 403,
      said: "",
    };
    show();
    await press(await openPopover());
    await screen.findByText(/belongs to another account/);
  });

  it("cannot be started again while it looks for changed source files", async () => {
    m.outcome = listed;
    show();
    const popover = await openPopover();
    let release = () => {};
    m.stampGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await press(popover);
    fireEvent.click(packageOptions());
    expect(publish().disabled).toBe(true);

    release();
    await screen.findByRole("button", { name: "Show on hub" });
    expect(m.calls.filter((call) => call === "upload")).toHaveLength(1);
  });

  it("cancels the upload", async () => {
    show();
    await press(await openPopover());
    await screen.findByText(/^Uploading 1 B of 2 B/);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByText(/Stopped uploading Tumbledown 1/);
    expect(m.calls).toContain(`cancel op${m.started}`);
  });
});
