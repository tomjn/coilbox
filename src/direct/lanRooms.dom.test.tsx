// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { DirectLanRoom } from "./bindings";
import { LanRooms } from "./LanRooms";

vi.mock("@picoframe/frame", () => ({
  Button: (props: Record<string, unknown>) => (
    <button type="button" {...props} />
  ),
  useDrawer: () => ({ open: () => {} }),
}));
vi.mock("./JoinRoomForm", () => ({ JoinRoomForm: () => null }));
vi.mock("../content/config", () => ({
  THUMB_MINIMAP_MIP: 3,
  useUnitsyncMinimap: () => ({ url: null, loading: false }),
}));
vi.mock("../content/pages/components/HubMapThumb", () => ({
  HubMapThumb: () => null,
}));

afterEach(cleanup);

it("keeps the map, the game and the host in order in any language", () => {
  const room = {
    id: "a",
    title: "A room",
    host: "tom",
    game: "משחק 1",
    map: "מפה 2",
    players: 1,
    maxPlayers: 8,
    port: 8200,
    passworded: false,
    address: "127.0.0.1",
  } as DirectLanRoom;
  render(
    <LanRooms
      rooms={[room]}
      error={null}
      blocked={null}
      onJoin={async () => {}}
    />,
  );
  expect(screen.getByText("מפה 2").tagName).toBe("BDI");
  expect(screen.getByText("משחק 1").tagName).toBe("BDI");
  expect(screen.getByText("host tom", { exact: false })).toBeTruthy();
});
