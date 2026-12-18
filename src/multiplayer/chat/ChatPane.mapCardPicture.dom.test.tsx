// @vitest-environment happy-dom

/**
 * The card under a chat message that links to an installed map shows the map's
 * picture before the batch of every installed map's thumbnails has finished
 * (issue #6259). The batch never lands in this test, so the picture was
 * rendered for the one map. Stubbed as in `ChatPane.mapCards.dom.test.tsx`.
 */

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildMapLink } from "../../deeplink/build";
import { forgetLinkCards } from "../../hub/linkCard";
import type { ChatMsg } from "../bindings";
import { ChatPane } from "./ChatPane";

const NAME = "Comet Catcher Redux v1.8";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@picoframe/frame", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@picoframe/frame")>()),
  useTheme: () => ({ resolved: "dark" }),
  useSetting: () => ["", () => {}],
}));
vi.mock("../../content/useLibrary", () => ({
  useLibrary: () => ({
    maps: [
      {
        id: NAME,
        state: "installed",
        onDisk: true,
        installed: { name: NAME, archives: [], info: {} },
        sources: [],
      },
    ],
    filesRead: true,
    cataloguesRead: true,
  }),
}));
vi.mock("../../content/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../content/config")>()),
  useUnitsyncScan: () => ({
    data: { maps: [{ name: NAME }], games: [] },
    loading: false,
    error: null,
    cancelled: false,
  }),
  // The batch is still being drawn.
  useUnitsyncThumbnails: () => ({ thumbs: new Map(), loading: true }),
  primeThumbnails: () => new Promise(() => {}),
  currentScan: async () => ({ maps: [{ name: NAME }], games: [], errors: [] }),
  loadUnitsyncMinimap: async () => ({
    dataUrl: "data:image/png;base64,own",
    widthElmos: 8192,
    heightElmos: 4096,
  }),
}));
vi.mock("../../play/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../play/config")>()),
  usePreferredTarget: () => ({
    target: { enginePath: "/e", dataDir: "/d" },
    loading: false,
  }),
}));
vi.mock("../../downloads/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../downloads/config")>()),
  useContentRoots: () => ({ paths: ["/d"], loading: false }),
  useWriteRootPath: () => "/d",
}));
vi.mock("../../downloads/DownloadQueueProvider", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../downloads/DownloadQueueProvider")
  >()),
  useDownloadQueue: () => ({
    enqueue: vi.fn(),
    cancel: vi.fn(),
    items: [],
    waitFor: () => new Promise(() => {}),
    failureFor: () => null,
    completedFor: () => false,
  }),
}));
vi.mock("../../hub/maps/useMapFacts", () => ({ useMapFacts: () => null }));
vi.mock("../../hub/assets/heldPictures", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../hub/assets/heldPictures")>()),
  heldMapAsset: () => null,
  heldPicture: () => Promise.resolve(null),
}));

const said = (text: string): ChatMsg => ({
  channel: "main",
  from: "alice",
  text,
  kind: "said",
  at: 0,
  id: null,
});

beforeEach(() => {
  forgetLinkCards();
  vi.stubGlobal("IntersectionObserver", undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("draws an installed map's own picture while the batch is still being drawn", async () => {
  const { container } = render(
    <ChatPane
      title="#main"
      messages={[said(buildMapLink(NAME) as string)]}
      onSend={() => {}}
    />,
  );
  await act(async () => {});
  await act(async () => {});

  const card = container.querySelector<HTMLElement>("[data-map-card]");
  const sources = [...(card?.querySelectorAll("img") ?? [])].map((i) =>
    i.getAttribute("src"),
  );
  expect(sources).toContain("data:image/png;base64,own");
});
