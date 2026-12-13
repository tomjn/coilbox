// @vitest-environment happy-dom

/** A bot you own can be renamed from its row (issue #5603). */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BattleMembersTable } from "./BattleMembersTable";
import type { MemberRow as Row } from "./config";

vi.mock("../store", () => ({
  useConnection: () => null,
}));

vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useSetting: (_key: string, initial: unknown) => [initial, () => {}],
}));

function row(overrides: Partial<Row> & { name: string }): Row {
  return {
    kind: "human",
    self: false,
    host: false,
    boss: false,
    ready: true,
    sync: 1,
    spectator: false,
    teamId: 0,
    ally: 0,
    side: 0,
    colorHex: "#336699",
    handicap: 0,
    ...overrides,
  };
}

function setup() {
  const renameBot = vi.fn();
  const refuseBotName = vi.fn((_name: string, next: string) =>
    next === "no" ? "Refused here." : null,
  );
  render(
    <BattleMembersTable
      serverKey={null}
      rows={[
        row({ name: "Me", self: true, host: true }),
        row({ name: "Mine", kind: "bot", owner: "Me", aiDll: "BARb" }),
        row({ name: "Theirs", kind: "bot", owner: "Other", aiDll: "BARb" }),
      ]}
      sides={[]}
      maxSlots={8}
      selfHost
      serverAssignsSeat={false}
      canKick
      canBoss={false}
      canAddBot
      canSetBotAlly
      hostControls={{
        forceTeam: vi.fn(),
        forceAlly: vi.fn(),
        forceColor: vi.fn(),
        forceSpectator: vi.fn(),
        kick: vi.fn(),
        ring: vi.fn(),
        appointBoss: vi.fn(),
        unboss: vi.fn(),
        removeBot: vi.fn(),
        updateBot: vi.fn(),
        changeBotAi: vi.fn(),
        renameBot,
        refuseBotName,
      }}
      addableAis={[]}
      addableAisReady
      onAddBot={vi.fn()}
      onSide={vi.fn()}
      onTeam={vi.fn()}
      onAlly={vi.fn()}
      onColor={vi.fn()}
    />,
  );
  return { renameBot, refuseBotName };
}

function type(name: string) {
  fireEvent.click(screen.getByRole("button", { name: "Rename Mine" }));
  const field = screen.getByRole("textbox", { name: "Name for Mine" });
  fireEvent.change(field, { target: { value: name } });
  fireEvent.keyDown(field, { key: "Enter" });
}

afterEach(cleanup);

describe("renaming a bot in a battle room", () => {
  it("sends the new name for a bot you own", () => {
    const { renameBot } = setup();
    type("Queen");
    expect(renameBot).toHaveBeenCalledWith("Mine", "Queen");
  });

  it("shows the room's refusal at the field and sends nothing", () => {
    const { renameBot, refuseBotName } = setup();
    type("no");
    expect(refuseBotName).toHaveBeenCalledWith("Mine", "no");
    expect(screen.getByRole("alert").textContent).toBe("Refused here.");
    expect(renameBot).not.toHaveBeenCalled();
  });

  it("is not offered for somebody else's bot, even to the host", () => {
    setup();
    expect(screen.queryByRole("button", { name: "Rename Theirs" })).toBeNull();
  });
});
