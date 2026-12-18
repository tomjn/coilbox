// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import AnalysisQueueBadge from "@/content/AnalysisQueueBadge";
import DownloadQueueBadge from "@/downloads/DownloadQueueBadge";
import UploadRunBadge from "@/hub/assets/UploadRunBadge";
import ArchiveUploadBadge from "@/hub/upload/ArchiveUploadBadge";
import UpdateBadge from "@/updater/UpdateBadge";

vi.mock("@/updater/UpdaterProvider", () => ({
  useUpdater: () => ({
    update: { version: "9.9" },
    progress: { status: "idle" },
    installed: false,
  }),
}));
vi.mock("@/downloads/DownloadQueueProvider", () => ({
  useDownloadQueue: () => ({
    running: [],
    active: null,
    queued: [{ id: "a", label: "A map" }],
    reported: [],
    cancel: vi.fn(),
    acknowledgeFailures: vi.fn(),
  }),
}));
vi.mock("@/content/replayAnalysis", () => ({
  analysisPercent: () => 0,
  analysisProgressLabel: () => "",
  analysisRunHidden: () => false,
  cancelAnalysis: vi.fn(),
  dismissAnalysisFailure: vi.fn(),
  useAnalysisQueue: () => ({
    running: null,
    queued: [{ id: "a", name: "A replay" }],
    failures: [],
    waitingForGame: false,
  }),
}));
vi.mock("@/hub/assets/runningUploads", () => ({
  stopUploadRun: vi.fn(),
  useRunningUploads: () => [{ opId: "a", kind: "pictures", phase: "sending" }],
}));
vi.mock("@/hub/upload/store", () => ({
  followArchiveUploads: vi.fn(),
  labelOf: () => "An archive",
  useArchiveUploads: () => [{ opId: "a", phase: "sending" }],
}));
vi.mock("@/hub/archiveUploads", () => ({ cancelArchiveUpload: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const drawAt = (width: number, item: ReactNode) => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
  render(
    <MemoryRouter>
      <header>{item}</header>
    </MemoryRouter>,
  );
};

it.each([
  ["app update", <UpdateBadge key="a" />, "Update available"],
  ["picture upload", <UploadRunBadge key="b" />, "Sending pictures"],
  ["archive upload", <ArchiveUploadBadge key="c" />, "Uploading to hub"],
])("keeps the %s's words off a narrow topbar", (_, item, words) => {
  drawAt(414, item);
  expect(screen.getByText(words).className).toContain("sr-only");
  cleanup();
  drawAt(900, item);
  expect(screen.getByText(words).className).not.toContain("sr-only");
});

it.each([
  ["download", <DownloadQueueBadge key="a" />, "1 downloading"],
  ["analysis", <AnalysisQueueBadge key="b" />, "Analysing 1 replay"],
])("shows only the %s's count in a narrow topbar", (_, item, words) => {
  drawAt(414, item);
  const button = screen.getByRole("button");
  expect(button.textContent).toBe("1");
  expect(button.getAttribute("title")).toBe(words);
  cleanup();
  drawAt(900, item);
  expect(screen.getByRole("button").textContent).toBe(words);
});
