// @vitest-environment happy-dom

/**
 * What the export drawer says about where this unit's name is going (issue
 * #2683).
 *
 * Worth a test of its own because the wrong answer is invisible: a unit named
 * in its definition looks perfectly correct everywhere in coilbox and is wrong
 * only once the game draws it. So the drawer says which of the two homes it is
 * about to use before anybody presses the button, and this covers all three
 * things it can say.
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
import { EMPTY_EDITS, type ModProject } from "@/workshop/project";
import { addLoadout, switchLoadout } from "../../loadouts";
import { newProject } from "../../model";
import type { LoadedPack } from "../../pack";
import type { RawGeometry } from "../../rawGeometry";
import { ExportDrawer } from "./ExportDrawer";

const legoGameLanguage = vi.fn();
const legoExport = vi.fn();
const legoExportPicture = vi.fn();
const legoExportStale = vi.fn();
const legoReadTextFile = vi.fn();
const legoAtlasPng = vi.fn();
const legoTextureSizes = vi.fn();
const legoTextureSheet = vi.fn();
const exportGlb = vi.fn();

vi.mock("../../exportGlb", () => ({
  exportGlb: (...args: unknown[]) => exportGlb(...args),
}));

// The export drawer reads the workshop's projects for library weapons, out of
// the app's settings store, which nothing here provides.
const workshopProjects = vi.fn((): ModProject[] => []);
const workshopCompile = vi.fn();
vi.mock("@/workshop/project", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/workshop/project")>()),
  useModProjects: () => ({ projects: workshopProjects() }),
}));
vi.mock("@/workshop/compile", () => ({
  workshopCompile: (args: unknown) => workshopCompile(args),
}));
// The skeleton widget's file goes through the app's filesystem.
const disk = new Map<string, string>();
vi.mock("@/blueprint/fileIO", () => ({
  appFileIO: {
    read: async (path: string) => disk.get(path) ?? null,
    write: async (path: string, text: string) => {
      disk.set(path, text);
    },
  },
}));
// The games a scan has read, which is where a folder's short name comes from.
const scannedGames = vi.fn((): unknown[] => []);
// With `scanReady` false the hook has no answer yet, and only `run` has one.
let scanReady = true;
vi.mock("@/content/config", () => ({
  useUnitsyncScan: () => ({
    data: scanReady ? { games: scannedGames() } : null,
    run: async () => ({ games: scannedGames() }),
  }),
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/engine", dataDir: "/data" },
  }),
}));
vi.mock("../../bindings", () => ({
  legoAtlasPng: (args: unknown) => legoAtlasPng(args),
  legoExport: (args: unknown) => legoExport(args),
  legoExportGlb: vi.fn(),
  legoExportObj: vi.fn(),
  legoExportPicture: (args: unknown) => legoExportPicture(args),
  legoExportStale: (args: unknown) => legoExportStale(args),
  legoGameLanguage: (args: { dir: string }) => legoGameLanguage(args),
  legoOpenPath: vi.fn(),
  legoReadTextFile: (args: unknown) => legoReadTextFile(args),
  legoTexturePng: vi.fn(),
  legoTextureSizes: (args: unknown) => legoTextureSizes(args),
  legoTextureSheet: (args: unknown) => legoTextureSheet(args),
}));

/** What `legoExport` answers for a successful export, with `cobVars: null`
 *  and `cobVarsKept: false` matching a script that shares no values, unless
 *  overridden. */
function exportResult(over: Record<string, unknown> = {}) {
  return {
    model: "/game/objects3d/skyfort.s3o",
    texture: null,
    language: null,
    script: "/game/scripts/skyfort.lua",
    scriptKept: false,
    cobVars: null,
    cobVarsKept: false,
    pieceCollision: "/game/scripts/coilbox/skyfort_collision.lua",
    unitDef: "/game/units/skyfort.lua",
    unitDefKept: null,
    unitDefFields: [],
    textureKept: false,
    textures: [],
    texturesKept: [],
    weapons: [],
    wreckModel: "/game/objects3d/coilbox/skyfort_dead.s3o",
    wreckFeature: "/game/features/coilbox/skyfort_dead.lua",
    wreckFeatureKept: false,
    owned: [],
    ...over,
  };
}

const project = {
  ...newProject({
    id: "p",
    rootPieceId: "base",
    name: "Sky Fortress",
    unitName: "skyfort",
    packId: "lego",
    packVersion: "1",
    now: "2026-09-08T00:00:00Z",
  }),
  exportDir: "/games/some.sdd",
};

const pack = {
  library: {
    atlases: [{ tex1: "atlas.png", file: { name: "atlas.png", folder: null } }],
  },
} as unknown as LoadedPack;

function show(
  shown = project,
  onRemember = vi.fn(),
  raw: RawGeometry | null = null,
  onAdopt = vi.fn(),
  onRememberLoadout = vi.fn(),
  onLoadoutUnitName = vi.fn(),
  onStale = vi.fn(),
  from = pack,
) {
  return render(
    <ExportDrawer
      open
      onOpenChange={vi.fn()}
      project={shown}
      pack={from}
      raw={raw}
      onRemember={onRemember}
      onStale={onStale}
      onAdopt={onAdopt}
      onRememberLoadout={onRememberLoadout}
      onAdoptLoadout={vi.fn()}
      onLoadoutUnitName={onLoadoutUnitName}
    />,
  );
}

