// @vitest-environment happy-dom
/** The pack's sort menu, whose text a static render does not print. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ArrivingPack } from "./ArrivingPack";

afterEach(cleanup);

describe("ArrivingPack's sort menu", () => {
  it("names the order the list is in, and every other one", async () => {
    render(
      <ArrivingPack
        file="/tmp/blueprints.json"
        picks={[]}
        view={{ order: "fit", hideUnplaceable: false }}
        onView={() => {}}
        games={[]}
        gameHeaders={new Map()}
        game=""
        onChooseGame={() => {}}
        unreadable={0}
        changes={null}
        checked={true}
        busy={false}
        onToggle={() => {}}
        onTakeAll={() => {}}
        onClear={() => {}}
        onKeep={() => {}}
      />,
    );
    const menu = screen.getByRole("combobox");
    expect(menu.textContent).toBe("The ones that fit first");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    const options = await screen.findAllByRole("option");
    expect(options.map((one) => one.textContent)).toEqual([
      "The ones that fit first",
      "Biggest first",
      "By name",
      "As they are in the file",
    ]);
  });
});
