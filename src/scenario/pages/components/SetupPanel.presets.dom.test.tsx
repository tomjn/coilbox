// @vitest-environment happy-dom
/**
 * The scenario builder's "From preset" list with no presets saved (issue
 * #6260). No mission is being added there, so it must not say "attach it here
 * as a mission".
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

const { drawerOpen } = vi.hoisted(() => ({ drawerOpen: vi.fn() }));
vi.mock("@picoframe/frame", async (original) => ({
  ...(await original<typeof import("@picoframe/frame")>()),
  useDrawer: () => ({ open: drawerOpen, close: vi.fn() }),
}));

const idle = { data: null, loading: false, error: null };
vi.mock("@/content/config", () => ({
  useUnitsyncGameHeaders: () => ({ headers: [] }),
  useUnitsyncGameInfo: () => ({ info: null }),
  useUnitsyncMapInfo: () => ({ info: null }),
  useUnitsyncMapMeta: () => ({ meta: [] }),
  useUnitsyncMinimap: () => ({}),
  useUnitsyncScan: () => idle,
  useUnitsyncThumbnails: () => ({ thumbs: {} }),
}));
vi.mock("@/content/branding", () => ({ useBrandingEntry: () => undefined }));
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [] }),
}));
vi.mock("@/factions/logos", () => ({ useFactionLogos: () => ({}) }));
vi.mock("@/play/presets", () => ({
  useSkirmishPresets: () => ({ presets: [] }),
}));
vi.mock("@/play/config", async (original) => ({
  ...(await original<typeof import("@/play/config")>()),
  usePreferredTarget: () => ({ target: undefined }),
  useSkirmishAis: () => ({ ais: [] }),
  useLastAi: () => [undefined],
}));
vi.mock("@/play/pages/components/GameSelectCard", () => ({
  GameSelectCard: () => null,
}));
vi.mock("@/play/pages/components/MapCard", () => ({ MapCard: () => null }));
vi.mock("@/play/pages/components/ParticipantsTable", () => ({
  ParticipantsTable: () => null,
}));
vi.mock("@/play/pages/components/GameOptionsPanel", () => ({
  GameOptionsPanel: () => null,
}));
vi.mock("@/startbox/StartPosCard", () => ({ StartPosCard: () => null }));
vi.mock("./MissionHomeActions", () => ({ MissionHomeActions: () => null }));

import { newScenario } from "../../create";
import { SetupPanel } from "./SetupPanel";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the scenario builder's empty preset list (issue #6260)", () => {
  it("says to use the preset here, not to attach it as a mission", () => {
    render(
      <SetupPanel
        scenario={newScenario("Beachhead")}
        issues={[]}
        onChange={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /From preset/ }));

    const { content } = drawerOpen.mock.calls[0][0] as { content: ReactNode };
    render(<MemoryRouter>{content}</MemoryRouter>);

    const sentence = screen.getByText(/^No skirmish presets yet\./, {
      selector: "p",
    }).textContent;
    expect(sentence).toMatch(/save it as a preset, then use it here\.$/);
    expect(sentence).not.toMatch(/mission/);
  });
});
