// @vitest-environment happy-dom
/**
 * Opening a unit from a game offers a skeleton proposed from the roles its
 * script proposed (#5185), and passes those roles on when it is taken.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AdoptedScript } from "../../adoptGameScript";
import type { RoleFindings } from "../../inferRoles";
import { type LegoPiece, newProject } from "../../model";
import { GameModelDrawer } from "./GameModelDrawer";

const project = (() => {
  const base = newProject({
    id: "u",
    rootPieceId: "root",
    name: "Gun",
    packId: "p",
    packVersion: "1",
    now: "2026-11-10T00:00:00.000Z",
  });
  const turret: LegoPiece = {
    id: "turret",
    name: "turret",
    parentId: "root",
    partId: null,
    position: [0, 10, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
  return { ...base, pieces: [...base.pieces, turret] };
})();

const findings: RoleFindings = {
  proposals: [
    {
      pieceName: "turret",
      role: "turret",
      evidence: "observed",
      callin: "AimWeapon1",
    },
  ],
  legs: [],
  notes: [],
  error: null,
};

/** What the two reads answer. A test holds one back by putting a promise it
 *  settles itself here. */
const reads = vi.hoisted(() => ({
  model: null as unknown,
  script: null as unknown,
}));

const GAME = {
  name: "Test Game",
  primaryArchive: { name: "test.sdz" },
  dependencyArchives: [],
  info: {},
};

vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/e", dataDir: "/d" },
  }),
}));
vi.mock("@/content/config", () => ({
  useUnitsyncScan: () => ({ data: { games: [GAME] }, loading: false }),
  useUnitsyncArchiveTree: () => ({
    tree: { files: [], archivePath: "/d/test.sdz" },
    loading: false,
  }),
  useUnitsyncUnitDataset: () => ({ dataset: { units: [] }, status: "ready" }),
  useUnitsyncUnitBuildpics: () => ({ units: {} }),
}));
vi.mock("../../projects", () => ({
  useLegoProjects: () => ({ projects: [] }),
}));
vi.mock("../../gameModels", () => ({
  gameModelRows: () => ({
    rows: [{ member: "objects3d/gun.s3o", label: "gun", unit: "gun" }],
    unresolvedUnits: 0,
    unopenableUnits: 0,
  }),
}));
vi.mock("../../gameImport", () => ({
  modelSource: () => "game",
  stageModel: async () => ({ path: "/tmp/gun.s3o", staged: null }),
  stageTextures: async () => undefined,
}));
vi.mock("../../unitGame", () => ({ gameRecordFor: () => undefined }));
vi.mock("../../adoptGameScript", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../adoptGameScript")>()),
  adoptGameScript: async () => reads.script,
}));
vi.mock("./ImportResult", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ImportResult")>()),
  readModel: async () => reads.model,
}));

afterEach(cleanup);

const model = {
  state: "imported",
  refused: "not made here",
  imported: {
    project,
    meshes: 0,
    vertices: 0,
    triangles: 0,
    converted: 0,
    bytes: 0,
  },
};

function script(found: RoleFindings | null): AdoptedScript {
  return {
    script: "return {}",
    member: "scripts/gun.lua",
    kind: "lua",
    declared: null,
    findings: found,
    converted: null,
    compiled: null,
    unitDef: null,
    includes: {},
    notes: [],
  };
}

/** A read that waits for the test to answer it. */
function held() {
  let resolve: (value: unknown) => void = () => {};
  const promise = new Promise<unknown>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function pickGun() {
  const onOpened = vi.fn();
  render(
    <GameModelDrawer
      open
      onOpenChange={vi.fn()}
      onOpened={onOpened}
      onExisting={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Test Game/ }));
  fireEvent.click(await screen.findByRole("button", { name: /gun/ }));
  return { onOpened };
}

async function openGun(found: RoleFindings | null) {
  reads.model = model;
  reads.script = script(found);
  const picked = await pickGun();
  await screen.findByText("scripts/gun.lua");
  return picked;
}

describe("GameModelDrawer proposing a skeleton (#5185)", () => {
  it("offers it for a unit with roles proposed, and passes them on", async () => {
    const { onOpened } = await openGun(findings);
    const offer = screen.getByRole("checkbox", { name: "Propose a skeleton" });
    expect(offer.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Open Gun" }));

    expect(onOpened).toHaveBeenCalledWith(expect.anything(), findings);
  });

  it("opens without one when the offer is turned off", async () => {
    const { onOpened } = await openGun(findings);
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Propose a skeleton" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Open Gun" }));

    expect(onOpened).toHaveBeenCalledWith(expect.anything(), undefined);
  });

  it("passes on only the roles left ticked", async () => {
    const { onOpened } = await openGun(findings);
    fireEvent.click(screen.getByRole("checkbox", { name: /turret is/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open Gun" }));

    expect(onOpened).toHaveBeenCalledWith(expect.anything(), {
      ...findings,
      proposals: [],
    });
  });

  it("does not offer it when no roles were proposed", async () => {
    await openGun({ ...findings, proposals: [] });
    expect(
      screen.queryByRole("checkbox", { name: "Propose a skeleton" }),
    ).toBeNull();
  });
});

describe("GameModelDrawer while a unit is being read (#7331)", () => {
  it("cannot open the unit until its script has been read", async () => {
    const heldModel = held();
    const heldScript = held();
    reads.model = heldModel.promise;
    reads.script = heldScript.promise;
    const { onOpened } = await pickGun();

    await screen.findByText("Reading the model.");
    expect(screen.queryByRole("button", { name: /Open Gun/ })).toBeNull();

    heldModel.resolve(model);
    // Whichever name the button is first drawn with, it must be off.
    const button = await screen.findByRole<HTMLButtonElement>("button", {
      name: /Open Gun|Reading the animation/,
    });
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onOpened).not.toHaveBeenCalled();

    heldScript.resolve(script(findings));
    await screen.findByRole("checkbox", { name: /turret is/ });
    fireEvent.click(screen.getByRole("button", { name: "Open Gun" }));
    expect(onOpened).toHaveBeenCalledWith(expect.anything(), findings);
  });
});
