// @vitest-environment happy-dom
/**
 * The list reads the widget folders again when auto-update (issue #5550) has
 * written to them.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "@/lib/storedSetting";

let scans = 0;

vi.mock("./widgetRoots", () => ({
  widgetRoots: (_: unknown, primary: string) => [primary],
  scanWidgetRoots: async () => {
    scans++;
    return { caseSensitive: false, folders: [], files: [], errors: [] };
  },
}));
vi.mock("@/content/config", () => ({
  useScanTargetSelection: () => ({
    targets: [],
    selected: { rootPath: "/content" },
  }),
  useUnitsyncEngineConfig: () => ({}),
  useUnitsyncScan: () => ({ run: async () => {} }),
}));
vi.mock("@/content/contentState", () => ({
  useContentState: () => ({ state: null }),
}));

const { useWidgetList } = await import("./useWidgetList");
const { updateSources } = await import("./widgetSources");

const record = {
  root: "/content",
  path: "LuaUI/Widgets/radar.lua",
  url: "https://example.com/radar.lua",
  sha256: "aaa",
  etag: null,
  autoUpdate: true,
};

describe("useWidgetList", () => {
  it("reads again after auto-update, and not for another change of a record", async () => {
    installSettingsStorage(memorySettingsStorage());
    renderHook(() => useWidgetList());
    await waitFor(() => expect(scans).toBe(1));
    await act(async () => updateSources(() => [record]));
    expect(scans).toBe(1);
    await act(async () =>
      updateSources(() => [{ ...record, sha256: "bbb", autoUpdatedAt: 1 }]),
    );
    await waitFor(() => expect(scans).toBe(2));
  });
});
