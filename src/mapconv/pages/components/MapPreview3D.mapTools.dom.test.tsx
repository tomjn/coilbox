// @vitest-environment happy-dom
/**
 * The map tools' Water and Wireframe panel and height note are for someone
 * building a map. The replay's 3D mode asks for them off (issue #5739), and
 * every other user of the preview keeps them.
 *
 * The real preview is rendered, with the canvas hook swapped for one that runs
 * the scene build against a stand-in renderer, since there is no WebGL here.
 */
import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
import { cleanup, render, screen } from "@testing-library/react";
import { useLayoutEffect, useRef } from "react";
import { WebGLCoordinateSystem } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MapPreview3D } from "./MapPreview3D";

vi.mock("@/lib/useCanvas3D", () => ({
  useCanvas3D: (
    hostRef: { current: HTMLElement | null },
    build: (canvas: unknown) => { dispose(): void } | undefined,
  ) => {
    const built = useRef(false);
    useLayoutEffect(() => {
      const host = hostRef.current;
      if (built.current || !host) return;
      built.current = true;
      const domElement = document.createElement("canvas");
      host.appendChild(domElement);
      const renderer = new Proxy(
        {
          domElement,
          coordinateSystem: WebGLCoordinateSystem,
          extensions: { has: () => false },
          capabilities: { maxTextureSize: 4096 },
        } as Record<string | symbol, unknown>,
        {
          get: (target, key) => (key in target ? target[key] : () => {}),
          set: () => true,
        },
      );
      build({ renderer, host, render: () => {}, resize: () => {} });
    });
  },
}));

const HEIGHTS = {
  words: new Uint16Array(16).fill(1000),
  width: 4,
  height: 4,
};

function preview(mapTools?: boolean) {
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MapPreview3D
        heightWords={HEIGHTS}
        minHeight={-20}
        maxHeight={300}
        worldWidth={512}
        worldHeight={512}
        showSky={false}
        showClouds={false}
        stillWater
        mapTools={mapTools}
      />
    </PersistentStoreProvider>,
  );
}

afterEach(cleanup);

describe("the map tools' controls on the 3D preview", () => {
  it("are gone in the replay's 3D mode, which turns them off", async () => {
    preview(false);
    // The fullscreen button shows the stage is up, so the rest has had its
    // chance to render.
    await screen.findByRole("button", { name: "Fullscreen preview" });
    expect(screen.queryByText("Water")).toBeNull();
    expect(screen.queryByText("Wireframe")).toBeNull();
    expect(screen.queryByText(/drag to orbit/)).toBeNull();
  });

  it("stay for every other user of the preview, such as the map detail page", async () => {
    preview();
    await screen.findByRole("button", { name: "Fullscreen preview" });
    expect(screen.getByText("Water")).toBeTruthy();
    expect(screen.getByText("Wireframe")).toBeTruthy();
    expect(await screen.findByText(/drag to orbit/)).toBeTruthy();
  });
});
