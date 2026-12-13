// @vitest-environment happy-dom

/**
 * One tile per game in the picker, with the other installed versions behind a
 * chip (issue #5911).
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GameItem } from "@/content/bindings";
import { GamePickerDrawer } from "./GamePickerDrawer";
import { GamePickerGrid } from "./GamePickerGrid";

afterEach(cleanup);

const game = (
  name: string,
  version: string,
  archive = `${name}.sdz`,
): GameItem => ({
  name,
  primaryArchive: { name: archive } as GameItem["primaryArchive"],
  dependencyArchives: [],
  info: { shortname: name.split(" ")[0], version },
});

const games = [
  game("Alpha 1.0", "1.0", "alpha-old.sdz"),
  game("Alpha 3.0", "3.0"),
  game("Alpha 2.0", "2.0"),
  game("Beta 5", "5"),
];

function renderGrid(props: { selectedName?: string; games?: GameItem[] } = {}) {
  const onSelect = vi.fn();
  render(
    <GamePickerGrid
      games={props.games ?? games}
      headers={new Map()}
      selectedName={props.selectedName ?? ""}
      onSelect={onSelect}
    />,
  );
  return onSelect;
}

const tile = (name: string) => screen.getByRole("button", { name });
const chip = () => screen.getByRole("button", { name: /3 versions/ });
const rows = () =>
  within(screen.getByRole("dialog"))
    .getAllByRole("button")
    .map((b) => b.textContent);

describe("GamePickerGrid with several versions of a game", () => {
  it("shows one tile for it, on the newest version, with a count", () => {
    renderGrid();
    expect(tile("Alpha 3.0")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Alpha 1.0" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Alpha 2.0" })).toBeNull();
    expect(chip().textContent).toBe("3 versions");
  });

  it("shows no chip on a game with one version", () => {
    renderGrid({ games: [game("Beta 5", "5")] });
    expect(screen.queryByRole("button", { name: /version/ })).toBeNull();
    expect(screen.getByText("v5")).toBeTruthy();
  });

  it("selects the newest version when the tile is clicked", () => {
    const onSelect = renderGrid({ selectedName: "Alpha 1.0" });
    fireEvent.click(tile("Alpha 3.0"));
    expect(onSelect).toHaveBeenCalledWith("Alpha 3.0");
  });

  it("lists every version newest first, marking the latest", async () => {
    renderGrid();
    fireEvent.click(chip());
    expect(rows()).toEqual(["v3.0Latest", "v2.0", "v1.0"]);
  });

  it("moves focus into the list and back to the chip after a pick", async () => {
    const onSelect = renderGrid();
    // Native buttons, so Tab reaches them and Enter or Space clicks them.
    expect(chip().tagName).toBe("BUTTON");
    chip().focus();
    fireEvent.click(chip());
    const list = screen.getByRole("dialog");
    await waitFor(() =>
      expect(list.contains(document.activeElement)).toBe(true),
    );
    fireEvent.click(within(list).getByRole("button", { name: "v2.0" }));
    expect(onSelect).toHaveBeenCalledWith("Alpha 2.0");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(chip()));
  });

  it("shows the selected older version and says it is not the latest", () => {
    renderGrid({ selectedName: "Alpha 1.0" });
    expect(screen.getByText("v1.0")).toBeTruthy();
    expect(screen.queryByText("v3.0")).toBeNull();
    expect(screen.getByText("Not the latest")).toBeTruthy();
  });

  it("does not say so when the newest is selected", () => {
    renderGrid({ selectedName: "Alpha 3.0" });
    expect(screen.queryByText("Not the latest")).toBeNull();
    expect(tile("Alpha 3.0").getAttribute("aria-pressed")).toBe("true");
  });

  it("names versions it cannot tell apart, and marks none latest", async () => {
    renderGrid({
      games: [game("Dev one", "$VERSION"), game("Dev two", "$VERSION")].map(
        (g, i) => ({ ...g, name: `Dev ${i + 1}` }),
      ),
    });
    fireEvent.click(screen.getByRole("button", { name: /2 versions/ }));
    expect(rows()).toEqual(["Dev 1", "Dev 2"]);
    expect(screen.queryByText("Latest")).toBeNull();
  });

  it("finds the game by an older version's archive name", () => {
    renderGrid();
    fireEvent.change(screen.getByRole("textbox", { name: "Search games" }), {
      target: { value: "alpha-old" },
    });
    expect(tile("Alpha 3.0")).toBeTruthy();
    expect(chip()).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Beta 5" })).toBeNull();
  });

  it("closes only the list on Escape inside the drawer", async () => {
    const onOpenChange = vi.fn();
    render(
      <GamePickerDrawer
        open
        onOpenChange={onOpenChange}
        games={games}
        headers={new Map()}
        selectedName=""
        onSelect={() => {}}
      />,
    );
    fireEvent.click(chip());
    expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(2);
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain("Latest"),
    );
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(onOpenChange).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(chip()));
  });
});
