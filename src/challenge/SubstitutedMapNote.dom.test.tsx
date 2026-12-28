// @vitest-environment happy-dom

/**
 * What a substituted system offers somebody who wants the map the challenge
 * actually names (issue #1833).
 *
 * Two different things can stop a challenge using its own map, and only one of
 * them is fixed by downloading. Missing from this install is a download. Hidden
 * from warpath and conquest is not: the map is already on disk and fetching it
 * again changes nothing. These tests are here to keep those two apart, because
 * the note says the same cause-neutral sentence for both.
 *
 * The second half covers going back to the named map once it is usable (issue
 * #1834), which is the same distinction one step on: the swap follows a download
 * started from this note, because that download was the request for it, and a
 * map that turned up on its own waits to be asked for.
 *
 * A DOM environment is opened for this file alone, by the docblock at the top.
 */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DownloadQueueProvider } from "../downloads/DownloadQueueProvider";
import { SubstitutedMapNote } from "./SubstitutedMapNote";

const scan = vi.hoisted(() => ({
  data: null as { maps: { name: string }[] } | null,
  error: null as string | null,
}));
const excluded = vi.hoisted(() => ({ names: [] as string[] }));
const downloadMapAnySource = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("../play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/engine", dataDir: "/data" },
    loading: false,
    error: null,
  }),
}));

vi.mock("../content/config", () => ({
  useUnitsyncScan: () => ({
    data: scan.data,
    loading: false,
    error: scan.error,
    cancelled: false,
    run: vi.fn(),
    cancel: vi.fn(),
  }),
  forgetScans: vi.fn(),
  invalidateScans: vi.fn(),
  rescanMounted: vi.fn(),
}));

vi.mock("../content/mapEligibility", () => ({
  useMapEligibility: () => ({
    isExcluded: (name: string) => excluded.names.includes(name),
    verdictFor: (name: string) =>
      excluded.names.includes(name) ? { source: "player" as const } : null,
    eligible: <T extends { name: string }>(maps: T[]) =>
      maps.filter((m) => !excluded.names.includes(m.name)),
    playerExcluded: excluded.names,
    setPlayerExcluded: vi.fn(),
  }),
}));

vi.mock("../downloads/config", () => ({
  useWriteRootPath: () => "/write",
}));

