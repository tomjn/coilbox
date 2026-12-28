// @vitest-environment happy-dom
/**
 * The Replay unit lists row is read again when the page is refreshed or replays
 * are deleted on it (issue #6811).
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  usage: vi.fn(),
}));

vi.mock("@picoframe/frame", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@picoframe/frame")>()),
  useSetting: (_key: string, fallback: unknown) => [fallback, () => {}],
}));
vi.mock("../config", () => ({
  useContentState: () => ({
    state: {
      roots: [{ id: "r", path: "/games", exists: true, engines: [] }],
    },
    setState: vi.fn(),
    loading: false,
  }),
  usePreferredEngine: () => ({ resolvedId: null }),
}));
vi.mock("../../downloads/DownloadQueueProvider", () => ({
  useDownloadQueue: () => ({ active: null, queued: [] }),
}));
vi.mock("../bindings", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("../bindings");
  return {
    ...actual,
    contentStorageOverview: async () => ({
      overview: {
        categories: [
          { id: "replays", files: 3, bytes: 3, paths: ["/games/demos"] },
        ],
        engines: [],
        totalBytes: 3,
      },
    }),
    contentDuplicateReport: async () => ({
      report: { groups: [], wastedBytes: 0 },
    }),
    contentUnitDefSetsUsage: h.usage,
    contentScanRoot: async () => ({}),
    contentReplayTracks: async () => ({
      tracks: [],
      totalBytes: 0,
      defaultBudgetBytes: 450 * 1024 * 1024,
    }),
  };
});
vi.mock("./components/BulkDeleteReplaysPanel", () => ({
  BulkDeleteReplaysPanel: ({ onDeleted }: { onDeleted: () => void }) => (
    <button type="button" onClick={onDeleted}>
      Delete them
    </button>
  ),
}));
vi.mock("./components/ReclaimSpaceButton", () => ({
  ReclaimSpaceButton: () => null,
}));
vi.mock("./components/ReclaimCachesButton", () => ({
  ReclaimCachesButton: () => null,
}));

const { default: StorageSection } = await import("./StorageSection");
const { resetReplayTracksForTests } = await import("../replayTracks");

afterEach(() => {
  cleanup();
  resetReplayTracksForTests();
  h.usage.mockReset();
});

describe("the replay unit lists row", () => {
  it.each(["Refresh", "Delete them"])("is read again by %s", async (button) => {
    h.usage.mockResolvedValueOnce({ sets: 2, replays: 3, bytes: 2048 });
    h.usage.mockResolvedValue({ sets: 0, replays: 0, bytes: 0 });
    render(
      <MemoryRouter>
        <StorageSection />
      </MemoryRouter>,
    );
    expect(await screen.findByText("2 lists for 3 replays")).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: button }));

    expect(await screen.findByText("None kept yet")).toBeTruthy();
  });
});