beforeEach(() => {
  disk.clear();
  legoGameLanguage.mockReset();
  legoExport.mockReset();
  legoExportPicture.mockReset();
  legoExportStale.mockReset();
  legoExportStale.mockResolvedValue({
    ours: [],
    kept: [],
    missing: [],
    dryRun: true,
  });
  legoReadTextFile.mockReset();
  legoReadTextFile.mockRejectedValue(new Error("no such file"));
  legoAtlasPng.mockReset();
  legoTextureSizes.mockReset();
  legoTextureSheet.mockReset();
  exportGlb.mockReset();
  workshopCompile.mockReset();
  workshopProjects.mockReturnValue([]);
  scannedGames.mockReturnValue([]);
  scanReady = true;
});

afterEach(() => {
  cleanup();
});

describe("a unit of parts holding a piece lifted from a game", () => {
  /** The turret's one triangle, so the unit has lifted geometry to bake. */
  const raw: RawGeometry = {
    byId: new Map([
      [
        "mod/m0",
        {
          id: "mod/m0",
          vFirst: 0,
          vCount: 3,
          iFirst: 0,
          iCount: 3,
          bbox: { min: [0, 0, 0], max: [0, 2, 2] },
        },
      ],
    ]),
    vertices: new Float32Array([
      0, 0, 0, 1, 0, 0, 0, 0, 0, 2, 0, 1, 0, 0, 0.5, 0, 0, 0, 2, 1, 0, 0, 0.5,
      0.5,
    ]),
    indices: new Uint32Array([0, 1, 2]),
  };

  const turret = (texture?: { key: string; name: string }) => ({
    ...project,
    pieces: [
      ...project.pieces,
      {
        ...project.pieces[0],
        id: "turret",
        name: "turret",
        parentId: "base",
        meshId: "mod/m0",
        lifted: {
          game: { name: "Splinter Faction", archive: "sf.sdz" },
          member: "objects3d/armcom.s3o",
          unit: "armcom",
          ...(texture ? { texture } : {}),
        },
      },
    ],
  });

  it("writes the unit with one sheet made from the game's texture", async () => {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoTextureSizes.mockResolvedValue([{ width: 256, height: 256 }]);
    legoTextureSheet.mockResolvedValue({
      texture: {
        key: "s1.png",
        name: "coilbox_skyfort_sheet.png",
        source: null,
      },
      texture2: {
        key: "s2.png",
        name: "coilbox_skyfort_sheet2.png",
        source: null,
      },
    });
    legoExport.mockResolvedValue(exportResult());
    show(turret({ key: "arm.dds", name: "arm_color.dds" }), vi.fn(), raw);

    expect(
      await screen.findByText(
        "arm_color.dds (From Splinter Faction, unit armcom)",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(legoExport).toHaveBeenCalled());

    expect(legoTextureSizes).toHaveBeenCalledWith({
      images: [{ key: "arm.dds", flipY: true }],
    });
    const painted = legoTextureSheet.mock.calls[0][0];
    expect(painted.names).toEqual({
      texture1: "coilbox_skyfort_sheet.png",
      texture2: "coilbox_skyfort_sheet2.png",
    });
    expect(painted.regions).toHaveLength(1);
    const sent = legoExport.mock.calls[0][0];
    expect(sent.model.texture1).toBe("coilbox_skyfort_sheet.png");
    expect(sent.model.texture2).toBe("coilbox_skyfort_sheet2.png");
    expect(sent.textures).toEqual({
      atlas: null,
      stored: [
        { key: "s1.png", writeAs: "coilbox_skyfort_sheet.png", rewrite: true },
        { key: "s2.png", writeAs: "coilbox_skyfort_sheet2.png", rewrite: true },
      ],
    });
  });

  it("says why a lifted piece with no texture cannot be exported", async () => {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    show(turret(), vi.fn(), raw);
    expect(
      await screen.findByText("From Splinter Faction, unit armcom"),
    ).toBeTruthy();
    expect(await screen.findByText(/no texture recorded/)).toBeTruthy();
    const exportButton = screen.getByRole("button", { name: "Export" });
    expect((exportButton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(exportButton);
    expect(legoExport).not.toHaveBeenCalled();
  });
});

describe("where the unit's name is going", () => {
  it("says the definition for a game with no localisation file", async () => {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    show();
    await waitFor(() =>
      expect(screen.getByText(/goes into the definition/)).toBeTruthy(),
    );
    expect(screen.queryByText(/coilbox\.json/)).toBeNull();
  });

  it("says the language file for a game that names its units there", async () => {
    legoGameLanguage.mockResolvedValue({
      texts: {
        en: { names: { armcom: "Armada Commander" }, descriptions: {} },
      },
    });
    show();
    await waitFor(() =>
      expect(screen.getByText(/language\/en\/coilbox\.json/)).toBeTruthy(),
    );
    // The promise this whole approach rests on, said out loud on the screen.
    expect(
      screen.getByText(/own file is never opened for writing/),
    ).toBeTruthy();
  });

  /**
   * A name the game itself declares is the game's. Export keeps that unit's own
   * definition rather than overwriting it, so writing our name over the game's
   * would rename a unit that was never ours.
   */
  it("writes no name where the game already names that unit", async () => {
    legoGameLanguage.mockResolvedValue({
      texts: {
        en: { names: { skyfort: "The Game's Own Skyfort" }, descriptions: {} },
      },
    });
    show();
    await waitFor(() =>
      expect(screen.getByText(/coilbox writes no name for it/)).toBeTruthy(),
    );
  });

  /**
   * A game that ships no English file names its units in whichever locale it
   * does ship, so the name follows that rather than landing in a folder the
   * game has no file in (issue #2672 made this possible to get wrong).
   */
  it("names the locale the game's other files fall back to", async () => {
    legoGameLanguage.mockResolvedValue({
      texts: { ru: { names: { armcom: "Командир" }, descriptions: {} } },
    });
    show();
    await waitFor(() =>
      expect(screen.getByText(/language\/ru\/coilbox\.json/)).toBeTruthy(),
    );
  });

  /**
   * Reported rather than guessed at silently. Falling back to the definition is
   * what every export did before this, so nothing gets worse, but the one game
   * it is wrong for is the game this exists for.
   */
  it("says so when the game's own file will not read", async () => {
    legoGameLanguage.mockRejectedValue(new Error("will not parse as JSON"));
    show();
    await waitFor(() =>
      expect(screen.getByText(/will not parse as JSON/)).toBeTruthy(),
    );
  });
});

/**
 * The polyfill note, for a script that keeps shared COB unit values as rules
 * params. A game's gadgets and widgets can only reach them by including
 * `lualibs/cob_vars.lua`, so the drawer says the path it went to and the line
 * that wires it in.
 */
/**
 * A turret's weapon reaches the definition, and a library weapon is read from
 * the workshop and written as its own file (issue #3274).
 */
describe("weapons", () => {
  const armed: typeof project = {
    ...project,
    pieces: [
      project.pieces[0],
      {
        ...project.pieces[0],
        id: "gun",
        name: "gun",
        parentId: project.rootPieceId,
        role: "turret",
        weapon: {
          fires: { from: "library", projectId: "w1", key: "laser_copy" },
        },
      },
      {
        ...project.pieces[0],
        id: "gun2",
        name: "gun2",
        parentId: project.rootPieceId,
        role: "turret",
        weapon: { fires: { from: "game", name: "armpw_emg" }, arc: 90 },
      },
    ],
  };
  const library: ModProject = {
    id: "w1",
    name: "Lasers",
    gameName: "Splinter Faction",
    edits: {
      ...EMPTY_EDITS,
      weapons: {
        laser_copy: { key: "laser_copy", source: "emg", def: { range: 1 } },
      },
    },
    createdAt: "",
    updatedAt: "",
  };

  it("writes the slots into the definition and the library weapon's file", async () => {
    workshopProjects.mockReturnValue([library]);
    workshopCompile.mockResolvedValue({
      chunks: [],
      notes: [],
      tweakdefs: null,
      files: [
        {
          path: "weapons/coilbox_skyfort_laser_copy.lua",
          contents: "return {}",
        },
      ],
    });
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockResolvedValue(
      exportResult({
        weapons: ["/game/weapons/coilbox_skyfort_laser_copy.lua"],
      }),
    );
    show(armed);
    await waitFor(() =>
      expect(screen.getByText(/goes into the definition/)).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() =>
      expect(
        screen.getByText("/game/weapons/coilbox_skyfort_laser_copy.lua"),
      ).toBeTruthy(),
    );
    const sent = legoExport.mock.calls[0][0];
    expect(sent.weapons).toEqual([
      { name: "coilbox_skyfort_laser_copy.lua", contents: "return {}" },
    ]);
    expect(sent.unitDef).toContain(
      'weapons = { { def = "laser_copy", name = "skyfort_laser_copy" }, { def = "armpw_emg", name = "armpw_emg", maxangledif = 90, maindir = "0 0 1" } },',
    );
  });

  it("says which weapon it left out and why", async () => {
    workshopProjects.mockReturnValue([]);
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockResolvedValue(exportResult());
    show(armed);
    await waitFor(() =>
      expect(screen.getByText(/goes into the definition/)).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() =>
      expect(
        screen.getByText(
          "Weapon left out: laser_copy: its workshop project is gone.",
        ),
      ).toBeTruthy(),
    );
    expect(workshopCompile).not.toHaveBeenCalled();
    expect(legoExport.mock.calls[0][0].weapons).toEqual([]);
  });
});

describe("the shared values polyfill", () => {
  it("shows where it was written and the line that includes it", async () => {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockResolvedValue(
      exportResult({ cobVars: "/game/lualibs/cob_vars.lua" }),
    );
    show();
    await waitFor(() =>
      expect(screen.getByText(/goes into the definition/)).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() =>
      expect(screen.getByText("/game/lualibs/cob_vars.lua")).toBeTruthy(),
    );
    expect(
      screen.getByText('VFS.Include("lualibs/cob_vars.lua")'),
    ).toBeTruthy();
  });

  it("says nothing about it for a script that shares no values", async () => {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockResolvedValue(exportResult());
    show();
    await waitFor(() =>
      expect(screen.getByText(/goes into the definition/)).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() =>
      expect(screen.getByText("/game/scripts/skyfort.lua")).toBeTruthy(),
    );
    expect(screen.queryByText(/VFS\.Include/)).toBeNull();
  });
});

/**
 * The build picture is write once (issue #3347). The drawer sends the digest the
 * receipt holds for the picture's path, so the file on disk is replaced only if
 * the builder wrote it, and says so when it was left alone.
 */
describe("the build picture", () => {
  const withPicture = {
    ...project,
    picture: {
      size: 320,
      background: null,
      view: "right" as const,
      takenAt: "2026-10-16T00:00:00Z",
      fingerprint: "f",
    },
    exported: {
      dir: "/games/some.sdd",
      at: "",
      unitName: "skyfort",
      def: {},
      files: [
        {
          path: "/games/some.sdd/unitpics/skyfort.png",
          sha256: "last-written",
        },
      ],
    },
  };

  async function exportIt(shown: typeof withPicture, onRemember = vi.fn()) {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockResolvedValue(exportResult());
    show(shown, onRemember);
    await waitFor(() =>
      expect(screen.getByText(/goes into the definition/)).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
  }

  it("sends the digest the builder last wrote and reports the new file", async () => {
    legoExportPicture.mockResolvedValue({
      path: "/games/some.sdd/unitpics/skyfort.png",
      kept: false,
      owned: [{ path: "/games/some.sdd/unitpics/skyfort.png", sha256: "new" }],
    });
    const onRemember = vi.fn();
    await exportIt(withPicture, onRemember);
    await waitFor(() =>
      expect(
        screen.getByText("/games/some.sdd/unitpics/skyfort.png"),
      ).toBeTruthy(),
    );
    expect(legoExportPicture).toHaveBeenCalledWith({
      dir: "/games/some.sdd",
      unitName: "skyfort",
      id: "p",
      written: "last-written",
    });
    const remembered = onRemember.mock.calls[0][0];
    expect(remembered.exported.files).toEqual([
      { path: "/games/some.sdd/unitpics/skyfort.png", sha256: "new" },
    ]);
  });

  it("says so when a picture the builder did not write was left alone", async () => {
    legoExportPicture.mockResolvedValue({
      path: "/games/some.sdd/unitpics/skyfort.png",
      kept: true,
      owned: [],
    });
    const onRemember = vi.fn();
    await exportIt(withPicture, onRemember);
    await waitFor(() =>
      expect(
        screen.getByText(/did not write, and has been left alone/),
      ).toBeTruthy(),
    );
    // Kept, so the receipt still holds the digest of the last one coilbox wrote.
    expect(onRemember.mock.calls[0][0].exported.files).toEqual([
      { path: "/games/some.sdd/unitpics/skyfort.png", sha256: "last-written" },
    ]);
  });

  it("writes no picture when none has been taken", async () => {
    await exportIt(project as typeof withPicture);
    await waitFor(() =>
      expect(screen.getByText("/game/scripts/skyfort.lua")).toBeTruthy(),
    );
    expect(legoExportPicture).not.toHaveBeenCalled();
  });

  it("still reports the export when the picture could not be written", async () => {
    legoExportPicture.mockRejectedValue(new Error("disk full"));
    await exportIt(withPicture);
    await waitFor(() =>
      expect(screen.getByText(/build picture is not: disk full/)).toBeTruthy(),
    );
    expect(screen.getByText("/game/scripts/skyfort.lua")).toBeTruthy();
  });
});

/**
 * An atlas with no alpha channel, as the bundled one was, reads in the `.glb`
 * bake as full team colour, so a unit built from parts was written entirely in
 * team colour (#4173). The atlas has to come from the same Rust rule the `.s3o` export
 * writes it by, not straight from its file.
 */
describe("the .glb of a unit built from parts", () => {
  it("bakes the atlas as the engine rule reads it, not as the file stands", async () => {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockResolvedValue(exportResult());
    legoAtlasPng.mockResolvedValue({ dataUrl: "data:image/png;base64,ENGINE" });
    exportGlb.mockResolvedValue(null);
    show({ ...project, exportGlb: true });
    await waitFor(() =>
      expect(screen.getByText(/goes into the definition/)).toBeTruthy(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    await waitFor(() => expect(exportGlb).toHaveBeenCalled());
    expect(legoAtlasPng).toHaveBeenCalledWith({
      atlas: {
        name: "atlas.png",
        pack: null,
        writeAs: "coilbox_atlas.png",
      },
    });
    expect(exportGlb.mock.calls[0][3]).toBe("data:image/png;base64,ENGINE");
  });
});

/**
 * A re-export into a folder the receipt says the unit's files went into
 * (issue #3245): the drawer sends the fields the build decides beside the
 * last export's values, and lists what the export changed and kept.
 */
describe("the textures of a unit's atlas (issue #7491)", () => {
  const shippedIn = (folder: string, name: string) => ({
    name,
    folder,
    shipped: true as const,
  });
  const normal = shippedIn("indoor", "indoor-normal.png");
  const style = (folder: string, tex1: string, tex2: string) => ({
    tex1,
    packId: folder,
    file: shippedIn(folder, tex1),
    tex2: shippedIn(folder, tex2),
    normal,
  });
  const indoor = {
    library: {
      atlases: [
        style("indoor", "indoor-military.png", "indoor-military-tex2.png"),
        style("indoor-dim", "indoor-dim.png", "indoor-dim-tex2.png"),
      ],
    },
  } as unknown as LoadedPack;
  const NORMALTEX = 'normaltex = "unittextures/coilbox_indoor-normal.png"';

  async function sent(shown: typeof project, from: LoadedPack, over = {}) {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockResolvedValue(exportResult(over));
    show(
      shown,
      undefined,
      null,
      undefined,
      undefined,
      undefined,
      undefined,
      from,
    );
    await waitFor(() =>
      expect(screen.getByText(/goes into the definition/)).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(legoExport).toHaveBeenCalled());
    return legoExport.mock.calls[0][0];
  }

  it("are the atlas alone for a unit of the first library", async () => {
    const call = await sent(project, pack);
    expect(call.textures).toStrictEqual({
      atlas: { name: "atlas.png", pack: null, writeAs: "coilbox_atlas.png" },
      stored: [],
    });
    for (const { model } of [call, call.wreck]) {
      expect(model.texture1).toBe("coilbox_atlas.png");
      expect(model.texture2 ?? "").toBe("");
    }
    expect(call.unitDef).not.toContain("normaltex");
  });

  it.each([
    ["the library's own style", undefined, "indoor", "indoor-military"],
    ["another style", "indoor-dim.png", "indoor-dim", "indoor-dim"],
  ])("are three files for %s", async (_, atlas, folder, name) => {
    const call = await sent({ ...project, atlas }, indoor);
    const place = (pack: string, file: string) => ({
      name: file,
      pack,
      shipped: true,
      writeAs: `coilbox_${file}`,
    });
    expect(call.textures).toStrictEqual({
      atlas: place(folder, `${name}.png`),
      also: [
        place(folder, `${name}-tex2.png`),
        place("indoor", "indoor-normal.png"),
      ],
      stored: [],
    });
    for (const { model } of [call, call.wreck]) {
      expect(model.texture1).toBe(`coilbox_${name}.png`);
      expect(model.texture2).toBe(`coilbox_${name}-tex2.png`);
    }
    expect(call.unitDef).toContain(NORMALTEX);
  });

  const unplaced = { ...project, exportTexture: false };
  const placedBefore = {
    ...unplaced,
    exported: {
      dir: "/games/some.sdd",
      at: "",
      unitName: "skyfort",
      def: {
        customparams: { normaltex: "unittextures/coilbox_indoor-normal.png" },
      },
      files: [],
    },
  };

  it("names no normal map that no export has placed", async () => {
    const call = await sent(unplaced, indoor);
    expect(call.textures).toBeNull();
    expect(call.unitDef).not.toContain("normaltex");
  });

  it("goes on naming the one that an earlier export placed", async () => {
    const call = await sent(placedBefore, indoor);
    expect(call.textures).toBeNull();
    expect(call.unitDef).toContain(NORMALTEX);
  });

  it("says which of them the game had already", async () => {
    await sent(project, indoor, {
      textureKept: true,
      texturesKept: ["coilbox_indoor-military-tex2.png"],
    });
    await waitFor(() =>
      expect(screen.getAllByText(/^A texture called/)).toHaveLength(2),
    );
    expect(screen.queryByText(/that name is the game's own/)).toBeNull();
  });
});

describe("re-export", () => {
  const exportedBefore = {
    ...project,
    exported: {
      dir: "/games/some.sdd",
      at: "",
      unitName: "skyfort",
      def: { objectname: "skyfort_old", sightdistance: 0 },
      files: [
        { path: "/games/some.sdd/units/skyfort.lua", sha256: "def-digest" },
        {
          path: "/games/some.sdd/scripts/skyfort.lua",
          sha256: "script-digest",
        },
        {
          path: "/games/some.sdd/features/coilbox/skyfort_dead.lua",
          sha256: "feature-digest",
        },
      ],
    },
  };

  async function exportIt(over: Record<string, unknown>, onRemember = vi.fn()) {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockResolvedValue(exportResult(over));
    show(exportedBefore, onRemember);
    await waitFor(() =>
      expect(screen.getByText(/goes into the definition/)).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
  }

  it("sends the last export's values and the script's digest", async () => {
    await exportIt({});
    await waitFor(() => expect(legoExport).toHaveBeenCalled());
    const sent = legoExport.mock.calls[0][0];
    expect(sent.scriptWritten).toBe("script-digest");
    const objectname = sent.unitDefFields.find(
      (field: { path: string }) => field.path === "objectname",
    );
    expect(objectname).toEqual({
      path: "objectname",
      now: "skyfort",
      last: "skyfort_old",
    });
  });

  it("sends the wreck with the feature file's digest (#3310)", async () => {
    await exportIt({});
    await waitFor(() => expect(legoExport).toHaveBeenCalled());
    const sent = legoExport.mock.calls[0][0];
    expect(sent.wreck.featureWritten).toBe("feature-digest");
    expect(sent.wreck.feature).toContain('["skyfort_dead"]');
    expect(sent.wreck.model.root.name).toBe("base");
    expect(
      sent.unitDefFields.find(
        (field: { path: string }) => field.path === "corpse",
      ),
    ).toEqual({ path: "corpse", now: "skyfort_dead", last: null });
  });

  it("says when the wreck's feature file was left alone", async () => {
    await exportIt({ wreckFeature: null, wreckFeatureKept: true });
    await waitFor(() =>
      expect(
        screen.getByText(/The wreck's feature file there has been changed/),
      ).toBeTruthy(),
    );
  });

  it("lists the fields brought up to date and the ones kept", async () => {
    const onRemember = vi.fn();
    await exportIt(
      {
        unitDefFields: [
          { path: "footprintx", change: "updated", was: 1, message: null },
          { path: "objectname", change: "kept", was: "mine", message: null },
        ],
      },
      onRemember,
    );
    await waitFor(() =>
      expect(
        screen.getByText(/Brought up to date in the unit definition/),
      ).toBeTruthy(),
    );
    expect(screen.getByText(/is mine, the build gives skyfort/)).toBeTruthy();
    // The kept field keeps the value the builder last wrote in the receipt.
    expect(onRemember.mock.calls[0][0].exported.def.objectname).toBe(
      "skyfort_old",
    );
  });

  it("says why the file was left alone while the workshop holds a backup", async () => {
    await exportIt({
      unitDef: null,
      unitDefKept: { reason: "workshopBackup" },
    });
    await waitFor(() =>
      expect(
        screen.getByText(/the workshop has changes in it that you have not/),
      ).toBeTruthy(),
    );
  });
});

/**
 * A definition already in the folder with no digest in the receipt (issue
 * #4272): the person can say it is coilbox's, which records its digest so the
 * next export updates the builder's fields.
 */
describe("treating a definition as coilbox's", () => {
  const receipt = (files: { path: string; sha256: string }[]) => ({
    ...project,
    exported: {
      dir: "/games/some.sdd",
      at: "",
      unitName: "skyfort",
      def: { objectname: "skyfort_old" },
      files,
    },
  });
  const noDigest = receipt([
    { path: "/games/some.sdd/scripts/skyfort.lua", sha256: "script-digest" },
  ]);
  const label = "Treat this file as coilbox's";

  beforeEach(() => {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoReadTextFile.mockResolvedValue({ text: "return {}" });
  });

  it("is offered, with the path in a tooltip, when the receipt has no digest", async () => {
    show(noDigest);
    const button = await screen.findByRole("button", { name: label });
    expect(button.getAttribute("title")).toBe(
      "/games/some.sdd/units/skyfort.lua",
    );
  });

  it("is not offered when the receipt holds a digest for the definition", async () => {
    show(
      receipt([
        { path: "/games/some.sdd/units/skyfort.lua", sha256: "def-digest" },
      ]),
    );
    await waitFor(() => expect(legoGameLanguage).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.queryByRole("button", { name: label })).toBeNull();
  });

  it("is not offered when the definition is not in the folder", async () => {
    legoReadTextFile.mockRejectedValue(new Error("no such file"));
    show(noDigest);
    await waitFor(() => expect(legoReadTextFile).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.queryByRole("button", { name: label })).toBeNull();
  });

  it("is not offered when the folder has no receipt", async () => {
    show(project);
    await waitFor(() => expect(legoGameLanguage).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done, 20));
    expect(legoReadTextFile).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: label })).toBeNull();
  });

  it("records the file's digest without writing anything", async () => {
    const onAdopt = vi.fn();
    show(noDigest, vi.fn(), null, onAdopt);
    fireEvent.click(await screen.findByRole("button", { name: label }));
    await waitFor(() => expect(onAdopt).toHaveBeenCalled());
    const files = onAdopt.mock.calls[0][0].exported.files;
    expect(files[0].path).toBe("/games/some.sdd/units/skyfort.lua");
    expect(files[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(files[0].sha256).toBe(
      Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode("return {}"),
          ),
        ),
        (b) => b.toString(16).padStart(2, "0"),
      ).join(""),
    );
    expect(files).toHaveLength(2);
    expect(legoExport).not.toHaveBeenCalled();
  });

  it("makes the next export send the builder's fields", async () => {
    const onAdopt = vi.fn();
    const view = show(noDigest, vi.fn(), null, onAdopt);
    await waitFor(() =>
      expect(screen.getByText(/goes into the definition/)).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(legoExport).toHaveBeenCalled());
    expect(legoExport.mock.calls[0][0].unitDefFields).toBeNull();

    legoExport.mockReset();
    legoExport.mockResolvedValue(exportResult());
    fireEvent.click(await screen.findByRole("button", { name: label }));
    await waitFor(() => expect(onAdopt).toHaveBeenCalled());
    view.unmount();
    show({ ...noDigest, ...onAdopt.mock.calls[0][0] });
    await waitFor(() =>
      expect(screen.getByText(/goes into the definition/)).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(legoExport).toHaveBeenCalled());
    const sent = legoExport.mock.calls[0][0].unitDefFields;
    expect(sent).not.toBeNull();
    expect(
      sent.find((f: { path: string }) => f.path === "objectname").last,
    ).toBe("skyfort_old");
    expect(screen.queryByRole("button", { name: label })).toBeNull();
  });
});

describe("a unit with loadouts (issue #3282)", () => {
  /** "Loadout 1" and "Heavy", where Heavy has a gun piece the first does not. */
  function twoLoadouts() {
    let n = 0;
    const added = addLoadout(project, {
      newId: () => `l${++n}`,
      name: "Heavy",
    });
    const heavy = {
      ...added,
      pieces: [
        ...added.pieces,
        {
          ...added.pieces[0],
          id: "gun",
          name: "gun",
          parentId: "base",
          inLoadout: true as const,
        },
      ],
    };
    return { ...switchLoadout(heavy, "l1"), exportDir: project.exportDir };
  }

  async function open(shown: ReturnType<typeof twoLoadouts>) {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockImplementation(async (args: { unitName: string }) =>
      exportResult({ model: `/game/objects3d/${args.unitName}.s3o` }),
    );
    const onRememberLoadout = vi.fn();
    const onRemember = vi.fn();
    show(shown, onRemember, null, vi.fn(), onRememberLoadout);
    await waitFor(() =>
      expect(screen.getByText(/goes into the definition/)).toBeTruthy(),
    );
    return { onRememberLoadout, onRemember };
  }

  it("writes the loadout on screen under its own name and receipt", async () => {
    const { onRememberLoadout, onRemember } = await open(twoLoadouts());
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(legoExport).toHaveBeenCalledTimes(1));
    const sent = legoExport.mock.calls[0][0];
    expect(sent.unitName).toBe("skyfort_loadout_1");
    expect(sent.unitDef).toContain("skyfort_loadout_1");
    expect(sent.unitDef).toContain("Sky Fortress Loadout 1");
    await waitFor(() => expect(onRememberLoadout).toHaveBeenCalledTimes(1));
    expect(onRememberLoadout.mock.calls[0][0]).toBe("l1");
    expect(onRememberLoadout.mock.calls[0][2].unitName).toBe(
      "skyfort_loadout_1",
    );
    expect(onRemember).not.toHaveBeenCalled();
  });

  it("writes every loadout, each with its own model, definition and receipt", async () => {
    const { onRememberLoadout } = await open(twoLoadouts());
    fireEvent.click(screen.getByRole("radio", { name: "All loadouts" }));
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(legoExport).toHaveBeenCalledTimes(2));
    const [first, second] = legoExport.mock.calls.map((call) => call[0]);
    expect([first.unitName, second.unitName]).toEqual([
      "skyfort_loadout_1",
      "skyfort_heavy",
    ]);
    expect(JSON.stringify(first.model)).not.toBe(JSON.stringify(second.model));
    expect(first.unitDef).not.toBe(second.unitDef);
    await waitFor(() => expect(onRememberLoadout).toHaveBeenCalledTimes(2));
    expect(onRememberLoadout.mock.calls.map((call) => call[0])).toEqual([
      "l1",
      "l2",
    ]);
    expect(await screen.findByText("skyfort_heavy written")).toBeTruthy();
  });

  it("says which files of a loadout failed when every loadout is written (#6750)", async () => {
    legoExportPicture.mockImplementation(async ({ unitName }) => {
      if (unitName === "skyfort_heavy") throw new Error("disk full");
      return { path: `/game/${unitName}.png`, kept: false, owned: [] };
    });
    const base = twoLoadouts();
    await open({
      ...base,
      pieces: base.pieces.map((piece) => ({
        ...piece,
        role: "turret",
        weapon: {
          fires: { from: "library", projectId: "w1", key: "laser_copy" },
        },
      })),
      picture: {
        size: 320,
        background: null,
        view: "right" as const,
        takenAt: "2026-10-16T00:00:00Z",
        fingerprint: "f",
      },
    });
    legoExport.mockResolvedValue(
      exportResult({
        unitDefFields: [
          { path: "maxthisunit", change: "refused", message: "not a number" },
        ],
      }),
    );
    fireEvent.click(screen.getByRole("radio", { name: "All loadouts" }));
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    const heavy = (await screen.findByText("skyfort_heavy written")).closest(
      "li",
    );
    const first = screen.getByText("skyfort_loadout_1 written").closest("li");
    expect(heavy?.textContent).toContain("build picture is not: disk full");
    expect(first?.textContent).not.toContain("disk full");
    expect(first?.textContent).toContain("Weapon left out: laser_copy");
    expect(first?.textContent).toContain("maxthisunit: not a number");
  });

  it("names the units from the drawer", async () => {
    const onLoadoutUnitName = vi.fn();
    legoGameLanguage.mockResolvedValue({ texts: {} });
    show(twoLoadouts(), vi.fn(), null, vi.fn(), vi.fn(), onLoadoutUnitName);
    const input = await screen.findByLabelText("Unit name for Heavy");
    fireEvent.change(input, { target: { value: "Big Gun" } });
    fireEvent.blur(input);
    expect(onLoadoutUnitName).toHaveBeenCalledWith("l2", "Big Gun");
  });

  it("sends the loadout's own receipt when it is exported again", async () => {
    const base = twoLoadouts();
    const receipt = {
      dir: "/games/some.sdd",
      at: "t",
      unitName: "skyfort_loadout_1",
      def: {},
      files: [
        { path: "/games/some.sdd/units/skyfort_loadout_1.lua", sha256: "mine" },
        { path: "/games/some.sdd/scripts/skyfort_loadout_1.lua", sha256: "s" },
      ],
    };
    await open({
      ...base,
      loadouts: base.loadouts?.map((l) =>
        l.id === "l1" ? { ...l, exported: receipt } : l,
      ),
    });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(legoExport).toHaveBeenCalled());
    const sent = legoExport.mock.calls[0][0];
    expect(sent.scriptWritten).toBe("s");
    expect(sent.unitDefFields).not.toBeNull();
  });

  it("offers to claim the definition of every loadout that has no digest", async () => {
    const base = twoLoadouts();
    const noDigest = (unitName: string) => ({
      dir: "/games/some.sdd",
      at: "t",
      unitName,
      def: {},
      files: [],
    });
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoReadTextFile.mockResolvedValue({ text: "return {}" });
    const onAdoptLoadout = vi.fn();
    render(
      <ExportDrawer
        open
        onOpenChange={vi.fn()}
        project={{
          ...base,
          loadouts: base.loadouts?.map((l) => ({
            ...l,
            exported: noDigest(
              l.id === "l1" ? "skyfort_loadout_1" : "skyfort_heavy",
            ),
          })),
        }}
        pack={pack}
        raw={null}
        onRemember={vi.fn()}
        onStale={vi.fn()}
        onAdopt={vi.fn()}
        onRememberLoadout={vi.fn()}
        onAdoptLoadout={onAdoptLoadout}
        onLoadoutUnitName={vi.fn()}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Treat skyfort_heavy.lua as coilbox's",
      }),
    );
    await waitFor(() => expect(onAdoptLoadout).toHaveBeenCalled());
    expect(onAdoptLoadout.mock.calls[0][0]).toBe("l2");
    expect(
      screen.getByRole("button", {
        name: "Treat skyfort_loadout_1.lua as coilbox's",
      }),
    ).toBeTruthy();
  });
});

