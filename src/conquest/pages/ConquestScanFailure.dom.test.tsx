// @vitest-environment happy-dom
/**
 * The Conquest forms when the scan failed (unitsync's Init failed, issue
 * #3423). The scan hook answers `data: null` with the reason in `error`. The
 * Generate and Import forms must show the reason, claim no game is missing, and
 * not re-run the scan because data stays null. The page's half is in
 * OperationsReadiness.dom.test.
 */
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const REASON = "no space left on device";

const h = vi.hoisted(() => ({
  runScan: vi.fn(),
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
    error: REASON,
    loading: false,
    cancelled: false,
    unvouched: null,
    run: h.runScan,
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
vi.mock("../../play/useGameCatalog", () => ({ useGameCatalog: () => [] }));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({
    target: {
      enginePath: "/engine",
      executable: "/engine/spring",
      dataDir: "/data",
      engineVersion: "1",
    },
  }),
  useSkirmishAis: () => ({ ais: [], loading: false, loaded: true }),
}));
vi.mock("../conquests", () => ({
  refreshGalaxies: vi.fn(),
  useGalaxies: () => ({ galaxies: [], loading: false, error: null }),
  useConquestState: () => ({ file: { conquests: {} }, saveFor: vi.fn() }),
}));
vi.mock("@/factions/logos", () => ({ useFactionLogo: () => null }));
// The unlocks live in the frame's settings store, which this form is rendered
// without. Nothing is unlocked, so the generate form offers threat level 0.
vi.mock("../useUnlocks", () => ({
  useConquestUnlocks: () => ({ unlocks: {}, award: vi.fn() }),
  useAwardFinishedConquest: () => {},
}));

import { ConquestImportChallengeForm } from "./components/ConquestImportChallengeForm";
import { GenerateGalaxyForm } from "./components/GenerateGalaxyForm";

function renderIn(node: ReactNode) {
  return render(<MemoryRouter>{node}</MemoryRouter>);
}

beforeEach(() => {
  h.runScan.mockClear();
});
afterEach(cleanup);

describe("Conquest forms with a failed scan", () => {
  it("shows the reason in the Generate form, with the form blocked", () => {
    renderIn(
      <GenerateGalaxyForm
        onCreated={() => {}}
        initialGameName="Balanced Annihilation"
      />,
    );
    expect(screen.getByText(new RegExp(REASON))).toBeTruthy();
    expect(screen.queryByText(/Install a game first/)).toBeNull();
    expect(h.runScan).not.toHaveBeenCalled();
  });

  it("does not re-run the scan from the Import form", () => {
    renderIn(
      <ConquestImportChallengeForm
        onImported={() => {}}
        initialCode="COILBOX-CODE"
      />,
    );
    expect(h.runScan).not.toHaveBeenCalled();
  });
});
