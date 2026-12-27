// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { emptyMapDoc, type MetalSpot } from "../../mapDoc";
import { MetalToolPanel } from "./MetalToolPanel";

const m = vi.hoisted(() => ({
  authorSpots: [] as MetalSpot[],
  /** What the document holds. */
  spots: [] as MetalSpot[],
  select: vi.fn(),
  focusOn: vi.fn(),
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
    selected: null,
    select: m.select,
    focusOn: m.focusOn,
    amount: "",
    starts: [],
    measured: [],
    layout: [],
    authorSpots: m.authorSpots,
    folder: "",
    newMark: null,
  }),
}));

afterEach(cleanup);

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