describe("the skeleton widget's file (issue #5181)", () => {
  const FILE = "/data/LuaUI/Config/coilbox_skeletons/TG.json";
  const withSkeleton = (exportDir: string) => ({
    ...project,
    exportDir,
    game: { name: "Test Game 1.0", archive: "test_1", shortname: "TG" },
    skeleton: { plan: "biped", proportions: {} },
    pieces: [{ ...project.pieces[0], bone: "body" }],
  });

  it("writes a unit's plan bones when the game folder is in a content root", async () => {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockResolvedValue(exportResult());
    show(withSkeleton("/data/games/some.sdd"));

    fireEvent.click(await screen.findByRole("button", { name: "Export" }));
    expect(await screen.findByText(FILE)).toBeTruthy();
    const file = JSON.parse(disk.get(FILE) ?? "{}");
    expect(file.units.skyfort.evidence).toBe("built");
    expect(Object.values(file.units.skyfort.pieces)).toEqual([
      { bone: "body", label: project.pieces[0].name },
    ]);
  });

  it("writes nothing for a folder that says nothing of a content root", async () => {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockResolvedValue(exportResult());
    show(withSkeleton("/mods/some.sdd"));

    fireEvent.click(await screen.findByRole("button", { name: "Export" }));
    await waitFor(() => expect(legoExport).toHaveBeenCalled());
    await screen.findByText("/game/units/skyfort.lua");
    expect(disk.size).toBe(0);
  });

  it("also writes the file under the short name of a mutator in the folder (issue #5193)", async () => {
    const MUTATOR_FILE = "/data/LuaUI/Config/coilbox_skeletons/MUT.json";
    scannedGames.mockReturnValue([
      {
        name: "Mutator 1",
        primaryArchive: { name: "mutator_1", path: "/data/games/some.sdd" },
        info: { shortname: "MUT" },
      },
    ]);
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockResolvedValue(exportResult());
    show(withSkeleton("/data/games/some.sdd"));

    fireEvent.click(await screen.findByRole("button", { name: "Export" }));
    expect(await screen.findByText(MUTATOR_FILE)).toBeTruthy();
    expect(screen.getByText(FILE)).toBeTruthy();
    expect(disk.get(MUTATOR_FILE)).toBe(disk.get(FILE));
  });

  it("asks for the scan when none has answered yet", async () => {
    const MUTATOR_FILE = "/data/LuaUI/Config/coilbox_skeletons/MUT.json";
    scanReady = false;
    scannedGames.mockReturnValue([
      {
        name: "Mutator 1",
        primaryArchive: { name: "mutator_1", path: "/data/games/some.sdd" },
        info: { shortname: "MUT" },
      },
    ]);
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockResolvedValue(exportResult());
    show(withSkeleton("/data/games/some.sdd"));

    fireEvent.click(await screen.findByRole("button", { name: "Export" }));
    expect(await screen.findByText(MUTATOR_FILE)).toBeTruthy();
  });

  it("reports a file it could not write and keeps the export", async () => {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    legoExport.mockResolvedValue(exportResult());
    disk.set(FILE, "{ broken");
    show(withSkeleton("/data/games/some.sdd"));

    fireEvent.click(await screen.findByRole("button", { name: "Export" }));
    expect(
      await screen.findByText(
        /The unit is exported, but its skeleton file is not:/,
      ),
    ).toBeTruthy();
    expect(disk.get(FILE)).toBe("{ broken");
  });
});

