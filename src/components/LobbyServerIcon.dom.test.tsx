// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/content/branding", () => ({
  useCachedImage: (urls?: string[]) =>
    urls?.length ? `cache://${urls[0]}` : undefined,
}));

import { LobbyServerIcon } from "./LobbyServerIcon";

afterEach(cleanup);

it("draws the cached picture", () => {
  render(<LobbyServerIcon url="https://hub.example/a.png" />);

  expect(screen.getByTestId("lobby-server-icon").getAttribute("src")).toBe(
    "cache://https://hub.example/a.png",
  );
});

it("draws nothing without an address", () => {
  render(<LobbyServerIcon url={null} />);

  expect(screen.queryByTestId("lobby-server-icon")).toBeNull();
});

it("draws nothing once the picture fails to load", () => {
  render(<LobbyServerIcon url="https://hub.example/a.png" />);
  fireEvent.error(screen.getByTestId("lobby-server-icon"));

  expect(screen.queryByTestId("lobby-server-icon")).toBeNull();
});
