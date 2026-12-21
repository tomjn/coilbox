// @vitest-environment happy-dom

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HubLobbyServer, HubResult } from "./api";

const hoisted = vi.hoisted(() => ({
  hub: "https://hub.example" as string | null,
  fetchHubLobbyServers: vi.fn(),
}));

vi.mock("./api", () => ({
  fetchHubLobbyServers: hoisted.fetchHubLobbyServers,
}));
vi.mock("./config", () => ({ useTrustedHubUrl: () => hoisted.hub }));
vi.mock("./assets/tier", () => ({
  assetCdnBase: () => "https://assets.example/coilbox-assets/",
}));

import type { LobbyServer } from "../lobby-servers/config";
import {
  HUB_LOBBY_SERVERS_REFRESH_MS,
  loadHubLobbyServers,
  refreshHubLobbyServers,
  resetHubLobbyServers,
  useLobbyServerLook,
  useTimedHubLobbyServersRefresh,
} from "./lobbyServers";

const ICON = "https://hub.example/assets/lobby-servers/1/icon/abc";

const server: LobbyServer = {
  id: "custom-1",
  name: "Mine",
  host: "lobby.example.org",
  port: 8200,
  tls: false,
  allowSelfSigned: false,
};

function hubServer(name: string): HubLobbyServer {
  return {
    slug: "example",
    name,
    description: null,
    page: null,
    icon: ICON,
    mapServiceUrl: null,
    addresses: [
      {
        host: "lobby.example.org",
        port: 8200,
        protocol: "tasserver",
        tls: null,
        selfSigned: false,
      },
    ],
    games: [],
  };
}

function answer(
  servers: HubLobbyServer[],
): Promise<HubResult<HubLobbyServer[]>> {
  return Promise.resolve({ ok: true, value: servers });
}

function unreachable(): Promise<HubResult<HubLobbyServer[]>> {
  return Promise.resolve({ ok: false, reason: "Could not reach the hub." });
}

function Probe() {
  const look = useLobbyServerLook()(server, [server]);
  return (
    <p data-testid="look">
      {look?.name}|{look?.iconUrl ?? "no icon"}
    </p>
  );
}

const shown = () => screen.getByTestId("look").textContent;

beforeEach(() => {
  resetHubLobbyServers();
  hoisted.hub = "https://hub.example";
  hoisted.fetchHubLobbyServers.mockReset();
});
afterEach(cleanup);

describe("the hub's lobby server list", () => {
  it("makes no request when there is no trusted hub", async () => {
    hoisted.hub = null;
    render(<Probe />);
    await act(async () => {});

    expect(hoisted.fetchHubLobbyServers).not.toHaveBeenCalled();
    expect(shown()).toBe("Mine|no icon");
  });

  it("gives a matched server the hub's icon, and shares one request between callers", async () => {
    hoisted.fetchHubLobbyServers.mockReturnValue(answer([hubServer("Hub")]));
    render(
      <>
        <Probe />
        <Probe />
      </>,
    );
    await act(async () => {});

    expect(hoisted.fetchHubLobbyServers).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId("look").map((e) => e.textContent)).toEqual([
      `Mine|${ICON}`,
      `Mine|${ICON}`,
    ]);
  });

  it("looks as it does now when the hub cannot be reached, and asks once", async () => {
    hoisted.fetchHubLobbyServers.mockReturnValue(unreachable());
    const { unmount } = render(<Probe />);
    await act(async () => {});
    expect(shown()).toBe("Mine|no icon");
    unmount();

    render(<Probe />);
    await act(async () => {});
    expect(shown()).toBe("Mine|no icon");
    expect(hoisted.fetchHubLobbyServers).toHaveBeenCalledTimes(1);
  });

  it("looks as it does now when the read throws", async () => {
    hoisted.fetchHubLobbyServers.mockRejectedValue(new Error("boom"));
    render(<Probe />);
    await act(async () => {});

    expect(shown()).toBe("Mine|no icon");
  });

  it("does not remember a failure when asked not to, so the next ask reads again", async () => {
    hoisted.fetchHubLobbyServers.mockReturnValueOnce(unreachable());
    await loadHubLobbyServers("https://hub.example", false);
    hoisted.fetchHubLobbyServers.mockReturnValueOnce(
      answer([hubServer("Hub")]),
    );

    expect(await loadHubLobbyServers("https://hub.example", false)).toEqual([
      hubServer("Hub"),
    ]);
  });

  it("recovers from a remembered failure when refreshed", async () => {
    hoisted.fetchHubLobbyServers.mockReturnValueOnce(unreachable());
    render(<Probe />);
    await act(async () => {});
    expect(shown()).toBe("Mine|no icon");

    hoisted.fetchHubLobbyServers.mockReturnValueOnce(
      answer([hubServer("Hub")]),
    );
    await act(async () => {
      await refreshHubLobbyServers("https://hub.example");
    });
    expect(shown()).toBe(`Mine|${ICON}`);
  });

  it("keeps the list it holds when a refresh fails, and swaps it when one lands", async () => {
    hoisted.fetchHubLobbyServers.mockReturnValueOnce(
      answer([hubServer("Hub")]),
    );
    render(<Probe />);
    await act(async () => {});
    expect(shown()).toBe(`Mine|${ICON}`);

    hoisted.fetchHubLobbyServers.mockReturnValueOnce(unreachable());
    await act(async () => {
      await refreshHubLobbyServers("https://hub.example");
    });
    expect(shown()).toBe(`Mine|${ICON}`);

    hoisted.fetchHubLobbyServers.mockReturnValueOnce(answer([]));
    await act(async () => {
      await refreshHubLobbyServers("https://hub.example");
    });
    expect(shown()).toBe("Mine|no icon");
  });
});

function Timer({ on }: { on: boolean }) {
  useTimedHubLobbyServersRefresh(on);
  return null;
}

describe("the timed refresh", () => {
  it("reads the list again every interval while enabled", async () => {
    vi.useFakeTimers();
    try {
      hoisted.fetchHubLobbyServers.mockReturnValue(answer([hubServer("Hub")]));
      await loadHubLobbyServers("https://hub.example");
      const { rerender } = render(<Timer on={true} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(HUB_LOBBY_SERVERS_REFRESH_MS);
      });
      expect(hoisted.fetchHubLobbyServers).toHaveBeenCalledTimes(2);

      rerender(<Timer on={false} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(HUB_LOBBY_SERVERS_REFRESH_MS);
      });
      expect(hoisted.fetchHubLobbyServers).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
