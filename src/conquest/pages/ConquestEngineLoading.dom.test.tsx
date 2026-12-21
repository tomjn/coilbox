// @vitest-environment happy-dom
/**
 * While the installed engines are still being read, nobody knows whether there
 * is one. The Conquest Generate a map drawer must not tell the player to
 * install an engine then (issue #3684). It says it only once the lookup has
 * finished and found none. The page's half is in OperationsReadiness.dom.test.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  targetLoading: true,
}));

vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  // The frame's settings need its provider. The form reads a last game from them.
  useSetting: (_key: string, fallback: unknown) => [fallback, () => {}],
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("../../content/config", () => ({
  useUnitsyncGameHeaders: () => ({ headers: new Map() }),
  useScanEpoch: () => 0,
  useUnitsyncScan: () => ({
    data: null,
    error: null,
    loading: false,
    cancelled: false,
    unvouched: null,
    run: vi.fn(),
    cancel: vi.fn(),
  }),
}));
vi.mock("../../content/branding", () => ({
  resolveBranding: () => null,
  useBrandingCatalog: () => [],
}));
vi.mock("../../content/mapEligibility", () => ({
  useMapEligibility: () => ({ eligible: (m: unknown[]) => m }),
}));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({ target: null, loading: h.targetLoading }),
  useSkirmishAis: () => ({ ais: [], loading: false, loaded: true }),
}));
vi.mock("../handmade/useHandmadeMaps", () => ({
  refreshHandmadeMaps: vi.fn(),
  useHandmadeMaps: () => ({
    maps: [],
    unreadable: [],
    onlyOwnMaps: [],
    loading: false,
    savedLoading: false,
    error: null,
    archiveError: null,
  }),
  useGameMapFacts: () => ({ loading: false, facts: null, error: undefined }),
}));
vi.mock("../conquests", () => ({
  refreshGalaxies: vi.fn(),
}));
vi.mock("@/factions/logos", () => ({ useFactionLogo: () => null }));
// The unlocks live in the frame's settings store, which this form is rendered
// without. Nothing is unlocked, so the generate form offers threat level 0.
vi.mock("../useUnlocks", () => ({
  useConquestUnlocks: () => ({ unlocks: {}, award: vi.fn() }),
  useAwardFinishedConquest: () => {},
}));

import { GenerateGalaxyForm } from "./components/GenerateGalaxyForm";

/** The Generate a map form, as the drawer shows it. */
function drawer() {
  render(
    <MemoryRouter>
      <GenerateGalaxyForm
        onCreated={() => {}}
        initialGameName="Balanced Annihilation"
      />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  h.targetLoading = true;
});
afterEach(cleanup);

describe("Conquest while the engine is still being found", () => {
  it("does not say to install an engine in the Generate a map drawer", () => {
    drawer();
    expect(screen.queryByText(/Install an engine/)).toBeNull();
    expect(screen.getByText("Looking for an engine…")).toBeTruthy();
  });
});

describe("Conquest once the engine lookup found none", () => {
  beforeEach(() => {
    h.targetLoading = false;
  });

  it("tells the player to install an engine in the drawer", () => {
    drawer();
    expect(screen.getByText(/Install an engine first/)).toBeTruthy();
  });
});
