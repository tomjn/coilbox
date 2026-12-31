// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { box } from "../../layoutRooms";
import { emptyMapDoc, type MapDoc, type MetalSpot } from "../../mapDoc";
import { MetalToolPanel } from "./MetalToolPanel";
import type { ExtractorChoice } from "./useExtractorChoice";

const m = vi.hoisted(() => ({
  authorSpots: [] as MetalSpot[],
  /** What the document holds. */
  spots: [] as MetalSpot[],
  select: vi.fn(),
  selected: null as number | null,
  newMark: null as string | null,
  setNewMark: vi.fn(),
  changes: vi.fn(),
  focusOn: vi.fn(),
  extractor: null as ExtractorChoice | null,
  amount: "",
  setAmount: vi.fn(),
}));

vi.mock("../../useMirror", () => ({
  useMirror: () => ({
    symmetry: "none",
    worldWidth: 1024,
    worldHeight: 1024,
    mirror: false,
  }),
}));
vi.mock("./metalToolContext", () => ({
  useMetalTool: () => ({
    selected: m.selected,
    select: m.select,
    focusOn: m.focusOn,
    amount: m.amount,
    setAmount: m.setAmount,
    extractor: m.extractor,
    starts: [],
    measured: [],
    layout: [],
    authorSpots: m.authorSpots,
    folder: "",
    newMark: m.newMark,
    setNewMark: m.setNewMark,
  }),
}));

vi.mock("@/content/config", () => ({
  useUnitsyncGameHeaders: () => ({ headers: new Map() }),
}));
vi.mock("@/play/pages/components/GamePickerButton", () => ({
  GamePickerField: () => null,
}));

afterEach(() => {
  cleanup();
  m.authorSpots = [];
  m.selected = null;
  m.newMark = null;
  m.extractor = null;
  m.amount = "";
  vi.clearAllMocks();
});

const marks = [{ picture: "ore", x: 1, z: -2 }];
const offer = () =>
  screen.queryByRole("button", { name: /spots in map_metal_layout\.lua$/ });

function Panel({ spots }: { spots: MetalSpot[] }) {
  const [doc, change] = useState({ ...emptyMapDoc(), metalSpots: spots });
  m.spots = doc.metalSpots;
  return (
    <MetalToolPanel doc={doc} change={(next) => change({ ...doc, ...next })} />
  );
}

it("does not offer the author's spots when only marks differ", () => {
  m.authorSpots = [{ x: 100, z: 200, metal: 2 }];
  render(<Panel spots={[{ x: 100, z: 200, metal: 2, marks }]} />);
  expect(offer()).toBeNull();
});

it("keeps the marks at the same places when the author's spots are used", () => {
  m.authorSpots = [
    { x: 100, z: 200, metal: 2 },
    { x: 300, z: 400, metal: 3 },
  ];
  const spots = [
    { x: 100, z: 200, metal: 9, marks },
    { x: 500, z: 600, metal: 4, marks },
  ];
  render(<Panel spots={spots} />);
  fireEvent.click(offer() as HTMLElement);
  expect(m.spots).toEqual([
    { x: 100, z: 200, metal: 2, marks },
    { x: 300, z: 400, metal: 3 },
  ]);
  expect(offer()).toBeNull();
});

it("selects the spot pressed in the list and turns the camera to it", () => {
  m.authorSpots = [];
  render(
    <Panel
      spots={[
        { x: 16, z: 32, metal: 1 },
        { x: 48, z: 64, metal: 2 },
      ]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /^2\. X 48/ }));
  expect(m.select).toHaveBeenCalledWith(1);
  expect(m.focusOn).toHaveBeenCalledWith(1);
});

const forAll = () =>
  screen.getByRole("button", {
    name: "Use for all spots",
  }) as HTMLButtonElement;

const tenSpots = (own?: MetalSpot["marks"]): MetalSpot[] =>
  Array.from({ length: 10 }, (_, i) => ({
    x: 16 * i,
    z: 32,
    metal: 2,
    ...(own && { marks: own }),
  }));

/** The panel over a document with an undo stack, as the rail keeps one. */
function Marked({ spots }: { spots: MetalSpot[] }) {
  const [history, setHistory] = useState<MapDoc[]>([
    {
      ...emptyMapDoc(),
      markPictures: { ore: "marks/ore.png", rock: "marks/rock.png" },
      metalSpots: spots,
    },
  ]);
  const doc = history[history.length - 1];
  m.spots = doc.metalSpots;
  return (
    <>
      <MetalToolPanel
        doc={doc}
        change={(next) => {
          m.changes();
          setHistory((past) => [...past, { ...doc, ...next }]);
        }}
      />
      <button type="button" onClick={() => setHistory((p) => p.slice(0, -1))}>
        Undo
      </button>
    </>
  );
}

const centred = [{ picture: "ore", x: 0, z: 0 }];

