// @vitest-environment happy-dom
/**
 * The comparison of the start positions (issue #7424): the table, what it marks, and
 * what the chosen start hands to the 3D view. The figures are
 * `startComparison.test.ts`.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StartBox } from "../../mapDoc";
import type { Heights } from "../../playability";
import { LAND_RGB } from "../../terrainLayers";
import { StartTable } from "./StartTable";
import { useStartComparison } from "./useStartComparison";

const m = vi.hoisted(() => ({
  drawPixels: vi.fn(),
  moveDefs: [] as object[],
  unitsRead: vi.fn(),
}));
const GAME = { name: "Some Game", primaryArchive: { name: "somegame.sdz" } };
vi.mock("./usePlayabilityGame", () => ({
  usePlayabilityGame: () => ({
    selected: { enginePath: "/engine", rootPath: "/data" },
    game: GAME,
  }),
}));
vi.mock("@/workshop/config", async () => {
  const { useMemo } = await import("react");
  return {
    useUnitDefs: (_e: string, _d: string, archive?: string) => {
      m.unitsRead(archive);
      const defs = useMemo(
        () => ({
          units: {
            lab: { footprintx: 4, footprintz: 4, maxslope: 10 },
            tower: { footprintx: 4, footprintz: 4, maxslope: 10 },
            tank: { movementclass: "TANK3" },
            walker: { movementclass: "KBOT2" },
          },
          moveDefs: m.moveDefs,
        }),
        [],
      );
      return archive
        ? { defs, defsFor: archive, status: "ready", error: null }
        : { defs: null, defsFor: null, status: "idle", error: null };
    },
  };
});
const LAYER = { drawPixels: m.drawPixels };
vi.mock("@/lib/useHeatmapLayer", () => ({
  useHeatmapSceneLayer: () => LAYER,
}));

const TANK = { name: "TANK3", maxslope: 15 };
const KBOT = { name: "KBOT2", maxslope: 30 };

/** 64 by 64 cells of 16 elmos, with a wall in the middle when `wall` is set. */
function ground(wall = false): Heights {
  const words = new Uint16Array(129 * 129);
  if (wall)
    for (let z = 0; z < 129; z++)
      for (let x = 62; x < 67; x++) words[z * 129 + x] = 65535;
  return { words, width: 129, height: 129, minHeight: 10, maxHeight: 510 };
}
const FLAT = ground();
const WALL = ground(true);
const STARTS = [
  { x: 200, z: 504 },
  { x: 824, z: 504 },
];
const SPOTS = [
  { x: 200, z: 300, metal: 2 },
  { x: 824, z: 300, metal: 2 },
  { x: 824, z: 700, metal: 1.5 },
];
const NO_BOXES: StartBox[] = [];

let chosenSpots: unknown;
function Table({
  heights = FLAT,
  starts = STARTS,
  boxes = NO_BOXES,
  wanted = true,
  income = 1,
}) {
  const comparison = useStartComparison({
    handle: null,
    heights,
    starts,
    boxes,
    spots: SPOTS,
    extractorRadius: 90,
    game: { name: "Some Game", onChange: () => {} },
    wanted,
  });
  chosenSpots = comparison.chosenSpots;
  const extractsMetal = income / 1000;
  return (
    <StartTable
      comparison={comparison}
      extractor={income ? { id: "mex", name: "Mex", extractsMetal } : null}
    />
  );
}

/** The cells of a start's row, as text. */
const row = async (name: string) => {
  const button = await screen.findByRole("button", { name });
  const cells = within(button.closest("tr") as HTMLElement).getAllByRole(
    "cell",
  );
  return cells.map((cell) => cell.textContent);
};

beforeEach(() => {
  m.moveDefs = [TANK, KBOT];
  m.drawPixels.mockReset();
  m.unitsRead.mockReset();
});
afterEach(cleanup);

