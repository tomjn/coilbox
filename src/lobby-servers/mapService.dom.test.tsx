// @vitest-environment happy-dom

/**
 * A distribution's own server is only in the list the app builds from the
 * profile, so the hub's map service is looked up against that list.
 */

import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { HubLobbyServer } from "../hub/api";

vi.mock("../profile/profile", async (original) => ({
  ...(await original<typeof import("../profile/profile")>()),
  getProfile: () => ({
    version: 1,
    lobby: { official: { host: "lobby.distro.example", port: 8300 } },
  }),
}));
vi.mock("../hub/lobbyServers", async (original) => ({
  ...(await original<typeof import("../hub/lobbyServers")>()),
  useHubLobbyServers: () => [
    {
      addresses: [{ host: "lobby.distro.example", port: 8300 }],
      mapServiceUrl: "https://maps.distro.example/find",
    } as HubLobbyServer,
  ],
}));

const { PersistentStoreProvider } = await import("@picoframe/frame");
const { memorySettingsStorage } = await import("@/lib/storedSetting");
const { useMapServiceUrl } = await import("./mapService");

it("finds the map service of the distribution's own server", () => {
  const { result } = renderHook(
    () => useMapServiceUrl("alice@lobby.distro.example:8300"),
    {
      wrapper: ({ children }) => (
        <PersistentStoreProvider storage={memorySettingsStorage()}>
          {children}
        </PersistentStoreProvider>
      ),
    },
  );
  expect(result.current).toBe("https://maps.distro.example/find");
});
