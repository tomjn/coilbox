// @vitest-environment happy-dom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { PersistentStoreProvider } from "@picoframe/frame";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

// Mocked at the IPC call, so the real `contentRescan` builds the arguments.
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  invoke,
}));
vi.mock("@/notify/notify", () => ({ notify: vi.fn() }));

import {
  installSettingsStorage,
  memorySettingsStorage,
} from "@/lib/storedSetting";
import { DeleteArchiveButton } from "./DeleteArchiveButton";

afterEach(cleanup);

describe("DeleteArchiveButton", () => {
  it("rescans with the player's Zero-K setting after deleting", async () => {
    invoke.mockResolvedValue({
      success: true,
      data: { bytes: 0, state: { schemaVersion: 1, roots: [] } },
    });
    const storage = memorySettingsStorage();
    storage.set("content.prefs", JSON.stringify({ probeZeroK: true }));
    installSettingsStorage(storage);
    const onDeleted = vi.fn();
    render(
      <PersistentStoreProvider storage={storage}>
        <I18nProvider i18n={i18n}>
          <DeleteArchiveButton
            path="/data/maps/a.sd7"
            name="a.sd7"
            onDeleted={onDeleted}
          />
        </I18nProvider>
      </PersistentStoreProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const [, confirm] = screen.getAllByRole("button", {
      name: "Delete",
      hidden: true,
    });
    fireEvent.click(confirm);

    await vi.waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledWith(
      "plugin:coilbox-content|content_rescan",
      { withCounts: true, includeZerok: true },
    );
  });
});