it("gives ten spots the chosen mark in one step, which one undo takes back", () => {
  m.newMark = "ore";
  render(<Marked spots={tenSpots()} />);
  fireEvent.click(forAll());
  expect(m.spots).toEqual(tenSpots(centred));
  expect(m.changes).toHaveBeenCalledTimes(1);
  expect(m.setNewMark).toHaveBeenCalledWith("ore");
  expect(forAll().disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(m.spots).toEqual(tenSpots());
});

it("takes the mark off every spot with None chosen", () => {
  render(<Marked spots={tenSpots(marks)} />);
  fireEvent.click(forAll());
  expect(m.spots).toStrictEqual(tenSpots());
  expect(forAll().disabled).toBe(true);
});

it("gives every spot the selected spot's mark, at its place", () => {
  const spots = tenSpots(centred);
  spots[3] = { ...spots[3], marks };
  m.selected = 3;
  m.newMark = "rock";
  render(<Marked spots={spots} />);
  fireEvent.click(forAll());
  expect(m.spots).toEqual(tenSpots(marks));
  expect(m.setNewMark).toHaveBeenCalledWith("ore");
});

it("replaces the several marks a spot has", () => {
  const two = [...marks, { picture: "rock", x: 8, z: 8 }];
  m.newMark = "ore";
  render(<Marked spots={tenSpots(two)} />);
  fireEvent.click(forAll());
  expect(m.spots).toEqual(tenSpots(centred));
});

it("is off when the selected spot has several marks", () => {
  m.selected = 0;
  render(<Marked spots={tenSpots([...marks, ...marks])} />);
  expect(forAll().disabled).toBe(true);
});

it("is on for the same picture at another place", () => {
  m.newMark = "ore";
  render(<Marked spots={tenSpots(marks)} />);
  expect(forAll().disabled).toBe(false);
});

it("is off with no spots", () => {
  m.newMark = "ore";
  render(<Marked spots={[]} />);
  expect(forAll().disabled).toBe(true);
});

const mex = { id: "mex", name: "Metal Extractor", extractsMetal: 0.001 };
const moho = { id: "moho", name: "Moho Mine", extractsMetal: 0.004 };

const withExtractor = (chosen: typeof mex | null): ExtractorChoice => ({
  gameName: "Game 1",
  chooseGame: () => {},
  games: [],
  enginePath: "/engine",
  rootPath: "/data",
  scanning: false,
  scanError: null,
  reading: false,
  error: null,
  extractors: chosen ? [mex, moho] : [],
  chosen,
  choose: () => {},
});

const field = (name: string) =>
  screen.getByRole("textbox", { name }) as HTMLInputElement;
const enter = (name: string, text: string) => {
  fireEvent.change(field(name), { target: { value: text } });
  fireEvent.keyDown(field(name), { key: "Enter" });
};
const oneSpot = [{ x: 16, z: 32, metal: 2.7 }];

it("says what the selected spot earns with the chosen extractor", () => {
  m.selected = 0;
  m.extractor = withExtractor(mex);
  render(<Marked spots={oneSpot} />);
  expect(
    screen.getByText("2.7 metal a second with Metal Extractor"),
  ).toBeTruthy();
  expect(field("Income").value).toBe("2.7");
});

it("follows another extractor", () => {
  m.selected = 0;
  m.extractor = withExtractor(moho);
  render(<Marked spots={oneSpot} />);
  expect(screen.getByText("10.8 metal a second with Moho Mine")).toBeTruthy();
});

it("sets the amount from a typed income, as one step of undo", () => {
  m.selected = 0;
  m.extractor = withExtractor(moho);
  render(<Marked spots={oneSpot} />);
  enter("Income", "8");
  expect(m.spots[0].metal).toBe(2);
  expect(m.changes).toHaveBeenCalledTimes(1);
  expect(m.setAmount).toHaveBeenCalledWith("2");
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(m.spots).toEqual(oneSpot);
});

it("shows the income of an amount typed after that", () => {
  m.selected = 0;
  m.extractor = withExtractor(moho);
  render(<Marked spots={oneSpot} />);
  enter("Income", "8");
  enter("Metal", "0.0006");
  expect(field("Income").value).toBe("0.0024");
});

it("sets the amount of the next spot from a typed income", () => {
  m.extractor = withExtractor(moho);
  render(<Marked spots={[]} />);
  expect(field("Income").value).toBe("");
  enter("Income", "8");
  expect(m.setAmount).toHaveBeenCalledWith("2");
  expect(m.changes).not.toHaveBeenCalled();
});

it("shows amounts alone for a game with no extractor", () => {
  m.selected = 0;
  m.extractor = withExtractor(null);
  render(<Marked spots={oneSpot} />);
  expect(screen.queryByRole("textbox", { name: "Income" })).toBeNull();
  expect(screen.queryByText(/a second/)).toBeNull();
});

describe("a spot in a room", () => {
  const rooms = {
    height: 90,
    shapes: [box("r", [2, 2, 14, 14], { border: 64 })],
  };
  const spots = [
    { x: 512, z: 400, metal: 2, marks },
    { x: 32, z: 32, metal: 2, marks },
  ];
  function InRoom() {
    const [doc, change] = useState<MapDoc>({
      ...emptyMapDoc(),
      ...{ rooms, metalSpots: spots },
    });
    m.spots = doc.metalSpots;
    return <MetalToolPanel doc={doc} change={change} />;
  }
  const show = (selected: number) => {
    m.selected = selected;
    render(<InRoom />);
  };

  it("has its look, its turn and a cable in place of the mark", () => {
    show(0);
    expect(screen.queryByText("Mark on the ground")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Look" }).textContent).toBe(
      "Automatic: Normal",
    );
    const turn = screen.getByRole("button", { name: "Turn the open side" });
    fireEvent.click(turn);
    // It was open to the south, where the most floor is.
    expect(m.spots[0]).toEqual({ ...spots[0], indoor: { open: 1 } });
    fireEvent.click(turn);
    expect(m.spots[0].indoor).toEqual({ open: 2 });
    const cable = screen.getByRole("switch", { name: "Cable to the wall" });
    fireEvent.click(cable);
    expect(m.spots[0].indoor).toEqual({ open: 2, trunk: true });
    fireEvent.click(cable);
    expect(m.spots[0].indoor).toEqual({ open: 2 });
    expect(m.spots[1]).toEqual(spots[1]);
  });

  it("is not one that is outdoors, which keeps its mark", () => {
    show(1);
    expect(screen.getByText("Mark on the ground")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Look" })).toBeNull();
  });
});