describe("the table of the starts", () => {
  it("has a row for each start and marks the one behind", async () => {
    render(<Table />);
    const first = await row("start 1");
    const second = await row("start 2");
    expect(first[1]).toBe("21 spot1.5 behind");
    expect(second[1]).toBe("3.52 spots");
    // They are level in all the rest.
    expect(first.slice(2)).toEqual(second.slice(2));
    expect(first.slice(3, 5)).toEqual(["624", "624"]);
    // What of the game it measures with.
    expect(screen.getByText("TANK3")).toBeTruthy();
    expect(screen.getByText("KBOT2")).toBeTruthy();
    expect(screen.getByText("lab")).toBeTruthy();
  });

  it("shows what the extractor earns, or the amounts without one", async () => {
    render(<Table income={2} />);
    expect((await row("start 1"))[1]).toBe("41 spot3 behind");
    expect(screen.getByText("Metal a second")).toBeTruthy();
    cleanup();
    render(<Table income={0} />);
    expect((await row("start 1"))[1]).toBe("21 spot1.5 behind");
    expect(screen.queryByText("Metal a second")).toBeNull();
  });

  it("says in words that there is no way, and that there is no enemy", async () => {
    render(<Table heights={WALL} />);
    expect((await row("start 1")).slice(3, 5)).toEqual([
      "Cannot reach one",
      "Cannot reach one",
    ]);
    cleanup();
    const all = [0, 1024].map((x) => ({ x, z: 0 }));
    const box: StartBox = {
      nameLong: "",
      nameShort: "",
      startPoints: [],
      boxes: [[...all, ...all.map(({ x }) => ({ x: 1024 - x, z: 1024 }))]],
    };
    const one = [box];
    render(<Table boxes={one} />);
    expect((await row("start 1")).slice(3, 5)).toEqual([
      "No enemy",
      "No enemy",
    ]);
  });

  it("has no column for a kind of unit that the game does not have", async () => {
    m.moveDefs = [TANK];
    render(<Table />);
    expect(await row("start 1")).toHaveLength(5);
    expect(screen.queryByText("Way to an enemy, kbot")).toBeNull();
  });

  it("shows the land and the spots of the chosen start until it is let go", async () => {
    render(<Table />);
    const button = await screen.findByRole("button", { name: "start 2" });
    expect(chosenSpots).toBeNull();
    fireEvent.click(button);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(chosenSpots).toEqual([SPOTS[1], SPOTS[2]]);
    const [rgba, width, height] = m.drawPixels.mock.lastCall ?? [];
    expect([width, height]).toEqual([64, 64]);
    const cell = (x: number, z: number) => [
      ...rgba.slice((z * 64 + x) * 4, (z * 64 + x) * 4 + 4),
    ];
    expect(cell(60, 30).slice(0, 3)).toEqual([...LAND_RGB]);
    expect(cell(60, 30)[3]).toBeGreaterThan(0);
    expect(cell(3, 30)[3]).toBe(0);
    // The row takes a click as well as its button does.
    fireEvent.click(button.closest("tr") as HTMLElement);
    expect(chosenSpots).toBeNull();
    expect(m.drawPixels.mock.lastCall).toEqual([null, 0, 0]);
  });

  it("follows a change of the ground and keeps the last figures until then", async () => {
    const { rerender } = render(<Table />);
    const button = await screen.findByRole("button", { name: "start 1" });
    fireEvent.click(button);
    rerender(<Table heights={WALL} />);
    // Still the same button, with the focus where it was.
    expect(screen.getByRole("button", { name: "start 1" })).toBe(button);
    await waitFor(async () =>
      expect((await row("start 1"))[3]).toBe("Cannot reach one"),
    );
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });

  it("reads and shows nothing with one start or while it is not on screen", async () => {
    const one = [STARTS[0]];
    const { container, rerender } = render(<Table starts={one} />);
    expect(container.textContent).toBe("");
    rerender(<Table wanted={false} />);
    expect(container.textContent).toBe("");
    expect(m.unitsRead.mock.calls.every(([archive]) => !archive)).toBe(true);
  });
});