describe("files a rename left behind", () => {
  const left = (dir: string, unitName: string) => ({
    dir,
    at: "",
    unitName,
    files: [{ path: `${dir}/units/${unitName}.lua`, sha256: "s" }],
  });
  const gone = { ours: [], kept: [], missing: [], dryRun: true };

  async function open(staleExports: ReturnType<typeof left>[]) {
    legoGameLanguage.mockResolvedValue({ texts: {} });
    const onStale = vi.fn();
    show(
      { ...project, staleExports } as typeof project,
      vi.fn(),
      null,
      vi.fn(),
      vi.fn(),
      vi.fn(),
      onStale,
    );
    await screen.findByText(/goes into the definition/);
    await waitFor(() =>
      expect(legoExportStale).toHaveBeenCalledTimes(staleExports.length),
    );
    await act(async () => {});
    return onStale;
  }

  it("are remembered while their folder cannot be read (#6830)", async () => {
    legoExportStale.mockRejectedValue(new Error("not a folder"));
    const onStale = await open([left("/away", "old")]);
    expect(onStale).not.toHaveBeenCalled();
    expect(screen.queryByText("Left behind by a rename")).toBeNull();
  });

  it("are forgotten once the folder no longer holds them", async () => {
    legoExportStale.mockResolvedValue(gone);
    const onStale = await open([left("/games/some.sdd", "old")]);
    expect(onStale).toHaveBeenCalledWith([]);
  });

  it("are remembered in a folder that cannot be read when another one is clear (#6830)", async () => {
    legoExportStale.mockImplementation(async ({ dir }) => {
      if (dir === "/away") throw new Error("not a folder");
      return gone;
    });
    const away = left("/away", "old");
    const onStale = await open([away, left("/games/some.sdd", "old")]);
    expect(onStale).toHaveBeenCalledWith([away]);
  });

  it("can be removed from one of two games that hold the same old name (#6751)", async () => {
    legoExportStale.mockImplementation(({ dir, dryRun }) =>
      dryRun
        ? Promise.resolve({ ...gone, ours: [`${dir}/units/old.lua`] })
        : new Promise(() => {}),
    );
    await open([left("/games/a.sdd", "old"), left("/games/b.sdd", "old")]);
    fireEvent.click(
      screen.getAllByRole("button", { name: "Remove the 1 file" })[0],
    );
    expect(screen.getAllByRole("button", { name: "Removing" })).toHaveLength(1);
  });
});
