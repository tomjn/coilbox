// @vitest-environment happy-dom
/**
 * The three unit pages of a game that is not installed: the notice names the
 * game with the translated word, not the English one.
 */
import { PersistentStoreProvider } from "@picoframe/frame";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { memorySettingsStorage } from "@/lib/storedSetting";
import { messages as german } from "@/locales/de/messages.po";

vi.mock("../config", async (original) => ({
  ...(await original<typeof import("../config")>()),
  useScanTargetSelection: () => ({
    selected: { enginePath: "/engines/105", rootPath: "/data" },
  }),
  useUnitsyncScan: () => ({
    data: { games: [], maps: [], errors: [] },
    loading: false,
    error: null,
    run: () => {},
  }),
}));

const pages = {
  GameUnitsPage: (await import("./GameUnitsPage")).default,
  GameUnitPage: (await import("./GameUnitPage")).default,
  UnitReferencePage: (await import("./UnitReferencePage")).default,
};

afterEach(() => {
  cleanup();
  i18n.loadAndActivate({ locale: "en", messages: {} });
});

describe("a game that is not in the scan", () => {
  it.each(Object.entries(pages))(
    "is named in the app language on %s",
    (_name, Page) => {
      i18n.loadAndActivate({
        locale: "de",
        messages: german,
      });
      render(
        <PersistentStoreProvider storage={memorySettingsStorage()}>
          <MemoryRouter initialEntries={["/library/games/Gone/units/armcom"]}>
            <Routes>
              <Route
                path="/library/games/:name/units/:unit"
                element={<Page />}
              />
            </Routes>
          </MemoryRouter>
        </PersistentStoreProvider>,
      );
      expect(screen.getByText(/^Dieses Spiel ist nicht/)).toBeTruthy();
    },
  );
});
