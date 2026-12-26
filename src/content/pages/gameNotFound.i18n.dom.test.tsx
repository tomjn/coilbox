// @vitest-environment happy-dom
/**
 * The three unit pages of a game that is not installed: the notice names the
 * game with the translated word, not the English one.
 */
import { msg } from "@lingui/core/macro";
import { PersistentStoreProvider } from "@picoframe/frame";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { memorySettingsStorage } from "@/lib/storedSetting";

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
        messages: { [msg`game`.id]: "Spiel" },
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
      expect(screen.getByText(/isn't in the current scan/).textContent).toMatch(
        /^This Spiel isn't in/,
      );
    },
  );
});