vi.mock("../downloads/downloadMap", () => ({ downloadMapAnySource }));
vi.mock("../downloads/downloadGame", () => ({
  downloadGameAnySource: vi.fn(),
}));
vi.mock("../downloads/bindings", () => ({
  dlCancel: vi.fn(async () => ({})),
  dlDownload: vi.fn(),
  dlDownloadEngineRecoil: vi.fn(),
  dlDownloadEngineSpring: vi.fn(),
  dlDownloadFile: vi.fn(),
  dlDownloadMap: vi.fn(),
}));
vi.mock("../content/bindings", () => ({
  contentRescan: vi.fn(async () => {}),
}));
vi.mock("../content/rapidPoolWarm", () => ({
  warmAllRoots: vi.fn(async () => {}),
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <DownloadQueueProvider>{children}</DownloadQueueProvider>
);

const renderNote = (
  original: string | undefined,
  onRestore: () => void | Promise<void> = () => {},
) =>
  render(<SubstitutedMapNote original={original} onRestore={onRestore} />, {
    wrapper,
  });

/** The note interpolates the map name, so its sentences span several text
 * nodes and only the whole element's text is worth asserting on. */
const noteText = () => document.body.textContent ?? "";

beforeEach(() => {
  scan.data = null;
  scan.error = null;
  excluded.names = [];
  (
    globalThis as unknown as { window: Record<string, unknown> }
  ).window.__TAURI_INTERNALS__ = { transformCallback: (cb: unknown) => cb };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the substituted map note", () => {
  it("says nothing at all when the node is on the map it should be", () => {
    const { container } = renderNote(undefined);
    expect(container.innerHTML).toBe("");
  });

  it("offers to download a map this install does not have", async () => {
    scan.data = { maps: [{ name: "Comet Catcher" }] };
    renderNote("Nowhere Atoll");

    expect(noteText()).toContain(
      "Stands in for Nowhere Atoll, which is not available here.",
    );
    const button = await screen.findByRole("button", {
      name: /Download Nowhere Atoll/,
    });
    button.click();

    await waitFor(() =>
      expect(downloadMapAnySource).toHaveBeenCalledWith(
        expect.objectContaining({ mapName: "Nowhere Atoll" }),
      ),
    );
  });

  it("does not offer a download for a map that is installed but hidden", () => {
    scan.data = { maps: [{ name: "Nowhere Atoll" }] };
    excluded.names = ["Nowhere Atoll"];
    renderNote("Nowhere Atoll");

    expect(noteText()).toContain(
      "You have this map, but it is hidden from warpath and galactic conquest.",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers nothing until the scan says what is installed", () => {
    scan.data = null;
    renderNote("Nowhere Atoll");

    expect(noteText()).toContain(
      "Stands in for Nowhere Atoll, which is not available here.",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the substituted map note when the content scan failed", () => {
  it("offers no download and does not claim the map is not installed", () => {
    scan.error = "no space left on device";
    renderNote("Nowhere Atoll");

    expect(screen.queryByRole("button")).toBeNull();
    expect(noteText()).not.toMatch(/not installed|Download/);
  });
});

describe("going back to the map the challenge named", () => {
  it("offers the swap for a map that turned up on its own", async () => {
    scan.data = { maps: [{ name: "Nowhere Atoll" }] };
    const onRestore = vi.fn();
    renderNote("Nowhere Atoll", onRestore);

    expect(noteText()).toContain(
      "Stands in for Nowhere Atoll, which you now have.",
    );
    const button = await screen.findByRole("button", {
      name: /Use Nowhere Atoll/,
    });
    button.click();

    await waitFor(() => expect(onRestore).toHaveBeenCalledTimes(1));
  });

  it("gives the reason when the swap fails, and offers it again", async () => {
    scan.data = { maps: [{ name: "Nowhere Atoll" }] };
    const onRestore = vi.fn().mockRejectedValue(new Error("disk full"));
    renderNote("Nowhere Atoll", onRestore);

    const button = await screen.findByRole("button", {
      name: /Use Nowhere Atoll/,
    });
    button.click();
    await screen.findByText(/disk full/);
    await waitFor(() =>
      expect((button as HTMLButtonElement).disabled).toBe(false),
    );

    onRestore.mockResolvedValue(undefined);
    button.click();
    await waitFor(() => expect(screen.queryByText(/disk full/)).toBeNull());
    expect(onRestore).toHaveBeenCalledTimes(2);
  });

  it("keeps the reason when the stand-in is already gone from the screen", async () => {
    scan.data = { maps: [{ name: "Nowhere Atoll" }] };
    // A saved run shows its new map before the write to disk has ended.
    let fail = (_: Error) => {};
    const onRestore = () =>
      new Promise<void>((_, reject) => {
        fail = reject;
      });
    const view = renderNote("Nowhere Atoll", onRestore);
    (await screen.findByRole("button", { name: /Use Nowhere Atoll/ })).click();
    view.rerender(
      <SubstitutedMapNote original={undefined} onRestore={onRestore} />,
    );
    fail(new Error("disk full"));
    await screen.findByText(/disk full/);
  });

  it("takes the swap as asked for when the download started here", async () => {
    scan.data = { maps: [{ name: "Comet Catcher" }] };
    const onRestore = vi.fn();
    renderNote("Nowhere Atoll", onRestore);

    (
      await screen.findByRole("button", { name: /Download Nowhere Atoll/ })
    ).click();

    await waitFor(() => expect(onRestore).toHaveBeenCalledTimes(1));
  });

  it("does not swap to a map the download landed behind an exclusion", async () => {
    scan.data = { maps: [{ name: "Comet Catcher" }] };
    excluded.names = ["Nowhere Atoll"];
    const onRestore = vi.fn();
    renderNote("Nowhere Atoll", onRestore);

    (
      await screen.findByRole("button", { name: /Download Nowhere Atoll/ })
    ).click();

    await waitFor(() => expect(downloadMapAnySource).toHaveBeenCalled());
    expect(onRestore).not.toHaveBeenCalled();
  });

  it("does not offer the swap for a map that is hidden from the modes", () => {
    scan.data = { maps: [{ name: "Nowhere Atoll" }] };
    excluded.names = ["Nowhere Atoll"];
    renderNote("Nowhere Atoll", vi.fn());

    expect(noteText()).toContain(
      "You have this map, but it is hidden from warpath and galactic conquest.",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});
