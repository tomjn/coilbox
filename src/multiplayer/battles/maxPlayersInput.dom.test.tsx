// @vitest-environment happy-dom

/**
 * Typing a number of two digits into Max players (issue #6758), on the form for
 * a lobby server and on the one for a room on this network.
 */

import { DrawerProvider, PersistentStoreProvider } from "@picoframe/frame";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HostRoomForm, type StartRoomArgs } from "../../direct/HostRoomForm";
import { HostBattleForm, type OpenBattleArgs } from "./HostBattleForm";

vi.mock("@/components/OptionSelect", () => ({
  OptionSelect: ({ value }: { value: string }) => <span>{value}</span>,
}));

vi.mock("../../direct/ReachablePorts", () => ({
  ReachablePorts: () => null,
  OpenPortsToggle: () => null,
}));

vi.mock("./useHostContent", () => ({
  useHostContent: () => ({
    targets: [],
    target: {
      engineVersion: "105.1.1",
      syncVersion: "105.1.1",
      enginePath: "/e",
      dataDir: "/d",
    },
    games: [{ name: "Balanced Annihilation", info: {} }],
    maps: [{ name: "Comet Catcher Redux" }],
    scanning: false,
    noEngine: false,
    gameName: "Balanced Annihilation",
    setGameName: vi.fn(),
    mapName: "Comet Catcher Redux",
    setMapName: vi.fn(),
    gameInfo: { status: "ready", info: { checksum: "1a2b3c4d" } },
    mapInfo: { status: "ready", info: { checksum: "5e6f7a8b" } },
    modhash: 1,
    maphash: 2,
    checksumsReady: true,
    gameFailed: false,
    mapFailed: false,
    ready: true,
  }),
  hashFailureMessage: () => "",
}));

const box = () => screen.getByLabelText("Max players") as HTMLInputElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });

function show(form: React.ReactNode) {
  render(
    <PersistentStoreProvider>
      <DrawerProvider>{form}</DrawerProvider>
    </PersistentStoreProvider>,
  );
}

afterEach(cleanup);
beforeEach(() => localStorage.clear());

describe("Max players on the form for a lobby server", () => {
  function lobbyForm() {
    const opened: OpenBattleArgs[] = [];
    show(
      <HostBattleForm
        relayAvailable={false}
        onHost={async (args) => {
          opened.push(args);
        }}
      />,
    );
    return opened;
  }

  it("takes 16 one digit at a time", async () => {
    const opened = lobbyForm();
    type("1");
    expect(box().value).toBe("1");
    type("16");
    fireEvent.blur(box());
    expect(box().value).toBe("16");
    fireEvent.click(screen.getByRole("button", { name: "Host battle" }));
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    expect(opened[0].maxPlayers).toBe(16);
  });

  it.each([
    ["1", "2"],
    ["", "2"],
    ["99", "32"],
  ])("corrects %j on leaving the box", (typed, corrected) => {
    lobbyForm();
    type(typed);
    expect(box().value).toBe(typed);
    fireEvent.blur(box());
    expect(box().value).toBe(corrected);
  });

  it("corrects the number when Enter submits the form", async () => {
    const opened = lobbyForm();
    type("1");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box().value).toBe("2");
    fireEvent.submit(box().closest("form") as HTMLFormElement);
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    expect(opened[0].maxPlayers).toBe(2);
  });
});

describe("Max players on the form for a room", () => {
  it("takes 16 one digit at a time", async () => {
    const onStart = vi.fn<(args: StartRoomArgs) => Promise<string | undefined>>(
      async () => undefined,
    );
    show(<HostRoomForm blocked={null} defaultName="alice" onStart={onStart} />);
    type("1");
    expect(box().value).toBe("1");
    type("16");
    fireEvent.click(screen.getByRole("button", { name: /start/i }));
    await vi.waitFor(() => expect(onStart).toHaveBeenCalled());
    expect(onStart.mock.calls[0][0].battle.maxPlayers).toBe(16);
  });
});
