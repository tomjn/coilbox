import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

// Mocked at the IPC call, so the real `contentRescan` builds the arguments.
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  invoke,
}));

import { resetContentState } from "../content/contentState";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "../lib/storedSetting";
import { installEngine } from "./warmEngineCache";

beforeEach(() => {
  resetContentState();
  invoke.mockReset();
  invoke.mockResolvedValue({
    success: true,
    data: { state: { schemaVersion: 1, roots: [] } },
  });
});

describe("installEngine", () => {
  it.each([true, false])(
    "rescans with the player's Zero-K setting (%s)",
    async (probeZeroK) => {
      const storage = memorySettingsStorage();
      storage.set("content.prefs", JSON.stringify({ probeZeroK }));
      installSettingsStorage(storage);

      await installEngine(async () => {});

      expect(invoke).toHaveBeenCalledWith(
        "plugin:coilbox-content|content_rescan",
        { includeZerok: probeZeroK },
      );
    },
  );
});
