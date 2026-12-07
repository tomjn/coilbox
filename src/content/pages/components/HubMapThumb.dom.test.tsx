// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MapPicture } from "@/hub/assets/picture";
import { HubMapThumb } from "./HubMapThumb";

const asked = vi.hoisted(() => ({
  ladder: [] as unknown[],
  facts: [] as unknown[],
}));
const hub = vi.hoisted(() => ({
  picture: { from: "placeholder", name: "", size: null } as MapPicture,
}));

vi.mock("@/hub/assets/useMapPicture", () => ({
  useMapPictureLadder: (name: string | undefined) => {
    asked.ladder.push(name);
    return [];
  },
  useMapPictureRung: () => ({ picture: hub.picture, onError: vi.fn() }),
}));
vi.mock("@/hub/maps/useMapFacts", () => ({
  useMapFacts: (name: string | undefined) => {
    asked.facts.push(name);
    return name ? { width_elmos: 12288, height_elmos: 6144 } : null;
  },
}));

afterEach(() => {
  cleanup();
  asked.ladder.length = 0;
  asked.facts.length = 0;
  hub.picture = { from: "placeholder", name: "", size: null };
});

const HELD: MapPicture = {
  from: "static",
  url: "https://cdn.example/isis.webp",
  width: 1024,
  height: 1024,
};

describe("HubMapThumb", () => {
  it("shows an installed map's own picture without stripes or a hub request", () => {
    hub.picture = HELD;
    const { container } = render(
      <HubMapThumb mapName="Isis 1.3" url="asset://local.png" alt="Isis" />,
    );

    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "asset://local.png",
    );
    expect(container.querySelector("[data-not-installed]")).toBeNull();
    expect(asked.ladder.every((name) => name === undefined)).toBe(true);
    expect(asked.facts.every((name) => name === undefined)).toBe(true);
  });

  it("does not ask the hub while the local render is still loading", () => {
    render(<HubMapThumb mapName="Isis 1.3" loading alt="Isis" />);
    expect(asked.ladder.every((name) => name === undefined)).toBe(true);
  });

  it("stripes the hub's picture of a missing map and shapes it from the hub's size", () => {
    hub.picture = HELD;
    const { container } = render(<HubMapThumb mapName="Isis 1.3" alt="Isis" />);

    const img = container.querySelector("img");
    expect(img?.getAttribute("src")).toBe(HELD.url);
    // 12288 by 6144 elmos is a 2:1 map, whatever the picture's own pixels.
    expect(img?.style.aspectRatio).toBe("768 / 384");
    expect(container.querySelector("[data-not-installed]")).not.toBeNull();
    expect(asked.ladder).toContain("Isis 1.3");
  });

  it("falls back to the plain empty box when the hub has no picture", () => {
    const { container } = render(
      <HubMapThumb mapName="Nowhere 1.0" alt="Nowhere" />,
    );

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-not-installed]")).toBeNull();
  });
});
