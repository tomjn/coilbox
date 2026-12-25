// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SetMenu } from "./TileToolPanel";

afterEach(cleanup);

it.each([
  [1, "Its tile will go from the tray. Maps that use it keep their own copy."],
  [
    2,
    "Its 2 tiles will go from the tray. Maps that use them keep their own copies.",
  ],
])("asks before it removes a set of %s (#6668)", (tiles, question) => {
  render(
    <SetMenu
      set={{ id: "mine", name: "Mine", tiles, canSave: true, canRemove: true }}
      adding={{ busy: false } as Parameters<typeof SetMenu>[0]["adding"]}
      onMake={vi.fn()}
      onSave={vi.fn()}
      onRemove={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Tile set options" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove Mine" }));
  expect(screen.getByText(question)).toBeTruthy();
});
