// @vitest-environment happy-dom

/**
 * The battle room player table's Windows Feedback fixes (milestone 60):
 * the host crown moved after the country flag (#3192), the "Player"
 * subtitle dropped for ordinary rows (#3196), zebra striping on alternating
 * rows (#3191), rank/note/bonus moved into their own columns (#3190), and
 * spectators pulled out of the table into a compact list (#3194).
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BattleMembersTable } from "./BattleMembersTable";
import type { MemberRow as Row } from "./config";
import { CONTROL_SIZE, SELECT_SIZE } from "./MemberRow";

vi.mock("../store", () => ({
  useConnection: () => null,
}));

// The row menu reads the friend and ignore lists, which live in settings.
vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useSetting: (_key: string, initial: unknown) => [initial, () => {}],
}));

// The real Radix popover only draws its content once open, which needs
// positioning APIs happy-dom does not implement. Always-open stand-in,
// matching StaffSection.dom.test.tsx.
vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  PopoverContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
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

const noopHostControls = {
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
  renameBot: vi.fn(),
  refuseBotName: vi.fn(() => null),
};

function renderTable(
  rows: Row[],
  overrides?: {
    selfHost?: boolean;
    canKick?: boolean;
    canBoss?: boolean;
    noteFor?: (row: Row) => string;
    onSetNote?: (row: Row, text: string) => void;
    statsSummaryFor?: (row: Row) => string | null;
    onSetBonus?: (name: string, value: number) => void;
    canAddBot?: boolean;
    botsRefused?: string | null;
    addableAis?: { shortName: string; kind: "native" | "lua" }[];
  },
) {
  return render(
    <BattleMembersTable
      serverKey={null}
      rows={rows}
      sides={[]}
      maxSlots={8}
      selfHost
      serverAssignsSeat={false}
      canKick
      canBoss
      canAddBot={false}
      canSetBotAlly={false}
      hostControls={noopHostControls}
      addableAis={[]}
      addableAisReady
      onAddBot={vi.fn()}
      onSide={vi.fn()}
      onTeam={vi.fn()}
      onAlly={vi.fn()}
      onColor={vi.fn()}
      {...overrides}
    />,
  );
}

afterEach(cleanup);

describe("subtitle (#3196)", () => {
  it("drops the subtitle for an ordinary player", () => {
    renderTable([
      row({ name: "Me", self: true, host: true }),
      row({ name: "Bob" }),
    ]);
    // The "Player" column header text is the only surviving occurrence. The
    // per-row subtitle that used to say it for every ordinary row is gone.
    expect(screen.getAllByText("Player")).toHaveLength(1);
  });

  it("still shows the host subtitle", () => {
    renderTable([
      row({ name: "Me", self: true, host: true }),
      row({ name: "Bob" }),
    ]);
    expect(screen.getByText("Host")).toBeTruthy();
  });
});

describe("crown after flag (#3192)", () => {
  it("draws the crown after the country flag in the name cell", () => {
    renderTable([
      row({ name: "Me", self: true, host: true, country: "gb" }),
      row({ name: "Bob" }),
    ]);
    const flag = screen.getByRole("img", { name: /Country: GB/i });
    const crown = document.querySelector("svg.lucide-crown");
    expect(crown).not.toBeNull();
    // DOCUMENT_POSITION_FOLLOWING (4): flag comes before crown in the DOM.
    // biome-ignore lint/style/noNonNullAssertion: asserted not-null above
    expect(flag.compareDocumentPosition(crown!) & 4).toBe(4);
  });
});

describe("zebra striping (#3191)", () => {
  it("tints every other player row", () => {
    renderTable([
      row({ name: "Me", self: true, host: true }),
      row({ name: "Bob" }),
      row({ name: "Carol" }),
    ]);
    const rows = screen
      .getAllByRole("row")
      .filter((r) => within(r).queryByText(/^(Me|Bob|Carol)$/) != null);
    expect(rows).toHaveLength(3);
    expect(rows[0].className).not.toContain("bg-muted/30");
    expect(rows[1].className).toContain("bg-muted/30");
    expect(rows[2].className).not.toContain("bg-muted/30");
  });
});

describe("rank/note/bonus columns (#3190)", () => {
  it("gives the rank column its own header and cell", () => {
    renderTable([
      row({ name: "Me", self: true, host: true }),
      row({ name: "Bob", rank: 3 }),
    ]);
    // Header: icon-only with an accessible name via sr-only text.
    expect(screen.getByText("Rank")).toBeTruthy();
    // Cell: the rank badge's accessible name.
    expect(screen.getByRole("img", { name: "Rank 3 of 7" })).toBeTruthy();
  });

  it("leaves the rank cell empty when a row has no rank", () => {
    renderTable([
      row({ name: "Me", self: true, host: true }),
      row({ name: "Bob" }),
    ]);
    expect(screen.queryByRole("img", { name: /Rank \d of 7/ })).toBeNull();
  });
});

describe("spectators in a compact list (#3194)", () => {
  it("keeps a spectator out of the player table's rows", () => {
    renderTable([
      row({ name: "Me", self: true, host: true }),
      row({ name: "Bob" }),
      row({ name: "Carol", spectator: true }),
    ]);
    const tableRows = screen
      .getAllByRole("row")
      .filter((r) => within(r).queryByText("Carol") != null);
    expect(tableRows).toHaveLength(0);
  });

  it("lists the spectator by name below the table", () => {
    renderTable([
      row({ name: "Me", self: true, host: true }),
      row({ name: "Carol", spectator: true, rank: 5 }),
    ]);
    expect(screen.getByText("Spectating")).toBeTruthy();
    expect(screen.getByText("Carol")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Rank 5 of 7" })).toBeTruthy();
  });

  it("still offers the host row menu on a spectator", () => {
    renderTable([
      row({ name: "Me", self: true, host: true }),
      row({ name: "Carol", spectator: true }),
    ]);
    expect(
      screen.getByRole("button", { name: "Actions for Carol" }),
    ).toBeTruthy();
  });

  it("still offers the private note button on a spectator", () => {
    renderTable(
      [
        row({ name: "Me", self: true, host: true }),
        row({ name: "Carol", spectator: true }),
      ],
      { noteFor: () => "", onSetNote: vi.fn() },
    );
    expect(
      screen.getByRole("button", { name: "Add note for Carol" }),
    ).toBeTruthy();
  });
});

describe("the row menu for somebody who is not the host", () => {
  const notHost = { selfHost: false, canKick: false, canBoss: false };

  it("offers the personal entries on another player's row, with no host ones", () => {
    renderTable(
      [row({ name: "me", self: true }), row({ name: "alice" })],
      notHost,
    );
    expect(
      screen.getByRole("button", { name: "Actions for alice" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ignore" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kick" })).toBeNull();
  });

  it("offers no menu on our own row or on a bot that is not ours", () => {
    renderTable(
      [
        row({ name: "me", self: true }),
        row({ name: "Bot1", kind: "bot", owner: "alice" }),
      ],
      notHost,
    );
    expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
  });
});

describe("ringing a member from their row", () => {
  it("rings that member by name, and offers no ring on our own row", () => {
    renderTable([
      row({ name: "alice", self: true, host: true }),
      row({ name: "bob", ready: false }),
    ]);
    const rings = screen.getAllByText("Ring");
    expect(rings).toHaveLength(1);
    fireEvent.click(rings[0]);
    expect(noopHostControls.ring).toHaveBeenCalledWith("bob");
  });
});

describe("compact rows (#4187)", () => {
  const rows = [
    row({ name: "me", self: true, host: true }),
    row({ name: "alice" }),
  ];
  const setup = () =>
    renderTable(rows, {
      onSetNote: vi.fn(),
      onSetBonus: vi.fn(),
    });

  it("trims the vertical padding of every body cell", () => {
    const { container } = setup();
    const cells = container.querySelectorAll("tbody td");
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      expect(cell.className).toContain("py-1");
      expect(cell.className).not.toContain("py-0.5");
      expect(cell.className).not.toContain("py-2");
    }
  });

  it("gives every bot's AI picker the same width and a fixed-width name area", () => {
    renderTable(
      [
        row({ name: "me", self: true, host: true }),
        row({ name: "BARb", kind: "bot", owner: "me", aiDll: "Other" }),
        row({ name: "BARb12", kind: "bot", owner: "me", aiDll: "Other" }),
      ],
      { addableAis: [{ shortName: "Other", kind: "native" }] },
    );
    for (const name of ["BARb", "BARb12"]) {
      const nameArea = screen.getByText(name).closest("div.w-32");
      expect(nameArea?.className).toContain("shrink-0");
    }
    const pickers = screen
      .getAllByRole("combobox")
      .filter((c) => c.className.includes("flex-1"));
    expect(pickers).toHaveLength(2);
    for (const picker of pickers) {
      expect(picker.className).toContain("min-w-0");
      expect(picker.className).not.toContain("w-auto");
      expect(picker.className).toContain("data-[size=sm]:h-6");
    }
  });

  it("keeps the 24px target size on the note, bonus and menu buttons", () => {
    setup();
    const buttons = [
      ...screen.getAllByRole("button", { name: /^(Add|Edit) note for/ }),
      ...screen.getAllByRole("button", {
        name: /^(Set|Edit) .*resource bonus/,
      }),
      ...screen.getAllByRole("button", { name: /^Actions for/ }),
    ];
    // Both humans have a note and bonus button; only alice has a menu button.
    expect(buttons.length).toBeGreaterThanOrEqual(4);
    for (const button of buttons) {
      const classes = button.className.split(/\s+/);
      expect(classes.some((c) => c === CONTROL_SIZE || c === "h-6")).toBe(true);
      expect(classes).not.toContain("size-8");
      expect(classes).not.toContain("size-7");
      expect(classes).not.toContain("h-7");
    }
  });

  it("keeps the ally select at 24px and the colour swatch at 24px", () => {
    setup();
    expect(SELECT_SIZE).toContain("data-[size=sm]:h-6");
    const ally = screen.getAllByRole("combobox")[0];
    expect(ally.className).toContain("data-[size=sm]:h-6");
    expect(ally.className).not.toContain("data-[size=sm]:h-8");
    const swatch = screen.getByLabelText("me colour");
    expect(swatch.className).toContain("size-6");
  });

  it("puts the host subtitle on the name line", () => {
    setup();
    const subtitle = screen.getByText("Host");
    const name = screen.getByText("me");
    expect(subtitle.parentElement).toBe(name.parentElement);
  });
});

describe("giving way to the chat (#4186)", () => {
  const card = (container: HTMLElement) => container.firstElementChild;

  it("scrolls inside a floor instead of a fixed viewport cap", () => {
    const { container } = renderTable([row({ name: "me", self: true })]);
    const cls = card(container)?.className ?? "";
    expect(cls).toContain("min-h-24");
    expect(cls).not.toContain("max-h-");
    const players = card(container)?.querySelector("[data-scrolls]");
    expect(players?.className).toContain("overflow-auto");
  });

  it("keeps the spectator list in view below the scrolling players", () => {
    const { container } = renderTable([
      row({ name: "me", self: true }),
      row({ name: "watcher", spectator: true }),
    ]);
    const chips = screen.getByText("Spectating").parentElement;
    const players = card(container)?.querySelector("[data-scrolls]");
    expect(card(container)?.contains(chips)).toBe(true);
    expect(players?.contains(chips)).toBe(false);
  });
});

describe("Add AI control", () => {
  it("is disabled, with no notice text, in a room that takes no AIs", () => {
    renderTable([row({ name: "Me", self: true, host: true })], {
      canAddBot: false,
      botsRefused: "This room type takes no AIs.",
    });
    const add = screen.getByRole("button", { name: "Add" });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText("This room type takes no AIs.")).toBe(null);
  });

  it("offers no control when the room is not refusing AIs", () => {
    renderTable([row({ name: "Me", self: true, host: true })], {
      canAddBot: false,
      botsRefused: null,
    });
    expect(screen.queryByRole("button", { name: "Add" })).toBe(null);
  });

  it("shows the control in a room that takes AIs", () => {
    renderTable([row({ name: "Me", self: true, host: true })], {
      canAddBot: true,
    });
    expect(screen.getByRole("button", { name: "Add" })).toBeTruthy();
  });
});

describe("Clear AIs", () => {
  const bots = [
    row({ name: "Me", self: true }),
    row({ name: "MyBot", kind: "bot", owner: "Me" }),
    row({ name: "TheirBot", kind: "bot", owner: "Bob" }),
  ];

  it("removes every bot when we host", () => {
    const removeBot = vi.fn();
    render(
      <BattleMembersTable
        serverKey={null}
        rows={bots}
        sides={[]}
        maxSlots={8}
        selfHost
        serverAssignsSeat={false}
        canKick
        canBoss
        canAddBot={false}
        canSetBotAlly={false}
        hostControls={{ ...noopHostControls, removeBot }}
        addableAis={[]}
        addableAisReady
        onAddBot={vi.fn()}
        onSide={vi.fn()}
        onTeam={vi.fn()}
        onAlly={vi.fn()}
        onColor={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear AIs" }));
    expect(removeBot.mock.calls).toEqual([["MyBot"], ["TheirBot"]]);
  });

  it("removes only our own bots when somebody else hosts", () => {
    const removeBot = vi.fn();
    render(
      <BattleMembersTable
        serverKey={null}
        rows={bots}
        sides={[]}
        maxSlots={8}
        selfHost={false}
        serverAssignsSeat={false}
        canKick={false}
        canBoss={false}
        canAddBot={false}
        canSetBotAlly={false}
        hostControls={{ ...noopHostControls, removeBot }}
        addableAis={[]}
        addableAisReady
        onAddBot={vi.fn()}
        onSide={vi.fn()}
        onTeam={vi.fn()}
        onAlly={vi.fn()}
        onColor={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear AIs" }));
    expect(removeBot.mock.calls).toEqual([["MyBot"]]);
  });

  it("is absent with no bots we can remove", () => {
    renderTable([row({ name: "Me", self: true, host: true })]);
    expect(screen.queryByRole("button", { name: "Clear AIs" })).toBeNull();
  });

  it("is absent when somebody else hosts and every bot is theirs", () => {
    renderTable(
      [
        row({ name: "Me", self: true }),
        row({ name: "TheirBot", kind: "bot", owner: "Bob" }),
      ],
      { selfHost: false },
    );
    expect(screen.queryByRole("button", { name: "Clear AIs" })).toBeNull();
  });
});
