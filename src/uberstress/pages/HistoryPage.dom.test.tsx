// @vitest-environment happy-dom
/** Issue #6822: a failed export took the report off the screen. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const usReport = vi.hoisted(() => vi.fn());
const usExportReport = vi.hoisted(() => vi.fn());
const save = vi.hoisted(() => vi.fn());

vi.mock("../bindings", () => ({
  usHistory: async () => ({
    runs: ["login", "chat"].map((scenario) => ({
      file: `${scenario}.json`,
      scenario,
      addr: "127.0.0.1:8300",
      startedAt: "2026-12-01T10:00:00Z",
      durationSec: 10,
      errorCount: 0,
    })),
  }),
  usReport,
  usExportReport,
  usImportReport: vi.fn(),
  usResultsDir: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openPath: vi.fn() }));

import HistoryPage from "./HistoryPage";

beforeEach(() => {
  save.mockResolvedValue("/full/out.json");
  usReport.mockImplementation(async ({ file }: { file: string }) => ({
    report: {
      scenario: file.replace(".json", ""),
      addr: "127.0.0.1:8300",
      started_at: "2026-12-01T10:00:00Z",
      duration_sec: 10,
      counters: {},
      commands: [
        {
          command: `CMD_${file}`,
          count: 5,
          p50_ms: 1,
          p95_ms: 2,
          p99_ms: 3,
          max_ms: 4,
          per_second: 1,
        },
      ],
    },
  }));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

/** The command's row in the report's table. */
const row = (file: string) =>
  screen.findByRole("cell", { name: `CMD_${file}` });

async function failExport() {
  usExportReport.mockRejectedValueOnce(new Error("disk is full"));
  render(
    <MemoryRouter>
      <HistoryPage />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /login/ }));
  await row("login.json");
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  await screen.findByText(/disk is full/);
}

describe("exporting a run", () => {
  it("keeps the report on screen when the export fails", async () => {
    await failExport();
    expect(await row("login.json")).toBeTruthy();
  });

  it("clears the message when an export works", async () => {
    await failExport();
    usExportReport.mockResolvedValueOnce({});
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await vi.waitFor(() =>
      expect(screen.queryByText(/disk is full/)).toBeNull(),
    );
    expect(await row("login.json")).toBeTruthy();
  });

  it("clears the message when another run is selected", async () => {
    await failExport();
    fireEvent.click(screen.getByRole("button", { name: /chat/ }));
    expect(await row("chat.json")).toBeTruthy();
    expect(screen.queryByText(/disk is full/)).toBeNull();
  });
});
