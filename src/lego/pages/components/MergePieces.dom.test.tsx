// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LegoProject } from "../../model";
import {
  boxesMesh,
  geometryOf,
  meshPiece,
  NO_PARTS,
  unitOf,
} from "../../splitFixtures";
import { MergePieces } from "./MergePieces";

const RAW = geometryOf([boxesMesh("m", [{ at: [0, 0, 0], half: 1 }])]);
const onMerge = vi.fn();

beforeEach(() => onMerge.mockClear());
afterEach(cleanup);

const unit = unitOf([
  meshPiece(RAW, "hull", "m"),
  meshPiece(RAW, "gun", "m", { role: "turret" }),
  meshPiece(RAW, "panel", "m"),
  meshPiece(RAW, "brick", "m", { meshId: undefined, partId: "brick" }),
]);

function show(selectedIds: string[], project: LegoProject = unit) {
  render(
    <MergePieces
      project={project}
      selectedIds={selectedIds}
      pack={NO_PARTS}
      raw={RAW}
      busy={false}
      onMerge={onMerge}
    />,
  );
}

const menu = () => screen.getByRole("combobox", { name: "Merge into" });

/** Radix picks on a key as well as on a pointer, which happy-dom has none of. */
function choose(name: string) {
  fireEvent.keyDown(menu(), { key: "Enter" });
  const option = screen.getByRole("option", { name });
  act(() => option.focus());
  fireEvent.keyDown(option, { key: "Enter" });
}

describe("merging the pieces of a set", () => {
  it("shows the piece that stays, which is the one selected last", () => {
    show(["hull", "panel"]);
    expect(menu().textContent).toBe("panel");
    fireEvent.click(screen.getByRole("button", { name: "Merge 2 pieces" }));
    expect(onMerge).toHaveBeenCalledWith(["hull", "panel"], "panel");
  });

  it("keeps the piece chosen in the menu, and warns about the others", () => {
    show(["hull", "gun", "panel"]);
    expect(screen.getByRole("status").textContent).toContain(
      "gun: role Turret",
    );
    choose("gun");
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Merge 3 pieces" }));
    expect(onMerge).toHaveBeenCalledWith(["hull", "gun", "panel"], "gun");
  });

  it("names what starts to move with the piece that stays", () => {
    const wheeled: LegoProject = {
      ...unit,
      pieces: [
        ...unit.pieces,
        meshPiece(RAW, "wheel", "m", { parentId: "panel" }),
      ],
      poses: [{ id: "p", name: "Aim", pieces: { hull: { turn: [0, 1, 0] } } }],
    };
    show(["panel", "hull"], wheeled);
    expect(screen.getByRole("status").textContent).toBe(
      "These now move with hull: wheel",
    );
    choose("panel");
    expect(screen.getByRole("status").textContent).toBe(
      "These pieces go, and are in use:hull: pose Aim",
    );
  });

  it("offers no choice when the root is one of them", () => {
    const rooted = {
      ...unit,
      pieces: unit.pieces.map((piece) =>
        piece.id === "root" ? { ...piece, meshId: "m" } : piece,
      ),
    };
    show(["root", "hull"], rooted);
    expect(menu().textContent).toBe("base");
    expect(menu()).toHaveProperty("disabled", true);
  });

  it("leaves out a part, and is not there for one mesh", () => {
    show(["hull", "brick"]);
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    show(["hull", "brick", "panel"]);
    expect(screen.getByRole("button", { name: "Merge 2 pieces" })).toBeTruthy();
  });

  it("says why it cannot, and takes no click", () => {
    const hidden = {
      ...unit,
      pieces: unit.pieces.map((piece) =>
        piece.id === "hull" ? { ...piece, hidden: true } : piece,
      ),
    };
    show(["hull", "gun"], hidden);
    expect(screen.getByRole("status").textContent).toBe(
      "hull is hidden. Show it first.",
    );
    expect(
      screen.getByRole("button", { name: "Merge 2 pieces" }),
    ).toHaveProperty("disabled", true);
  });
});
