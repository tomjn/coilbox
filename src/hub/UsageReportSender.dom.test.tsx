// @vitest-environment happy-dom

import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  on: true,
  hubUrl: "https://hub.test" as string | null,
}));
vi.mock("@picoframe/frame", () => ({
  useSetting: () => [state.on, () => {}],
}));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: async () => "1.35.0",
}));
vi.mock("./config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./config")>()),
  useTrustedHubUrl: () => state.hubUrl,
}));

import {
  installSettingsStorage,
  memorySettingsStorage,
} from "@/lib/storedSetting";
import UsageReportSender from "./UsageReportSender";
import { resetUsageReportAttempt } from "./usageReport";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("UsageReportSender", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    state.on = true;
    state.hubUrl = "https://hub.test";
    installSettingsStorage(memorySettingsStorage());
    resetUsageReportAttempt();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    installSettingsStorage(null);
  });

  it("sends a report on start", async () => {
    render(<UsageReportSender />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe("https://hub.test/api/v1/usage");
  });

  it("sends nothing when the hub address changes", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    const { rerender } = render(<UsageReportSender />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    resetUsageReportAttempt();
    state.hubUrl = "https://h";
    rerender(<UsageReportSender />);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends nothing with the setting off", async () => {
    state.on = false;
    render(<UsageReportSender />);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends nothing when the profile switched the hub off", async () => {
    state.hubUrl = null;
    render(<UsageReportSender />);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
