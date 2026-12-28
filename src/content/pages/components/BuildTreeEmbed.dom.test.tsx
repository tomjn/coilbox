// @vitest-environment happy-dom
/**
 * Issue #6726: the embed said a game had no build options while its units were
 * still being read or could not be read, and showed a skeleton forever when the
 * game's details could not be read.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  info: {} as Record<string, unknown>,
  units: {} as Record<string, unknown>,
}));

vi.mock("../../config", () => ({
  useScanTargetSelection: () => ({
    selected: { enginePath: "/e", rootPath: "/d" },
  }),
  useUnitsyncScan: () => ({
    data: {
      games: [
        { name: "Some Game", info: {}, primaryArchive: { name: "some.sdz" } },
      ],
    },
    loading: false,
    error: null,
  }),
  useUnitsyncGameInfo: () => reads.info,
  useUnitsyncUnitBuildpics: () => new Map(),
  useUnitsyncUnitDataset: () => reads.units,
}));
vi.mock("./BuildTreeDrawer", () => ({
  BuildTreeDrawer: () => <div data-testid="tree" />,
}));
vi.mock("./FactionBuildList", () => ({
  FactionBuildList: () => <div data-testid="tree" />,
}));

import { BuildTreeEmbed } from "./BuildTreeEmbed";

const reloadInfo = vi.fn();
const reloadUnits = vi.fn();
const READY_INFO = {
  info: { sides: [{ name: "Arm", startUnit: "armcom" }] },
  loading: false,
  status: "ready",
  reload: reloadInfo,
};

const skeleton = (c: HTMLElement) => c.querySelector('[data-slot="skeleton"]');

beforeEach(() => {
  reads.info = READY_INFO;
  reads.units = {
    dataset: { units: [{ name: "armcom" }], errors: [] },
    loading: false,
    status: "ready",
    reload: reloadUnits,
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe.each(["graph", "buttons"] as const)("the %s embed", (mode) => {
  const show = () => render(<BuildTreeEmbed arg="Some Game" mode={mode} />);

  it("draws once the units are read", () => {
    const { container } = show();
    expect(screen.getByTestId("tree")).toBeTruthy();
    expect(skeleton(container)).toBeNull();
  });

  it("shows a skeleton while the units are read", () => {
    reads.units = { dataset: null, loading: true, status: "loading" };
    const { container } = show();
    expect(skeleton(container)).not.toBeNull();
    expect(screen.queryByTestId("tree")).toBeNull();
  });

  it("says the units could not be read, why, and reads them again on Retry", () => {
    reads.units = {
      dataset: { units: [], errors: ["bad unit defs"] },
      loading: false,
      status: "error",
      reload: reloadUnits,
    };
    const { container } = show();
    expect(screen.getByText("Could not read this game's units")).toBeTruthy();
    expect(screen.getByText("bad unit defs")).toBeTruthy();
    expect(skeleton(container)).toBeNull();
    expect(screen.queryByTestId("tree")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(reloadUnits).toHaveBeenCalledOnce();
  });

  it("says the details could not be read, and reads them again on Retry", () => {
    reads.info = {
      info: null,
      loading: false,
      status: "error",
      reload: reloadInfo,
    };
    const { container } = show();
    expect(screen.getByText("Could not read this game's details")).toBeTruthy();
    expect(skeleton(container)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(reloadInfo).toHaveBeenCalledOnce();
  });
});
