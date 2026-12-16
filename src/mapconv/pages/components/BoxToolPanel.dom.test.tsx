// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { emptyMapDoc } from "../../mapDoc";
import { BoxToolPanel } from "./BoxToolPanel";

vi.mock("../../useMirror", () => ({
  useMirror: () => ({
    symmetry: "none",
    worldWidth: 8192,
    worldHeight: 8192,
    mirror: false,
  }),
}));
vi.mock("./boxToolContext", () => ({
  useBoxTool: () => ({ selected: null, offer: [], draftCorners: 0 }),
}));

afterEach(cleanup);

it("copies the boxes as SPADS commands and says how many", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  const box = (points: [number, number][]) => ({
    nameLong: "",
    nameShort: "",
    startPoints: [],
    boxes: [points.map(([x, z]) => ({ x, z }))],
  });
  const doc = {
    ...emptyMapDoc(),
    startBoxes: [
      box([
        [0, 0],
        [2048, 0],
        [2048, 8192],
        [0, 8192],
      ]),
      box([
        [6144, 0],
        [8192, 0],
        [8192, 8192],
      ]),
    ],
  };
  render(<BoxToolPanel doc={doc} change={vi.fn()} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Copy as SPADS commands" }),
  );
  expect(writeText).toHaveBeenCalledWith(
    "!clearbox\n!addbox 0 0 50 200 1\n!addbox 150 0 200 200 2",
  );
  // The status line is on screen before the copy, so wait for what it says.
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe(
      "Copied 2 boxes. 1 was not a rectangle.",
    ),
  );
});
