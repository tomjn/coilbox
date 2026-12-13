// @vitest-environment happy-dom

/**
 * The balance method dropdown (issue #345): the choices and command each kind
 * of room gets, and the rooms that get none.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AutohostControls } from "./AutohostControls";
import type { BalanceBackend, BalanceMethodValue } from "./balanceMethod";

afterEach(cleanup);

function show({
  backend,
  current = null,
  directRoom = false,
  selfHost = false,
}: {
  backend: BalanceBackend | null;
  current?: BalanceMethodValue | null;
  directRoom?: boolean;
  selfHost?: boolean;
}) {
  const onCommand = vi.fn();
  render(
    <AutohostControls
      locked={false}
      directRoom={directRoom}
      selfHost={selfHost}
      balance={backend && { backend, current }}
      onCommand={onCommand}
      onRing={vi.fn()}
    />,
  );
  return onCommand;
}

const dropdown = () =>
  screen.queryByRole("combobox", { name: "Balance method" });

function open() {
  fireEvent.keyDown(dropdown() as HTMLElement, { key: "ArrowDown" });
  return screen.getAllByRole("option").map((o) => o.textContent);
}

function pick(name: string) {
  fireEvent.keyDown(screen.getByRole("option", { name }), { key: "Enter" });
}

describe("the balance method dropdown", () => {
  it("offers SPADS's balanceMode values and sends !set", () => {
    const onCommand = show({ backend: "spads" });
    expect(open()).toEqual(["Clans, then skill", "Skill", "Random"]);
    pick("Clans, then skill");
    expect(onCommand).toHaveBeenCalledWith("!set balanceMode clan;skill");
  });

  it("offers only the names BAR's autohost accepts and sends !balancealgorithm", () => {
    const onCommand = show({ backend: "teiserver" });
    expect(open()).toEqual([
      "Server default",
      "Loser picks",
      "Split new players",
      "Respect avoids",
    ]);
    pick("Split new players");
    expect(onCommand).toHaveBeenCalledWith("!balancealgorithm split_noobs");
  });

  it("shows the value the autohost named, and none before it has", () => {
    show({ backend: "spads" });
    expect(dropdown()?.textContent).toBe("");
    cleanup();
    show({ backend: "spads", current: "random" });
    expect(dropdown()?.textContent).toBe("Random");
  });

  it("describes a choice in a tooltip", async () => {
    show({ backend: "spads" });
    open();
    fireEvent.focus(screen.getByRole("option", { name: "Random" }));
    expect((await screen.findByRole("tooltip")).textContent).toBe(
      "Puts players on teams at random.",
    );
  });

  it.each([
    ["no SPADS autohost", { backend: null }],
    ["a direct room", { backend: "spads" as const, directRoom: true }],
    ["a self hosting founder", { backend: "spads" as const, selfHost: true }],
  ])("is not there with %s", (_, props) => {
    show(props);
    expect(dropdown()).toBeNull();
  });
});
