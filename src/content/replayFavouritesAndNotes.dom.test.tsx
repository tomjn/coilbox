// @vitest-environment happy-dom
/**
 * Issue #356: a replay can be favourited and carry the player's own note, both
 * kept per file name in the settings store beside watched and tags. These run
 * the real store over memory storage, and a remount stands in for a restart.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReplayFile } from "./bindings";

const file = (name: string): ReplayFile => ({
  filename: name,
  path: `/replays/${name}`,
  sizeBytes: 1,
  modifiedMs: 1,
  mapName: `Map of ${name}`,
  durationSec: 600,
});

const REPLAYS = [file("a.sdfz"), file("b.sdfz")];

vi.mock("./config", () => ({
  useContentState: () => ({ state: { roots: [] } }),
  useReplayStats: () => ({ records: [] }),
  useReplays: () => ({
    replays: REPLAYS,
    loading: false,
    error: null,
    ready: true,
    refresh: async () => {},
  }),
  useScanTargetSelection: () => ({
    targets: [],
    selected: null,
    selectedKey: "",
    setSelectedKey: () => {},
  }),
  useUnitsyncThumbnails: () => ({ thumbs: new Map(), loading: false }),
}));
vi.mock("./pages/components/MapDownloadThumb", () => ({
  MapDownloadThumb: () => null,
}));
vi.mock("./useReplaysRoot", () => ({ useReplaysRoot: () => "/replays" }));
vi.mock("./useMetricRegistry", () => ({ useMetricRegistry: () => [] }));
vi.mock("./pages/components/BrowserToolbar", () => ({
  BrowserToolbar: () => null,
}));
vi.mock("./pages/components/GatherReplaysButton", () => ({
  GatherReplaysButton: () => null,
}));
vi.mock("./pages/components/MapThumb", () => ({ MapThumb: () => null }));

const { PersistentStoreProvider } = await import("@picoframe/frame");
const { memorySettingsStorage } = await import("@/lib/storedSetting");
const { useReplayUserState } = await import("./replayUserState");
const { default: ReplaysPage } = await import("./pages/ReplaysPage");
const { ReplayUserStateSection } = await import(
  "./pages/components/ReplayUserStateSection"
);

let storage = memorySettingsStorage();

const stored = () => JSON.parse(storage.get("content.replayState") ?? "{}");
const seed = (state: object) =>
  storage.set("content.replayState", JSON.stringify(state));

function renderWith(ui: React.ReactNode) {
  return render(
    <PersistentStoreProvider storage={storage}>
      <MemoryRouter>{ui}</MemoryRouter>
    </PersistentStoreProvider>,
  );
}

const listed = () =>
  screen
    .queryAllByRole("link")
    .map((a) => a.textContent ?? "")
    .filter((t) => t.includes("Map of"));

const noteField = () =>
  screen.getByRole("textbox", { name: "Note" }) as HTMLTextAreaElement;

let held: ReturnType<typeof useReplayUserState>["setProvenance"] | undefined;
/** Keeps its first render's setter, as a launch holds it for a whole game. */
function Launch() {
  const { setProvenance } = useReplayUserState();
  held ??= setProvenance;
  return null;
}

const before = {
  watched: true,
  tags: ["close"],
  provenance: { mode: "skirmish" },
};

beforeEach(() => {
  storage = memorySettingsStorage();
});
afterEach(cleanup);

describe("favourites", () => {
  it("stars and unstars a replay from the list, keeping its other state", () => {
    seed({ "b.sdfz": before });
    renderWith(<ReplaysPage />);
    fireEvent.click(
      screen.getAllByRole("button", { name: "Add to favourites" })[1],
    );
    expect(stored()).toEqual({ "b.sdfz": { ...before, favourite: true } });

    fireEvent.click(
      screen.getByRole("button", { name: "Remove from favourites" }),
    );
    expect(stored()).toEqual({ "b.sdfz": { ...before, favourite: false } });
  });

  it("filters the list to favourites, after a restart too", () => {
    seed({ "b.sdfz": { favourite: true } });
    const first = renderWith(<ReplaysPage />);
    fireEvent.click(screen.getByRole("button", { name: "Favourites" }));
    expect(listed()).toEqual([expect.stringContaining("Map of b.sdfz")]);

    first.unmount();
    renderWith(<ReplaysPage />);
    expect(listed()).toEqual([expect.stringContaining("Map of b.sdfz")]);
  });

  it("keeps the filter's button when the last star goes, so it can be turned off", () => {
    seed({ "b.sdfz": { favourite: true } });
    renderWith(<ReplaysPage />);
    fireEvent.click(screen.getByRole("button", { name: "Favourites" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Remove from favourites" }),
    );
    expect(listed()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Favourites" }));
    expect(listed()).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Favourites" })).toBeNull();
  });
});

describe("notes", () => {
  it("marks only the rows that have a note", () => {
    seed({ "b.sdfz": { note: "lost the air fight" } });
    renderWith(<ReplaysPage />);
    expect(listed().map((t) => t.includes("Has a note"))).toEqual([
      false,
      true,
    ]);
  });

  it("saves on blur, not on each key press, and survives a restart", () => {
    seed({ "a.sdfz": before });
    const first = renderWith(<ReplayUserStateSection filename="a.sdfz" />);
    fireEvent.change(noteField(), { target: { value: "great win" } });
    expect(stored()).toEqual({ "a.sdfz": before });
    fireEvent.blur(noteField());
    expect(stored()).toEqual({ "a.sdfz": { ...before, note: "great win" } });

    first.unmount();
    renderWith(<ReplayUserStateSection filename="a.sdfz" />);
    expect(noteField().value).toBe("great win");
    fireEvent.change(noteField(), { target: { value: "  " } });
    fireEvent.blur(noteField());
    expect(stored()).toEqual({ "a.sdfz": before });
  });

  it("saves a note still being typed when the page is left", () => {
    const view = renderWith(<ReplayUserStateSection filename="a.sdfz" />);
    fireEvent.change(noteField(), { target: { value: "watch the rush" } });
    view.unmount();
    expect(stored()).toEqual({ "a.sdfz": { note: "watch the rush" } });
  });

  it("is kept when a launch that started earlier tags its replay", () => {
    renderWith(
      <>
        <Launch />
        <ReplayUserStateSection filename="a.sdfz" />
      </>,
    );
    const launchSetter = held;
    fireEvent.change(noteField(), { target: { value: "keep me" } });
    fireEvent.blur(noteField());
    launchSetter?.("new.sdfz", { mode: "skirmish" });
    expect(stored()).toEqual({
      "a.sdfz": { note: "keep me" },
      "new.sdfz": { provenance: { mode: "skirmish" } },
    });
  });
});
